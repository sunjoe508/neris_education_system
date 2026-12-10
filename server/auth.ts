import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';
import type { AuthUser, RoleCode, ScopeLevel } from '../src/types/neris.ts';

const SESSION_TTL_HOURS = 24;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || storedHash.startsWith('!')) return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 6) return false;
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const keyHex = parts[5];
    if (!Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p) || !salt || !/^[0-9a-f]+$/i.test(keyHex)) {
      return false;
    }
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64, { N: n, r, p });
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  }
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex || !/^[0-9a-f]+$/i.test(keyHex)) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function isStrongPassword(password: string): boolean {
  return (
    password.length >= 10 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password)
  );
}

export function verifyEnvAdminPassword(candidate: string): boolean {
  const configured = process.env.NERIS_ADMIN_PASSWORD?.trim();
  if (!configured) return false;
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(configured).digest();
  return crypto.timingSafeEqual(a, b);
}

export function isEnvAdminPasswordConfigured(): boolean {
  return Boolean(process.env.NERIS_ADMIN_PASSWORD && process.env.NERIS_ADMIN_PASSWORD.trim().length > 0);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_HOURS * 60 * 60 * 1000);
  // Opportunistically prune expired sessions
  db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(now.toISOString());
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
  ).run(tokenHash, userId, expires.toISOString(), now.toISOString());
  return rawToken;
}

export function createRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    // Periodically clean stale entries to bound memory
    if (hits.size > 500) {
      for (const [k, v] of hits.entries()) {
        if (v.resetAt <= now) hits.delete(k);
      }
    }
    const existing = hits.get(key);
    if (!existing || existing.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }
    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many authentication attempts. Please wait ${retryAfterSec} seconds before trying again.`,
      });
      return;
    }
    existing.count += 1;
    next();
  };
}

export function loadUserWithPermissions(userId: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT u.*, r.name AS role_name, i.name AS scope_institution_name
       FROM users u
       JOIN roles r ON u.role_code = r.code
       LEFT JOIN institutions i ON u.scope_institution_id = i.id
       WHERE u.id = ?`
    )
    .get(userId) as Record<string, unknown> | undefined;

  if (!row) return null;

  const permRows = db
    .prepare(`SELECT permission_code FROM role_permissions WHERE role_code = ?`)
    .all(row.role_code as string) as Array<{ permission_code: string }>;

  return {
    id: row.id as string,
    fullName: row.full_name as string,
    email: row.email as string,
    username: row.username as string,
    roleCode: row.role_code as RoleCode,
    roleName: row.role_name as string,
    designation: (row.designation as string) || (row.role_name as string),
    department: row.department as string,
    scopeLevel: row.scope_level as ScopeLevel,
    scopeCounty: (row.scope_county as string) || null,
    scopeSubCounty: (row.scope_sub_county as string) || null,
    scopeZone: (row.scope_zone as string) || null,
    scopeInstitutionId: (row.scope_institution_id as string) || null,
    scopeInstitutionName: (row.scope_institution_name as string) || null,
    status: row.status as 'active' | 'pending_verification' | 'suspended',
    emailVerified: Boolean(row.email_verified),
    mfaEnabled: Boolean(row.mfa_enabled),
    permissions: permRows.map((p) => p.permission_code),
    lastLogin: (row.last_login as string) || null,
  };
}

export function computeAuditHash(params: {
  id: string;
  userId: string;
  action: string;
  relatedRecord: string;
  description: string;
  createdAt: string;
  prevHash: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      [
        params.id,
        params.userId,
        params.action,
        params.relatedRecord,
        params.description,
        params.createdAt,
        params.prevHash,
      ].join('|')
    )
    .digest('hex');
}

