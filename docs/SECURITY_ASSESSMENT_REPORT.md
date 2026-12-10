# NERIS v2.0 Enterprise Cybersecurity Assessment, Hardening & Remediation Report

**System:** NERIS — National Education Resource, Reporting and Intelligence System  
**Concept Creator & Originator:** Joseph Mungai  
**Assessment Date:** 10 December 2026  
**Environment Scope:** Prototype MVP (`React + Vite + Express + Node SQLite + Firebase Auth & Firestore`, Kirinyaga East synthetic pilot dataset)  
**Assessment Frameworks Referenced:** OWASP Top 10 (2021/2025), OWASP ASVS v4.0, OWASP API Security Top 10 (2023), OWASP SAMM, NIST CSF 2.0, NIST SSDF (SP 800-218), CIS Controls v8, ISO/IEC 27001:2022 Annex A principles, and Kenya Data Protection Act (2019) principles.

> **Governance Disclaimer:** Implementing technical and organisational security controls strengthens system posture and aligns architecture with these frameworks, but does **not** constitute formal legal compliance, regulatory accreditation, or ISO/IEC 27001 certification. Live production deployment requires independent external penetration testing, formal DPIA sign-off with the Office of the Data Protection Commissioner (ODPC), and hardened managed PostgreSQL/cloud infrastructure.

---

## 1. Executive Security Summary

This assessment inspected the full NERIS codebase across authentication, session management, role-based and geographical scope authorisation, Data Reuse Engine logic, Excel ingestion/exports, document generation, database schema and triggers, Firestore security rules, Express HTTP middleware, dependency supply chain, encrypted backup/restore workflows, and privacy governance.

Key remediation outcomes implemented and verified during this pass:
- **Multi-Factor Authentication (RFC 6238 TOTP):** Added AES-256-GCM encrypted TOTP enrollment, login challenge enforcement, and SHA-256 hashed single-use recovery codes for `SYSTEM_ADMIN` and Firebase-authenticated institutional users.
- **Brute-Force Protection & Incident Automation:** Added per-account consecutive failure tracking with 15-minute lockouts at 5 failed attempts, uniform error messages against user enumeration, and automated `High` security incident logging.
- **Cryptographic Audit Immutability:** Added SQLite `BEFORE UPDATE` and `BEFORE DELETE` rejection triggers alongside SHA-256 hash chaining (`prev_hash` -> `event_hash`) and a live verification service (`/api/security/audit-verify`).
- **RBAC/ABAC & Data Classification Closure:** Closed authorization gaps across Data Reuse Engine restricted-dataset metadata disclosure, institution Excel bulk import gating (`institutions.manage`), Restricted request creation/status transitions, and Zonal form/request targeting.
- **Transport, Origin & Header Hardening:** Added strict CORS origin allowlisting on `/api/*` (no wildcard `*`), production Content Security Policy (CSP), `X-Request-Id` correlation headers, and automatic `403`/`429` audit telemetry.
- **Encrypted Backup & Restore Verification:** Implemented AES-256-GCM snapshot creation and SHA-256 decryption restore-integrity testing inside path-confined storage (`./data/backups/`).
- **Security & System Health Dashboard + Automated Regression Suite:** Delivered the `Security & Health` dashboard (`SecurityDashboardView.tsx`), CycloneDX SBOM (`docs/sbom.json`), and an 8-test automated security suite (`npm run test:security`, 8/8 passing).

---

## 2. System Threat Model (STRIDE)

