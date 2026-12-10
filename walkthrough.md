# Security Summary

**Reviewed Areas**: Authentication, MFA, API Authorization, Database & Audit Integrity, Backups, Transport Headers, Excel & Document Processing, Firestore Rules, Dependencies  
**Hardening Controls Implemented & Verified**: 19

### Improvements & Protections Added
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Multi-Factor Authentication (MFA) | `server/mfa.ts` | 1 | Accounts relied solely on single-factor credentials without authenticator app verification or recovery codes. | High | Fixed | Added RFC 6238 TOTP enrollment, AES-256-GCM secret protection, 8 hashed single-use recovery codes, and MFA verification challenges for both admin and Firebase sessions (`src/components/LoginView.tsx`, `src/components/LayoutShell.tsx`). |
| Brute-Force Lockouts & Strong Passwords | `server/auth.ts` | 42 | Login routes lacked per-account consecutive failure lockouts, and password updates allowed 8-character passwords without revoking other sessions. | High | Fixed | Enforced 15-minute account lockouts after 5 consecutive failures, automated High incident alerts on lockout, required 10+ character mixed passwords, and invalidated other active sessions on password reset. |
| Tamper-Evident Audit Chain | `server/db.ts` | 265 | Audit records were stored as standard rows without cryptographic chaining or database update/delete blocks. | High | Fixed | Added database triggers rejecting any `UPDATE` or `DELETE` on `audit_events`, SHA-256 hash chaining (`prev_hash` to `event_hash`), and a live integrity verification endpoint (`/api/security/audit-verify`). |
| Cross-Scope & Restricted Request Controls | `server/routes.ts` | 2076 | Request creation, status updates, dynamic form targeting, and institution Excel import routes missed secondary role/scope checks. | High | Fixed | Enforced `institutions.manage` on institution Excel imports, restricted classification clearance checks on requests, zonal boundaries on form/request targeting, and audit logging on template/report downloads. |
| Reuse Engine Metadata Redaction | `server/reuseEngine.ts` | 124 | Dataset queries ran before verifying institution scope, and `PERMISSION_DENIED` responses included restricted dataset IDs and names. | High | Fixed | Checked user scope before querying records and redacted dataset identifiers and names whenever access is denied. |
| Origin Policy & Browser Security Headers | `server.ts` | 12 | API routes lacked explicit cross-origin validation, production Content Security Policy headers, and request correlation IDs. | Medium | Fixed | Added same-origin / `APP_URL` CORS validation (`403` for foreign origins), production CSP compatible with Google Sign-In and workspace preview, `X-Request-Id` headers, and automatic logging on `403`/`429` API responses. |
| Encrypted Backups & Restore Testing | `server/backupService.ts` | 1 | There was no encrypted backup snapshot or automated restore-integrity verification mechanism. | High | Fixed | Added AES-256-GCM encrypted backup snapshots in `./data/backups/` with SHA-256 checksums, decryption restore verification, and download support. |
| Security Governance & Privacy Workflows | `src/modules/SecurityDashboardView.tsx` | 1 | Administrators and Auditors lacked a central view of live security posture, incidents, backups, and data privacy requests. | Medium | Fixed | Added the **Security & Health** dashboard tracking live posture, vulnerability findings, incident containment, encrypted backups, audit chain verification, and Kenya DPA 2019 privacy requests. |
| Public Outbox & Bootstrap Credentials | `server/routes.ts` | 234 | Legacy demo credentials and unauthenticated mail outbox inspection had been resolved in the initial pass and remain enforced. | High | Fixed | Kept atomic first-run admin claim (`/api/auth/admin-setup`), environment secret option, and `users.manage` gating on `/api/auth/outbox`. |
| Upload & Formula Neutralization | `server/excelService.ts` | 23 | Malformed workbooks, unverified extensions, and spreadsheet formula prefixes needed strict validation and escaping. | Medium | Fixed | Preserved PK ZIP header checks, 5 MB size limits, 2,000-row limits, prototype-key filtering, and leading formula character escaping across exports. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Firebase & Google Authentication | `server/firebaseAdmin.ts` | Verifies Firebase ID tokens server-side, confirms email verification status, checks account lockouts, and requires MFA challenge completion when enrolled. |
| Session Tokens & Password Hashing | `server/auth.ts` | Hashes passwords with salted `scrypt` (`N=16384`), stores only SHA-256 hashes of session and MFA challenge tokens, and expires/prunes old sessions automatically. |
| Parameterized Database Access | `server/routes.ts` | Executes all database queries using parameterized bindings with foreign-key constraints and role/geographical boundary filters. |
| Firestore Access Rules | `firestore.rules` | Isolates contact emails in private subcollections, blocks role self-escalation, and verifies cleanly with `npx eslint firestore.rules`. |
| Client Session Storage | `src/lib/api.ts` | Keeps active bearer tokens in JavaScript memory rather than browser storage, minimizing token persistence exposure. |
| Third-Party Packages & SBOM | `docs/sbom.json` | Audited via `bun audit` with installed dependency versions cataloged in `docs/sbom.json`; transitive workbook/image helper advisories are mitigated by in-memory parsing (no disk extraction) and server-controlled outputs. |

