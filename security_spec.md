# NERIS Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. No unauthenticated or unverified-email user (`email_verified != true`) may create, update, or delete any user profile or PII document in Firestore.
2. Self-registration cannot assign `roleCode == 'SYSTEM_ADMIN'`; only the 7 operational/stewardship/school/audit designations are permitted in `userProfiles/{userId}`.
3. PII (`email`) is isolated in `/userProfiles/{userId}/private/contact` and may only be read by the document owner or a verified admin.
4. Once `roleCode` and `scopeLevel` are registered in `userProfiles/{userId}`, a standard user cannot escalate their own role or reassign `uid` or `createdAt`.
5. Every document ID (`userId`, `docId`) must match `^[a-zA-Z0-9_\\-]+$` and stay within `<= 128` characters.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/userProfiles/u1`.
2. Authenticated user with `email_verified: false` attempting `create` on `/userProfiles/{uid}`.
3. Authenticated user attempting to `create` `/userProfiles/{uid}` with `roleCode: "SYSTEM_ADMIN"`.
4. User A attempting to `create` `/userProfiles/userA` with `uid: "userB"` (identity spoofing).
5. User A attempting to `update` `/userProfiles/userA` adding an unallowed shadow key `isAdmin: true`.
6. User A attempting to `update` `/userProfiles/userA` changing `roleCode` from `"SCHOOL_USER"` to `"NATIONAL_OFFICER"`.
7. User A attempting to `update` `/userProfiles/userA` altering `createdAt`.
8. User A attempting to `get` `/userProfiles/userB/private/contact` (cross-user PII read).
9. Any non-admin user attempting `list` on `/userProfiles` without owner filter (blanket read).
10. User attempting `create` with a forged client-side timestamp (`updatedAt != request.time`).
11. User attempting `create` with oversized `fullName` (>120 chars) or junk ID (>128 chars).
12. Non-admin user attempting to write `/admins/{uid}` to self-promote.