export function logAuditEvent(params: {
  userId: string;
  userName: string;
  userRole: string;
  action: string;
  relatedRecord: string;
  description: string;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string;
}): void {
  const id = `AUD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const createdAt = new Date().toISOString();
  const prevRow = db
    .prepare(`SELECT event_hash FROM audit_events ORDER BY rowid DESC LIMIT 1`)
    .get() as { event_hash?: string } | undefined;
  const prevHash = prevRow?.event_hash || 'GENESIS';
  const eventHash = computeAuditHash({
    id,
    userId: params.userId,
    action: params.action,
    relatedRecord: params.relatedRecord,
    description: params.description,
    createdAt,
    prevHash,
  });

  db.prepare(
    `INSERT INTO audit_events (id, user_id, user_name, user_role, action, related_record, description, previous_value_json, new_value_json, created_at, prev_hash, event_hash, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    params.userName,
    params.userRole,
    params.action,
    params.relatedRecord,
    params.description,
    params.previousValue !== undefined ? JSON.stringify(params.previousValue) : null,
    params.newValue !== undefined ? JSON.stringify(params.newValue) : null,
    createdAt,
    prevHash,
    eventHash,
    params.ipAddress || null
  );
}

export function verifyAuditHashChain(): {
  intact: boolean;
  totalEvents: number;
  chainedEvents: number;
  legacyUnchainedEvents: number;
  brokenEventId: string | null;
} {
  const rows = db
    .prepare(
      `SELECT id, user_id, action, related_record, description, created_at, prev_hash, event_hash
       FROM audit_events
       ORDER BY rowid ASC`
    )
    .all() as Array<{
    id: string;
    user_id: string;
    action: string;
    related_record: string;
    description: string;
    created_at: string;
    prev_hash: string;
    event_hash: string;
  }>;

  let prevHash = 'GENESIS';
  let chainedEvents = 0;
  let legacyUnchainedEvents = 0;

  for (const r of rows) {
    if (!r.event_hash) {
      legacyUnchainedEvents++;
      continue;
    }
    chainedEvents++;
    const expectedPrev = chainedEvents === 1 && legacyUnchainedEvents > 0 ? 'GENESIS' : prevHash;
    const expectedHash = computeAuditHash({
      id: r.id,
      userId: r.user_id,
      action: r.action,
      relatedRecord: r.related_record,
      description: r.description,
      createdAt: r.created_at,
      prevHash: r.prev_hash,
    });
    if ((r.prev_hash !== expectedPrev && r.prev_hash !== prevHash) || r.event_hash !== expectedHash) {
      return {
        intact: false,
        totalEvents: rows.length,
        chainedEvents,
        legacyUnchainedEvents,
        brokenEventId: r.id,
      };
    }
    prevHash = r.event_hash;
  }

  return {
    intact: true,
    totalEvents: rows.length,
    chainedEvents,
    legacyUnchainedEvents,
    brokenEventId: null,
  };
}