| Threat Category | Primary Assets Targeted | Realistic Attack Vector | Implemented Mitigation |
|---|---|---|---|
| **Spoofing** | Admin (`sysadmin`) & Officer accounts | Credential stuffing, brute-force password guessing, forged Firebase tokens | Server-side Firebase ID token verification; `scrypt(N=16384)` hashing; 5-attempt 15-min lockout; TOTP MFA + recovery codes |
| **Tampering** | `audit_events`, `form_submissions`, `data_records`, XLSX imports | Modifying audit trail history, prototype pollution in Excel column maps, unauthorized approval edits | SQLite immutable triggers + SHA-256 hash chain; prototype-key stripping (`__proto__`); institution/zone ownership validation |
| **Repudiation** | Privileged config changes, data exports, approval decisions | Denying approval, form release, or bulk Excel import actions | Append-only hash-chained `audit_events` recording actor ID, role, IP, previous/new snapshots, and file export events |
| **Information Disclosure** | `Restricted` datasets (`DS-STF-2026`), PII emails, outbox verification codes | Reuse Engine probing restricted datasets, cross-zone/cross-school queries, unauthenticated `/api/auth/outbox` | Clearance check before record lookup + metadata redaction; strict `canUserAccessInstitution`; Firestore PII subcollection rules |
| **Denial of Service** | Express API, ExcelJS parser, Reuse Engine | Login floods, oversized `.xlsx` zip bombs, massive indicator arrays | Sliding-window rate limiting (`25/min`), 5 MB / 2,000-row Excel caps, 25-indicator limit & bounded freshness window |
| **Elevation of Privilege** | `SYSTEM_ADMIN` role, `Auditor` read-only role, `SCHOOL_USER` | Self-registering as admin, `SCHOOL_USER` calling institution bulk import, `AUDITOR` mutating state | Admin self-registration blocked; `AUDITOR` blocked on all non-GET mutations; `institutions.manage` enforced on institution Excel routes |

---

## 3. Complete Vulnerability Register (CVSS 4.0 Classification)