## PoC Verification

### Multi-Factor Authentication & Brute-Force Lockout Protection
#### Summary
| Field | Value |
|---|---|
| Area | Authentication & Account Lockout Protection |
| Impact | High |
| Affected Files | `server/auth.ts`, `server/mfa.ts`, `server/routes.ts` |
| Test Scenario | Sending 5 consecutive incorrect passwords to `/api/auth/login`, confirming lockout and automated incident creation, enrolling TOTP MFA via `/api/auth/mfa/enroll` + `/confirm`, verifying login requires an MFA challenge, authenticating with a single-use recovery code, and attempting to reuse that recovery code. |

#### How It Was Fixed
Added per-account consecutive failure tracking that locks accounts for 15 minutes at 5 failed attempts and records a `High` security incident, paired with RFC 6238 TOTP verification and hashed single-use recovery codes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Five invalid passwords arrive at `/api/auth/login` (`server/auth.ts:287`) | Account locked (`423 Locked`) and `INC-*` incident recorded |
| 2 | User enrolls and confirms live 6-digit TOTP code (`server/routes.ts:1110`) | Encrypted secret saved and 8 hashed recovery codes issued |
| 3 | Next sign-in presents valid password (`server/routes.ts:1001`) | Returns `mfaRequired: true` without issuing a session token |
| 4 | First recovery code completes `/api/auth/mfa/verify`; second attempt reuses same code | First succeeds (`200 OK`); replay rejected (`401 Unauthorized`) |

#### Conclusion
**Fix Verified** - Repeated password guessing triggers automatic lockouts, MFA blocks session creation until verified, and recovery codes cannot be replayed.

---

### RBAC, Geographical Boundaries & Reuse Engine Redaction
#### Summary
| Field | Value |
|---|---|
| Area | Role Permissions, Geographical Isolation & Restricted Data Redaction |
| Impact | High |
| Affected Files | `server/routes.ts`, `server/reuseEngine.ts` |
| Test Scenario | Testing `SCHOOL_USER` access to `/api/security/overview`, `/api/excel/template/institutions`, and `/api/reuse/assess`; testing `ZONAL_OFFICER` (Kabare) creating a `Restricted` request, requesting a `Baragwi` PDF report, and probing `ict_teachers_count` on `INST-001`; and testing `AUDITOR` attempting to create an incident. |

#### How It Was Fixed
Enforced `institutions.manage` on institution Excel imports, restricted classification checks on requests, zonal restrictions on reports/requests, read-only enforcement for Auditors, and metadata redaction inside `evaluateDataReuse`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `SCHOOL_USER` requests `/api/security/overview` and `/api/excel/template/institutions` | Rejected with `403 Forbidden` |
| 2 | `ZONAL_OFFICER` requests `Baragwi` report or `Restricted` data request | Rejected with `403 Forbidden` |
| 3 | `ZONAL_OFFICER` assesses `ict_teachers_count` on `INST-001` | Returns `PERMISSION_DENIED` with `existingRecordId: null` and `existingDatasetName: null` |
| 4 | `AUDITOR` reads `/api/security/overview` (`200 OK`) then sends `POST /api/security/incidents` | Mutation rejected with `403 Forbidden` |

#### Conclusion
**Fix Verified** - Users are strictly confined to their role capabilities and geographical scope, and restricted dataset metadata is redacted.

---

### Audit Trail Immutability, Encrypted Backups & Input Hardening
#### Summary
| Field | Value |
|---|---|
| Area | Audit Integrity, Encrypted Backups, Upload Checks & Origin Policy |
| Impact | High |
| Affected Files | `server/db.ts`, `server/backupService.ts`, `server/excelService.ts`, `server.ts` |
| Test Scenario | Running `UPDATE` and `DELETE` against `audit_events`, verifying the SHA-256 hash chain via `/api/security/audit-verify`, creating and restore-verifying an AES-256-GCM backup, parsing a non-ZIP buffer, testing formula escaping, sending a search payload with SQL characters, and sending a foreign `Origin` header to `/api/health`. |

#### How It Was Fixed
Added SQLite append-only triggers and SHA-256 hash chaining, AES-256-GCM backup sealing with SHA-256 restore checks, ZIP signature and formula sanitization in Excel handling, and strict origin checks on `/api/*`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `UPDATE` / `DELETE` attempted on `audit_events` (`server/db.ts:265`) | Blocked by database trigger; `/api/security/audit-verify` returns `intact: true` |
| 2 | Encrypted backup created and checked via `/api/security/backups/:id/verify-restore` | Decryption succeeds and SHA-256 checksum matches (`ok: true`) |
| 3 | Non-ZIP buffer hits `parseAndValidateExcelBuffer`; foreign `Origin` hits `/api/health` | Non-ZIP rejected before parsing; foreign origin rejected with `403 Forbidden` |

#### Conclusion
**Fix Verified** - Audit history is tamper-evident, backups verify cleanly, malicious spreadsheets are rejected, and cross-origin API callers are blocked.