export function recordFailedLoginAttempt(params: {
  userId?: string;
  username?: string;
  roleCode?: string;
  ipAddress?: string;
  reason: string;
}): { locked: boolean; lockedUntil: string | null } {
  const now = new Date();
  const nowIso = now.toISOString();
  if (!params.userId) {
    logAuditEvent({
      userId: 'ANONYMOUS',
      userName: params.username || 'Unknown',
      userRole: 'UNAUTHENTICATED',
      action: 'USER_LOGIN_FAILED',
      relatedRecord: params.username || 'unknown',
      description: `Failed authentication attempt (${params.reason}).`,
      ipAddress: params.ipAddress,
    });
    return { locked: false, lockedUntil: null };
  }

  const row = db
    .prepare(`SELECT failed_login_attempts, full_name FROM users WHERE id = ?`)
    .get(params.userId) as { failed_login_attempts?: number; full_name?: string } | undefined;
  const attempts = Number(row?.failed_login_attempts || 0) + 1;
  const shouldLock = attempts >= 5;
  const lockedUntil = shouldLock ? new Date(now.getTime() + 15 * 60 * 1000).toISOString() : null;

  db.prepare(
    `UPDATE users SET failed_login_attempts = ?, locked_until = COALESCE(?, locked_until), last_failed_login_at = ? WHERE id = ?`
  ).run(attempts, lockedUntil, nowIso, params.userId);

  logAuditEvent({
    userId: params.userId,
    userName: row?.full_name || params.username || 'User',
    userRole: params.roleCode || 'UNKNOWN',
    action: shouldLock ? 'ACCOUNT_LOCKED' : 'USER_LOGIN_FAILED',
    relatedRecord: params.username || params.userId,
    description: shouldLock
      ? `Account temporarily locked for 15 minutes after ${attempts} consecutive failed authentication attempts.`
      : `Failed login attempt #${attempts} (${params.reason}).`,
    ipAddress: params.ipAddress,
  });

  if (shouldLock) {
    db.prepare(
      `INSERT INTO security_incidents (id, category, severity, affected_component, title, description, status, containment_actions, reported_by, detected_at)
       VALUES (?, 'Unauthorised account access', 'High', 'Authentication & Session Control', ?, ?, 'Investigating', ?, 'NERIS Automated Security Monitor', ?)`
    ).run(
      `INC-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      `Repeated Failed Logins — ${params.username || params.userId}`,
      `Account locked automatically after ${attempts} consecutive failed login attempts (${params.reason}).`,
      '15-minute temporary account lockout enforced and logged.',
      nowIso
    );
  }

  return { locked: shouldLock, lockedUntil };
}

export function clearFailedLoginAttempts(userId: string, ipAddress?: string): void {
  db.prepare(
    `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login = ?, last_login_ip = ? WHERE id = ?`
  ).run(new Date().toISOString(), ipAddress || null, userId);
}

export function canUserAccessInstitution(
  user: AuthUser,
  institution: { county: string; subCounty: string; zone: string; id: string }
): boolean {
  if (
    user.roleCode === 'SYSTEM_ADMIN' ||
    user.roleCode === 'NATIONAL_OFFICER' ||
    user.roleCode === 'DATA_STEWARD' ||
    user.roleCode === 'AUDITOR'
  ) {
    return true;
  }
  if (user.scopeLevel === 'county') {
    return !user.scopeCounty || institution.county === user.scopeCounty;
  }
  if (user.scopeLevel === 'sub_county') {
    return (
      (!user.scopeCounty || institution.county === user.scopeCounty) &&
      (!user.scopeSubCounty || institution.subCounty === user.scopeSubCounty)
    );
  }
  if (user.scopeLevel === 'zone') {
    return (
      (!user.scopeSubCounty || institution.subCounty === user.scopeSubCounty) &&
      (!user.scopeZone || institution.zone === user.scopeZone)
    );
  }
  if (user.scopeLevel === 'institution') {
    return institution.id === user.scopeInstitutionId;
  }
  return false;
}

export function hasRestrictedDatasetClearance(user: AuthUser): boolean {
  return [
    'SYSTEM_ADMIN',
    'NATIONAL_OFFICER',
    'COUNTY_OFFICER',
    'SUB_COUNTY_OFFICER',
    'DATA_STEWARD',
    'AUDITOR',
  ].includes(user.roleCode);
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  sessionTokenHash?: string;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!/^[0-9a-f]{64}$/i.test(token)) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const tokenHash = hashToken(token);
  const session = db
    .prepare(`SELECT user_id, expires_at FROM sessions WHERE token_hash = ?`)
    .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

  if (!session || new Date(session.expires_at).getTime() < Date.now()) {
    if (session) {
      db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    }
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  const user = loadUserWithPermissions(session.user_id);
  if (!user || user.status !== 'active' || !user.emailVerified) {
    res.status(403).json({ error: 'Account is unverified, suspended, or unavailable.' });
    return;
  }

  req.user = user;
  req.sessionTokenHash = tokenHash;
  next();
}

export function requirePermission(permissionCode: string) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.user.roleCode === 'AUDITOR' && req.method !== 'GET') {
      res.status(403).json({ error: 'Auditor role has strictly read-only access.' });
      return;
    }
    if (!req.user.permissions.includes(permissionCode)) {
      res.status(403).json({ error: `Permission denied: requires ${permissionCode}.` });
      return;
    }
    next();
  };
}