| ID | Description | Affected Component | Severity | CVSS 4.0 | Exploitation Conditions | Potential Impact | Remediation Implemented | Status | Verification |
|---|---|---|---|---|---|---|---|---|---|
| **NERIS-VULN-01** | Legacy hardcoded demonstration admin password & weak default seed hashes | `server/seed.ts`, `src/components/LoginView.tsx` | **Critical** | **9.1** | Default installation without `NERIS_ADMIN_PASSWORD` | Full administrative compromise | Startup invalidation of legacy hash, atomic one-time `/api/auth/admin-setup`, env secret option, `scrypt(N=16384)` | **Patched** | `tests/security.test.ts` #2 (Pass) |
| **NERIS-VULN-02** | Missing Multi-Factor Authentication (MFA) for privileged and institutional accounts | `server/auth.ts`, `server/routes.ts`, `server/mfa.ts` | **High** | **8.4** | Compromised password or session takeover | Unauthorized national/county data & user management | RFC 6238 TOTP MFA (`AES-256-GCM` secret, ±1 window), 8 SHA-256 hashed recovery codes, MFA login challenge UI | **Implemented** *(Action required per-user enrollment)* | `tests/security.test.ts` #4 (Pass) |
| **NERIS-VULN-03** | Cross-role / cross-scope authorization gaps on `POST/PATCH /api/requests`, `/api/forms`, and institution Excel import (`/api/excel/validate`, `/commit`) | `server/routes.ts` | **High** | **8.2** | Authenticated `SCHOOL_USER` or `ZONAL_OFFICER` issuing crafted API payloads | Cross-zone requests, unauthorized `Restricted` request creation, or institution import by school user | Enforced `institutions.manage` on institution Excel routes, `hasRestrictedDatasetClearance` on Restricted requests, and Zonal target constraints | **Patched** | `tests/security.test.ts` #5 (Pass) |
| **NERIS-VULN-04** | Audit log lacked cryptographic tamper-evidence and database-level update/delete prevention | `server/db.ts`, `server/auth.ts` | **High** | **7.8** | Direct SQLite write or privileged tampering with audit history | Undetected deletion or alteration of accountability evidence | Added `BEFORE UPDATE` & `BEFORE DELETE` triggers + SHA-256 `prev_hash`/`event_hash` chain & `/api/security/audit-verify` | **Patched** | `tests/security.test.ts` #6 (Pass) |
| **NERIS-VULN-05** | Data Reuse Engine queried records before scope check and returned restricted dataset IDs/names on `PERMISSION_DENIED` | `server/reuseEngine.ts` | **High** | **7.5** | Zonal or non-cleared officer querying restricted indicators via `/api/reuse/assess` | Metadata leakage confirming existence/names of restricted records | Moved `hasInstAccess` before SQL query and redacted all dataset metadata fields on denial | **Patched** | `tests/security.test.ts` #5 (Pass) |
| **NERIS-VULN-06** | Missing per-account brute-force lockout, uniform login telemetry, and session invalidation on password reset | `server/routes.ts`, `server/auth.ts` | **High** | **7.5** | Distributed or sustained password guessing across IP changes | Account takeover via credential guessing; stale sessions remaining valid post-reset | 5-attempt per-account 15-min lockout (`HTTP 423`), automated High incident logging, session revocation on password reset | **Patched** | `tests/security.test.ts` #3 (Pass) |
| **NERIS-VULN-07** | Absence of encrypted backup generation and restore integrity verification | `server/backupService.ts`, `server/routes.ts` | **High** | **7.1** | Database corruption, accidental deletion, or unencrypted disk snapshot exposure | Unrecoverable education data loss or snapshot disclosure | Added AES-256-GCM snapshot service + SHA-256 decryption restore test in path-confined `./data/backups/` | **Implemented** *(Verify snapshot per deployment)* | `tests/security.test.ts` #7 (Pass) |
| **NERIS-VULN-08** | Missing strict CORS origin validation, production CSP, and request correlation IDs | `server.ts` | **Medium** | **6.5** | Cross-origin browser calls to `/api/*` or missing security response headers | Cross-origin probing, weaker script/origin defense-in-depth | Enforced origin allowlist (`403` foreign origin, no `*`), production CSP compatible with Firebase/Google Auth, `X-Request-Id` | **Patched** | `tests/security.test.ts` #8 (Pass) |
| **NERIS-VULN-09** | Embedded local SQLite store used for prototype vs. managed PostgreSQL TLS + Row-Level Security | `server/db.ts`, `docs/schema.sql` | **Medium** | **5.3** | Production scaling beyond single-node prototype | Single-host availability limits & lack of native DB RLS | Excluded `.db` files from VCS (`.gitignore`); documented PostgreSQL TLS + RLS migration path | **Architectural Risk (Pilot Mitigated)** | Code & `.gitignore` inspection |
| **NERIS-VULN-10** | Transitive dependency advisories in `bun audit` (`unzipper <=0.12.3`, `image-size <=2.0.2`, `glob <=14.0.5`, `uuid <11.1.1`) | `package.json`, `bun.lock` | **Medium** | **5.0** | Upstream libraries (`exceljs@4.4.0`, `pptxgenjs@4.0.1`) bundling older transitive packages | Theoretical Zip Slip if archives extracted to disk; DoS on untrusted images | In-memory XLSX buffer parsing only (zero disk extraction), PK ZIP header validation, server-only PPTX shapes | **Mitigated / Monitored** | `bun audit --json` + `docs/sbom.json` |

---

## 4. Infrastructure, Cloud & Database Security Assessment

- **API & Transport Hardening (`server.ts`):** `x-powered-by` disabled; `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin-allow-popups` (preserving Google Sign-In popup compatibility), production `Strict-Transport-Security`, and production `Content-Security-Policy` configured without breaking AI Studio iframe embedding.
- **Database Hardening (`server/db.ts`, `docs/schema.sql`):** Parameterized queries across all routes (`node:sqlite`), foreign-key enforcement (`PRAGMA foreign_keys = ON`), WAL mode, and append-only triggers (`trg_audit_events_no_update`, `trg_audit_events_no_delete`).
- **Firestore Governance (`firestore.rules`):** Verified via `npx eslint firestore.rules` (0 errors); strictly isolates user contact PII in `/userProfiles/{userId}/private/contact`, blocks privilege self-escalation (`roleCode == 'SYSTEM_ADMIN'`), and requires verified Firebase tokens.
- **Environment Boundary Limitation:** The Google AI Studio runtime sandbox does not expose external AWS/GCP/Azure IAM consoles or a live remote PostgreSQL cluster for direct network probing; cloud production controls (VPC isolation, KMS rotation, managed PostgreSQL TLS `sslmode=require`, and Cloud Armor WAF) are specified as pre-go-live deployment requirements.

