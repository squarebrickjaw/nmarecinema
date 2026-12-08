# Nightmare Cinema — Security Specification & Threat Audit

## 1. Data Invariants
1. **Default Deny**: All unmapped paths are denied read and write access (`match /{document=**}`).
2. **Archivist-Only Writes**: Only verified Admins/Archivists (`isAdmin()` — bootstrapped admin `rmcowen@gmail.com` with `email_verified == true` or UIDs in `/admins/{uid}`) may create, update, or delete `nights`, `chunks`, or `schedule` documents. Any `hostUid` field must equal `request.auth.uid` on creation and remain immutable on update.
3. **Public Published Catalog Only**: Unauthenticated visitors can only read/list `nights`, `chunks`, and `schedule` items where `resource.data.isPublished == true`. Draft/unpublished entries are visible only to `isAdmin()`.
4. **Master Gate for Chunks**: Chat chunks under `/nights/{nightId}/chunks/{chunkId}` require parent `/nights/{nightId}` existence (`exists()`) and `isAdmin()` verification on write, and inherit `isPublished` without calling `get()` inside `allow list`.
5. **Strict Schema & Bounds**: Every document checks `keys().hasAll(...)` + `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update, string `.size()` limits, bounded list lengths (`films.size() <= 6`, `bookmarks.size() <= 12`, `activityBins.size() <= 60`, `messages.size() <= 250`), regex IDs (`driveFileId` when present), and server-verified `request.time` timestamps.

## 2. The "Dirty Dozen" Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Write**: Create `/nights/night_evil` with `request.auth == null`.
2. **Unverified Email Spoof**: Create `/nights/night_spoof` with `email: "rmcowen@gmail.com"` and `email_verified: false`.
3. **Host UID Impersonation**: Create `/nights/night_fake` with `hostUid: "another_user_uid"` != `request.auth.uid`.
4. **Shadow Field Injection**: Create `/nights/night_shadow` including extra field `isOfficial: true`.
5. **ID Poisoning**: Create `/nights/bad$id*with/chars` or >128-char ID failing `isValidId()`.
6. **Client Timestamp Forgery**: Create `/nights/night_time` with client-supplied `createdAt` != `request.time`.
7. **Immortal Field Tampering**: Update `/nights/{nightId}` changing `hostUid` or `createdAt`.
8. **Orphan Chunk Write**: Create `/nights/nonexistent_parent/chunks/0` when parent `/nights/nonexistent_parent` does not exist.
9. **Cross-Owner Chunk Hijack**: User B creates or deletes chunk under User A's `/nights/{nightId}`.
10. **Array Exhaustion (Denial of Wallet)**: Create `/nights/night_big` with `films` array of 50 elements or `activityBins` of 500 elements.
11. **Draft Scraping via List Query**: Unauthenticated user queries `/nights` without `where('isPublished', '==', true)`.
12. **Admin Self-Escalation**: Non-admin user attempts to write `/admins/{myUid}` with `role: 'admin'`.
