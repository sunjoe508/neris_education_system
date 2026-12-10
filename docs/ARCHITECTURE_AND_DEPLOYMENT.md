# NERIS v2.0 — Architecture, API & Deployment Guide

**Concept Creator & Originator:** Joseph Mungai  
**Guiding Principle:** *One Trusted Source of Data. Less Repetition. Better Decisions.*  
**Operating Philosophy:** *Reuse First. Update Where Necessary. Collect Only What Is Missing.*  
**Status:** Prototype pending institutional review and approval. Synthetic demonstration data only.

## 1. Directory Structure
- `server.ts` — Express + Vite dev/prod server entrypoint on port 3000
- `server/db.ts` — Relational SQLite schema (WAL mode) matching NERIS v2.0 Document 2 entities
- `server/seed.ts` — Kirinyaga East synthetic pilot dataset (4 zones, 12 institutions, 8 role accounts)
- `server/auth.ts` — `scrypt` password hashing, Bearer session verification, RBAC + geographical scope enforcement
- `server/reuseEngine.ts` — 10-check, 8-status Data Reuse Engine (`REUSABLE`, `UPDATE_REQUIRED`, `DEFINITION_CONFLICT`, `PERIOD_CONFLICT`, `SCOPE_CONFLICT`, `PERMISSION_DENIED`, `NO_RECORD`, `REVIEW_REQUIRED`)
- `server/excelService.ts` — ExcelJS template generation, column mapping, validation, duplicate detection
- `server/reportGenerator.ts` — Automated `.xlsx`, `.docx`, `.pdf`, and `.pptx` document generation
- `server/routes.ts` — Modular REST API (`/api/*`)
- `src/App.tsx` & `src/modules/*` — React + TypeScript enterprise interface
- `docs/schema.sql` — PostgreSQL production reference schema

## 2. Synthetic Demonstration Accounts
All demonstration accounts use password `NerisDemo@2026` (hashed with salted `scrypt`):
- `sysadmin` (`SYSTEM_ADMIN`) — National System Administration
- `national_officer` (`NATIONAL_OFFICER`) — National Planning & Policy
- `county_officer` (`COUNTY_OFFICER`) — Kirinyaga County Scope
- `subcounty_officer` (`SUB_COUNTY_OFFICER`) — Kirinyaga East Sub-County Scope
- `zonal_officer` (`ZONAL_OFFICER`) — Restricted strictly to Kabare Zone
- `school_user` (`SCHOOL_USER`) — Restricted strictly to Kabare Mixed Secondary School
- `data_steward` (`DATA_STEWARD`) — Definitions, Verification & Reuse Governance
- `auditor` (`AUDITOR`) — Strictly Read-Only Audit & Compliance

## 3. Core REST API Endpoints
- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/reset-password`
- `GET /api/dashboard` — Live aggregated metrics & analytics filtered by period, zone, category, and user scope
- `GET/POST/PUT /api/institutions`, `GET /api/institutions/:id/history`
- `GET /api/repository/datasets`, `GET /api/repository/records`, `POST /api/repository/records/:id/verify`
- `POST /api/reuse/assess`, `POST /api/reuse/execute-action`
- `GET/POST /api/requests`, `PATCH /api/requests/:id/status`
- `GET/POST /api/forms`, `PUT /api/forms/:id/version`, `PATCH /api/forms/:id/lifecycle`
- `GET /api/portal/assignments`, `POST /api/portal/assignments/:id/submit`
- `GET /api/excel/template/:type`, `POST /api/excel/validate`, `POST /api/excel/validation-report`, `POST /api/excel/commit`
- `GET /api/documents`, `POST /api/documents/generate`
- `GET /api/approvals`, `POST /api/approvals/:id/decide`
- `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `GET /api/audit` (read-only)
- `GET/POST/PATCH /api/users`, `GET/PUT /api/settings`

## 4. Local Development & Production Deployment
1. `npm install`
2. Configure `.env` from `.env.example` (set `SESSION_SECRET`)
3. `npm run dev` (starts Express + Vite on `http://localhost:3000`)
4. Production build: `npm run build` followed by `npm start`
5. External PostgreSQL / FastAPI migration: Apply `docs/schema.sql` to PostgreSQL 15+ and point service queries at `DATABASE_URL`.
