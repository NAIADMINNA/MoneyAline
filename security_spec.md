# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Default Deny:** All unmatched paths default to `allow read, write: if false;`.
2. **Singleton Configuration Document:** Only `/app_config/officer_positions` is accessible (`get` publicly for non-PII dropdown metadata; `create`/`update` strictly for verified Admins). Collection-wide `list` queries and `delete` operations on `/app_config` are unconditionally denied.
3. **Zero PII in Public Config:** `/app_config/officer_positions` contains ONLY `positions`, `updatedAt`, and `updatedBy` (opaque UID). No emails, phone numbers, or personal details are stored there.
4. **Strict Admin Authentication & Verification:** Write access requires `request.auth != null`, `request.auth.token.email_verified == true`, and either the bootstrapped admin email (`adjeabna@gmail.com`) or an existing `/admins/{uid}` registry document.
5. **Strict Schema & Bounds:** `positions` must be a list with `1 <= size() <= 100`, `positions[0]` must be a non-empty string `<= 150` chars, `updatedBy` must strictly equal `request.auth.uid` (`^[a-zA-Z0-9_\-]+$`, `<= 128` chars), and `updatedAt` must equal `request.time`.
6. **No Self-Privilege Escalation:** Non-admin users cannot create, update, or delete documents in `/admins/{adminId}`.
7. **Admin-Only Presence Visibility (`/client_presence/{clientId}`):** Active device heartbeats contain zero PII (only opaque `clientId`, generic `deviceLabel` <= 60 chars, bounded `positionsCount` 0..100, bounded `syncedPositionsAtMs`, and server timestamps). Reading, listing, and deleting presence records are strictly restricted to verified Admins (`isAdmin()`). Client writes must match `^dev_[a-zA-Z0-9_\-]+$`, pass strict schema + server timestamp checks, and cannot mutate `clientId` or `createdAt`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
1. **Unauthenticated Write to Config:** Anonymous client attempts `setDoc('/app_config/officer_positions', { positions: ['Hacked'], updatedAt: serverTimestamp(), updatedBy: 'anon' })`.
2. **Unverified Admin Email Spoof:** Authenticated user with `email: 'adjeabna@gmail.com'` and `email_verified: false` attempts to update `/app_config/officer_positions`.
3. **Non-Admin Authenticated Write:** Verified regular user (`other@gmail.com`, not in `/admins`) attempts to update `/app_config/officer_positions`.
4. **Shadow Field Injection (Ghost Field):** Admin attempts to write `{ positions: ['นักวิชาการแรงงาน'], updatedAt: serverTimestamp(), updatedBy: adminUid, isVerified: true }`.
5. **Empty Positions Array:** Admin attempts to write `{ positions: [], updatedAt: serverTimestamp(), updatedBy: adminUid }`.
6. **Unbounded Array Resource Exhaustion (Denial of Wallet):** Admin attempts to write `positions` with 101 items.
7. **Value Poisoning in Array:** Admin attempts to write `{ positions: [12345], updatedAt: serverTimestamp(), updatedBy: adminUid }`.
8. **Oversized Position Title (>150 chars):** Admin attempts to write `{ positions: ['ก'.repeat(200)], updatedAt: serverTimestamp(), updatedBy: adminUid }`.
9. **Identity Spoofing (`updatedBy` Mismatch):** Admin attempts to write `{ positions: ['นักวิชาการแรงงาน'], updatedAt: serverTimestamp(), updatedBy: 'other-uid' }`.
10. **Forged Client Timestamp:** Admin attempts to write `{ positions: ['นักวิชาการแรงงาน'], updatedAt: Timestamp.fromMillis(1000), updatedBy: adminUid }`.
11. **Arbitrary Config ID / Path Poisoning:** Admin attempts to write to `/app_config/other_doc` or `/app_config/../../bad$id`.
12. **Self-Promotion in `/admins`:** Non-admin user attempts `setDoc('/admins/' + uid, { role: 'admin', addedBy: uid, createdAt: serverTimestamp() })`.
13. **Unauthorized Presence Scraping (`list`/`get`):** Unauthenticated or non-admin user attempts `getDocs('/client_presence')`.
14. **Presence Shadow Field / Oversized Label / Forged Timestamp / Immutable `createdAt` Mutation:** Client attempts to inject extra fields, write a 200-char `deviceLabel`, forge `lastSeenAt`, or mutate `createdAt` in `/client_presence/{clientId}`.
