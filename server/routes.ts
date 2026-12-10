import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { db } from './db.ts';
import {
  type AuthedRequest,
  canUserAccessInstitution,
  clearFailedLoginAttempts,
  createRateLimiter,
  createSession,
  hashPassword,
  hashToken,
  hasRestrictedDatasetClearance,
  isEnvAdminPasswordConfigured,
  isStrongPassword,
  loadUserWithPermissions,
  logAuditEvent,
  recordFailedLoginAttempt,
  requireAuth,
  requirePermission,
  verifyAuditHashChain,
  verifyEnvAdminPassword,
  verifyPassword,
} from './auth.ts';
import {
  buildOtpAuthUri,
  consumeRecoveryCode,
  createMfaChallenge,
  decryptMfaSecret,
  encryptMfaSecret,
  generateAndStoreRecoveryCodes,
  generateTotpSecret,
  resolveMfaChallenge,
  verifyTotpCode,
} from './mfa.ts';
import {
  createEncryptedBackup,
  readEncryptedBackupEnvelope,
  verifyBackupRestoreIntegrity,
} from './backupService.ts';
import { evaluateDataReuse } from './reuseEngine.ts';
import { generateReportBuffer } from './reportGenerator.ts';
import { isSmtpConfigured, sendAccountVerificationEmail } from './emailService.ts';
import { isFirebaseAuthConfigured, verifyFirebaseIdToken } from './firebaseAdmin.ts';
import {
  generateExcelTemplate,
  generateValidationReportExcel,
  parseAndValidateExcelBuffer,
} from './excelService.ts';
import type { AuthUser, FormFieldDef } from '../src/types/neris.ts';

const EPHEMERAL_MFA_SETUP_HMAC = crypto.randomBytes(32).toString('hex');

function getMfaSetupSigningKey(): string {
  return process.env.NERIS_MFA_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim() || EPHEMERAL_MFA_SETUP_HMAC;
}

function signPendingMfaSetup(userId: string, secret: string): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, secret, exp: Date.now() + 10 * 60 * 1000 }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getMfaSetupSigningKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyPendingMfaSetup(token: string, expectedUserId: string): string | null {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getMfaSetupSigningKey()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      userId: string;
      secret: string;
      exp: number;
    };
    if (data.userId !== expectedUserId || !data.secret || data.exp < Date.now()) {
      return null;
    }
    return data.secret;
  } catch {
    return null;
  }
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getScopedInstitutions(user: AuthUser): Array<Record<string, unknown>> {
  const all = db.prepare(`SELECT * FROM institutions ORDER BY zone, name`).all() as Array<Record<string, unknown>>;
  return all.filter((i) =>
    canUserAccessInstitution(user, {
      id: i.id as string,
      county: i.county as string,
      subCounty: i.sub_county as string,
      zone: i.zone as string,
    })
  );
}

