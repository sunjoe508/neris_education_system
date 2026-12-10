import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Configure isolated temporary SQLite database before importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neris-sec-test-'));
process.env.NERIS_DB_PATH = path.join(tmpDir, 'neris-test.db');
process.env.NERIS_TEST_MODE = '1';
process.env.NERIS_MFA_ENCRYPTION_KEY = 'neris-test-mfa-encryption-key-32bytes';
process.env.NERIS_BACKUP_KEY = 'neris-test-backup-encryption-key-32b';
delete process.env.NERIS_ADMIN_PASSWORD;

const { db, initializeDatabaseSchema } = await import('../server/db.ts');
const { seedDatabaseIfEmpty, ensureAdminBootstrapState } = await import('../server/seed.ts');
const { verifyAuditHashChain, createSession } = await import('../server/auth.ts');
const { computeTotpCode } = await import('../server/mfa.ts');
const { parseAndValidateExcelBuffer, sanitizeSpreadsheetCell } = await import('../server/excelService.ts');
const { createAppMiddlewareStack } = await import('../server.ts');
const express = (await import('express')).default;

initializeDatabaseSchema();
seedDatabaseIfEmpty();
ensureAdminBootstrapState();

const app = express();
createAppMiddlewareStack(app);

let server: http.Server;
let baseUrl = '';

async function reqJson(
  urlPath: string,
  options: RequestInit & { token?: string } = {}
): Promise<{ status: number; headers: Headers; body: Record<string, unknown> }> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  const res = await fetch(`${baseUrl}${urlPath}`, { ...options, headers });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { raw: text };
  }
  return { status: res.status, headers: res.headers, body };
}

test.before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1. Unauthenticated access to protected endpoints is rejected with 401', async () => {
  for (const endpoint of ['/api/users', '/api/audit', '/api/security/overview', '/api/auth/outbox', '/api/notifications']) {
    const res = await reqJson(endpoint);
    assert.equal(res.status, 401, `Expected 401 for ${endpoint}`);
  }
});

test('2. First-run System Administrator bootstrap locks permanently after one strong claim', async () => {
  const weak = await reqJson('/api/auth/admin-setup', {
    method: 'POST',
    body: JSON.stringify({ password: 'short' }),
  });
  assert.equal(weak.status, 400);

  const claim = await reqJson('/api/auth/admin-setup', {
    method: 'POST',
    body: JSON.stringify({ password: 'NerisAdmin#2026Strong' }),
  });
  assert.equal(claim.status, 200);

  const secondClaim = await reqJson('/api/auth/admin-setup', {
    method: 'POST',
    body: JSON.stringify({ password: 'AnotherAdmin#2026Strong' }),
  });
  assert.equal(secondClaim.status, 403);
});