---

## 5. Secure Software Development, DevSecOps & Supply Chain Controls

- **SBOM (`docs/sbom.json`):** CycloneDX 1.5 manifest generated from verified `node_modules` package versions (22 runtime dependencies, 9 devDependencies) plus transparent advisory triage from `bun audit --json`.
- **Automated Regression Suite (`tests/security.test.ts`):** Runnable via `npm run test:security` inside an isolated temporary database, verifying 8 end-to-end security test groups (unauthenticated access, admin bootstrap locking, brute-force lockout, TOTP MFA & single-use recovery codes, RBAC/ABAC/Auditor isolation, Reuse Engine redaction, SQLite audit triggers & hash chain, AES-256-GCM backup & restore verification, malicious non-ZIP upload rejection, spreadsheet formula escaping, SQLi resistance, and CORS rejection).
- **Static & Rule Verification:** `npm run lint` (`tsc --noEmit`), `npm run build` (`vite build`), `npx eslint firestore.rules`, and `bun audit --json` executed directly on the workspace.

---

## 6. Kenya Data Protection Act (2019) & Privacy Governance

- **Data Minimisation & Purpose Limitation:** Core NERIS principle (*"Reuse first. Update where necessary. Collect only what is missing"*) prevents redundant data collection.
- **Synthetic Pilot Isolation:** All seeded school and staff records are strictly synthetic demonstration entries; no live KEMIS, NEMIS, or KNEC records are connected.
- **Retention Schedule & Subject Rights:** Defined in `system_settings` (`retention_policy_days`: 7 years immutable audit logs, 5 years operational returns, 90 days encrypted backups, 1 day expired session cleanup) alongside tracked `Access / Correction`, `Deletion / Erasure`, and `Retention Review` workflows in `/api/security/privacy-requests`.

---

## 7. Incident Response, Backup & Disaster Recovery Summary

- **Target Objectives:** Recovery Point Objective (**RPO <= 4 hours** via scheduled encrypted snapshots) and Recovery Time Objective (**RTO <= 2 hours**).
- **Backup Security:** Snapshots export all 23 governance and operational tables into JSON compressed/sealed with **AES-256-GCM** and **SHA-256** integrity checksums inside path-confined `./data/backups/` (`0700`/`0600` POSIX permissions).
- **Incident Lifecycle (`security_incidents`):** Supports `Open -> Investigating -> Contained -> Resolved -> Closed` transitions with containment actions, root-cause remediation, and post-incident lessons learned, accessible in the **Security & Health** module.

---

## 8. Prioritised Remediation Roadmap

| Priority | Action Item | Target Owner |
|---|---|---|
| **Immediate (Pre-Pilot)** | Set `NERIS_ADMIN_PASSWORD`, `NERIS_MFA_ENCRYPTION_KEY`, and `NERIS_BACKUP_KEY` via deployment secrets; enroll TOTP MFA on `sysadmin` via Profile -> Two-Factor Auth; run & restore-verify initial encrypted backup. | System Administrator |
| **Short-Term (Pre-Production)** | Migrate runtime storage from single-file SQLite to managed PostgreSQL 16+ (`sslmode=require`, Row-Level Security policies, automated KMS-encrypted offsite snapshots); enable Email/Password + SMTP delivery or institutional SSO. | Cloud / Database Engineer |
| **Medium-Term (Scale-Up)** | Integrate CI/CD pipeline gate running `npm run test:security`, `tsc --noEmit`, `eslint firestore.rules`, and `bun audit`; conduct independent third-party penetration test and ODPC DPIA review prior to nationwide rollout. | DevSecOps & Governance Lead |