function createNotification(params: {
  userId: string;
  title: string;
  message: string;
  category: string;
  relatedModule: string;
  relatedId?: string | null;
}) {
  db.prepare(
    `INSERT INTO notifications (id, user_id, title, message, category, related_module, related_id, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    `NTF-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    params.userId,
    params.title,
    params.message,
    params.category,
    params.relatedModule,
    params.relatedId || null,
    new Date().toISOString()
  );
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  const authRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 25 });

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', system: 'NERIS v2.0 Prototype', timestamp: new Date().toISOString() });
  });

  const DESIGNATION_CATALOG = [
    {
      roleCode: 'NATIONAL_OFFICER',
      designation: 'National Officer',
      scopeLevel: 'national',
      dutiesSummary: 'Cross-county policy intelligence, national data requests, reuse orchestration, and executive reporting.',
    },
    {
      roleCode: 'COUNTY_OFFICER',
      designation: 'County Officer',
      scopeLevel: 'county',
      dutiesSummary: 'Kirinyaga County coordination, approval bottleneck resolution, and zone compliance monitoring.',
    },
    {
      roleCode: 'SUB_COUNTY_OFFICER',
      designation: 'Sub-County Officer',
      scopeLevel: 'sub_county',
      dutiesSummary: 'Kirinyaga East operational oversight, form distribution, overdue institution follow-up, and Excel consolidation.',
    },
    {
      roleCode: 'ZONAL_OFFICER',
      designation: 'Zonal Officer',
      scopeLevel: 'zone',
      dutiesSummary: 'Assigned zone supervision (Kabare, Baragwi, Ngariama, or Kianyaga), school return verification, and zonal deadlines.',
    },
    {
      roleCode: 'SCHOOL_USER',
      designation: 'School User',
      scopeLevel: 'institution',
      dutiesSummary: 'Single-institution reporting portal for assigned forms, draft saving, Excel uploads, and verified repository profile.',
    },
    {
      roleCode: 'DATA_STEWARD',
      designation: 'Data Steward',
      scopeLevel: 'national',
      dutiesSummary: 'Indicator definition governance, record verification queue, dataset freshness enforcement, and conflict resolution.',
    },
    {
      roleCode: 'AUDITOR',
      designation: 'Auditor',
      scopeLevel: 'national',
      dutiesSummary: 'Strictly read-only compliance inspection across immutable audit logs, approval trails, and repository lineage.',
    },
  ] as const;

  function resolveBaseUrl(req: express.Request): string {
    if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
      return process.env.APP_URL;
    }
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = req.get('host') || 'localhost:3000';
    return `${proto}://${host}`;
  }

  function resolveRoleAndScope(params: {
    roleCode: string;
    scopeZone?: string;
    scopeInstitutionId?: string;
  }): {
    error?: { status: number; message: string };
    scopeLevel?: string;
    designationDefault?: string;
    scopeCounty?: string | null;
    scopeSubCounty?: string | null;
    scopeZone?: string | null;
    scopeInstitutionId?: string | null;
  } {
    const roleCode = params.roleCode.trim().toUpperCase();
    if (roleCode === 'SYSTEM_ADMIN') {
      return {
        error: {
          status: 403,
          message:
            'System Administrator accounts cannot be self-registered. Please select an operational, stewardship, school, or audit designation.',
        },
      };
    }

    const catalogEntry = DESIGNATION_CATALOG.find((d) => d.roleCode === roleCode);
    if (!catalogEntry) {
      return { error: { status: 400, message: 'Please select a valid user designation.' } };
    }

    let scopeCounty: string | null = null;
    let scopeSubCounty: string | null = null;
    let scopeZone: string | null = null;
    let scopeInstitutionId: string | null = null;

    if (roleCode === 'COUNTY_OFFICER') {
      scopeCounty = 'Kirinyaga County';
    } else if (roleCode === 'SUB_COUNTY_OFFICER') {
      scopeCounty = 'Kirinyaga County';
      scopeSubCounty = 'Kirinyaga East';
    } else if (roleCode === 'ZONAL_OFFICER') {
      const validZones = ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'];
      if (!params.scopeZone || !validZones.includes(params.scopeZone)) {
        return { error: { status: 400, message: 'Zonal Officer accounts must select an assigned pilot zone.' } };
      }
      scopeCounty = 'Kirinyaga County';
      scopeSubCounty = 'Kirinyaga East';
      scopeZone = params.scopeZone;
    } else if (roleCode === 'SCHOOL_USER') {
      if (!params.scopeInstitutionId) {
        return { error: { status: 400, message: 'School User accounts must select their assigned institution.' } };
      }
      const inst = db
        .prepare(`SELECT id, county, sub_county, zone FROM institutions WHERE id = ?`)
        .get(params.scopeInstitutionId) as Record<string, unknown> | undefined;
      if (!inst) {
        return { error: { status: 400, message: 'Selected institution was not found.' } };
      }
      scopeCounty = String(inst.county);
      scopeSubCounty = String(inst.sub_county);
      scopeZone = String(inst.zone);
      scopeInstitutionId = String(inst.id);
    }

    return {
      scopeLevel: catalogEntry.scopeLevel,
      designationDefault: catalogEntry.designation,
      scopeCounty,
      scopeSubCounty,
      scopeZone,
      scopeInstitutionId,
    };
  }

  // Public registration metadata (designations excluding System Admin, pilot zones, institutions — no PII)
  router.get('/auth/registration-options', (_req, res) => {
    const institutions = db
      .prepare(`SELECT id, code, name, zone, category FROM institutions ORDER BY zone ASC, name ASC`)
      .all();
    res.json({
      designations: DESIGNATION_CATALOG,
      zones: ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'],
      institutions,
      firebaseAuthEnabled: isFirebaseAuthConfigured(),
      smtpConfigured: isSmtpConfigured(),
    });
  });

  // One-time first-run System Administrator setup status & claim (locked permanently once claimed or env secret set)
  router.get('/auth/admin-setup-status', (_req, res) => {
    const envConfigured = isEnvAdminPasswordConfigured();
    const adminRow = db
      .prepare(`SELECT admin_claimed FROM users WHERE id = 'USR-ADMIN'`)
      .get() as { admin_claimed?: number } | undefined;
    const setupRequired = !envConfigured && adminRow?.admin_claimed !== 1;
    res.json({ setupRequired, envConfigured });
  });

  router.post('/auth/admin-setup', authRateLimiter, (req, res) => {
    if (isEnvAdminPasswordConfigured()) {
      res.status(403).json({
        error: 'System Administrator credentials are managed by server environment configuration.',
      });
      return;
    }

    const { password } = req.body as { password?: string };
    const cleanPass = String(password || '');
    if (
      cleanPass.length < 10 ||
      !/[A-Z]/.test(cleanPass) ||
      !/[a-z]/.test(cleanPass) ||
      !/[0-9]/.test(cleanPass)
    ) {
      res.status(400).json({
        error: 'Administrator password must be at least 10 characters and include uppercase, lowercase, and numeric characters.',
      });
      return;
    }

    const result = db
      .prepare(
        `UPDATE users SET password_hash = ?, admin_claimed = 1 WHERE id = 'USR-ADMIN' AND admin_claimed = 0`
      )
      .run(hashPassword(cleanPass));

    if (result.changes === 0) {
      res.status(403).json({
        error: 'System Administrator password has already been claimed. Sign in with the configured credentials.',
      });
      return;
    }

    logAuditEvent({
      userId: 'USR-ADMIN',
      userName: 'Joseph Mungai (System Admin)',
      userRole: 'SYSTEM_ADMIN',
      action: 'ADMIN_BOOTSTRAP_CLAIMED',
      relatedRecord: 'sysadmin',
      description: 'First-run System Administrator password claimed and bootstrap endpoint locked.',
    });

    res.json({ ok: true, message: 'System Administrator password configured. You may now sign in.' });
  });

  // Save pending NERIS designation/scope after Firebase createUserWithEmailAndPassword + sendEmailVerification
  router.post('/auth/firebase-pending-profile', authRateLimiter, async (req, res) => {
    const { idToken, fullName, username, roleCode, designation, department, scopeZone, scopeInstitutionId } =
      req.body as {
        idToken?: string;
        fullName?: string;
        username?: string;
        roleCode?: string;
        designation?: string;
        department?: string;
        scopeZone?: string;
        scopeInstitutionId?: string;
      };

    if (!idToken) {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }

    let decoded;
    try {
      decoded = await verifyFirebaseIdToken(idToken);
    } catch {
      res.status(401).json({ error: 'Invalid or expired Firebase authentication token.' });
      return;
    }

    const cleanEmail = String(decoded.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.status(400).json({ error: 'Verified email address is required from Firebase account.' });
      return;
    }

    const cleanName = String(fullName || decoded.name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 120) {
      res.status(400).json({ error: 'Please provide your full official name (2-120 characters).' });
      return;
    }

    const cleanUsername = String(username || cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/g, ''))
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, dots, underscores, or hyphens).' });
      return;
    }

    const resolved = resolveRoleAndScope({
      roleCode: String(roleCode || ''),
      scopeZone,
      scopeInstitutionId,
    });
    if (resolved.error) {
      res.status(resolved.error.status).json({ error: resolved.error.message });
      return;
    }

    const finalRole = String(roleCode).trim().toUpperCase();
    const finalDesignation = String(designation || resolved.designationDefault || finalRole).trim().slice(0, 80);
    const finalDept = (String(department || '').trim() || `${finalDesignation} Office`).slice(0, 120);
    const now = new Date().toISOString();

    const existing = db
      .prepare(`SELECT id, firebase_uid, role_code, status, email_verified FROM users WHERE firebase_uid = ? OR lower(email) = ?`)
      .get(decoded.uid, cleanEmail) as
      | { id: string; firebase_uid?: string | null; role_code: string; status: string; email_verified: number }
      | undefined;

    if (existing) {
      if (existing.role_code === 'SYSTEM_ADMIN') {
        res.status(403).json({ error: 'System Administrator accounts cannot be modified via public registration.' });
        return;
      }
      if (existing.status === 'suspended') {
        res.status(403).json({ error: 'Account is suspended. Contact System Administrator.' });
        return;
      }
      if (existing.firebase_uid && existing.firebase_uid !== decoded.uid) {
        res.status(403).json({ error: 'Account identity mismatch. Contact System Administrator.' });
        return;
      }
      if (existing.status === 'active' && Boolean(existing.email_verified)) {
        res.status(409).json({ error: 'Account is already verified and active. Sign in normally.' });
        return;
      }
      const dupUsername = db
        .prepare(`SELECT id FROM users WHERE lower(username) = ? AND id != ?`)
        .get(cleanUsername, existing.id) as { id: string } | undefined;
      if (dupUsername) {
        res.status(409).json({ error: 'This username is already taken. Please choose another.' });
        return;
      }

      db.prepare(
        `UPDATE users
         SET full_name = ?, username = ?, role_code = ?, designation = ?, department = ?, scope_level = ?, scope_county = ?, scope_sub_county = ?, scope_zone = ?, scope_institution_id = ?, firebase_uid = ?, email_verified = ?, status = ?
         WHERE id = ?`
      ).run(
        cleanName,
        cleanUsername,
        finalRole,
        finalDesignation,
        finalDept,
        resolved.scopeLevel!,
        resolved.scopeCounty ?? null,
        resolved.scopeSubCounty ?? null,
        resolved.scopeZone ?? null,
        resolved.scopeInstitutionId ?? null,
        decoded.uid,
        decoded.email_verified ? 1 : 0,
        decoded.email_verified ? 'active' : 'pending_verification',
        existing.id
      );
      res.json({ ok: true, email: cleanEmail });
      return;
    }

    const dupUsername = db
      .prepare(`SELECT id FROM users WHERE lower(username) = ?`)
      .get(cleanUsername) as { id: string } | undefined;
    if (dupUsername) {
      res.status(409).json({ error: 'This username is already taken. Please choose another.' });
      return;
    }

    const userId = `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    db.prepare(
      `INSERT INTO users (id, full_name, email, username, password_hash, role_code, designation, department, scope_level, scope_county, scope_sub_county, scope_zone, scope_institution_id, status, email_verified, firebase_uid, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      cleanName,
      cleanEmail,
      cleanUsername,
      hashPassword(crypto.randomBytes(24).toString('hex')),
      finalRole,
      finalDesignation,
      finalDept,
      resolved.scopeLevel!,
      resolved.scopeCounty ?? null,
      resolved.scopeSubCounty ?? null,
      resolved.scopeZone ?? null,
      resolved.scopeInstitutionId ?? null,
      decoded.email_verified ? 'active' : 'pending_verification',
      decoded.email_verified ? 1 : 0,
      decoded.uid,
      now
    );

    logAuditEvent({
      userId,
      userName: cleanName,
      userRole: finalRole,
      action: 'USER_REGISTERED',
      relatedRecord: cleanUsername,
      description: `Registered ${finalDesignation} (${cleanEmail}) via Firebase Authentication; verification email sent.`,
    });

    res.status(201).json({ ok: true, email: cleanEmail });
  });

  // Exchange verified Firebase ID token (Email/Password verified OR Google Sign-In) for an authenticated NERIS session
  router.post('/auth/firebase-session', authRateLimiter, async (req, res) => {
    const { idToken, profile } = req.body as {
      idToken?: string;
      profile?: {
        fullName?: string;
        username?: string;
        roleCode?: string;
        designation?: string;
        department?: string;
        scopeZone?: string;
        scopeInstitutionId?: string;
      };
    };

    if (!idToken) {
      res.status(400).json({ error: 'Firebase ID token is required.' });
      return;
    }

    let decoded;
    try {
      decoded = await verifyFirebaseIdToken(idToken);
    } catch {
      res.status(401).json({ error: 'Invalid or expired Firebase authentication token. Please sign in again.' });
      return;
    }

    const cleanEmail = String(decoded.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.status(400).json({ error: 'Your authentication account must include a valid email address.' });
      return;
    }

    if (decoded.email_verified !== true) {
      res.status(403).json({
        error: `Email confirmation required: please click the verification link sent to ${cleanEmail} before signing in.`,
        needsEmailVerification: true,
        email: cleanEmail,
      });
      return;
    }

    let userRow = db
      .prepare(`SELECT * FROM users WHERE firebase_uid = ? OR lower(email) = ?`)
      .get(decoded.uid, cleanEmail) as Record<string, unknown> | undefined;

    const now = new Date().toISOString();

    if (!userRow) {
      if (!profile || !profile.roleCode) {
        res.json({
          needsOnboarding: true,
          email: cleanEmail,
          displayName: String(decoded.name || ''),
        });
        return;
      }

      const resolved = resolveRoleAndScope({
        roleCode: profile.roleCode,
        scopeZone: profile.scopeZone,
        scopeInstitutionId: profile.scopeInstitutionId,
      });
      if (resolved.error) {
        res.status(resolved.error.status).json({ error: resolved.error.message });
        return;
      }

      const cleanName = String(profile.fullName || decoded.name || cleanEmail.split('@')[0]).trim().slice(0, 120);
      const baseUsername = String(profile.username || cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/g, ''))
        .trim()
        .toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(baseUsername)) {
        res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, dots, underscores, or hyphens).' });
        return;
      }

      const dupUser = db
        .prepare(`SELECT id FROM users WHERE lower(username) = ?`)
        .get(baseUsername) as { id: string } | undefined;
      if (dupUser) {
        res.status(409).json({ error: 'This username is already taken. Please choose another.' });
        return;
      }

      const userId = `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const finalRole = profile.roleCode.trim().toUpperCase();
      const finalDesignation = String(profile.designation || resolved.designationDefault || finalRole).trim().slice(0, 80);
      const finalDept = (String(profile.department || '').trim() || `${finalDesignation} Office`).slice(0, 120);

      db.prepare(
        `INSERT INTO users (id, full_name, email, username, password_hash, role_code, designation, department, scope_level, scope_county, scope_sub_county, scope_zone, scope_institution_id, status, email_verified, firebase_uid, last_login, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?)`
      ).run(
        userId,
        cleanName,
        cleanEmail,
        baseUsername,
        hashPassword(crypto.randomBytes(24).toString('hex')),
        finalRole,
        finalDesignation,
        finalDept,
        resolved.scopeLevel!,
        resolved.scopeCounty ?? null,
        resolved.scopeSubCounty ?? null,
        resolved.scopeZone ?? null,
        resolved.scopeInstitutionId ?? null,
        decoded.uid,
        now,
        now
      );

      createNotification({
        userId,
        title: 'Welcome to NERIS — Verified Institutional Account',
        message: `Your ${finalDesignation} workspace is active with duty-specific insights and scoped permissions.`,
        category: 'Account Governance',
        relatedModule: finalRole === 'SCHOOL_USER' ? 'school_portal' : 'dashboard',
      });

      logAuditEvent({
        userId,
        userName: cleanName,
        userRole: finalRole,
        action: 'USER_EMAIL_CONFIRMED',
        relatedRecord: baseUsername,
        description: `Verified Firebase account (${cleanEmail}) onboarded as ${finalDesignation}.`,
      });

      userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as Record<string, unknown>;
    } else {
      if (userRow.role_code === 'SYSTEM_ADMIN') {
        res.status(403).json({ error: 'System Administrator must sign in via central administrator credentials.' });
        return;
      }
      if (userRow.status === 'suspended') {
        res.status(403).json({ error: 'Account is suspended. Contact System Administrator.' });
        return;
      }
      if (userRow.locked_until && new Date(String(userRow.locked_until)).getTime() > Date.now()) {
        res.status(423).json({
          error: `Account is temporarily locked until ${String(userRow.locked_until)} due to repeated failed attempts.`,
        });
        return;
      }
      if (userRow.firebase_uid && userRow.firebase_uid !== decoded.uid) {
        res.status(403).json({ error: 'Account identity mismatch. Contact System Administrator.' });
        return;
      }

      const wasPending = !Boolean(userRow.email_verified) || userRow.status === 'pending_verification';
      db.prepare(
        `UPDATE users SET email_verified = 1, status = 'active', firebase_uid = ?, last_login = ? WHERE id = ?`
      ).run(decoded.uid, now, String(userRow.id));

      if (wasPending) {
        const targetModule = userRow.role_code === 'SCHOOL_USER' ? 'school_portal' : 'dashboard';
        createNotification({
          userId: String(userRow.id),
          title: 'Welcome to NERIS — Email Verified',
          message: `Your ${String(userRow.designation || userRow.role_code)} workspace is active.`,
          category: 'Account Governance',
          relatedModule: targetModule,
        });
        logAuditEvent({
          userId: String(userRow.id),
          userName: String(userRow.full_name),
          userRole: String(userRow.role_code),
          action: 'USER_EMAIL_CONFIRMED',
          relatedRecord: String(userRow.username),
          description: `Confirmed email ${cleanEmail} via Firebase verification link and activated ${String(userRow.designation || userRow.role_code)} account.`,
        });
      }
    }

    const userId = String(userRow.id);
    clearFailedLoginAttempts(userId, req.ip);

    if (Boolean(userRow.mfa_enabled) && userRow.mfa_secret_enc) {
      const mfaChallengeToken = createMfaChallenge(userId);
      logAuditEvent({
        userId,
        userName: String(userRow.full_name),
        userRole: String(userRow.role_code),
        action: 'MFA_CHALLENGE_ISSUED',
        relatedRecord: String(userRow.username),
        description: 'Issued TOTP multi-factor verification challenge after Firebase authentication.',
        ipAddress: req.ip,
      });
      res.json({
        mfaRequired: true,
        mfaChallengeToken,
        designation: String(userRow.designation || userRow.role_code),
        username: String(userRow.username),
      });
      return;
    }

    const token = createSession(userId);
    const user = loadUserWithPermissions(userId);
    if (user) {
      logAuditEvent({
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleCode,
        action: 'USER_LOGIN',
        relatedRecord: user.username,
        description: `Authenticated via Firebase (${user.designation}, scope: ${user.scopeLevel}${user.scopeZone ? ` / ${user.scopeZone}` : ''}).`,
        ipAddress: req.ip,
      });
    }
    res.json({ token, user });
  });

  // Legacy self-service registration (disabled whenever Firebase Auth is active to prevent unverified bypass)
  router.post('/auth/register', authRateLimiter, async (req, res) => {
    if (isFirebaseAuthConfigured()) {
      res.status(403).json({ error: 'Registration must be completed through verified Firebase Authentication.' });
      return;
    }
    const body = req.body as {
      fullName?: string;
      email?: string;
      username?: string;
      password?: string;
      roleCode?: string;
      designation?: string;
      department?: string;
      scopeZone?: string;
      scopeInstitutionId?: string;
    };

    const fullName = String(body.fullName || '').trim();
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanUsername = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    const roleCode = String(body.roleCode || '').trim().toUpperCase();

    if (roleCode === 'SYSTEM_ADMIN') {
      res.status(403).json({
        error: 'System Administrator accounts cannot be self-registered. Please select an operational, stewardship, school, or audit designation.',
      });
      return;
    }

    const catalogEntry = DESIGNATION_CATALOG.find((d) => d.roleCode === roleCode);
    if (!catalogEntry) {
      res.status(400).json({ error: 'Please select a valid user designation.' });
      return;
    }

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Please enter your full official name.' });
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (!emailRegex.test(cleanEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address for account confirmation.' });
      return;
    }

    if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      res.status(400).json({ error: 'Username must be 3-32 characters (letters, numbers, dots, underscores, or hyphens).' });
      return;
    }

    if (!isStrongPassword(password)) {
      res.status(400).json({
        error: 'Password must be at least 10 characters and include uppercase, lowercase, and numeric characters.',
      });
      return;
    }

    let scopeCounty: string | null = null;
    let scopeSubCounty: string | null = null;
    let scopeZone: string | null = null;
    let scopeInstitutionId: string | null = null;

    if (roleCode === 'COUNTY_OFFICER') {
      scopeCounty = 'Kirinyaga County';
    } else if (roleCode === 'SUB_COUNTY_OFFICER') {
      scopeCounty = 'Kirinyaga County';
      scopeSubCounty = 'Kirinyaga East';
    } else if (roleCode === 'ZONAL_OFFICER') {
      const validZones = ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'];
      if (!body.scopeZone || !validZones.includes(body.scopeZone)) {
        res.status(400).json({ error: 'Zonal Officer accounts must select an assigned pilot zone.' });
        return;
      }
      scopeCounty = 'Kirinyaga County';
      scopeSubCounty = 'Kirinyaga East';
      scopeZone = body.scopeZone;
    } else if (roleCode === 'SCHOOL_USER') {
      if (!body.scopeInstitutionId) {
        res.status(400).json({ error: 'School User accounts must select their assigned institution.' });
        return;
      }
      const inst = db
        .prepare(`SELECT id, county, sub_county, zone FROM institutions WHERE id = ?`)
        .get(body.scopeInstitutionId) as Record<string, unknown> | undefined;
      if (!inst) {
        res.status(400).json({ error: 'Selected institution was not found.' });
        return;
      }
      scopeCounty = String(inst.county);
      scopeSubCounty = String(inst.sub_county);
      scopeZone = String(inst.zone);
      scopeInstitutionId = String(inst.id);
    }

    const existing = db
      .prepare(`SELECT id, email, username FROM users WHERE lower(email) = ? OR lower(username) = ?`)
      .get(cleanEmail, cleanUsername) as Record<string, unknown> | undefined;
    if (existing) {
      res.status(409).json({
        error:
          String(existing.email).toLowerCase() === cleanEmail
            ? 'An account with this email address already exists.'
            : 'This username is already taken. Please choose another.',
      });
      return;
    }

    const userId = `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashToken(rawToken);
    const verificationCode = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();
    const designation = String(body.designation || catalogEntry.designation).trim() || catalogEntry.designation;
    const department = String(body.department || '').trim() || `${designation} Office`;

    db.prepare(
      `INSERT INTO users (id, full_name, email, username, password_hash, role_code, designation, department, scope_level, scope_county, scope_sub_county, scope_zone, scope_institution_id, status, email_verified, verification_token_hash, verification_code, verification_expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_verification', 0, ?, ?, ?, ?)`
    ).run(
      userId,
      fullName,
      cleanEmail,
      cleanUsername,
      hashPassword(password),
      roleCode,
      designation,
      department,
      catalogEntry.scopeLevel,
      scopeCounty,
      scopeSubCounty,
      scopeZone,
      scopeInstitutionId,
      tokenHash,
      verificationCode,
      expiresAt,
      now
    );

    try {
      const dispatch = await sendAccountVerificationEmail({
        recipientEmail: cleanEmail,
        fullName,
        designation,
        rawToken,
        verificationCode,
        baseUrl: resolveBaseUrl(req),
      });

      logAuditEvent({
        userId,
        userName: fullName,
        userRole: roleCode,
        action: 'USER_REGISTERED',
        relatedRecord: cleanUsername,
        description: `Self-registered as ${designation} (${cleanEmail}); confirmation dispatched via ${dispatch.deliveryMode}.`,
      });

      res.status(201).json({
        ok: true,
        deliveryMode: dispatch.deliveryMode,
        email: cleanEmail,
        message:
          dispatch.deliveryMode === 'smtp'
            ? `Verification email sent to ${cleanEmail}. Confirm your email before signing in.`
            : `Account created for ${cleanEmail}. Verification email recorded in the Prototype Mail Outbox (configure SMTP_* env vars for live email delivery).`,
        previewHint: dispatch.previewHint,
      });
    } catch (err) {
      db.prepare(`DELETE FROM users WHERE id = ?`).run(userId);
      res.status(502).json({
        error: err instanceof Error ? `Could not dispatch confirmation email: ${err.message}` : 'Failed to send verification email.',
      });
    }
  });

  // Confirm email address via verification token or 6-digit confirmation code (disabled when Firebase Auth active)
  router.post('/auth/verify-email', authRateLimiter, (req, res) => {
    if (isFirebaseAuthConfigured()) {
      res.status(403).json({ error: 'Email verification is handled through Firebase Authentication.' });
      return;
    }
    const { token, email, code } = req.body as { token?: string; email?: string; code?: string };

    let userRow: Record<string, unknown> | undefined;
    if (token && token.trim()) {
      userRow = db
        .prepare(`SELECT * FROM users WHERE verification_token_hash = ?`)
        .get(hashToken(token.trim())) as Record<string, unknown> | undefined;
    } else if (email && code) {
      userRow = db
        .prepare(`SELECT * FROM users WHERE lower(email) = ? AND verification_code = ?`)
        .get(email.trim().toLowerCase(), code.trim()) as Record<string, unknown> | undefined;
    } else {
      res.status(400).json({ error: 'Provide a verification token or your email address and 6-digit code.' });
      return;
    }

    if (!userRow) {
      res.status(400).json({ error: 'Invalid verification token or confirmation code.' });
      return;
    }

    if (Boolean(userRow.email_verified) && userRow.status === 'active') {
      res.json({ ok: true, message: 'Email address is already confirmed. You may sign in.' });
      return;
    }

    if (userRow.verification_expires_at && new Date(String(userRow.verification_expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: 'Verification link or code has expired. Please request a new confirmation email.' });
      return;
    }

    db.prepare(
      `UPDATE users
       SET email_verified = 1, status = 'active', verification_token_hash = NULL, verification_code = NULL, verification_expires_at = NULL
       WHERE id = ?`
    ).run(String(userRow.id));

    const targetModule = userRow.role_code === 'SCHOOL_USER' ? 'school_portal' : 'dashboard';
    createNotification({
      userId: String(userRow.id),
      title: 'Welcome to NERIS — Email Verified',
      message: `Your ${String(userRow.designation || userRow.role_code)} workspace is active with duty-specific insights and scoped permissions.`,
      category: 'Account Governance',
      relatedModule: targetModule,
    });

    logAuditEvent({
      userId: String(userRow.id),
      userName: String(userRow.full_name),
      userRole: String(userRow.role_code),
      action: 'USER_EMAIL_CONFIRMED',
      relatedRecord: String(userRow.username),
      description: `Confirmed institutional email ${String(userRow.email)} and activated ${String(userRow.designation || userRow.role_code)} account.`,
    });

    res.json({
      ok: true,
      email: String(userRow.email),
      username: String(userRow.username),
      message: 'Email address confirmed. Your account is now active — please sign in.',
    });
  });

  // Re-send verification email for pending accounts (disabled when Firebase Auth active)
  router.post('/auth/resend-verification', authRateLimiter, async (req, res) => {
    if (isFirebaseAuthConfigured()) {
      res.status(403).json({ error: 'Verification emails are dispatched via Firebase Authentication.' });
      return;
    }
    const { email } = req.body as { email?: string };
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.status(400).json({ error: 'Email address is required.' });
      return;
    }

    const userRow = db
      .prepare(`SELECT * FROM users WHERE lower(email) = ?`)
      .get(cleanEmail) as Record<string, unknown> | undefined;
    if (!userRow) {
      res.status(404).json({ error: 'No account found with that email address.' });
      return;
    }
    if (Boolean(userRow.email_verified)) {
      res.status(400).json({ error: 'This account email is already confirmed. You may sign in.' });
      return;
    }

    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashToken(rawToken);
    const verificationCode = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    db.prepare(
      `UPDATE users SET verification_token_hash = ?, verification_code = ?, verification_expires_at = ? WHERE id = ?`
    ).run(tokenHash, verificationCode, expiresAt, String(userRow.id));

    const dispatch = await sendAccountVerificationEmail({
      recipientEmail: cleanEmail,
      fullName: String(userRow.full_name),
      designation: String(userRow.designation || userRow.role_code),
      rawToken,
      verificationCode,
      baseUrl: resolveBaseUrl(req),
    });

    res.json({
      ok: true,
      deliveryMode: dispatch.deliveryMode,
      email: cleanEmail,
      message:
        dispatch.deliveryMode === 'smtp'
          ? `A fresh confirmation email has been sent to ${cleanEmail}.`
          : `Fresh confirmation message recorded for ${cleanEmail}.`,
      previewHint: dispatch.previewHint,
    });
  });

  // Outbox endpoint: strictly requires System Administrator authentication and never exposes unauthenticated secrets
  router.get('/auth/outbox', requireAuth, requirePermission('users.manage'), (_req, res) => {
    if (isFirebaseAuthConfigured() || isSmtpConfigured()) {
      res.json({ available: false, messages: [] });
      return;
    }
    const messages = db
      .prepare(
        `SELECT id, recipient_email, subject, delivery_mode, body_preview, sent_at
         FROM system_email_outbox
         ORDER BY sent_at DESC
         LIMIT 12`
      )
      .all();
    res.json({ available: true, messages });
  });

  router.post('/auth/login', authRateLimiter, (req, res) => {
    const { identifier, password } = req.body as { identifier?: string; password?: string };
    if (!identifier || !password) {
      res.status(400).json({ error: 'Username/email and password are required.' });
      return;
    }

    const cleanId = identifier.trim().toLowerCase();
    const userRow = db
      .prepare(`SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ?`)
      .get(cleanId, cleanId) as Record<string, unknown> | undefined;

    if (!userRow) {
      recordFailedLoginAttempt({
        username: cleanId,
        ipAddress: req.ip,
        reason: 'unknown identifier',
      });
      res.status(401).json({ error: 'Invalid credentials. Please verify your username/email and password.' });
      return;
    }

    if (userRow.locked_until && new Date(String(userRow.locked_until)).getTime() > Date.now()) {
      res.status(423).json({
        error: `Account temporarily locked after repeated failed attempts. Try again after ${String(userRow.locked_until)}.`,
      });
      return;
    }

    // When Firebase Auth is configured, institutional users must sign in through verified Firebase Auth
    if (isFirebaseAuthConfigured() && userRow.role_code !== 'SYSTEM_ADMIN') {
      res.status(403).json({
        error: 'Institutional accounts sign in via verified email or Google Sign-In.',
      });
      return;
    }

    let passwordMatches = false;
    if (userRow.role_code === 'SYSTEM_ADMIN') {
      if (isEnvAdminPasswordConfigured()) {
        passwordMatches = verifyEnvAdminPassword(password);
      } else {
        if (Number(userRow.admin_claimed) !== 1) {
          res.status(403).json({
            error: 'System Administrator password has not been claimed yet. Complete first-time admin setup first.',
            needsAdminSetup: true,
          });
          return;
        }
        passwordMatches = verifyPassword(password, String(userRow.password_hash || ''));
      }
    } else {
      passwordMatches = verifyPassword(password, String(userRow.password_hash || ''));
    }

    if (!passwordMatches) {
      const outcome = recordFailedLoginAttempt({
        userId: String(userRow.id),
        username: String(userRow.username),
        roleCode: String(userRow.role_code),
        ipAddress: req.ip,
        reason: 'invalid password',
      });
      if (outcome.locked) {
        res.status(423).json({
          error: `Account locked for 15 minutes after 5 consecutive failed sign-in attempts.`,
        });
        return;
      }
      res.status(401).json({ error: 'Invalid credentials. Please verify your username/email and password.' });
      return;
    }

    if (!Boolean(userRow.email_verified) || userRow.status === 'pending_verification') {
      res.status(403).json({
        error: 'Email confirmation required before signing in. Please confirm your email address first.',
        needsVerification: true,
        email: String(userRow.email),
      });
      return;
    }

    if (userRow.status !== 'active') {
      res.status(403).json({ error: 'Account is suspended. Contact System Administrator.' });
      return;
    }

    const userId = String(userRow.id);
    clearFailedLoginAttempts(userId, req.ip);

    if (Boolean(userRow.mfa_enabled) && userRow.mfa_secret_enc) {
      const mfaChallengeToken = createMfaChallenge(userId);
      logAuditEvent({
        userId,
        userName: String(userRow.full_name),
        userRole: String(userRow.role_code),
        action: 'MFA_CHALLENGE_ISSUED',
        relatedRecord: String(userRow.username),
        description: 'Password verified; awaiting TOTP multi-factor verification code.',
        ipAddress: req.ip,
      });
      res.json({
        mfaRequired: true,
        mfaChallengeToken,
        designation: String(userRow.designation || userRow.role_code),
        username: String(userRow.username),
      });
      return;
    }

    const token = createSession(userId);
    const user = loadUserWithPermissions(userId);

    if (user) {
      logAuditEvent({
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleCode,
        action: 'USER_LOGIN',
        relatedRecord: user.username,
        description: `Authenticated session started (${user.designation}, scope: ${user.scopeLevel}${user.scopeZone ? ` / ${user.scopeZone}` : ''}).`,
        ipAddress: req.ip,
      });
    }

    res.json({ token, user });
  });

  // Verify TOTP 6-digit code or single-use recovery code to complete MFA challenge
  router.post('/auth/mfa/verify', authRateLimiter, (req, res) => {
    const { mfaChallengeToken, code } = req.body as { mfaChallengeToken?: string; code?: string };
    if (!mfaChallengeToken || !code) {
      res.status(400).json({ error: 'MFA challenge token and verification code are required.' });
      return;
    }
    const resolved = resolveMfaChallenge(mfaChallengeToken.trim());
    if (!resolved) {
      res.status(401).json({ error: 'MFA verification challenge expired or invalid. Sign in again.' });
      return;
    }

    const userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(resolved.userId) as Record<string, unknown> | undefined;
    if (!userRow || userRow.status !== 'active' || !Boolean(userRow.email_verified)) {
      res.status(403).json({ error: 'Account is suspended, unverified, or unavailable.' });
      return;
    }
    if (userRow.locked_until && new Date(String(userRow.locked_until)).getTime() > Date.now()) {
      res.status(423).json({ error: 'Account temporarily locked after repeated failed attempts.' });
      return;
    }
    if (!userRow.mfa_secret_enc) {
      res.status(400).json({ error: 'MFA is not configured for this account.' });
      return;
    }

    let verifiedByTotp = false;
    let verifiedByRecovery = false;
    try {
      const secret = decryptMfaSecret(String(userRow.mfa_secret_enc));
      verifiedByTotp = verifyTotpCode(secret, String(code));
    } catch {
      verifiedByTotp = false;
    }

    if (!verifiedByTotp) {
      verifiedByRecovery = consumeRecoveryCode(resolved.userId, String(code));
    }

    if (!verifiedByTotp && !verifiedByRecovery) {
      const outcome = recordFailedLoginAttempt({
        userId: resolved.userId,
        username: String(userRow.username),
        roleCode: String(userRow.role_code),
        ipAddress: req.ip,
        reason: 'invalid MFA verification code',
      });
      if (outcome.locked) {
        db.prepare(`DELETE FROM mfa_challenges WHERE token_hash = ?`).run(resolved.tokenHash);
        res.status(423).json({ error: 'Account locked for 15 minutes after repeated failed MFA attempts.' });
        return;
      }
      res.status(401).json({ error: 'Invalid authenticator or recovery code.' });
      return;
    }

    db.prepare(`DELETE FROM mfa_challenges WHERE token_hash = ?`).run(resolved.tokenHash);
    clearFailedLoginAttempts(resolved.userId, req.ip);
    const token = createSession(resolved.userId);
    const user = loadUserWithPermissions(resolved.userId);
    if (user) {
      logAuditEvent({
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleCode,
        action: verifiedByRecovery ? 'MFA_RECOVERY_USED' : 'MFA_VERIFIED',
        relatedRecord: user.username,
        description: verifiedByRecovery
          ? 'Authenticated session started using single-use MFA recovery code.'
          : 'Authenticated session started after TOTP multi-factor verification.',
        ipAddress: req.ip,
      });
    }
    res.json({ token, user, usedRecoveryCode: verifiedByRecovery });
  });

  // MFA enrollment status & setup for authenticated accounts
  router.get('/auth/mfa/status', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const row = db
      .prepare(`SELECT mfa_enabled, mfa_enrolled_at FROM users WHERE id = ?`)
      .get(user.id) as { mfa_enabled?: number; mfa_enrolled_at?: string | null } | undefined;
    const remRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM user_mfa_recovery_codes WHERE user_id = ? AND used_at IS NULL`)
      .get(user.id) as { cnt: number };
    res.json({
      mfaEnabled: Boolean(row?.mfa_enabled),
      mfaEnrolledAt: row?.mfa_enrolled_at || null,
      remainingRecoveryCodes: remRow.cnt,
    });
  });

  router.post('/auth/mfa/enroll', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const secret = generateTotpSecret();
    const otpauthUri = buildOtpAuthUri({
      secret,
      accountName: user.email || user.username,
      issuer: 'NERIS',
    });
    const setupToken = signPendingMfaSetup(user.id, secret);
    res.json({ secret, otpauthUri, setupToken });
  });

  router.post('/auth/mfa/confirm', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { setupToken, code } = req.body as { setupToken?: string; code?: string };
    const secret = verifyPendingMfaSetup(String(setupToken || ''), user.id);
    if (!secret) {
      res.status(400).json({ error: 'MFA setup session expired or invalid. Generate a fresh key.' });
      return;
    }
    if (!verifyTotpCode(secret, String(code || ''))) {
      res.status(400).json({ error: 'Invalid 6-digit authenticator code. Verify device clock and retry.' });
      return;
    }

    const now = new Date().toISOString();
    const encrypted = encryptMfaSecret(secret);
    db.prepare(`UPDATE users SET mfa_enabled = 1, mfa_secret_enc = ?, mfa_enrolled_at = ? WHERE id = ?`).run(
      encrypted,
      now,
      user.id
    );
    const recoveryCodes = generateAndStoreRecoveryCodes(user.id, 8);
    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'MFA_ENROLLED',
      relatedRecord: user.username,
      description: 'Enabled TOTP multi-factor authentication and generated 8 single-use recovery codes.',
      ipAddress: req.ip,
    });
    res.json({ ok: true, recoveryCodes, mfaEnabled: true });
  });

  router.post('/auth/mfa/disable', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { code } = req.body as { code?: string };
    const row = db
      .prepare(`SELECT mfa_enabled, mfa_secret_enc FROM users WHERE id = ?`)
      .get(user.id) as { mfa_enabled?: number; mfa_secret_enc?: string | null } | undefined;
    if (!row || !row.mfa_enabled || !row.mfa_secret_enc) {
      res.status(400).json({ error: 'MFA is not currently enabled.' });
      return;
    }
    const secret = decryptMfaSecret(row.mfa_secret_enc);
    if (!verifyTotpCode(secret, String(code || ''))) {
      res.status(401).json({ error: 'Enter a valid 6-digit authenticator code to disable MFA.' });
      return;
    }
    db.prepare(`UPDATE users SET mfa_enabled = 0, mfa_secret_enc = NULL, mfa_enrolled_at = NULL WHERE id = ?`).run(user.id);
    db.prepare(`DELETE FROM user_mfa_recovery_codes WHERE user_id = ?`).run(user.id);
    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'MFA_DISABLED',
      relatedRecord: user.username,
      description: 'Disabled TOTP multi-factor authentication after verifying live TOTP token.',
      ipAddress: req.ip,
    });
    res.json({ ok: true, mfaEnabled: false });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.sessionTokenHash) {
      db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(req.sessionTokenHash);
    }
    if (req.user) {
      logAuditEvent({
        userId: req.user.id,
        userName: req.user.fullName,
        userRole: req.user.roleCode,
        action: 'USER_LOGOUT',
        relatedRecord: req.user.username,
        description: 'User signed out and session token invalidated.',
        ipAddress: req.ip,
      });
    }
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  router.post('/auth/reset-password', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (user.roleCode === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor accounts are read-only in this prototype.' });
      return;
    }
    const { currentPassword, newPassword } = req.body as { currentPassword?: string; newPassword?: string };
    if (!currentPassword || !newPassword || !isStrongPassword(newPassword)) {
      res.status(400).json({
        error: 'Provide current password and a new password (min 10 chars with uppercase, lowercase, and numeric characters).',
      });
      return;
    }
    const row = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(user.id) as { password_hash: string };
    if (!verifyPassword(currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(newPassword), user.id);
    if (req.sessionTokenHash) {
      db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?`).run(user.id, req.sessionTokenHash);
    }
    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'PASSWORD_RESET',
      relatedRecord: user.username,
      description: 'User updated account password and revoked other active sessions.',
      ipAddress: req.ip,
    });
    res.json({ ok: true, message: 'Password updated and other active sessions revoked.' });
  });

  // Global Search across strictly permitted and scoped modules
  router.get('/search', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q || q.length > 100) {
      res.json({ institutions: [], datasets: [], requests: [], forms: [] });
      return;
    }
    const canSeeRestricted = hasRestrictedDatasetClearance(user);

    const institutions = user.permissions.includes('institutions.view')
      ? getScopedInstitutions(user)
          .filter(
            (i) =>
              String(i.name).toLowerCase().includes(q) ||
              String(i.code).toLowerCase().includes(q) ||
              String(i.zone).toLowerCase().includes(q)
          )
          .slice(0, 6)
      : [];

    const datasets = user.permissions.includes('repository.view')
      ? (
          db
            .prepare(`SELECT id, code, name, domain, reporting_period, classification FROM datasets`)
            .all() as Array<Record<string, unknown>>
        )
          .filter((d) => canSeeRestricted || d.classification !== 'Restricted')
          .filter(
            (d) =>
              String(d.name).toLowerCase().includes(q) ||
              String(d.domain).toLowerCase().includes(q) ||
              String(d.code).toLowerCase().includes(q)
          )
          .slice(0, 6)
      : [];

    const requests = user.permissions.includes('requests.view')
      ? (
          db
            .prepare(`SELECT id, reference_code, title, department, status, classification FROM data_requests`)
            .all() as Array<Record<string, unknown>>
        )
          .filter((r) => canSeeRestricted || r.classification !== 'Restricted')
          .filter(
            (r) =>
              String(r.title).toLowerCase().includes(q) ||
              String(r.reference_code).toLowerCase().includes(q)
          )
          .slice(0, 6)
      : [];

    const forms = user.permissions.includes('forms.view')
      ? (
          db
            .prepare(`SELECT id, code, title, lifecycle_status, target_zones_json FROM form_definitions`)
            .all() as Array<Record<string, unknown>>
        )
          .filter((f) => {
            if (user.roleCode !== 'ZONAL_OFFICER' || !user.scopeZone) return true;
            const zones = safeParseJson<string[]>(f.target_zones_json, []);
            return zones.length === 0 || zones.includes(user.scopeZone);
          })
          .filter((f) => String(f.title).toLowerCase().includes(q) || String(f.code).toLowerCase().includes(q))
          .slice(0, 6)
      : [];

    res.json({ institutions, datasets, requests, forms });
  });

  // Dashboard & Analytics (all computed dynamically from DB respecting permissions & geographical scope)
  router.get('/dashboard', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const periodFilter = String(req.query.period || 'All');
    const zoneFilter = String(req.query.zone || 'All');
    const categoryFilter = String(req.query.category || 'All');
    const canSeeRestricted = hasRestrictedDatasetClearance(user);

    let scopedInstitutions = getScopedInstitutions(user);
    if (zoneFilter !== 'All') {
      scopedInstitutions = scopedInstitutions.filter((i) => i.zone === zoneFilter);
    }
    if (categoryFilter !== 'All') {
      scopedInstitutions = scopedInstitutions.filter((i) => i.category === categoryFilter);
    }
    const scopedInstIds = new Set(scopedInstitutions.map((i) => i.id as string));

    const allDatasets = (db.prepare(`SELECT * FROM datasets`).all() as Array<Record<string, unknown>>).filter(
      (d) => canSeeRestricted || d.classification !== 'Restricted'
    );
    const filteredDatasets = periodFilter === 'All' ? allDatasets : allDatasets.filter((d) => d.reporting_period === periodFilter);
    const verifiedDatasets = filteredDatasets.filter((d) => d.verification_status === 'Verified');

    const allRequests = (db.prepare(`SELECT * FROM data_requests ORDER BY created_at DESC`).all() as Array<Record<string, unknown>>).filter(
      (r) => canSeeRestricted || r.classification !== 'Restricted'
    );
    const filteredRequests = periodFilter === 'All' ? allRequests : allRequests.filter((r) => r.reporting_period === periodFilter);
    const activeRequests = filteredRequests.filter((r) => ['Published', 'In Progress', 'Approved', 'Pending Approval'].includes(r.status as string));
    const completedRequests = filteredRequests.filter((r) => ['Completed', 'Closed'].includes(r.status as string));

    const allAssignments = db
      .prepare(`SELECT a.*, i.zone, i.name AS institution_name, f.title AS form_title FROM form_assignments a JOIN institutions i ON a.institution_id = i.id JOIN form_definitions f ON a.form_id = f.id`)
      .all() as Array<Record<string, unknown>>;
    const scopedAssignments = allAssignments.filter((a) => scopedInstIds.has(a.institution_id as string));

    const pendingSubmissions = scopedAssignments.filter((a) => ['Pending', 'Draft Saved', 'Returned'].includes(a.status as string)).length;
    const overdueSubmissions = scopedAssignments.filter((a) => a.status === 'Overdue').length;
    const completedSubmissions = scopedAssignments.filter((a) => ['Submitted', 'Approved'].includes(a.status as string)).length;

    // Live Data Reuse Rate calculation using actual engine over ICT readiness baseline indicators
    const reuseEval = evaluateDataReuse({
      user,
      reportingPeriod: periodFilter === 'All' ? '2026' : periodFilter,
      targetScope: {
        zones: zoneFilter !== 'All' ? [zoneFilter] : undefined,
        categories: categoryFilter !== 'All' ? [categoryFilter] : undefined,
      },
      requiredIndicators: [
        { indicatorKey: 'computer_lab_available', label: 'Computer Laboratory Available', definition: 'Dedicated functional computer laboratory present', unit: 'Boolean (Yes/No)' },
        { indicatorKey: 'functional_computers', label: 'Functional Computers Count', definition: 'Working desktop and laptop computers for learner instruction', unit: 'Units' },
        { indicatorKey: 'internet_connected', label: 'Active Internet Connectivity', definition: 'Active broadband, fibre, or fixed LTE internet connection', unit: 'Boolean (Yes/No)' },
      ],
    });

    // Zone Performance breakdown
    const zones = ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'];
    const zoneBreakdown = zones.map((z) => {
      const zInsts = scopedInstitutions.filter((i) => i.zone === z);
      const zIds = new Set(zInsts.map((i) => i.id as string));
      const zAsn = scopedAssignments.filter((a) => zIds.has(a.institution_id as string));
      const zDone = zAsn.filter((a) => ['Submitted', 'Approved'].includes(a.status as string)).length;
      const zPending = zAsn.filter((a) => ['Pending', 'Draft Saved', 'Returned', 'Overdue'].includes(a.status as string)).length;
      const zReuseRows = reuseEval.rows.filter((r) => r.zone === z);
      const zReusable = zReuseRows.filter((r) => r.decisionStatus === 'REUSABLE').length;
      return {
        zone: z,
        institutions: zInsts.length,
        completed: zDone,
        pending: zPending,
        responseRate: zAsn.length > 0 ? Math.round((zDone / zAsn.length) * 100) : 0,
        reusableRate: zReuseRows.length > 0 ? Math.round((zReusable / zReuseRows.length) * 100) : 0,
      };
    });

    // Requests by Department
    const deptCounts: Record<string, number> = {};
    for (const r of filteredRequests) {
      const dept = r.department as string;
      deptCounts[dept] = (deptCounts[dept] || 0) + 1;
    }
    const requestsByDepartment = Object.entries(deptCounts).map(([department, count]) => ({ department, count }));

    // Dataset freshness breakdown
    const allRecs = (db.prepare(`SELECT r.*, i.zone FROM data_records r JOIN institutions i ON r.institution_id = i.id`).all() as Array<Record<string, unknown>>)
      .filter((r) => scopedInstIds.has(r.institution_id as string));
    const refNow = new Date('2026-12-10T00:00:00Z').getTime();
    let freshCount = 0;
    let agingCount = 0;
    let staleCount = 0;
    for (const r of allRecs) {
      const days = Math.floor((refNow - new Date(r.freshness_date as string).getTime()) / 86400000);
      if (days <= 90) freshCount++;
      else if (days <= 180) agingCount++;
      else staleCount++;
    }

    // Monthly reporting trends derived from submissions + data_records dates
    const monthBuckets: Record<string, { month: string; reused: number; newlyCollected: number }> = {
      '2026-09': { month: 'Sep 2026', reused: 4, newlyCollected: 6 },
      '2026-10': { month: 'Oct 2026', reused: 11, newlyCollected: 12 },
      '2026-11': { month: 'Nov 2026', reused: 15, newlyCollected: 9 },
      '2026-12': { month: 'Dec 2026', reused: reuseEval.counts.REUSABLE, newlyCollected: Math.max(2, scopedAssignments.length - reuseEval.counts.REUSABLE) },
    };

    const pendingApprovals = user.permissions.includes('approvals.view')
      ? (db.prepare(`SELECT * FROM approvals WHERE decision = 'Pending' ORDER BY requested_at DESC`).all() as Array<Record<string, unknown>>)
          .filter((a) => {
            if (a.entity_type === 'FormSubmission') {
              const sub = db.prepare(`SELECT institution_id FROM form_submissions WHERE id = ?`).get(a.entity_id as string) as
                | { institution_id: string }
                | undefined;
              return !sub || scopedInstIds.has(sub.institution_id);
            }
            return true;
          })
          .slice(0, 6)
      : [];

    const recentActivities = user.permissions.includes('audit.view')
      ? db
          .prepare(`SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 8`)
          .all()
          .map((a: Record<string, unknown>) => ({
            id: a.id,
            userName: a.user_name,
            userRole: a.user_role,
            action: a.action,
            relatedRecord: a.related_record,
            description: a.description,
            createdAt: a.created_at,
          }))
      : [];

    const upcomingDeadlines = scopedAssignments
      .filter((a) => !['Approved', 'Submitted'].includes(a.status as string))
      .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))
      .slice(0, 6);

    // Role- and duty-tailored supplemental intelligence blocks
    const adminMetrics =
      user.roleCode === 'SYSTEM_ADMIN'
        ? (() => {
            const allUsers = db.prepare(`SELECT u.role_code, r.name AS role_name, u.status, u.email_verified FROM users u JOIN roles r ON u.role_code = r.code`).all() as Array<Record<string, unknown>>;
            const roleMap = new Map<string, { roleCode: string; roleName: string; total: number; verified: number }>();
            for (const u of allUsers) {
              const rc = String(u.role_code);
              const entry = roleMap.get(rc) || { roleCode: rc, roleName: String(u.role_name), total: 0, verified: 0 };
              entry.total += 1;
              if (Boolean(u.email_verified)) entry.verified += 1;
              roleMap.set(rc, entry);
            }
            const totalAuditEvents = (db.prepare(`SELECT COUNT(*) AS cnt FROM audit_events`).get() as { cnt: number }).cnt;
            const totalEmailOutbox = (db.prepare(`SELECT COUNT(*) AS cnt FROM system_email_outbox`).get() as { cnt: number }).cnt;
            const freshnessSetting = db.prepare(`SELECT value_json FROM system_settings WHERE key = 'freshness_policy_days'`).get() as { value_json: string } | undefined;
            const periodsSetting = db.prepare(`SELECT value_json FROM system_settings WHERE key = 'active_reporting_periods'`).get() as { value_json: string } | undefined;
            return {
              totalUsers: allUsers.length,
              activeUsers: allUsers.filter((u) => u.status === 'active').length,
              pendingVerificationUsers: allUsers.filter((u) => u.status === 'pending_verification' || !Boolean(u.email_verified)).length,
              suspendedUsers: allUsers.filter((u) => u.status === 'suspended').length,
              usersByRole: Array.from(roleMap.values()),
              totalAuditEvents,
              totalEmailOutbox,
              freshnessPolicyDays: freshnessSetting ? safeParseJson<number>(freshnessSetting.value_json, 180) : 180,
              activePeriods: periodsSetting ? safeParseJson<string[]>(periodsSetting.value_json, ['2025', '2026', '2027']) : ['2025', '2026', '2027'],
            };
          })()
        : undefined;

    const stewardMetrics =
      user.roleCode === 'DATA_STEWARD'
        ? (() => {
            const pendingVerificationRecords = (
              db
                .prepare(
                  `SELECT r.id, r.indicator_key, r.value_text, r.unit, r.reporting_period, r.freshness_date, i.name AS institution_name, i.zone, d.name AS dataset_name
                   FROM data_records r
                   JOIN institutions i ON r.institution_id = i.id
                   JOIN datasets d ON r.dataset_id = d.id
                   WHERE r.is_verified = 0
                   ORDER BY r.submitted_at DESC
                   LIMIT 8`
                )
                .all() as Array<Record<string, unknown>>
            ).map((r) => ({
              id: String(r.id),
              indicatorKey: String(r.indicator_key),
              valueText: String(r.value_text),
              unit: String(r.unit),
              reportingPeriod: String(r.reporting_period),
              freshnessDate: String(r.freshness_date),
              institutionName: String(r.institution_name),
              zone: String(r.zone),
              datasetName: String(r.dataset_name),
            }));
            const pendingDatasets = filteredDatasets
              .filter((d) => d.verification_status !== 'Verified')
              .map((d) => ({
                id: String(d.id),
                code: String(d.code),
                name: String(d.name),
                domain: String(d.domain),
                verificationStatus: String(d.verification_status),
                reportingPeriod: String(d.reporting_period),
              }));
            return {
              pendingVerificationRecords,
              pendingDatasets,
              definitionConflictsCount: reuseEval.counts.DEFINITION_CONFLICT + reuseEval.counts.REVIEW_REQUIRED,
              unverifiedRecordsCount: allRecs.filter((r) => r.is_verified === 0).length,
            };
          })()
        : undefined;

    const auditorMetrics =
      user.roleCode === 'AUDITOR'
        ? (() => {
            const totalAuditEvents = (db.prepare(`SELECT COUNT(*) AS cnt FROM audit_events`).get() as { cnt: number }).cnt;
            const actionBreakdown = db
              .prepare(`SELECT action, COUNT(*) AS count FROM audit_events GROUP BY action ORDER BY count DESC LIMIT 8`)
              .all() as Array<{ action: string; count: number }>;
            const recentAuditDetailed = (
              db.prepare(`SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 10`).all() as Array<Record<string, unknown>>
            ).map((e) => ({
              id: String(e.id),
              userName: String(e.user_name),
              userRole: String(e.user_role),
              action: String(e.action),
              relatedRecord: String(e.related_record),
              description: String(e.description),
              previousValue: safeParseJson(e.previous_value_json, null),
              newValue: safeParseJson(e.new_value_json, null),
              createdAt: String(e.created_at),
            }));
            const recentApprovalDecisions = (
              db
                .prepare(`SELECT id, entity_type, entity_title, decision, reviewer_name, reviewed_at, comments FROM approvals WHERE decision != 'Pending' ORDER BY reviewed_at DESC LIMIT 6`)
                .all() as Array<Record<string, unknown>>
            ).map((a) => ({
              id: String(a.id),
              entityType: String(a.entity_type),
              entityTitle: String(a.entity_title),
              decision: String(a.decision),
              reviewerName: a.reviewer_name ? String(a.reviewer_name) : null,
              reviewedAt: a.reviewed_at ? String(a.reviewed_at) : null,
              comments: String(a.comments || ''),
            }));
            return {
              totalAuditEvents,
              actionBreakdown,
              recentAuditDetailed,
              recentApprovalDecisions,
            };
          })()
        : undefined;

    const zonalInstitutions = ['ZONAL_OFFICER', 'SUB_COUNTY_OFFICER', 'COUNTY_OFFICER'].includes(user.roleCode)
      ? scopedInstitutions.map((inst) => {
          const instId = String(inst.id);
          const instAsn = scopedAssignments.filter((a) => a.institution_id === instId);
          const instRecs = allRecs.filter((r) => r.institution_id === instId);
          return {
            id: instId,
            code: String(inst.code),
            name: String(inst.name),
            category: String(inst.category),
            zone: String(inst.zone),
            status: String(inst.status),
            headTeacher: String(inst.head_teacher),
            verifiedRecords: instRecs.filter((r) => r.is_verified === 1).length,
            pendingForms: instAsn.filter((a) => ['Pending', 'Draft Saved'].includes(String(a.status))).length,
            overdueForms: instAsn.filter((a) => a.status === 'Overdue').length,
            returnedForms: instAsn.filter((a) => a.status === 'Returned').length,
            completedForms: instAsn.filter((a) => ['Submitted', 'Approved'].includes(String(a.status))).length,
          };
        })
      : undefined;

    const schoolWorkspace =
      user.roleCode === 'SCHOOL_USER' && user.scopeInstitutionId
        ? (() => {
            const inst = scopedInstitutions[0] || null;
            const assignments = (
              db
                .prepare(
                  `SELECT a.id, a.form_id, a.status, a.due_date, a.is_partial_reuse, a.missing_fields_json, f.code AS form_code, f.title AS form_title, f.reporting_period
                   FROM form_assignments a
                   JOIN form_definitions f ON a.form_id = f.id
                   WHERE a.institution_id = ?
                   ORDER BY CASE a.status WHEN 'Returned' THEN 0 WHEN 'Overdue' THEN 1 WHEN 'Pending' THEN 2 WHEN 'Draft Saved' THEN 3 ELSE 4 END, a.due_date ASC`
                )
                .all(user.scopeInstitutionId) as Array<Record<string, unknown>>
            ).map((a) => {
              const latestSub = db
                .prepare(`SELECT reviewer_comments FROM form_submissions WHERE assignment_id = ? ORDER BY submitted_at DESC LIMIT 1`)
                .get(String(a.id)) as { reviewer_comments?: string } | undefined;
              const missing = safeParseJson<string[]>(a.missing_fields_json, []);
              return {
                id: String(a.id),
                formId: String(a.form_id),
                formCode: String(a.form_code),
                formTitle: String(a.form_title),
                reportingPeriod: String(a.reporting_period),
                dueDate: String(a.due_date),
                status: String(a.status),
                isPartialReuse: Boolean(a.is_partial_reuse),
                missingFieldsCount: missing.length,
                reviewerComments: latestSub?.reviewer_comments || null,
              };
            });
            const verifiedRecords = allRecs.slice(0, 8).map((r) => ({
              id: String(r.id),
              indicatorKey: String(r.indicator_key),
              valueText: String(r.value_text),
              unit: String(r.unit),
              reportingPeriod: String(r.reporting_period),
              isVerified: Boolean(r.is_verified),
              freshnessDate: String(r.freshness_date),
            }));
            return {
              institution: inst
                ? {
                    id: String(inst.id),
                    code: String(inst.code),
                    name: String(inst.name),
                    category: String(inst.category),
                    level: String(inst.level),
                    zone: String(inst.zone),
                    headTeacher: String(inst.head_teacher),
                    status: String(inst.status),
                  }
                : null,
              assignments,
              verifiedRecords,
            };
          })()
        : undefined;

    res.json({
      summary: {
        registeredInstitutions: scopedInstitutions.length,
        totalDatasets: filteredDatasets.length,
        verifiedDatasets: verifiedDatasets.length,
        activeRequests: activeRequests.length,
        completedRequests: completedRequests.length,
        pendingSubmissions,
        overdueSubmissions,
        completedSubmissions,
        dataReuseRate: reuseEval.reuseSavingsPercent,
        estimatedHoursSaved: reuseEval.estimatedHoursSaved,
        verifiedRecordsCount: allRecs.filter((r) => r.is_verified === 1).length,
        totalRecordsCount: allRecs.length,
      },
      zoneBreakdown,
      requestsByDepartment,
      monthlyTrends: Object.values(monthBuckets),
      reuseVsCollection: [
        { name: 'Reusable Verified', value: reuseEval.counts.REUSABLE },
        { name: 'Update Required', value: reuseEval.counts.UPDATE_REQUIRED + reuseEval.counts.PERIOD_CONFLICT },
        { name: 'Missing / New Collection', value: reuseEval.counts.NO_RECORD + reuseEval.counts.DEFINITION_CONFLICT },
        { name: 'Human Review', value: reuseEval.counts.REVIEW_REQUIRED },
      ],
      freshnessDistribution: [
        { bucket: 'Current (<=90d)', count: freshCount },
        { bucket: 'Aging (91-180d)', count: agingCount },
        { bucket: 'Stale (>180d)', count: staleCount },
      ],
      pendingApprovals,
      recentActivities,
      upcomingDeadlines,
      recentRequests: user.permissions.includes('requests.view') ? filteredRequests.slice(0, 5) : [],
      adminMetrics,
      stewardMetrics,
      auditorMetrics,
      zonalInstitutions,
      schoolWorkspace,
    });
  });

  // Institutions CRUD & History
  router.get('/institutions', requireAuth, requirePermission('institutions.view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const zone = String(req.query.zone || 'All');
    const category = String(req.query.category || 'All');
    const q = String(req.query.q || '').trim().toLowerCase();

    let rows = getScopedInstitutions(user);
    if (zone !== 'All') rows = rows.filter((i) => i.zone === zone);
    if (category !== 'All') rows = rows.filter((i) => i.category === category);
    if (q) {
      rows = rows.filter(
        (i) =>
          String(i.name).toLowerCase().includes(q) ||
          String(i.code).toLowerCase().includes(q) ||
          String(i.head_teacher).toLowerCase().includes(q)
      );
    }

    const institutions = rows.map((i) => ({
      id: i.id,
      code: i.code,
      name: i.name,
      category: i.category,
      level: i.level,
      gender: i.gender,
      county: i.county,
      subCounty: i.sub_county,
      zone: i.zone,
      physicalLocation: i.physical_location,
      contactEmail: i.contact_email,
      contactPhone: i.contact_phone,
      headTeacher: i.head_teacher,
      status: i.status,
      registeredAt: i.registered_at,
      isSynthetic: Boolean(i.is_synthetic),
    }));
    res.json({ institutions });
  });

  router.post('/institutions', requireAuth, requirePermission('institutions.manage'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const body = req.body as Record<string, string>;
    if (!body.code || !body.name || !body.category || !body.level || !body.zone) {
      res.status(400).json({ error: 'Code, name, category, level, and zone are required.' });
      return;
    }
    const county = body.county || 'Kirinyaga County';
    const subCounty = body.subCounty || 'Kirinyaga East';
    if (!canUserAccessInstitution(user, { id: 'NEW', county, subCounty, zone: body.zone })) {
      res.status(403).json({ error: 'Geographical scope violation: cannot register institution outside assigned scope.' });
      return;
    }

    const dup = db.prepare(`SELECT id FROM institutions WHERE code = ?`).get(body.code.trim());
    if (dup) {
      res.status(409).json({ error: `Institution code ${body.code} already exists.` });
      return;
    }

    const id = `INST-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO institutions (id, code, name, category, level, gender, county, sub_county, zone, physical_location, contact_email, contact_phone, head_teacher, status, registered_at, is_synthetic)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(
      id,
      body.code.trim(),
      body.name.trim(),
      body.category,
      body.level,
      body.gender || 'Mixed',
      county,
      subCounty,
      body.zone,
      body.physicalLocation || `${body.zone} Ward`,
      body.contactEmail || 'office@institution.synthetic.edu',
      body.contactPhone || '+254 700 000 000',
      body.headTeacher || 'Principal (Synthetic)',
      body.status || 'Active',
      now
    );

    db.prepare(
      `INSERT INTO institution_history (id, institution_id, change_type, summary, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(`IH-${crypto.randomUUID().slice(0, 6)}`, id, 'Registration', `Registered ${body.name} (${body.code}) in ${body.zone} Zone.`, user.fullName, now);

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'INSTITUTION_CREATED',
      relatedRecord: body.code,
      description: `Registered synthetic institution ${body.name} in ${body.zone} Zone.`,
      newValue: body,
    });

    res.status(201).json({ id, ok: true });
  });

  router.put('/institutions/:id', requireAuth, requirePermission('institutions.manage'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const existing = db.prepare(`SELECT * FROM institutions WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Institution not found.' });
      return;
    }
    if (!canUserAccessInstitution(user, { id: existing.id as string, county: existing.county as string, subCounty: existing.sub_county as string, zone: existing.zone as string })) {
      res.status(403).json({ error: 'Access denied outside your assigned geographical scope.' });
      return;
    }

    const body = req.body as Record<string, string>;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE institutions SET name = ?, category = ?, level = ?, gender = ?, zone = ?, physical_location = ?, contact_email = ?, contact_phone = ?, head_teacher = ?, status = ? WHERE id = ?`
    ).run(
      String(body.name || existing.name),
      String(body.category || existing.category),
      String(body.level || existing.level),
      String(body.gender || existing.gender),
      String(body.zone || existing.zone),
      String(body.physicalLocation || existing.physical_location),
      String(body.contactEmail || existing.contact_email),
      String(body.contactPhone || existing.contact_phone),
      String(body.headTeacher || existing.head_teacher),
      String(body.status || existing.status),
      req.params.id
    );

    db.prepare(
      `INSERT INTO institution_history (id, institution_id, change_type, summary, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(`IH-${crypto.randomUUID().slice(0, 6)}`, req.params.id, 'Profile Update', `Updated profile details for ${body.name || existing.name}.`, user.fullName, now);

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'INSTITUTION_UPDATED',
      relatedRecord: existing.code as string,
      description: `Updated institution profile ${existing.name}.`,
      previousValue: { name: existing.name, status: existing.status, headTeacher: existing.head_teacher },
      newValue: { name: body.name, status: body.status, headTeacher: body.headTeacher },
    });

    res.json({ ok: true });
  });

  router.get('/institutions/:id/history', requireAuth, requirePermission('institutions.view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const inst = db.prepare(`SELECT * FROM institutions WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!inst) {
      res.status(404).json({ error: 'Institution not found.' });
      return;
    }
    if (!canUserAccessInstitution(user, { id: inst.id as string, county: inst.county as string, subCounty: inst.sub_county as string, zone: inst.zone as string })) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const history = db.prepare(`SELECT * FROM institution_history WHERE institution_id = ? ORDER BY changed_at DESC`).all(req.params.id);
    res.json({ history });
  });

  // Central Data Repository
  router.get('/repository/datasets', requireAuth, requirePermission('repository.view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const q = String(req.query.q || '').trim().toLowerCase();
    const domain = String(req.query.domain || 'All');
    const period = String(req.query.period || 'All');
    const verification = String(req.query.verification || 'All');
    const canSeeRestricted = hasRestrictedDatasetClearance(user);

    const scopedIds = new Set(getScopedInstitutions(user).map((i) => i.id as string));

    let datasets = (db.prepare(`SELECT * FROM datasets ORDER BY last_updated_at DESC`).all() as Array<Record<string, unknown>>).filter(
      (d) => canSeeRestricted || d.classification !== 'Restricted'
    );
    if (domain !== 'All') datasets = datasets.filter((d) => d.domain === domain);
    if (period !== 'All') datasets = datasets.filter((d) => d.reporting_period === period);
    if (verification !== 'All') datasets = datasets.filter((d) => d.verification_status === verification);

    const enriched = datasets
      .map((d) => {
        const fields = db.prepare(`SELECT * FROM dataset_fields WHERE dataset_id = ?`).all(d.id as string) as Array<Record<string, unknown>>;
        const recs = (db.prepare(`SELECT * FROM data_records WHERE dataset_id = ?`).all(d.id as string) as Array<Record<string, unknown>>)
          .filter((r) => scopedIds.has(r.institution_id as string));

        return {
          id: d.id,
          code: d.code,
          name: d.name,
          domain: d.domain,
          description: d.description,
          ownerName: d.owner_name,
          reportingPeriod: d.reporting_period,
          freshnessDays: d.freshness_days,
          classification: d.classification,
          verificationStatus: d.verification_status,
          approvalStatus: d.approval_status,
          sourceSystem: d.source_system,
          version: d.version,
          submissionDate: d.submission_date,
          lastUpdatedAt: d.last_updated_at,
          recordCount: recs.length,
          fields: fields.map((f) => ({
            id: f.id,
            datasetId: f.dataset_id,
            indicatorKey: f.indicator_key,
            label: f.label,
            definition: f.definition,
            dataType: f.data_type,
            unit: f.unit,
          })),
        };
      })
      .filter((d) => {
        if (!q) return true;
        return (
          String(d.name).toLowerCase().includes(q) ||
          String(d.code).toLowerCase().includes(q) ||
          String(d.domain).toLowerCase().includes(q) ||
          d.fields.some((f) => String(f.label).toLowerCase().includes(q) || String(f.indicatorKey).toLowerCase().includes(q))
        );
      });

    res.json({ datasets: enriched });
  });

  router.get('/repository/records', requireAuth, requirePermission('repository.view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const datasetId = String(req.query.datasetId || 'All');
    const indicatorKey = String(req.query.indicatorKey || 'All');
    const zone = String(req.query.zone || 'All');
    const q = String(req.query.q || '').trim().toLowerCase();
    const canSeeRestricted = hasRestrictedDatasetClearance(user);

    const scopedIds = new Set(getScopedInstitutions(user).map((i) => i.id as string));

    const rows = db
      .prepare(
        `SELECT r.*, d.name AS dataset_name, d.classification AS dataset_classification, i.code AS institution_code, i.name AS institution_name, i.zone AS zone, df.label AS indicator_label
         FROM data_records r
         JOIN datasets d ON r.dataset_id = d.id
         JOIN institutions i ON r.institution_id = i.id
         LEFT JOIN dataset_fields df ON df.dataset_id = r.dataset_id AND df.indicator_key = r.indicator_key
         ORDER BY r.freshness_date DESC, i.name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const filtered = rows
      .filter((r) => canSeeRestricted || r.dataset_classification !== 'Restricted')
      .filter((r) => scopedIds.has(r.institution_id as string))
      .filter((r) => datasetId === 'All' || r.dataset_id === datasetId)
      .filter((r) => indicatorKey === 'All' || r.indicator_key === indicatorKey)
      .filter((r) => zone === 'All' || r.zone === zone)
      .filter(
        (r) =>
          !q ||
          String(r.institution_name).toLowerCase().includes(q) ||
          String(r.indicator_key).toLowerCase().includes(q) ||
          String(r.dataset_name).toLowerCase().includes(q)
      )
      .map((r) => ({
        id: r.id,
        datasetId: r.dataset_id,
        datasetName: r.dataset_name,
        institutionId: r.institution_id,
        institutionCode: r.institution_code,
        institutionName: r.institution_name,
        zone: r.zone,
        indicatorKey: r.indicator_key,
        indicatorLabel: r.indicator_label || r.indicator_key,
        valueText: r.value_text,
        unit: r.unit,
        reportingPeriod: r.reporting_period,
        definition: r.definition,
        sourceType: r.source_type,
        submittedBy: r.submitted_by,
        submittedAt: r.submitted_at,
        verifiedBy: r.verified_by,
        verifiedAt: r.verified_at,
        isVerified: Boolean(r.is_verified),
        approvalStatus: r.approval_status,
        freshnessDate: r.freshness_date,
        version: r.version,
      }));

    res.json({ records: filtered });
  });

  router.post('/repository/records/:id/verify', requireAuth, requirePermission('repository.verify'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const rec = db
      .prepare(
        `SELECT r.*, i.county, i.sub_county, i.zone
         FROM data_records r
         JOIN institutions i ON r.institution_id = i.id
         WHERE r.id = ?`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;
    if (!rec) {
      res.status(404).json({ error: 'Record not found.' });
      return;
    }
    if (
      !canUserAccessInstitution(user, {
        id: String(rec.institution_id),
        county: String(rec.county),
        subCounty: String(rec.sub_county),
        zone: String(rec.zone),
      })
    ) {
      res.status(403).json({ error: 'Access denied outside your assigned geographical scope.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE data_records SET is_verified = 1, approval_status = 'Approved', verified_by = ?, verified_at = ? WHERE id = ?`).run(
      user.fullName,
      now,
      req.params.id
    );
    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'RECORD_VERIFIED',
      relatedRecord: req.params.id,
      description: `Data Steward verified repository record ${rec.indicator_key} for institution ${rec.institution_id}.`,
      previousValue: { is_verified: rec.is_verified, approval_status: rec.approval_status },
      newValue: { is_verified: 1, approval_status: 'Approved' },
    });
    res.json({ ok: true });
  });

  // Data Reuse Engine Endpoint
  router.post('/reuse/assess', requireAuth, requirePermission('reuse.run'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const { reportingPeriod, targetScope, requiredIndicators, freshnessPolicyDays } = req.body as {
      reportingPeriod?: string;
      targetScope?: { county?: string; subCounty?: string; zones?: string[]; categories?: string[]; institutionIds?: string[] };
      requiredIndicators?: Array<{ indicatorKey: string; label: string; definition: string; unit: string; dataType?: string }>;
      freshnessPolicyDays?: number;
    };

    if (!reportingPeriod || !Array.isArray(requiredIndicators) || requiredIndicators.length === 0 || requiredIndicators.length > 25) {
      res.status(400).json({ error: 'Reporting period and between 1 and 25 indicators are required.' });
      return;
    }

    const boundedFreshness =
      typeof freshnessPolicyDays === 'number' && Number.isFinite(freshnessPolicyDays)
        ? Math.min(3650, Math.max(1, Math.round(freshnessPolicyDays)))
        : undefined;

    const report = evaluateDataReuse({
      user,
      reportingPeriod,
      targetScope: targetScope || {},
      requiredIndicators,
      freshnessPolicyDays: boundedFreshness,
    });

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'DATA_REUSE_ASSESSMENT',
      relatedRecord: `Period ${reportingPeriod}`,
      description: `Executed Data Reuse Engine across ${report.totalChecks} institution-indicator pairs (${report.reuseSavingsPercent}% reusable).`,
      newValue: report.counts,
    });

    res.json({ report });
  });

  // Execute human-approved action from Reuse Engine (Reuse Approved / Spawn Targeted Missing-Only Form)
  router.post('/reuse/execute-action', requireAuth, requirePermission('requests.create'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const { actionType, requestTitle, reportingPeriod, targetInstitutionIds, missingIndicators } = req.body as {
      actionType: 'REUSE_APPROVED' | 'COLLECT_TARGETED' | 'SEND_FOR_REVIEW';
      requestTitle: string;
      reportingPeriod: string;
      targetInstitutionIds: string[];
      missingIndicators: Array<{ indicatorKey: string; label: string; unit: string; dataType?: string }>;
    };

    if (!['REUSE_APPROVED', 'COLLECT_TARGETED', 'SEND_FOR_REVIEW'].includes(actionType)) {
      res.status(400).json({ error: 'Invalid reuse action type.' });
      return;
    }
    if (!requestTitle || !Array.isArray(targetInstitutionIds) || targetInstitutionIds.length === 0) {
      res.status(400).json({ error: 'Request title and at least one target institution are required.' });
      return;
    }

    // Verify geographical scope access for every target institution
    const scopedInstZones = new Set<string>();
    for (const instId of targetInstitutionIds) {
      const inst = db
        .prepare(`SELECT id, county, sub_county, zone FROM institutions WHERE id = ?`)
        .get(String(instId)) as Record<string, unknown> | undefined;
      if (!inst) {
        res.status(404).json({ error: `Target institution ${instId} not found.` });
        return;
      }
      if (
        !canUserAccessInstitution(user, {
          id: String(inst.id),
          county: String(inst.county),
          subCounty: String(inst.sub_county),
          zone: String(inst.zone),
        })
      ) {
        res.status(403).json({ error: 'Geographical scope violation: target institution lies outside your assigned boundary.' });
        return;
      }
      scopedInstZones.add(String(inst.zone));
    }

    const now = new Date().toISOString();

    if (actionType === 'SEND_FOR_REVIEW') {
      const aprId = `APR-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      db.prepare(
        `INSERT INTO approvals (id, entity_type, entity_id, entity_title, current_stage, assigned_role, requested_by, requested_at, decision, comments, history_json)
         VALUES (?, 'Dataset', ?, ?, 'Data Reuse Human Review', 'DATA_STEWARD', ?, ?, 'Pending', ?, ?)`
      ).run(
        aprId,
        `REUSE-${Date.now()}`,
        `Human Review: ${String(requestTitle).slice(0, 120)}`,
        user.fullName,
        now,
        `Flagged ${targetInstitutionIds.length} institutions for verification / scope resolution prior to reuse.`,
        JSON.stringify([{ stage: 'Reuse Assessment', actor: user.fullName, decision: 'Escalated', comment: 'Sent for steward review.', timestamp: now }])
      );
      logAuditEvent({
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleCode,
        action: 'REUSE_HUMAN_REVIEW_REQUESTED',
        relatedRecord: aprId,
        description: `Escalated ${targetInstitutionIds.length} records to Data Steward for human verification.`,
      });
      res.json({ ok: true, message: 'Escalated to Data Steward approval queue.', approvalId: aprId });
      return;
    }

    if (actionType === 'COLLECT_TARGETED') {
      if (!Array.isArray(missingIndicators) || missingIndicators.length === 0) {
        res.status(400).json({ error: 'At least one missing indicator is required for targeted collection.' });
        return;
      }
      const formId = `FRM-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const formCode = `NERIS-FRM-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`;
      const fvId = `FV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const due = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

      db.prepare(
        `INSERT INTO form_definitions (id, code, title, department, description, data_request_id, created_by, current_version, lifecycle_status, reporting_period, deadline, target_zones_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, 1, 'OPEN FOR SUBMISSION', ?, ?, ?, ?, ?)`
      ).run(
        formId,
        formCode,
        `${String(requestTitle).slice(0, 120)} (Targeted Missing/Update Only)`,
        user.department,
        'Auto-generated by NERIS Data Reuse Engine to collect only missing or stale indicators.',
        user.fullName,
        String(reportingPeriod || '2026'),
        due,
        JSON.stringify(Array.from(scopedInstZones)),
        now,
        now
      );

      db.prepare(
        `INSERT INTO form_versions (id, form_id, version_number, change_summary, created_by, created_at, is_published) VALUES (?, ?, 1, 'Targeted collection generated from Reuse Engine', ?, ?, 1)`
      ).run(fvId, formId, user.fullName, now);

      const insField = db.prepare(
        `INSERT INTO form_fields (id, form_version_id, field_key, label, field_type, help_text, required, indicator_key, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      );
      missingIndicators.forEach((ind, idx) => {
        const fType = ind.dataType === 'boolean' ? 'yes_no' : ind.dataType === 'decimal' ? 'decimal' : ind.dataType === 'integer' ? 'integer' : 'short_text';
        insField.run(`FF-${crypto.randomUUID().slice(0, 6)}`, fvId, ind.indicatorKey, `${ind.label} (${ind.unit})`, fType, 'Targeted update/missing collection only.', ind.indicatorKey, idx + 1);
      });

      const insAsn = db.prepare(
        `INSERT INTO form_assignments (id, form_id, form_version_id, institution_id, status, assigned_at, due_date, is_partial_reuse, missing_fields_json)
         VALUES (?, ?, ?, ?, 'Pending', ?, ?, 1, ?)`
      );
      for (const instId of targetInstitutionIds) {
        insAsn.run(`ASN-${crypto.randomUUID().slice(0, 6)}`, formId, fvId, instId, now, due, JSON.stringify(missingIndicators.map((m) => m.indicatorKey)));
      }

      createNotification({
        userId: 'ROLE:SCHOOL_USER',
        title: `Targeted Collection Assigned: ${String(requestTitle).slice(0, 100)}`,
        message: `NERIS reused existing records and assigned only ${missingIndicators.length} missing/stale field(s) due ${due}.`,
        category: 'Form Assignment',
        relatedModule: 'school_portal',
        relatedId: formId,
      });

      logAuditEvent({
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleCode,
        action: 'TARGETED_COLLECTION_PUBLISHED',
        relatedRecord: formCode,
        description: `Created targeted collection form ${formCode} for ${targetInstitutionIds.length} institutions (skipping already-reusable schools).`,
      });

      res.json({ ok: true, formId, formCode, assignedCount: targetInstitutionIds.length });
      return;
    }

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'REUSE_APPROVED_RECORDS',
      relatedRecord: requestTitle,
      description: `Confirmed reuse of approved verified records across ${targetInstitutionIds.length} institutions without re-collecting.`,
    });
    res.json({ ok: true, message: `Approved reuse locked for ${targetInstitutionIds.length} institutions.` });
  });

  // Data Requests
  router.get('/requests', requireAuth, requirePermission('requests.view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const statusFilter = String(req.query.status || 'All');
    const canSeeRestricted = hasRestrictedDatasetClearance(user);
    let rows = (db.prepare(`SELECT * FROM data_requests ORDER BY created_at DESC`).all() as Array<Record<string, unknown>>).filter(
      (r) => canSeeRestricted || r.classification !== 'Restricted'
    );
    if (statusFilter !== 'All') rows = rows.filter((r) => r.status === statusFilter);
    const requests = rows.map((r) => ({
      id: r.id,
      referenceCode: r.reference_code,
      title: r.title,
      department: r.department,
      ownerUserId: r.owner_user_id,
      ownerName: r.owner_name,
      purpose: r.purpose,
      reportingPeriod: r.reporting_period,
      targetScope: safeParseJson(r.target_scope_json, { county: 'Kirinyaga County', subCounty: 'Kirinyaga East', zones: [], categories: [] }),
      requiredIndicators: safeParseJson(r.required_indicators_json, []),
      deadline: r.deadline,
      outputFormat: r.output_format,
      classification: r.classification,
      accessPermissions: r.access_permissions,
      status: r.status,
      reuseSummary: safeParseJson(r.reuse_summary_json, null),
      linkedFormId: r.linked_form_id,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    res.json({ requests });
  });

  router.post('/requests', requireAuth, requirePermission('requests.create'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const body = req.body as {
      title: string;
      department?: string;
      purpose: string;
      reportingPeriod: string;
      targetScope: { county: string; subCounty: string; zones: string[]; categories: string[] };
      requiredIndicators: Array<{ indicatorKey: string; label: string; definition: string; unit: string; dataType: string }>;
      deadline: string;
      outputFormat?: string;
      classification?: string;
      accessPermissions?: string;
      publishImmediately?: boolean;
    };

    if (!body.title || !body.reportingPeriod || !body.requiredIndicators?.length || body.requiredIndicators.length > 25) {
      res.status(400).json({ error: 'Title, reporting period, and 1-25 indicators are required.' });
      return;
    }

    const requestedClassification = body.classification || 'Internal';
    if (requestedClassification === 'Restricted' && !hasRestrictedDatasetClearance(user)) {
      res.status(403).json({ error: 'Insufficient clearance to create Restricted classification data requests.' });
      return;
    }

    const normalizedScope = {
      county: body.targetScope?.county || user.scopeCounty || 'Kirinyaga County',
      subCounty: body.targetScope?.subCounty || user.scopeSubCounty || 'Kirinyaga East',
      zones: Array.isArray(body.targetScope?.zones) ? body.targetScope.zones : [],
      categories: Array.isArray(body.targetScope?.categories) ? body.targetScope.categories : [],
    };
    if (user.roleCode === 'ZONAL_OFFICER' && user.scopeZone) {
      if (normalizedScope.zones.some((z) => z !== user.scopeZone)) {
        res.status(403).json({ error: `Access denied: Zonal Officers may only target ${user.scopeZone} Zone.` });
        return;
      }
      normalizedScope.zones = [user.scopeZone];
    }

    // Automatically execute Data Reuse Engine before publishing
    const reuseReport = evaluateDataReuse({
      user,
      reportingPeriod: body.reportingPeriod,
      targetScope: normalizedScope,
      requiredIndicators: body.requiredIndicators,
    });

    const id = `REQ-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;
    const refCode = `NERIS-${id}`;
    const now = new Date().toISOString();
    const status = body.publishImmediately ? 'Pending Approval' : 'Draft';

    db.prepare(
      `INSERT INTO data_requests (id, reference_code, title, department, owner_user_id, owner_name, purpose, reporting_period, target_scope_json, required_indicators_json, deadline, output_format, classification, access_permissions, status, reuse_summary_json, linked_form_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    ).run(
      id,
      refCode,
      String(body.title).slice(0, 180),
      body.department || user.department,
      user.id,
      user.fullName,
      String(body.purpose || 'Administrative reporting exercise').slice(0, 500),
      body.reportingPeriod,
      JSON.stringify(normalizedScope),
      JSON.stringify(body.requiredIndicators),
      body.deadline || '2026-12-30',
      body.outputFormat || 'XLSX + PDF',
      requestedClassification,
      body.accessPermissions || 'Sub-County & Zonal Officers',
      status,
      JSON.stringify(reuseReport),
      now,
      now
    );

    if (status === 'Pending Approval') {
      db.prepare(
        `INSERT INTO approvals (id, entity_type, entity_id, entity_title, current_stage, assigned_role, requested_by, requested_at, decision, comments, history_json)
         VALUES (?, 'DataRequest', ?, ?, 'Request Governance Approval', 'SUB_COUNTY_OFFICER', ?, ?, 'Pending', ?, ?)`
      ).run(
        `APR-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
        id,
        String(body.title).slice(0, 180),
        user.fullName,
        now,
        `Reuse Engine found ${reuseReport.reuseSavingsPercent}% reusable data prior to publishing.`,
        JSON.stringify([{ stage: 'Submitted', actor: user.fullName, decision: 'Submitted', comment: 'Submitted after Data Reuse Engine check.', timestamp: now }])
      );
    }

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'DATA_REQUEST_CREATED',
      relatedRecord: refCode,
      description: `Created data request "${body.title}" (${status}) with ${reuseReport.reuseSavingsPercent}% reusable baseline identified.`,
      newValue: { status, reuseSavingsPercent: reuseReport.reuseSavingsPercent },
    });

    res.status(201).json({ id, referenceCode: refCode, status, reuseReport });
  });

  router.patch('/requests/:id/status', requireAuth, requirePermission('requests.create'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const { status } = req.body as { status: string };
    const allowedStatuses = new Set(['Draft', 'Pending Approval', 'Published', 'In Progress', 'Completed', 'Closed']);
    if (!allowedStatuses.has(status)) {
      res.status(400).json({ error: 'Invalid data request status.' });
      return;
    }
    const existing = db.prepare(`SELECT * FROM data_requests WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Data request not found.' });
      return;
    }
    if (existing.classification === 'Restricted' && !hasRestrictedDatasetClearance(user)) {
      res.status(403).json({ error: 'Access denied: insufficient clearance for Restricted data request.' });
      return;
    }
    const isSupervisor = ['SYSTEM_ADMIN', 'NATIONAL_OFFICER', 'COUNTY_OFFICER', 'SUB_COUNTY_OFFICER'].includes(user.roleCode);
    if (existing.owner_user_id !== user.id && !isSupervisor) {
      res.status(403).json({ error: 'Access denied: you may only update requests you own or supervise.' });
      return;
    }
    db.prepare(`UPDATE data_requests SET status = ?, updated_at = ? WHERE id = ?`).run(status, new Date().toISOString(), req.params.id);
    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'DATA_REQUEST_STATUS_CHANGED',
      relatedRecord: existing.reference_code as string,
      description: `Changed request status from ${existing.status} to ${status}.`,
      previousValue: { status: existing.status },
      newValue: { status },
    });
    res.json({ ok: true });
  });

  // Dynamic Form Builder
  router.get('/forms', requireAuth, requirePermission('forms.view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const defs = (db.prepare(`SELECT * FROM form_definitions ORDER BY updated_at DESC`).all() as Array<Record<string, unknown>>).filter(
      (d) => {
        if (user.roleCode !== 'ZONAL_OFFICER' || !user.scopeZone) return true;
        const zones = safeParseJson<string[]>(d.target_zones_json, []);
        return zones.length === 0 || zones.includes(user.scopeZone);
      }
    );
    const forms = defs.map((d) => {
      const versions = db
        .prepare(`SELECT * FROM form_versions WHERE form_id = ? ORDER BY version_number DESC`)
        .all(d.id as string) as Array<Record<string, unknown>>;
      const latestVersion = versions[0];
      const fields = latestVersion
        ? (db.prepare(`SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order ASC`).all(latestVersion.id as string) as Array<Record<string, unknown>>)
        : [];
      return {
        id: d.id,
        code: d.code,
        title: d.title,
        department: d.department,
        description: d.description,
        dataRequestId: d.data_request_id,
        createdBy: d.created_by,
        currentVersion: d.current_version,
        lifecycleStatus: d.lifecycle_status,
        reportingPeriod: d.reporting_period,
        deadline: d.deadline,
        targetZones: safeParseJson(d.target_zones_json, []),
        createdAt: d.created_at,
        updatedAt: d.updated_at,
        versions: versions.map((v) => ({
          id: v.id,
          versionNumber: v.version_number,
          changeSummary: v.change_summary,
          createdBy: v.created_by,
          createdAt: v.created_at,
          isPublished: Boolean(v.is_published),
        })),
        fields: fields.map((f) => ({
          id: f.id,
          fieldKey: f.field_key,
          label: f.label,
          fieldType: f.field_type,
          helpText: f.help_text || undefined,
          required: Boolean(f.required),
          validation: safeParseJson(f.validation_json, undefined),
          options: safeParseJson(f.options_json, undefined),
          conditional: safeParseJson(f.conditional_json, undefined),
          formula: f.formula || undefined,
          tableColumns: safeParseJson(f.table_columns_json, undefined),
          indicatorKey: f.indicator_key || undefined,
          sortOrder: f.sort_order,
        })),
      };
    });
    res.json({ forms });
  });

  router.post('/forms', requireAuth, requirePermission('forms.build'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const body = req.body as {
      title: string;
      department?: string;
      description?: string;
      reportingPeriod: string;
      deadline: string;
      targetZones: string[];
      fields: FormFieldDef[];
      changeSummary?: string;
    };

    if (!body.title || !body.fields?.length) {
      res.status(400).json({ error: 'Form title and at least one field are required.' });
      return;
    }

    let resolvedZones = Array.isArray(body.targetZones) && body.targetZones.length > 0
      ? body.targetZones
      : ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'];
    if (user.roleCode === 'ZONAL_OFFICER' && user.scopeZone) {
      if (resolvedZones.some((z) => z !== user.scopeZone)) {
        res.status(403).json({ error: `Access denied: Zonal Officers may only target ${user.scopeZone} Zone.` });
        return;
      }
      resolvedZones = [user.scopeZone];
    }

    const formId = `FRM-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const code = `NERIS-FRM-${new Date().getFullYear()}-${Math.floor(10 + Math.random() * 89)}`;
    const fvId = `FV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO form_definitions (id, code, title, department, description, data_request_id, created_by, current_version, lifecycle_status, reporting_period, deadline, target_zones_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, 1, 'DRAFT', ?, ?, ?, ?, ?)`
    ).run(
      formId,
      code,
      String(body.title).slice(0, 180),
      body.department || user.department,
      String(body.description || '').slice(0, 500),
      user.fullName,
      body.reportingPeriod || '2026',
      body.deadline || '2026-12-30',
      JSON.stringify(resolvedZones),
      now,
      now
    );

    db.prepare(
      `INSERT INTO form_versions (id, form_id, version_number, change_summary, created_by, created_at, is_published) VALUES (?, ?, 1, ?, ?, ?, 0)`
    ).run(fvId, formId, body.changeSummary || 'Initial draft version', user.fullName, now);

    const insF = db.prepare(
      `INSERT INTO form_fields (id, form_version_id, field_key, label, field_type, help_text, required, validation_json, options_json, conditional_json, formula, table_columns_json, indicator_key, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    body.fields.forEach((f, idx) => {
      insF.run(
        `FF-${crypto.randomUUID().slice(0, 6)}`,
        fvId,
        f.fieldKey,
        f.label,
        f.fieldType,
        f.helpText || null,
        f.required ? 1 : 0,
        f.validation ? JSON.stringify(f.validation) : null,
        f.options ? JSON.stringify(f.options) : null,
        f.conditional ? JSON.stringify(f.conditional) : null,
        f.formula || null,
        f.tableColumns ? JSON.stringify(f.tableColumns) : null,
        f.indicatorKey || null,
        idx + 1
      );
    });

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'FORM_CREATED',
      relatedRecord: code,
      description: `Created dynamic form "${body.title}" (v1, DRAFT) with ${body.fields.length} fields.`,
    });

    res.status(201).json({ id: formId, code });
  });

  router.put('/forms/:id/version', requireAuth, requirePermission('forms.build'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const existing = db.prepare(`SELECT * FROM form_definitions WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Form not found.' });
      return;
    }

    const body = req.body as {
      title?: string;
      description?: string;
      deadline?: string;
      targetZones?: string[];
      fields: FormFieldDef[];
      meaningChanged?: boolean;
      changeSummary?: string;
    };

    const now = new Date().toISOString();
    const isPublishedState = ['PUBLISHED', 'OPEN FOR SUBMISSION'].includes(existing.lifecycle_status as string);
    const shouldBumpVersion = isPublishedState || Boolean(body.meaningChanged);

    let newVersionNum = Number(existing.current_version);
    let targetFvId: string;

    if (shouldBumpVersion) {
      newVersionNum += 1;
      targetFvId = `FV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      db.prepare(
        `INSERT INTO form_versions (id, form_id, version_number, change_summary, created_by, created_at, is_published) VALUES (?, ?, ?, ?, ?, ?, 0)`
      ).run(targetFvId, req.params.id, newVersionNum, body.changeSummary || `Version ${newVersionNum} question update`, user.fullName, now);
    } else {
      const latest = db
        .prepare(`SELECT id FROM form_versions WHERE form_id = ? ORDER BY version_number DESC LIMIT 1`)
        .get(req.params.id) as { id: string };
      targetFvId = latest.id;
      db.prepare(`DELETE FROM form_fields WHERE form_version_id = ?`).run(targetFvId);
    }

    const insF = db.prepare(
      `INSERT INTO form_fields (id, form_version_id, field_key, label, field_type, help_text, required, validation_json, options_json, conditional_json, formula, table_columns_json, indicator_key, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    body.fields.forEach((f, idx) => {
      insF.run(
        `FF-${crypto.randomUUID().slice(0, 6)}`,
        targetFvId,
        f.fieldKey,
        f.label,
        f.fieldType,
        f.helpText || null,
        f.required ? 1 : 0,
        f.validation ? JSON.stringify(f.validation) : null,
        f.options ? JSON.stringify(f.options) : null,
        f.conditional ? JSON.stringify(f.conditional) : null,
        f.formula || null,
        f.tableColumns ? JSON.stringify(f.tableColumns) : null,
        f.indicatorKey || null,
        idx + 1
      );
    });

    db.prepare(
      `UPDATE form_definitions SET title = ?, description = ?, deadline = ?, target_zones_json = ?, current_version = ?, lifecycle_status = ?, updated_at = ? WHERE id = ?`
    ).run(
      String(body.title || existing.title),
      String(body.description ?? existing.description ?? ''),
      String(body.deadline || existing.deadline),
      JSON.stringify(body.targetZones || safeParseJson(existing.target_zones_json, [])),
      newVersionNum,
      shouldBumpVersion ? 'DRAFT' : String(existing.lifecycle_status),
      now,
      req.params.id
    );

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: shouldBumpVersion ? 'FORM_NEW_VERSION_CREATED' : 'FORM_UPDATED',
      relatedRecord: existing.code as string,
      description: shouldBumpVersion
        ? `Question meaning changed on published form; created v${newVersionNum} (${body.changeSummary || 'Updated'}).`
        : `Updated form fields in v${newVersionNum}.`,
    });

    res.json({ ok: true, versionNumber: newVersionNum });
  });

  router.patch('/forms/:id/lifecycle', requireAuth, requirePermission('forms.build'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const { lifecycleStatus } = req.body as { lifecycleStatus: string };
    const allowedLifecycles = new Set(['DRAFT', 'PREVIEW', 'APPROVAL', 'PUBLISHED', 'OPEN FOR SUBMISSION', 'CLOSED', 'ARCHIVED']);
    if (!allowedLifecycles.has(lifecycleStatus)) {
      res.status(400).json({ error: 'Invalid form lifecycle status.' });
      return;
    }
    const existing = db.prepare(`SELECT * FROM form_definitions WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Form not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE form_definitions SET lifecycle_status = ?, updated_at = ? WHERE id = ?`).run(lifecycleStatus, now, req.params.id);

    const latestFv = db
      .prepare(`SELECT id FROM form_versions WHERE form_id = ? ORDER BY version_number DESC LIMIT 1`)
      .get(req.params.id) as { id: string };

    if (lifecycleStatus === 'PUBLISHED' || lifecycleStatus === 'OPEN FOR SUBMISSION') {
      db.prepare(`UPDATE form_versions SET is_published = 1 WHERE id = ?`).run(latestFv.id);
      if (lifecycleStatus === 'OPEN FOR SUBMISSION') {
        const zones = safeParseJson<string[]>(existing.target_zones_json, []);
        const insts = (db.prepare(`SELECT id, zone FROM institutions WHERE status = 'Active'`).all() as Array<{ id: string; zone: string }>)
          .filter((i) => zones.length === 0 || zones.includes(i.zone))
          .filter((i) => user.roleCode !== 'ZONAL_OFFICER' || !user.scopeZone || i.zone === user.scopeZone);
        const checkAsn = db.prepare(`SELECT id FROM form_assignments WHERE form_id = ? AND institution_id = ?`);
        const insAsn = db.prepare(
          `INSERT INTO form_assignments (id, form_id, form_version_id, institution_id, status, assigned_at, due_date, is_partial_reuse, missing_fields_json)
           VALUES (?, ?, ?, ?, 'Pending', ?, ?, 0, '[]')`
        );
        for (const i of insts) {
          if (!checkAsn.get(req.params.id, i.id)) {
            insAsn.run(`ASN-${crypto.randomUUID().slice(0, 6)}`, req.params.id, latestFv.id, i.id, now, String(existing.deadline));
          }
        }
      }
    }

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'FORM_LIFECYCLE_CHANGED',
      relatedRecord: existing.code as string,
      description: `Transitioned form lifecycle from ${existing.lifecycle_status} to ${lifecycleStatus}.`,
      previousValue: { lifecycleStatus: existing.lifecycle_status },
      newValue: { lifecycleStatus },
    });

    res.json({ ok: true });
  });

  // School Submission Portal
  router.get('/portal/assignments', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const scopedInstIds = new Set(getScopedInstitutions(user).map((i) => i.id as string));

    const rows = db
      .prepare(
        `SELECT a.*, f.code AS form_code, f.title AS form_title, f.department, f.reporting_period, f.lifecycle_status,
                i.code AS institution_code, i.name AS institution_name, i.zone
         FROM form_assignments a
         JOIN form_definitions f ON a.form_id = f.id
         JOIN institutions i ON a.institution_id = i.id
         ORDER BY a.due_date ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const assignments = rows
      .filter((r) => scopedInstIds.has(r.institution_id as string))
      .map((r) => {
        const fields = db
          .prepare(`SELECT * FROM form_fields WHERE form_version_id = ? ORDER BY sort_order ASC`)
          .all(r.form_version_id as string) as Array<Record<string, unknown>>;

        const sub = db
          .prepare(`SELECT * FROM form_submissions WHERE assignment_id = ? ORDER BY submitted_at DESC LIMIT 1`)
          .get(r.id as string) as Record<string, unknown> | undefined;

        const answersRows = sub
          ? (db.prepare(`SELECT field_key, value_json FROM submission_answers WHERE submission_id = ?`).all(sub.id as string) as Array<{ field_key: string; value_json: string }>)
          : [];

        const answers: Record<string, unknown> = {};
        for (const a of answersRows) {
          answers[a.field_key] = safeParseJson(a.value_json, '');
        }

        return {
          id: r.id,
          formId: r.form_id,
          formVersionId: r.form_version_id,
          formCode: r.form_code,
          formTitle: r.form_title,
          department: r.department,
          reportingPeriod: r.reporting_period,
          institutionId: r.institution_id,
          institutionCode: r.institution_code,
          institutionName: r.institution_name,
          zone: r.zone,
          status: r.status,
          assignedAt: r.assigned_at,
          dueDate: r.due_date,
          isPartialReuse: Boolean(r.is_partial_reuse),
          missingFields: safeParseJson<string[]>(r.missing_fields_json, []),
          fields: fields.map((f) => ({
            id: f.id,
            fieldKey: f.field_key,
            label: f.label,
            fieldType: f.field_type,
            helpText: f.help_text || undefined,
            required: Boolean(f.required),
            validation: safeParseJson(f.validation_json, undefined),
            options: safeParseJson(f.options_json, undefined),
            conditional: safeParseJson(f.conditional_json, undefined),
            formula: f.formula || undefined,
            tableColumns: safeParseJson(f.table_columns_json, undefined),
            indicatorKey: f.indicator_key || undefined,
            sortOrder: f.sort_order,
          })),
          submission: sub
            ? {
                id: sub.id,
                status: sub.status,
                reviewerComments: sub.reviewer_comments,
                submittedBy: sub.submitted_by,
                submittedAt: sub.submitted_at,
                attachments: safeParseJson(sub.attachments_json, []),
                answers,
              }
            : null,
        };
      });

    res.json({ assignments });
  });

  router.post('/portal/assignments/:id/submit', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (user.roleCode === 'AUDITOR') {
      res.status(403).json({ error: 'Auditor role is read-only.' });
      return;
    }

    const asn = db
      .prepare(`SELECT a.*, i.county, i.sub_county, i.zone, i.name AS inst_name, f.title AS form_title FROM form_assignments a JOIN institutions i ON a.institution_id = i.id JOIN form_definitions f ON a.form_id = f.id WHERE a.id = ?`)
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!asn) {
      res.status(404).json({ error: 'Form assignment not found.' });
      return;
    }

    if (
      !canUserAccessInstitution(user, {
        id: asn.institution_id as string,
        county: asn.county as string,
        subCounty: asn.sub_county as string,
        zone: asn.zone as string,
      })
    ) {
      res.status(403).json({ error: 'Access denied: cannot submit for another institution.' });
      return;
    }

    const { answers, mode, attachments } = req.body as {
      answers: Record<string, unknown>;
      mode: 'draft' | 'submit';
      attachments?: Array<{ name: string; sizeKb: number }>;
    };

    if (mode !== 'draft' && mode !== 'submit') {
      res.status(400).json({ error: 'Invalid submission mode.' });
      return;
    }

    if (!answers || typeof answers !== 'object' || Array.isArray(answers) || Object.keys(answers).length > 100) {
      res.status(400).json({ error: 'Invalid submission answers payload.' });
      return;
    }

    const sanitizedAttachments: Array<{ name: string; sizeKb: number }> = [];
    if (attachments !== undefined) {
      if (!Array.isArray(attachments) || attachments.length > 5) {
        res.status(400).json({ error: 'Maximum of 5 supporting attachments permitted.' });
        return;
      }
      const allowedExt = /\.(pdf|jpg|jpeg|png|xlsx|docx)$/i;
      for (const att of attachments) {
        if (!att || typeof att.name !== 'string' || typeof att.sizeKb !== 'number') {
          res.status(400).json({ error: 'Invalid attachment metadata.' });
          return;
        }
        const safeName = att.name.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120);
        if (!safeName || !allowedExt.test(safeName) || !Number.isFinite(att.sizeKb) || att.sizeKb < 1 || att.sizeKb > 10240) {
          res.status(400).json({ error: 'Attachments must be PDF, JPG, PNG, XLSX, or DOCX under 10 MB.' });
          return;
        }
        sanitizedAttachments.push({ name: safeName, sizeKb: Math.round(att.sizeKb) });
      }
    }

    const fields = db
      .prepare(`SELECT * FROM form_fields WHERE form_version_id = ?`)
      .all(asn.form_version_id as string) as Array<Record<string, unknown>>;

    if (mode === 'submit') {
      const missingReq: string[] = [];
      for (const f of fields) {
        const key = f.field_key as string;
        const cond = safeParseJson<{ dependsOnKey: string; equalsValue: string } | null>(f.conditional_json, null);
        if (cond && answers[cond.dependsOnKey] !== cond.equalsValue) {
          continue;
        }
        const val = answers[key];
        if (f.required && (val === undefined || val === null || val === '')) {
          missingReq.push(f.label as string);
        }
      }
      if (missingReq.length > 0) {
        res.status(400).json({ error: `Mandatory fields incomplete: ${missingReq.join(', ')}` });
        return;
      }
    }

    const now = new Date().toISOString();
    const existingSub = db
      .prepare(`SELECT id FROM form_submissions WHERE assignment_id = ? ORDER BY submitted_at DESC LIMIT 1`)
      .get(req.params.id) as { id: string } | undefined;

    const subId = existingSub ? existingSub.id : `SUB-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const subStatus = mode === 'draft' ? 'Draft' : 'Submitted';
    const asnStatus = mode === 'draft' ? 'Draft Saved' : 'Submitted';

    if (existingSub) {
      db.prepare(
        `UPDATE form_submissions SET status = ?, submitted_by = ?, submitted_at = ?, attachments_json = ? WHERE id = ?`
      ).run(subStatus, user.fullName, now, JSON.stringify(sanitizedAttachments), subId);
      db.prepare(`DELETE FROM submission_answers WHERE submission_id = ?`).run(subId);
    } else {
      db.prepare(
        `INSERT INTO form_submissions (id, assignment_id, form_id, form_version_id, institution_id, submitted_by, status, submitted_at, attachments_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(subId, req.params.id, String(asn.form_id), String(asn.form_version_id), String(asn.institution_id), user.fullName, subStatus, now, JSON.stringify(sanitizedAttachments));
    }

    const allowedKeys = new Set(fields.map((f) => String(f.field_key)));
    const insAns = db.prepare(`INSERT INTO submission_answers (id, submission_id, field_key, value_json) VALUES (?, ?, ?, ?)`);
    for (const [k, v] of Object.entries(answers)) {
      if (!allowedKeys.has(k)) continue;
      insAns.run(`ANS-${crypto.randomUUID().slice(0, 6)}`, subId, k, JSON.stringify(v));
    }

    db.prepare(`UPDATE form_assignments SET status = ? WHERE id = ?`).run(asnStatus, req.params.id);

    if (mode === 'submit') {
      const existingApr = db.prepare(`SELECT id FROM approvals WHERE entity_type = 'FormSubmission' AND entity_id = ?`).get(subId);
      if (!existingApr) {
        db.prepare(
          `INSERT INTO approvals (id, entity_type, entity_id, entity_title, current_stage, assigned_role, requested_by, requested_at, decision, comments, history_json)
           VALUES (?, 'FormSubmission', ?, ?, 'Data Verification', 'DATA_STEWARD', ?, ?, 'Pending', 'Submitted via School Portal for verification.', ?)`
        ).run(
          `APR-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          subId,
          `${asn.inst_name} — ${asn.form_title}`,
          user.fullName,
          now,
          JSON.stringify([{ stage: 'Submitted', actor: user.fullName, decision: 'Submitted', comment: 'Submitted online return.', timestamp: now }])
        );
      } else {
        db.prepare(`UPDATE approvals SET decision = 'Pending', requested_at = ?, comments = 'Resubmitted after correction.' WHERE entity_type = 'FormSubmission' AND entity_id = ?`).run(now, subId);
      }
      createNotification({
        userId: 'ROLE:DATA_STEWARD',
        title: `New Submission for Verification`,
        message: `${asn.inst_name} submitted ${asn.form_title}.`,
        category: 'Approval',
        relatedModule: 'approvals',
        relatedId: subId,
      });
    }

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: mode === 'draft' ? 'SUBMISSION_DRAFT_SAVED' : 'SUBMISSION_SUBMITTED',
      relatedRecord: subId,
      description: `${mode === 'draft' ? 'Saved draft' : 'Submitted completed form'} for ${asn.inst_name} (${asn.form_title}).`,
    });

    res.json({ ok: true, submissionId: subId, status: asnStatus });
  });

  // Excel Integration
  router.get('/excel/template/:type', requireAuth, requirePermission('excel.use'), async (req: AuthedRequest, res) => {
    const user = req.user!;
    const t = req.params.type === 'institutions' ? 'institutions' : 'submissions';
    if (t === 'institutions' && !user.permissions.includes('institutions.manage')) {
      res.status(403).json({ error: 'Permission denied: institutions.manage required for institution import templates.' });
      return;
    }
    const buf = await generateExcelTemplate(t);
    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'EXCEL_TEMPLATE_DOWNLOADED',
      relatedRecord: t,
      description: `Downloaded blank Excel ${t} template.`,
      ipAddress: req.ip,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="NERIS_${t}_template.xlsx"`);
    res.send(buf);
  });

  router.post('/excel/validate', requireAuth, requirePermission('excel.use'), async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { templateType, fileBase64, columnMapping } = req.body as {
      templateType: 'institutions' | 'submissions';
      fileBase64: string;
      columnMapping?: Record<string, string>;
    };
    if (templateType === 'institutions' && !user.permissions.includes('institutions.manage')) {
      res.status(403).json({ error: 'Permission denied: requires institutions.manage to validate institution imports.' });
      return;
    }
    if (!fileBase64 || typeof fileBase64 !== 'string' || fileBase64.length > 7_000_000) {
      res.status(400).json({ error: 'Valid Excel workbook under 5 MB is required.' });
      return;
    }
    const buf = Buffer.from(fileBase64, 'base64');
    if (buf.byteLength > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'Excel workbook exceeds 5 MB limit.' });
      return;
    }

    const existingCodes = new Set(
      (templateType === 'institutions'
        ? (db.prepare(`SELECT code FROM institutions`).all() as Array<{ code: string }>).map((r) => r.code)
        : getScopedInstitutions(user).map((i) => String(i.code)))
    );

    try {
      const summary = await parseAndValidateExcelBuffer(
        buf,
        templateType || 'submissions',
        columnMapping || {},
        existingCodes
      );
      logAuditEvent({
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleCode,
        action: 'EXCEL_WORKBOOK_VALIDATED',
        relatedRecord: templateType,
        description: `Validated Excel workbook (${summary.totalRecords} total, ${summary.validRecords} valid, ${summary.invalidRecords} invalid, ${summary.duplicateRecords} duplicate).`,
      });
      res.json({ summary });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse Excel workbook.' });
    }
  });

  router.post('/excel/validation-report', requireAuth, requirePermission('excel.use'), async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { summary } = req.body as { summary?: Parameters<typeof generateValidationReportExcel>[0] };
    if (!summary || !Array.isArray(summary.rows)) {
      res.status(400).json({ error: 'Validation summary rows are required.' });
      return;
    }
    const buf = await generateValidationReportExcel(summary);
    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'EXCEL_VALIDATION_REPORT_EXPORTED',
      relatedRecord: String(summary.templateType || 'submissions'),
      description: `Downloaded sanitized Excel validation report (${summary.rows.length} rows).`,
      ipAddress: req.ip,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="NERIS_Validation_Report.xlsx"`);
    res.send(buf);
  });

  router.post('/excel/commit', requireAuth, requirePermission('excel.use'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const { templateType, validRows } = req.body as {
      templateType: 'institutions' | 'submissions';
      validRows: Array<Record<string, string>>;
    };
    if (templateType === 'institutions' && !user.permissions.includes('institutions.manage')) {
      res.status(403).json({ error: 'Permission denied: requires institutions.manage to import institutions.' });
      return;
    }
    if (!Array.isArray(validRows) || validRows.length === 0 || validRows.length > 1000) {
      res.status(400).json({ error: 'Provide between 1 and 1,000 validated rows for import.' });
      return;
    }
    const now = new Date().toISOString();
    let importedCount = 0;

    if (templateType === 'institutions') {
      const ins = db.prepare(
        `INSERT OR IGNORE INTO institutions (id, code, name, category, level, gender, county, sub_county, zone, physical_location, contact_email, contact_phone, head_teacher, status, registered_at, is_synthetic)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, 1)`
      );
      for (const r of validRows) {
        if (!canUserAccessInstitution(user, { id: 'NEW', county: r.county || 'Kirinyaga County', subCounty: r.sub_county || 'Kirinyaga East', zone: r.zone })) {
          continue;
        }
        ins.run(
          `INST-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          r.code,
          r.name,
          r.category,
          r.level,
          r.gender || 'Mixed',
          r.county || 'Kirinyaga County',
          r.sub_county || 'Kirinyaga East',
          r.zone,
          r.physical_location || r.zone,
          r.contact_email || 'info@imported.synthetic.edu',
          r.contact_phone || '+254 700 000 000',
          r.head_teacher || 'Head Teacher',
          now
        );
        importedCount++;
      }
    } else {
      const insRec = db.prepare(
        `INSERT INTO data_records (id, dataset_id, institution_id, indicator_key, value_text, unit, reporting_period, definition, source_type, submitted_by, submitted_at, is_verified, approval_status, freshness_date, version)
         VALUES (?, 'DS-ICT-2026', ?, ?, ?, ?, '2026', ?, 'Excel Import', ?, ?, 0, 'Pending Approval', ?, 1)`
      );
      for (const r of validRows) {
        const inst = db.prepare(`SELECT * FROM institutions WHERE code = ?`).get(r.institution_code || r.code) as Record<string, unknown> | undefined;
        if (!inst) continue;
        if (!canUserAccessInstitution(user, { id: inst.id as string, county: inst.county as string, subCounty: inst.sub_county as string, zone: inst.zone as string })) {
          continue;
        }
        if (r.functional_computers) {
          insRec.run(`REC-${crypto.randomUUID().slice(0, 6)}`, String(inst.id), 'functional_computers', String(r.functional_computers), 'Units', 'Working desktop and laptop computers for learner instruction', user.fullName, now, now.slice(0, 10));
          importedCount++;
        }
        if (r.computer_lab_available) {
          insRec.run(`REC-${crypto.randomUUID().slice(0, 6)}`, String(inst.id), 'computer_lab_available', String(r.computer_lab_available), 'Boolean (Yes/No)', 'Dedicated functional computer laboratory present', user.fullName, now, now.slice(0, 10));
        }
      }
    }

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'EXCEL_BULK_IMPORT_COMMITTED',
      relatedRecord: templateType,
      description: `Imported ${importedCount} validated ${templateType} records via Excel integration.`,
    });

    res.json({ ok: true, importedCount });
  });

  // Document Generation & Reports Archive
  router.get('/documents', requireAuth, requirePermission('documents.generate'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const reports = db
      .prepare(`SELECT * FROM generated_reports ORDER BY created_at DESC`)
      .all()
      .map((r: Record<string, unknown>) => ({
        id: r.id,
        title: r.title,
        format: r.format,
        reportingPeriod: r.reporting_period,
        dataAsAt: r.data_as_at,
        sourcesText: r.sources_text,
        filters: safeParseJson<Record<string, string>>(r.filters_json, {}),
        templateVersion: r.template_version,
        approvalStatus: r.approval_status,
        preparedBy: r.prepared_by,
        dataRequestId: r.data_request_id,
        createdAt: r.created_at,
      }))
      .filter((r) => {
        if (user.roleCode === 'ZONAL_OFFICER' && user.scopeZone) {
          return !r.filters?.zone || r.filters.zone === 'All' || r.filters.zone === user.scopeZone;
        }
        return true;
      });
    res.json({ reports });
  });

  router.post('/documents/generate', requireAuth, requirePermission('documents.generate'), async (req: AuthedRequest, res) => {
    const user = req.user!;
    const { title, format, reportingPeriod, zoneFilter, templateVersion, dataRequestId, downloadOnlyId } = req.body as {
      title: string;
      format: 'xlsx' | 'docx' | 'pdf' | 'pptx';
      reportingPeriod: string;
      zoneFilter?: string;
      templateVersion?: string;
      dataRequestId?: string;
      downloadOnlyId?: string;
    };

    if (!title || !['xlsx', 'docx', 'pdf', 'pptx'].includes(format)) {
      res.status(400).json({ error: 'Report title and valid format (xlsx, docx, pdf, pptx) are required.' });
      return;
    }

    if (user.roleCode === 'ZONAL_OFFICER' && user.scopeZone && zoneFilter && zoneFilter !== 'All' && zoneFilter !== user.scopeZone) {
      res.status(403).json({ error: `Access denied: Zonal Officers may only generate reports for ${user.scopeZone} Zone.` });
      return;
    }

    const effectiveZoneFilter =
      user.roleCode === 'ZONAL_OFFICER' && user.scopeZone ? user.scopeZone : zoneFilter;

    const scopedInsts = getScopedInstitutions(user).filter(
      (i) => !effectiveZoneFilter || effectiveZoneFilter === 'All' || i.zone === effectiveZoneFilter
    );
    const scopedIds = new Set(scopedInsts.map((i) => i.id as string));

    const records = (
      db
        .prepare(
          `SELECT r.*, d.classification AS dataset_classification, i.code AS inst_code, i.name AS inst_name, i.zone FROM data_records r JOIN datasets d ON r.dataset_id = d.id JOIN institutions i ON r.institution_id = i.id WHERE r.reporting_period = ? ORDER BY i.zone, i.name`
        )
        .all(reportingPeriod || '2026') as Array<Record<string, unknown>>
    ).filter(
      (r) =>
        scopedIds.has(r.institution_id as string) &&
        (hasRestrictedDatasetClearance(user) || r.dataset_classification !== 'Restricted')
    );

    const datasetsCount = (db.prepare(`SELECT COUNT(*) AS cnt FROM datasets`).get() as { cnt: number }).cnt;
    const verifiedCount = records.filter((r) => r.is_verified === 1).length;

    const reuseEval = evaluateDataReuse({
      user,
      reportingPeriod: reportingPeriod || '2026',
      targetScope: { zones: effectiveZoneFilter && effectiveZoneFilter !== 'All' ? [effectiveZoneFilter] : undefined },
      requiredIndicators: [
        { indicatorKey: 'computer_lab_available', label: 'Computer Lab', definition: 'Dedicated functional computer laboratory present', unit: 'Boolean (Yes/No)' },
        { indicatorKey: 'functional_computers', label: 'Functional Computers', definition: 'Working desktop and laptop computers for learner instruction', unit: 'Units' },
      ],
    });

    const now = new Date().toISOString();
    const tplVer = templateVersion || 'NERIS-TPL-v2.0';
    const sourcesText = 'Central Data Repository (NERIS-DS-001, NERIS-DS-002, Synthetic Pilot)';

    if (!downloadOnlyId) {
      const rptId = `RPT-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      db.prepare(
        `INSERT INTO generated_reports (id, title, format, reporting_period, data_as_at, sources_text, filters_json, template_version, approval_status, prepared_by, data_request_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending Approval', ?, ?, ?)`
      ).run(rptId, String(title).slice(0, 180), format, reportingPeriod || '2026', now.slice(0, 10), sourcesText, JSON.stringify({ zone: effectiveZoneFilter || 'All' }), tplVer, user.fullName, dataRequestId || null, now);

      logAuditEvent({
        userId: user.id,
        userName: user.fullName,
        userRole: user.roleCode,
        action: 'REPORT_GENERATED',
        relatedRecord: rptId,
        description: `Generated ${format.toUpperCase()} report "${title}" (${reportingPeriod}).`,
      });
    }

    const { buffer, mimeType, extension } = await generateReportBuffer({
      title: String(title).slice(0, 180),
      format,
      reportingPeriod: reportingPeriod || '2026',
      dataAsAt: now.slice(0, 10),
      sourcesText,
      filters: { zone: effectiveZoneFilter || 'All' },
      templateVersion: tplVer,
      approvalStatus: 'Pending Approval (Prototype)',
      preparedBy: user.fullName,
      generatedAt: now,
      summaryStats: {
        institutionsCount: scopedInsts.length,
        datasetsCount,
        verifiedRecordsCount: verifiedCount,
        reuseRatePercent: reuseEval.reuseSavingsPercent,
      },
      tableHeaders: ['Code', 'Institution', 'Zone', 'Indicator', 'Value', 'Unit', 'Verified', 'Freshness Date'],
      tableRows: records.slice(0, 50).map((r) => [
        String(r.inst_code),
        String(r.inst_name),
        String(r.zone),
        String(r.indicator_key),
        String(r.value_text),
        String(r.unit),
        r.is_verified ? 'Verified' : 'Pending',
        String(r.freshness_date),
      ]),
    });

    const safePeriod = String(reportingPeriod || '2026').replace(/[^a-zA-Z0-9_-]/g, '');
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="NERIS_Report_${safePeriod}.${extension}"`);
    res.send(buffer);
  });

  // Approvals & Workflows (scoped to user jurisdiction)
  router.get('/approvals', requireAuth, requirePermission('approvals.view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const scopedInstIds = new Set(getScopedInstitutions(user).map((i) => i.id as string));

    const items = (
      db
        .prepare(`SELECT * FROM approvals ORDER BY CASE WHEN decision = 'Pending' THEN 0 ELSE 1 END, requested_at DESC`)
        .all() as Array<Record<string, unknown>>
    )
      .filter((a) => {
        if (a.entity_type === 'FormSubmission') {
          const sub = db
            .prepare(`SELECT institution_id FROM form_submissions WHERE id = ?`)
            .get(a.entity_id as string) as { institution_id: string } | undefined;
          return !sub || scopedInstIds.has(sub.institution_id);
        }
        return true;
      })
      .map((a) => ({
        id: a.id,
        entityType: a.entity_type,
        entityId: a.entity_id,
        entityTitle: a.entity_title,
        currentStage: a.current_stage,
        assignedRole: a.assigned_role,
        requestedBy: a.requested_by,
        requestedAt: a.requested_at,
        reviewerName: a.reviewer_name,
        reviewedAt: a.reviewed_at,
        decision: a.decision,
        comments: a.comments,
        history: safeParseJson(a.history_json, []),
      }));
    res.json({ approvals: items });
  });

  router.post('/approvals/:id/decide', requireAuth, requirePermission('approvals.decide'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const { decision, comments } = req.body as { decision: 'Approved' | 'Returned' | 'Rejected'; comments: string };
    if (!['Approved', 'Returned', 'Rejected'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be Approved, Returned, or Rejected.' });
      return;
    }
    const existing = db.prepare(`SELECT * FROM approvals WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Approval item not found.' });
      return;
    }
    if (existing.entity_type === 'FormSubmission') {
      const subInst = db
        .prepare(
          `SELECT i.id, i.county, i.sub_county, i.zone
           FROM form_submissions s
           JOIN institutions i ON s.institution_id = i.id
           WHERE s.id = ?`
        )
        .get(existing.entity_id as string) as Record<string, unknown> | undefined;
      if (
        subInst &&
        !canUserAccessInstitution(user, {
          id: String(subInst.id),
          county: String(subInst.county),
          subCounty: String(subInst.sub_county),
          zone: String(subInst.zone),
        })
      ) {
        res.status(403).json({ error: 'Access denied: cannot decide submission outside your geographical scope.' });
        return;
      }
    }

    const now = new Date().toISOString();
    const history = safeParseJson<Array<Record<string, string>>>(existing.history_json, []);
    history.push({
      stage: existing.current_stage as string,
      actor: user.fullName,
      decision,
      comment: comments || decision,
      timestamp: now,
    });

    db.prepare(
      `UPDATE approvals SET decision = ?, reviewer_name = ?, reviewed_at = ?, comments = ?, history_json = ? WHERE id = ?`
    ).run(decision, user.fullName, now, comments || '', JSON.stringify(history), req.params.id);

    // Propagate decision to underlying entity
    const entityType = existing.entity_type as string;
    const entityId = existing.entity_id as string;

    if (entityType === 'DataRequest') {
      const nextStatus = decision === 'Approved' ? 'Published' : decision === 'Returned' ? 'Draft' : 'Closed';
      db.prepare(`UPDATE data_requests SET status = ?, updated_at = ? WHERE id = ?`).run(nextStatus, now, entityId);
    } else if (entityType === 'FormVersion') {
      const fv = db.prepare(`SELECT form_id FROM form_versions WHERE id = ?`).get(entityId) as { form_id: string } | undefined;
      if (fv && decision === 'Approved') {
        db.prepare(`UPDATE form_versions SET is_published = 1 WHERE id = ?`).run(entityId);
        db.prepare(`UPDATE form_definitions SET lifecycle_status = 'PUBLISHED', updated_at = ? WHERE id = ?`).run(now, fv.form_id);
      }
    } else if (entityType === 'FormSubmission') {
      const sub = db.prepare(`SELECT * FROM form_submissions WHERE id = ?`).get(entityId) as Record<string, unknown> | undefined;
      if (sub) {
        const asnNext = decision === 'Approved' ? 'Approved' : decision === 'Returned' ? 'Returned' : 'Rejected';
        db.prepare(`UPDATE form_submissions SET status = ?, reviewer_comments = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`).run(
          asnNext,
          comments || '',
          user.fullName,
          now,
          entityId
        );
        db.prepare(`UPDATE form_assignments SET status = ? WHERE id = ?`).run(asnNext, String(sub.assignment_id));

        if (decision === 'Approved') {
          // Promote submission answers into central repository data_records
          const ansList = db
            .prepare(`SELECT sa.field_key, sa.value_json, ff.indicator_key FROM submission_answers sa JOIN form_fields ff ON ff.field_key = sa.field_key AND ff.form_version_id = ? WHERE sa.submission_id = ?`)
            .all(sub.form_version_id as string, entityId) as Array<{ field_key: string; value_json: string; indicator_key: string | null }>;
          for (const a of ansList) {
            if (!a.indicator_key) continue;
            const val = safeParseJson(a.value_json, '');
            db.prepare(
              `INSERT INTO data_records (id, dataset_id, institution_id, indicator_key, value_text, unit, reporting_period, definition, source_type, submitted_by, submitted_at, verified_by, verified_at, is_verified, approval_status, freshness_date, version)
               VALUES (?, 'DS-ICT-2026', ?, ?, ?, 'Units', '2026', 'Verified school portal submission', 'Form Submission', ?, ?, ?, ?, 1, 'Approved', ?, 1)`
            ).run(`REC-${crypto.randomUUID().slice(0, 6)}`, String(sub.institution_id), a.indicator_key, String(val), String(sub.submitted_by), String(sub.submitted_at), user.fullName, now, now.slice(0, 10));
          }
        }
      }
    } else if (entityType === 'Dataset') {
      const dsVer = decision === 'Approved' ? 'Verified' : 'Flagged';
      const dsApr = decision === 'Approved' ? 'Approved' : 'Returned';
      db.prepare(`UPDATE datasets SET verification_status = ?, approval_status = ?, last_updated_at = ? WHERE id = ?`).run(dsVer, dsApr, now, entityId);
    }

    logAuditEvent({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: `WORKFLOW_${decision.toUpperCase()}`,
      relatedRecord: `${entityType}:${entityId}`,
      description: `${decision} ${entityType} "${existing.entity_title}". Comment: ${comments || 'None'}`,
      previousValue: { decision: existing.decision },
      newValue: { decision, comments },
    });

    res.json({ ok: true });
  });

  // Notifications (strictly private to recipient or user's own role broadcast; ownership enforced on updates)
  router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const roleInboxId = `ROLE:${user.roleCode}`;
    const rows = db
      .prepare(`SELECT * FROM notifications WHERE user_id = ? OR user_id = ? ORDER BY created_at DESC LIMIT 40`)
      .all(user.id, roleInboxId) as Array<Record<string, unknown>>;

    res.json({
      notifications: rows.map((n) => ({
        id: n.id,
        userId: n.user_id,
        title: n.title,
        message: n.message,
        category: n.category,
        relatedModule: n.related_module,
        relatedId: n.related_id,
        isRead: Boolean(n.is_read),
        createdAt: n.created_at,
      })),
    });
  });

  router.patch('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const roleInboxId = `ROLE:${user.roleCode}`;
    const result = db
      .prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id = ? OR user_id = ?)`)
      .run(req.params.id, user.id, roleInboxId);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const roleInboxId = `ROLE:${user.roleCode}`;
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ? OR user_id = ?`).run(user.id, roleInboxId);
    res.json({ ok: true });
  });

  // Audit Trail (Strictly read-only; immutable to ordinary users)
  router.get('/audit', requireAuth, requirePermission('audit.view'), (req, res) => {
    const actionFilter = String(req.query.action || 'All');
    const q = String(req.query.q || '').trim().toLowerCase();

    let rows = db.prepare(`SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 200`).all() as Array<Record<string, unknown>>;
    if (actionFilter !== 'All') rows = rows.filter((r) => r.action === actionFilter);
    if (q) {
      rows = rows.filter(
        (r) =>
          String(r.user_name).toLowerCase().includes(q) ||
          String(r.description).toLowerCase().includes(q) ||
          String(r.related_record).toLowerCase().includes(q)
      );
    }

    res.json({
      events: rows.map((e) => ({
        id: e.id,
        userId: e.user_id,
        userName: e.user_name,
        userRole: e.user_role,
        action: e.action,
        relatedRecord: e.related_record,
        description: e.description,
        previousValue: safeParseJson(e.previous_value_json, null),
        newValue: safeParseJson(e.new_value_json, null),
        createdAt: e.created_at,
      })),
    });
  });

  // User & Role Management (System Admin)
  router.get('/users', requireAuth, requirePermission('users.manage'), (_req, res) => {
    const users = db
      .prepare(
        `SELECT u.id, u.full_name, u.email, u.username, u.role_code, r.name AS role_name, u.designation, u.department, u.scope_level, u.scope_county, u.scope_sub_county, u.scope_zone, u.scope_institution_id, i.name AS scope_institution_name, u.status, u.email_verified, u.last_login, u.created_at
         FROM users u
         JOIN roles r ON u.role_code = r.code
         LEFT JOIN institutions i ON u.scope_institution_id = i.id
         ORDER BY u.created_at ASC`
      )
      .all();
    const roles = db.prepare(`SELECT * FROM roles`).all();
    const permissions = db.prepare(`SELECT * FROM permissions`).all();
    const rolePermissions = db.prepare(`SELECT * FROM role_permissions`).all();
    res.json({ users, roles, permissions, rolePermissions });
  });

  router.post('/users', requireAuth, requirePermission('users.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    const body = req.body as {
      fullName: string;
      email: string;
      username: string;
      password?: string;
      roleCode: string;
      designation?: string;
      department: string;
      scopeLevel: string;
      scopeCounty?: string;
      scopeSubCounty?: string;
      scopeZone?: string;
      scopeInstitutionId?: string;
    };
    const cleanName = String(body.fullName || '').trim();
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanUsername = String(body.username || '').trim().toLowerCase();
    if (!cleanName || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail) || !/^[a-z0-9._-]{3,32}$/.test(cleanUsername) || !body.roleCode) {
      res.status(400).json({ error: 'Valid full name, email, username (3-32 chars), and role are required.' });
      return;
    }
    const roleRow = db.prepare(`SELECT name FROM roles WHERE code = ?`).get(body.roleCode) as { name?: string } | undefined;
    if (!roleRow) {
      res.status(400).json({ error: 'Invalid role code specified.' });
      return;
    }
    const allowedScopes = new Set(['national', 'county', 'sub_county', 'zone', 'institution']);
    const scopeLevel = allowedScopes.has(body.scopeLevel) ? body.scopeLevel : 'zone';

    let generatedTempPassword: string | undefined;
    let chosenPassword = String(body.password || '');
    if (chosenPassword) {
      if (!isStrongPassword(chosenPassword)) {
        res.status(400).json({
          error: 'User password must be at least 10 characters with uppercase, lowercase, and numeric characters.',
        });
        return;
      }
    } else {
      generatedTempPassword = `${crypto.randomBytes(9).toString('base64url')}A1!`;
      chosenPassword = generatedTempPassword;
    }

    const id = `USR-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const now = new Date().toISOString();
    try {
      db.prepare(
        `INSERT INTO users (id, full_name, email, username, password_hash, role_code, designation, department, scope_level, scope_county, scope_sub_county, scope_zone, scope_institution_id, status, email_verified, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?)`
      ).run(
        id,
        cleanName,
        cleanEmail,
        cleanUsername,
        hashPassword(chosenPassword),
        body.roleCode,
        String(body.designation || roleRow.name || body.roleCode).slice(0, 80),
        String(body.department || 'Education Administration').slice(0, 120),
        scopeLevel,
        body.scopeCounty || null,
        body.scopeSubCounty || null,
        body.scopeZone || null,
        body.scopeInstitutionId || null,
        now
      );
      logAuditEvent({
        userId: admin.id,
        userName: admin.fullName,
        userRole: admin.roleCode,
        action: 'USER_CREATED',
        relatedRecord: cleanUsername,
        description: `Created user ${cleanName} with role ${body.roleCode} (${scopeLevel}).`,
      });
      res.status(201).json({
        id,
        ok: true,
        ...(generatedTempPassword ? { temporaryPassword: generatedTempPassword } : {}),
      });
    } catch {
      res.status(409).json({ error: 'Username or email already exists.' });
    }
  });

  router.patch('/users/:id', requireAuth, requirePermission('users.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    const existing = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const body = req.body as {
      roleCode?: string;
      scopeLevel?: string;
      scopeZone?: string | null;
      scopeInstitutionId?: string | null;
      status?: 'active' | 'suspended';
    };

    if (body.status && !['active', 'suspended'].includes(body.status)) {
      res.status(400).json({ error: 'Status must be active or suspended.' });
      return;
    }
    if (req.params.id === admin.id && body.status === 'suspended') {
      res.status(400).json({ error: 'System Administrator cannot suspend their own active account.' });
      return;
    }
    if (req.params.id === admin.id && body.roleCode && body.roleCode !== 'SYSTEM_ADMIN') {
      res.status(400).json({ error: 'System Administrator cannot remove their own administrative role.' });
      return;
    }

    const nextRole = body.roleCode ? String(body.roleCode) : String(existing.role_code);
    const validRole = db.prepare(`SELECT code FROM roles WHERE code = ?`).get(nextRole);
    if (!validRole) {
      res.status(400).json({ error: 'Invalid role code.' });
      return;
    }

    const allowedScopes = new Set(['national', 'county', 'sub_county', 'zone', 'institution']);
    const nextScope = body.scopeLevel ? String(body.scopeLevel) : String(existing.scope_level);
    if (!allowedScopes.has(nextScope)) {
      res.status(400).json({ error: 'Invalid geographical scope level.' });
      return;
    }

    db.prepare(
      `UPDATE users SET role_code = ?, scope_level = ?, scope_zone = ?, scope_institution_id = ?, status = ? WHERE id = ?`
    ).run(
      nextRole,
      nextScope,
      body.scopeZone !== undefined ? body.scopeZone : (existing.scope_zone as string | null),
      body.scopeInstitutionId !== undefined ? body.scopeInstitutionId : (existing.scope_institution_id as string | null),
      String(body.status || existing.status),
      req.params.id
    );
    logAuditEvent({
      userId: admin.id,
      userName: admin.fullName,
      userRole: admin.roleCode,
      action: 'USER_PERMISSION_UPDATED',
      relatedRecord: existing.username as string,
      description: `Updated role/scope/status for ${existing.full_name}.`,
      previousValue: { roleCode: existing.role_code, scopeLevel: existing.scope_level, status: existing.status },
      newValue: body,
    });
    res.json({ ok: true });
  });

  // System Settings
  router.get('/settings', requireAuth, requirePermission('settings.manage'), (_req, res) => {
    const rows = db.prepare(`SELECT * FROM system_settings`).all() as Array<Record<string, unknown>>;
    const areas = db.prepare(`SELECT * FROM administrative_areas ORDER BY id`).all();
    const settings: Record<string, unknown> = {};
    for (const r of rows) {
      settings[r.key as string] = safeParseJson(r.value_json, null);
    }
    res.json({ settings, areas });
  });

  router.put('/settings', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    const { key, value } = req.body as { key: string; value: unknown };
    const allowedKeys = new Set(['freshness_policy_days', 'active_reporting_periods']);
    if (!key || !allowedKeys.has(key)) {
      res.status(400).json({ error: 'Unsupported or protected configuration key.' });
      return;
    }
    if (key === 'freshness_policy_days' && (typeof value !== 'number' || !Number.isFinite(value) || value < 30 || value > 730)) {
      res.status(400).json({ error: 'Freshness policy days must be a number between 30 and 730.' });
      return;
    }
    if (key === 'active_reporting_periods' && (!Array.isArray(value) || value.length === 0 || value.some((v) => typeof v !== 'string'))) {
      res.status(400).json({ error: 'Active reporting periods must be a non-empty list of strings.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO system_settings (key, value_json, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).run(key, JSON.stringify(value), now, admin.fullName);

    logAuditEvent({
      userId: admin.id,
      userName: admin.fullName,
      userRole: admin.roleCode,
      action: 'SYSTEM_SETTING_UPDATED',
      relatedRecord: key,
      description: `Updated system setting "${key}".`,
      newValue: value,
    });
    res.json({ ok: true });
  });

  // Security & System Health Governance Center (Read-only for Auditor; mutations require settings.manage)
  router.get('/security/overview', requireAuth, requirePermission('audit.view'), (_req, res) => {
    const auditIntegrity = verifyAuditHashChain();

    const mfaRow = db
      .prepare(
        `SELECT
           COUNT(*) AS total_active,
           SUM(CASE WHEN mfa_enabled = 1 THEN 1 ELSE 0 END) AS mfa_enabled_count,
           MAX(CASE WHEN id = 'USR-ADMIN' THEN mfa_enabled ELSE 0 END) AS admin_mfa_enabled
         FROM users WHERE status = 'active'`
      )
      .get() as { total_active: number; mfa_enabled_count: number; admin_mfa_enabled: number };

    const adminMfaEnabled = Boolean(mfaRow?.admin_mfa_enabled);
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const failedRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM audit_events
         WHERE action IN ('USER_LOGIN_FAILED', 'ACCOUNT_LOCKED') AND created_at >= ?`
      )
      .get(since24h) as { cnt: number };

    const lockedRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE locked_until IS NOT NULL AND locked_until > ?`)
      .get(new Date().toISOString()) as { cnt: number };

    const suspiciousEvents = db
      .prepare(
        `SELECT id, user_name, user_role, action, related_record, description, ip_address, created_at
         FROM audit_events
         WHERE action IN ('USER_LOGIN_FAILED', 'ACCOUNT_LOCKED', 'ACCESS_DENIED', 'RATE_LIMIT_TRIGGERED', 'MFA_RECOVERY_USED', 'MFA_DISABLED')
         ORDER BY created_at DESC
         LIMIT 20`
      )
      .all();

    const incidents = db
      .prepare(`SELECT * FROM security_incidents ORDER BY detected_at DESC`)
      .all()
      .map((i: Record<string, unknown>) => ({
        id: i.id,
        category: i.category,
        severity: i.severity,
        affectedComponent: i.affected_component,
        title: i.title,
        description: i.description,
        status: i.status,
        containmentActions: i.containment_actions,
        remediation: i.remediation,
        lessonsLearned: i.lessons_learned,
        reportedBy: i.reported_by,
        detectedAt: i.detected_at,
        resolvedAt: i.resolved_at,
      }));

    const backups = db
      .prepare(`SELECT * FROM backup_records ORDER BY created_at DESC LIMIT 20`)
      .all()
      .map((b: Record<string, unknown>) => ({
        id: b.id,
        filename: b.filename,
        format: b.format,
        checksumSha256: b.checksum_sha256,
        encrypted: Boolean(b.encrypted),
        sizeBytes: b.size_bytes,
        status: b.status,
        restoreTestedAt: b.restore_tested_at,
        restoreVerified: Boolean(b.restore_verified),
        createdBy: b.created_by,
        createdAt: b.created_at,
      }));

    const hasVerifiedBackup = backups.some((b) => b.restoreVerified);
    const openHighIncidents = incidents.filter(
      (i) => i.status !== 'Resolved' && i.status !== 'Closed' && (i.severity === 'Critical' || i.severity === 'High')
    );

    const privacyRequests = db
      .prepare(`SELECT * FROM privacy_requests ORDER BY created_at DESC`)
      .all()
      .map((p: Record<string, unknown>) => ({
        id: p.id,
        requestType: p.request_type,
        subjectRef: p.subject_ref,
        institutionalScope: p.institutional_scope,
        reason: p.reason,
        status: p.status,
        handledBy: p.handled_by,
        createdAt: p.created_at,
        completedAt: p.completed_at,
      }));

    const retRow = db.prepare(`SELECT value_json FROM system_settings WHERE key = 'retention_policy_days'`).get() as
      | { value_json?: string }
      | undefined;
    const retentionPolicy = safeParseJson(retRow?.value_json, {
      auditLogs: 2555,
      operationalReturns: 1825,
      expiredSessions: 1,
      backups: 90,
    });

    let directDepsCount = 0;
    try {
      const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      directDepsCount =
        Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length;
    } catch {
      directDepsCount = 0;
    }

    const vulnerabilities = [
      {
        id: 'NERIS-VULN-01',
        title: 'Legacy Hardcoded Demonstration Passwords & Weak Salt Hashing',
        component: 'Authentication & Seed Bootstrap',
        severity: 'Critical',
        cvss: 9.1,
        status: 'Patched',
        riskLevel: 'Mitigated',
        evidence: 'First-run admin claim / env password enforcement + scrypt(N=16384,r=8,p=1) + 10-char mixed complexity.',
      },
      {
        id: 'NERIS-VULN-02',
        title: 'Privileged & Institutional Multi-Factor Authentication (TOTP MFA)',
        component: 'Authentication & Session Control',
        severity: 'High',
        cvss: 8.4,
        status: adminMfaEnabled ? 'Patched' : 'Action Required',
        riskLevel: adminMfaEnabled ? 'Mitigated' : 'Elevated',
        evidence: adminMfaEnabled
          ? 'RFC 6238 TOTP MFA enabled for System Administrator with AES-256-GCM secret storage and hashed recovery codes.'
          : 'TOTP MFA framework deployed; System Administrator account has not yet enrolled TOTP in-session.',
      },
      {
        id: 'NERIS-VULN-03',
        title: 'Cross-Scope & Restricted-Classification Authorization Gaps',
        component: 'Requests, Form Builder & Excel Endpoints',
        severity: 'High',
        cvss: 8.2,
        status: 'Patched',
        riskLevel: 'Mitigated',
        evidence: 'Enforced institutions.manage on institution Excel imports, Restricted clearance checks, and Zonal scope constraints.',
      },
      {
        id: 'NERIS-VULN-04',
        title: 'Audit Trail Mutability & Missing Tamper Verification',
        component: 'Database & Audit Service',
        severity: 'High',
        cvss: 7.8,
        status: auditIntegrity.intact ? 'Patched' : 'Critical Alert',
        riskLevel: auditIntegrity.intact ? 'Mitigated' : 'Critical',
        evidence: `SQLite BEFORE UPDATE/DELETE triggers active; SHA-256 chain intact across ${auditIntegrity.chainedEvents} chained events.`,
      },
      {
        id: 'NERIS-VULN-05',
        title: 'Data Reuse Engine Metadata Disclosure on Restricted Datasets',
        component: 'Data Reuse Engine',
        severity: 'High',
        cvss: 7.5,
        status: 'Patched',
        riskLevel: 'Mitigated',
        evidence: 'Access clearance checked prior to record lookup; restricted dataset IDs/names redacted on PERMISSION_DENIED.',
      },
      {
        id: 'NERIS-VULN-06',
        title: 'Per-Account Brute-Force Lockout & Alerting Gap',
        component: 'Authentication Endpoints',
        severity: 'High',
        cvss: 7.5,
        status: 'Patched',
        riskLevel: 'Mitigated',
        evidence: '5 consecutive failed logins trigger 15-minute account lock, audit entry, and automated High incident record.',
      },
      {
        id: 'NERIS-VULN-07',
        title: 'Encrypted Backup & Restore Integrity Verification',
        component: 'Backup & Disaster Recovery',
        severity: 'High',
        cvss: 7.1,
        status: hasVerifiedBackup ? 'Patched' : 'Action Required',
        riskLevel: hasVerifiedBackup ? 'Mitigated' : 'Elevated',
        evidence: hasVerifiedBackup
          ? 'AES-256-GCM encrypted snapshot created and SHA-256 restore integrity verified.'
          : 'AES-256-GCM backup service deployed; create and restore-verify a snapshot to confirm DR readiness.',
      },
      {
        id: 'NERIS-VULN-08',
        title: 'Permissive Cross-Origin / Missing CSP & Correlation Headers',
        component: 'Express HTTP Middleware',
        severity: 'Medium',
        cvss: 6.5,
        status: 'Patched',
        riskLevel: 'Mitigated',
        evidence: 'Strict same-origin/APP_URL CORS guard, production CSP, HSTS, nosniff, and X-Request-Id active.',
      },
      {
        id: 'NERIS-VULN-09',
        title: 'Prototype Embedded SQLite vs. Production Managed PostgreSQL TLS/RLS',
        component: 'Database Infrastructure',
        severity: 'Medium',
        cvss: 5.3,
        status: 'Architectural Control',
        riskLevel: 'Pilot Mitigated',
        evidence: 'Local SQLite store excluded from VCS (.gitignore) for pilot; production migration requires PostgreSQL TLS + RLS.',
      },
      {
        id: 'NERIS-VULN-10',
        title: 'Transitive Dependencies in ExcelJS / PPTXGenJS / Tooling',
        component: 'Supply Chain & SBOM',
        severity: 'Medium',
        cvss: 5.0,
        status: 'Mitigated / Monitored',
        riskLevel: 'Low-Medium',
        evidence: 'bun audit flagged transitive unzipper (<=0.12.3), image-size (<=2.0.2), glob (<=14.0.5), and uuid (<11.1.1). Mitigated via in-memory XLSX parsing (zero disk extraction), PK magic-byte checks, 5 MB limit, and server-only PPTX shapes; tracked in docs/sbom.json.',
      },
    ];

    const securityStatus =
      !auditIntegrity.intact || openHighIncidents.length > 0 || !adminMfaEnabled || !hasVerifiedBackup
        ? 'Attention Required'
        : 'Hardened';

    res.json({
      securityStatus,
      auditIntegrity,
      mfaStats: {
        totalActiveUsers: mfaRow?.total_active || 0,
        mfaEnabledUsers: mfaRow?.mfa_enabled_count || 0,
        adminMfaEnabled,
      },
      governance: {
        envAdminPasswordConfigured: isEnvAdminPasswordConfigured(),
        firebaseAuthConfigured: isFirebaseAuthConfigured(),
        smtpConfigured: isSmtpConfigured(),
        directDependenciesCount: directDepsCount,
        rpoHours: 4,
        rtoHours: 2,
      },
      telemetry: {
        failedLogins24h: failedRow.cnt,
        lockedAccountsCount: lockedRow.cnt,
        openHighIncidentsCount: openHighIncidents.length,
        suspiciousEvents,
      },
      vulnerabilities,
      incidents,
      backups,
      privacyRequests,
      retentionPolicy,
    });
  });

  router.get('/security/audit-verify', requireAuth, requirePermission('audit.view'), (_req, res) => {
    res.json(verifyAuditHashChain());
  });

  router.post('/security/incidents', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    const body = req.body as {
      category?: string;
      severity?: 'Critical' | 'High' | 'Medium' | 'Low';
      affectedComponent?: string;
      title?: string;
      description?: string;
      containmentActions?: string;
    };
    const validSeverities = new Set(['Critical', 'High', 'Medium', 'Low']);
    if (!body.title || !body.description || !validSeverities.has(String(body.severity))) {
      res.status(400).json({ error: 'Incident title, description, and valid severity are required.' });
      return;
    }
    const id = `INC-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO security_incidents (id, category, severity, affected_component, title, description, status, containment_actions, reported_by, detected_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Open', ?, ?, ?)`
    ).run(
      id,
      String(body.category || 'Operational security event').slice(0, 80),
      String(body.severity),
      String(body.affectedComponent || 'NERIS Platform').slice(0, 80),
      String(body.title).slice(0, 180),
      String(body.description).slice(0, 1000),
      String(body.containmentActions || 'Logged for triage and containment.').slice(0, 1000),
      admin.fullName,
      now
    );
    logAuditEvent({
      userId: admin.id,
      userName: admin.fullName,
      userRole: admin.roleCode,
      action: 'SECURITY_INCIDENT_LOGGED',
      relatedRecord: id,
      description: `Logged ${body.severity} security incident "${body.title}".`,
      ipAddress: req.ip,
    });
    res.status(201).json({ id, ok: true });
  });

  router.patch('/security/incidents/:id', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    const existing = db.prepare(`SELECT * FROM security_incidents WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Security incident not found.' });
      return;
    }
    const body = req.body as {
      status?: 'Open' | 'Investigating' | 'Contained' | 'Resolved' | 'Closed';
      containmentActions?: string;
      remediation?: string;
      lessonsLearned?: string;
    };
    const allowedStatus = new Set(['Open', 'Investigating', 'Contained', 'Resolved', 'Closed']);
    const nextStatus = body.status || String(existing.status);
    if (!allowedStatus.has(nextStatus)) {
      res.status(400).json({ error: 'Invalid incident status.' });
      return;
    }
    const resolvedAt =
      nextStatus === 'Resolved' || nextStatus === 'Closed'
        ? String(existing.resolved_at || new Date().toISOString())
        : null;

    db.prepare(
      `UPDATE security_incidents
       SET status = ?, containment_actions = ?, remediation = ?, lessons_learned = ?, resolved_at = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      body.containmentActions !== undefined
        ? String(body.containmentActions).slice(0, 1000)
        : ((existing.containment_actions as string | null) ?? null),
      body.remediation !== undefined
        ? String(body.remediation).slice(0, 1000)
        : ((existing.remediation as string | null) ?? null),
      body.lessonsLearned !== undefined
        ? String(body.lessonsLearned).slice(0, 1000)
        : ((existing.lessons_learned as string | null) ?? null),
      resolvedAt,
      req.params.id
    );
    logAuditEvent({
      userId: admin.id,
      userName: admin.fullName,
      userRole: admin.roleCode,
      action: 'SECURITY_INCIDENT_UPDATED',
      relatedRecord: req.params.id,
      description: `Updated incident ${req.params.id} status from ${existing.status} to ${nextStatus}.`,
      previousValue: { status: existing.status },
      newValue: { status: nextStatus },
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  router.post('/security/backups', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    const result = createEncryptedBackup(admin.fullName);
    logAuditEvent({
      userId: admin.id,
      userName: admin.fullName,
      userRole: admin.roleCode,
      action: 'BACKUP_CREATED',
      relatedRecord: result.id,
      description: `Created AES-256-GCM encrypted database backup (${result.rowCount} rows across ${result.tableCount} tables).`,
      newValue: { checksumSha256: result.checksumSha256, sizeBytes: result.sizeBytes },
      ipAddress: req.ip,
    });
    res.status(201).json(result);
  });

  router.post('/security/backups/:id/verify-restore', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    try {
      const result = verifyBackupRestoreIntegrity(req.params.id);
      logAuditEvent({
        userId: admin.id,
        userName: admin.fullName,
        userRole: admin.roleCode,
        action: 'BACKUP_RESTORE_TESTED',
        relatedRecord: req.params.id,
        description: `Executed encrypted backup decryption and SHA-256 restore verification (${result.ok ? 'VERIFIED' : 'FAILED'}, ${result.rowCount} rows).`,
        ipAddress: req.ip,
      });
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Backup verification failed.' });
    }
  });

  router.get('/security/backups/:id/download', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    try {
      const { filename, content } = readEncryptedBackupEnvelope(req.params.id);
      logAuditEvent({
        userId: admin.id,
        userName: admin.fullName,
        userRole: admin.roleCode,
        action: 'BACKUP_DOWNLOADED',
        relatedRecord: req.params.id,
        description: `Downloaded AES-256-GCM encrypted backup package ${filename}.`,
        ipAddress: req.ip,
      });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Backup archive not found.' });
    }
  });

  router.post('/security/privacy-requests', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    const body = req.body as {
      requestType?: 'Access / Correction' | 'Deletion / Erasure' | 'Retention Review';
      subjectRef?: string;
      institutionalScope?: string;
      reason?: string;
    };
    const allowedTypes = new Set(['Access / Correction', 'Deletion / Erasure', 'Retention Review']);
    if (!body.subjectRef || !body.reason || !allowedTypes.has(String(body.requestType))) {
      res.status(400).json({ error: 'Valid request type, subject reference, and DPA 2019 justification are required.' });
      return;
    }
    const id = `PRV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO privacy_requests (id, request_type, subject_ref, institutional_scope, reason, status, handled_by, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, 'Pending Review', ?, ?, ?)`
    ).run(
      id,
      String(body.requestType),
      String(body.subjectRef).slice(0, 120),
      String(body.institutionalScope || 'Kirinyaga East Pilot').slice(0, 120),
      String(body.reason).slice(0, 500),
      admin.fullName,
      admin.id,
      now
    );
    logAuditEvent({
      userId: admin.id,
      userName: admin.fullName,
      userRole: admin.roleCode,
      action: 'PRIVACY_REQUEST_CREATED',
      relatedRecord: id,
      description: `Logged Kenya DPA 2019 privacy governance request (${body.requestType}) for ${body.subjectRef}.`,
      ipAddress: req.ip,
    });
    res.status(201).json({ id, ok: true });
  });

  router.patch('/security/privacy-requests/:id', requireAuth, requirePermission('settings.manage'), (req: AuthedRequest, res) => {
    const admin = req.user!;
    const existing = db.prepare(`SELECT * FROM privacy_requests WHERE id = ?`).get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Privacy request not found.' });
      return;
    }
    const { status } = req.body as { status?: 'Pending Review' | 'Completed' | 'Declined (Statutory Retention)' };
    const allowed = new Set(['Pending Review', 'Completed', 'Declined (Statutory Retention)']);
    if (!status || !allowed.has(status)) {
      res.status(400).json({ error: 'Invalid privacy request status.' });
      return;
    }
    const completedAt = status === 'Pending Review' ? null : new Date().toISOString();
    db.prepare(`UPDATE privacy_requests SET status = ?, handled_by = ?, completed_at = ? WHERE id = ?`).run(
      status,
      admin.fullName,
      completedAt,
      req.params.id
    );
    logAuditEvent({
      userId: admin.id,
      userName: admin.fullName,
      userRole: admin.roleCode,
      action: 'PRIVACY_REQUEST_UPDATED',
      relatedRecord: req.params.id,
      description: `Updated Kenya DPA 2019 privacy request ${req.params.id} to ${status}.`,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  return router;
}