test('3. Brute-force protection locks account after 5 consecutive failures and records incident', async () => {
  for (let i = 1; i <= 4; i++) {
    const attempt = await reqJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'sysadmin', password: `WrongPassword${i}` }),
    });
    assert.equal(attempt.status, 401);
  }
  const fifth = await reqJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'sysadmin', password: 'WrongPassword5' }),
  });
  assert.equal(fifth.status, 423);

  // Even valid password must fail while locked
  const duringLock = await reqJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'sysadmin', password: 'NerisAdmin#2026Strong' }),
  });
  assert.equal(duringLock.status, 423);

  // Clear lock in DB for remaining tests and confirm automated incident was logged
  const inc = db.prepare(`SELECT COUNT(*) AS cnt FROM security_incidents WHERE severity = 'High' AND status = 'Investigating'`).get() as { cnt: number };
  assert.ok(inc.cnt >= 1, 'Expected automated High security incident after account lockout');
  db.prepare(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = 'USR-ADMIN'`).run();
});

test('4. TOTP MFA enrollment, challenge verification, and single-use recovery code flow', async () => {
  const loginRes = await reqJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'sysadmin', password: 'NerisAdmin#2026Strong' }),
  });
  assert.equal(loginRes.status, 200);
  const adminToken = String(loginRes.body.token);

  const enroll = await reqJson('/api/auth/mfa/enroll', { method: 'POST', token: adminToken });
  assert.equal(enroll.status, 200);
  const secret = String(enroll.body.secret);
  const setupToken = String(enroll.body.setupToken);

  const badConfirm = await reqJson('/api/auth/mfa/confirm', {
    method: 'POST',
    token: adminToken,
    body: JSON.stringify({ setupToken, code: '000000' }),
  });
  assert.equal(badConfirm.status, 400);

  const liveCode = computeTotpCode(secret);
  const confirm = await reqJson('/api/auth/mfa/confirm', {
    method: 'POST',
    token: adminToken,
    body: JSON.stringify({ setupToken, code: liveCode }),
  });
  assert.equal(confirm.status, 200);
  const recoveryCodes = confirm.body.recoveryCodes as string[];
  assert.equal(recoveryCodes.length, 8);

  // Next login must return mfaRequired: true and NO full session token
  const mfaLogin = await reqJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'sysadmin', password: 'NerisAdmin#2026Strong' }),
  });
  assert.equal(mfaLogin.status, 200);
  assert.equal(mfaLogin.body.mfaRequired, true);
  assert.equal(mfaLogin.body.token, undefined);

  // Verify using single-use recovery code
  const recVerify = await reqJson('/api/auth/mfa/verify', {
    method: 'POST',
    body: JSON.stringify({
      mfaChallengeToken: mfaLogin.body.mfaChallengeToken,
      code: recoveryCodes[0],
    }),
  });
  assert.equal(recVerify.status, 200);
  assert.ok(recVerify.body.token);

  // Reusing the same recovery code must fail
  const mfaLogin2 = await reqJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: 'sysadmin', password: 'NerisAdmin#2026Strong' }),
  });
  const reuseAttempt = await reqJson('/api/auth/mfa/verify', {
    method: 'POST',
    body: JSON.stringify({
      mfaChallengeToken: mfaLogin2.body.mfaChallengeToken,
      code: recoveryCodes[0],
    }),
  });
  assert.equal(reuseAttempt.status, 401);
});

test('5. RBAC, ABAC geographical boundaries, Auditor read-only, and Reuse Engine redaction', async () => {
  // Provision synthetic staff accounts as System Administrator via /api/users
  const adminToken = createSession('USR-ADMIN');
  const createSch = await reqJson('/api/users', {
    method: 'POST',
    token: adminToken,
    body: JSON.stringify({
      fullName: 'Test School Principal',
      email: 'principal.baragwi@synthetic.edu',
      username: 'test.school',
      password: 'PilotStaff#2026Strong',
      roleCode: 'SCHOOL_USER',
      department: 'Baragwi High School',
      scopeLevel: 'institution',
      scopeCounty: 'Kirinyaga County',
      scopeSubCounty: 'Kirinyaga East',
      scopeZone: 'Baragwi',
      scopeInstitutionId: 'INST-004',
    }),
  });
  assert.equal(createSch.status, 201);

  const createZone = await reqJson('/api/users', {
    method: 'POST',
    token: adminToken,
    body: JSON.stringify({
      fullName: 'Test Kabare Zonal Officer',
      email: 'zonal.kabare@synthetic.edu',
      username: 'test.kabare',
      password: 'PilotStaff#2026Strong',
      roleCode: 'ZONAL_OFFICER',
      department: 'Kabare Zone Office',
      scopeLevel: 'zone',
      scopeCounty: 'Kirinyaga County',
      scopeSubCounty: 'Kirinyaga East',
      scopeZone: 'Kabare',
    }),
  });
  assert.equal(createZone.status, 201);

  const createAud = await reqJson('/api/users', {
    method: 'POST',
    token: adminToken,
    body: JSON.stringify({
      fullName: 'Test Compliance Auditor',
      email: 'auditor@synthetic.edu',
      username: 'test.auditor',
      password: 'PilotStaff#2026Strong',
      roleCode: 'AUDITOR',
      department: 'Internal Audit Unit',
      scopeLevel: 'national',
    }),
  });
  assert.equal(createAud.status, 201);

  const schoolToken = createSession(String(createSch.body.id));
  const zonalToken = createSession(String(createZone.body.id));
  const auditorToken = createSession(String(createAud.body.id));

  // School User blocked from Restricted datasets, Audit, Security Center, and Institution Excel Imports
  const schoolAudit = await reqJson('/api/security/overview', { token: schoolToken });
  assert.equal(schoolAudit.status, 403);

  const schoolExcelInst = await reqJson('/api/excel/template/institutions', { token: schoolToken });
  assert.equal(schoolExcelInst.status, 403);

  const schoolReuseRestricted = await reqJson('/api/reuse/assess', {
    method: 'POST',
    token: schoolToken,
    body: JSON.stringify({
      reportingPeriod: '2026',
      targetScope: { institutionIds: ['INST-001'] },
      requiredIndicators: [
        { indicatorKey: 'tsc_teachers_count', label: 'TSC Teachers', definition: 'TSC count', unit: 'Staff' },
      ],
    }),
  });
  assert.equal(schoolReuseRestricted.status, 403);

  // Zonal Officer (Kabare) cannot target Baragwi Zone in Reuse / Forms / Reports / Requests
  const zonalBadReport = await reqJson('/api/documents/generate', {
    method: 'POST',
    token: zonalToken,
    body: JSON.stringify({ title: 'Cross Zone', format: 'pdf', reportingPeriod: '2026', zoneFilter: 'Baragwi' }),
  });
  assert.equal(zonalBadReport.status, 403);

  const zonalBadReq = await reqJson('/api/requests', {
    method: 'POST',
    token: zonalToken,
    body: JSON.stringify({
      title: 'Restricted Test',
      purpose: 'Unauthorized restricted request',
      reportingPeriod: '2026',
      classification: 'Restricted',
      targetScope: { county: 'Kirinyaga County', subCounty: 'Kirinyaga East', zones: ['Kabare'], categories: [] },
      requiredIndicators: [{ indicatorKey: 'x', label: 'X', definition: 'X', unit: 'Units', dataType: 'integer' }],
      deadline: '2026-12-30',
    }),
  });
  assert.equal(zonalBadReq.status, 403);

  // Reuse Engine redacts Restricted dataset metadata for Zonal Officer
  const zonalReuseRestricted = await reqJson('/api/reuse/assess', {
    method: 'POST',
    token: zonalToken,
    body: JSON.stringify({
      reportingPeriod: '2026',
      targetScope: { zones: ['Kabare'] },
      requiredIndicators: [
        { indicatorKey: 'ict_teachers_count', label: 'ICT Teachers', definition: 'Number of qualified teachers handling Computer Studies or STEM ICT', unit: 'Staff' },
      ],
    }),
  });
  assert.equal(zonalReuseRestricted.status, 200);
  const report = zonalReuseRestricted.body.report as { rows: Array<Record<string, unknown>> };
  const inst1Row = report.rows.find((r) => r.institutionId === 'INST-001');
  assert.ok(inst1Row);
  assert.equal(inst1Row.decisionStatus, 'PERMISSION_DENIED');
  assert.equal(inst1Row.existingRecordId, null);
  assert.equal(inst1Row.existingDatasetName, null);

  // Auditor can read Security Center & Audit, but cannot mutate settings or incidents
  const audRead = await reqJson('/api/security/overview', { token: auditorToken });
  assert.equal(audRead.status, 200);
  const audMutate = await reqJson('/api/security/incidents', {
    method: 'POST',
    token: auditorToken,
    body: JSON.stringify({ title: 'Test', severity: 'Low', description: 'Should fail' }),
  });
  assert.equal(audMutate.status, 403);
});

test('6. SQLite audit log immutability triggers & SHA-256 hash chain verification', async () => {
  const adminToken = createSession('USR-ADMIN');

  assert.throws(() => {
    db.prepare(`UPDATE audit_events SET description = 'tampered' WHERE id = 'AUD-0001'`).run();
  }, /append-only/i);

  assert.throws(() => {
    db.prepare(`DELETE FROM audit_events WHERE id = 'AUD-0001'`).run();
  }, /append-only|cannot be deleted/i);

  const chain = verifyAuditHashChain();
  assert.equal(chain.intact, true);

  const verifyApi = await reqJson('/api/security/audit-verify', { token: adminToken });
  assert.equal(verifyApi.status, 200);
  assert.equal(verifyApi.body.intact, true);
});

test('7. Encrypted AES-256-GCM backup creation and SHA-256 restore integrity verification', async () => {
  const adminToken = createSession('USR-ADMIN');
  const created = await reqJson('/api/security/backups', { method: 'POST', token: adminToken });
  assert.equal(created.status, 201);
  const backupId = String(created.body.id);

  const verified = await reqJson(`/api/security/backups/${backupId}/verify-restore`, {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.ok, true);
  assert.equal(verified.body.checksumMatch, true);

  // Clean up test backup artifact generated inside workspace data/backups
  const overview = await reqJson('/api/security/overview', { token: adminToken });
  const backups = overview.body.backups as Array<{ id: string; filename: string }>;
  const match = backups.find((b) => b.id === backupId);
  if (match) {
    const bkpPath = path.resolve(process.cwd(), 'data', 'backups', path.basename(match.filename));
    if (fs.existsSync(bkpPath)) fs.unlinkSync(bkpPath);
  }
});

test('8. Malicious upload rejection, formula injection sanitization, SQLi & CORS origin rejection', async () => {
  const adminToken = createSession('USR-ADMIN');

  // Non-ZIP Excel rejection
  await assert.rejects(
    async () => {
      await parseAndValidateExcelBuffer(Buffer.from('MZ_FAKE_EXE_PAYLOAD'), 'submissions', {}, new Set());
    },
    /Invalid file signature/
  );

  // Formula injection neutralization
  assert.equal(sanitizeSpreadsheetCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(sanitizeSpreadsheetCell('@SUM(1+1)'), "'@SUM(1+1)");

  // SQLi payload safely treated as literal search text (no error, no injection)
  const sqliSearch = await reqJson(`/api/search?q=${encodeURIComponent("' OR 1=1; DROP TABLE users;--")}`, {
    token: adminToken,
  });
  assert.equal(sqliSearch.status, 200);
  const usersStillExist = db.prepare(`SELECT COUNT(*) AS cnt FROM users`).get() as { cnt: number };
  assert.ok(usersStillExist.cnt >= 4);

  // Foreign CORS origin rejected on /api
  const corsReject = await reqJson('/api/health', {
    headers: { Origin: 'https://evil-attacker.example.com' },
  });
  assert.equal(corsReject.status, 403);
  assert.equal(corsReject.headers.get('access-control-allow-origin'), null);
  assert.equal(corsReject.headers.get('x-content-type-options'), 'nosniff');
});
