# Evently Firestore Security Specification

## 1. Data Invariants
1. **Identity & Privilege Boundary**: A user registering on `/users/{userId}` can ONLY self-register as `ATTENDEE` or `ORGANIZER`. Self-assignment to `STAFF` or `ADMIN` is unconditionally rejected. Role promotion requires `isAdmin()`.
2. **Owner-Only PII Isolation**: `/users/{userId}` documents contain PII (`email`, `phone`) and may ONLY be read by the account owner (`request.auth.uid == userId`) or an Admin.
3. **Immutable Audit Fields**: `createdAt`, `uid`, `organizerId`, and `userId` on existing documents cannot be altered after creation. Timestamps must equal `request.time`.
4. **Atomic Ticket Capacity & Single-Use Check-In**:
   - Events can only be created/modified by their `organizerId` (with `ORGANIZER` or `ADMIN` role) or an `ADMIN`, EXCEPT during confirmed attendee booking transactions where ONLY `ticketTiers` and `updatedAt` change, or Staff check-in transactions where ONLY `checkedInCount` and `updatedAt` change.
   - Tickets cannot be created without an existing parent `Event` and `Booking`, and `isUsed` must start as `false`.
   - Once `isUsed == true` on a ticket (terminal check-in state), it can NEVER be reverted to `false` or checked in a second time (unless overridden by `isAdmin()`).
5. **No Client-Delegated Queries**: Every `allow list` rule evaluates `resource.data` against the caller UID (`userId` / `organizerId`) or verifies `isAdmin()` via O(1) static-path auth/role checks.

## 2. The "Dirty Dozen" Attack Payloads
1. **Self-Privilege Escalation on Signup**: `CREATE /users/u1` with `{ uid: "u1", role: "ADMIN", ... }` by non-admin -> `PERMISSION_DENIED`.
2. **Role Tampering on Profile Update**: `UPDATE /users/u1` changing `{ role: "STAFF" }` by `u1` -> `PERMISSION_DENIED`.
3. **PII Scraping**: `GET /users/u2` or `LIST /users` by `u1` (non-admin) -> `PERMISSION_DENIED`.
4. **Admin Email Spoof**: Request with `token.email == "yogendrababu899@gmail.com"` and `token.email_verified == false` -> `PERMISSION_DENIED`.
5. **Shadow Ghost Field Injection**: `CREATE /events/e1` with extra field `isFeatured: true` -> `PERMISSION_DENIED`.
6. **ID Poisoning / Resource Exhaustion**: `CREATE /events/<2KB string>` or `title` > 140 chars -> `PERMISSION_DENIED`.
7. **Orphaned Ticket Creation**: `CREATE /tickets/t1` referencing non-existent `eventId` or `bookingId` -> `PERMISSION_DENIED`.
8. **Pre-Used Ticket Creation**: `CREATE /tickets/t1` with `isUsed: true` -> `PERMISSION_DENIED`.
9. **Double Check-In / Terminal State Reset**: `UPDATE /tickets/t1` when `resource.data.isUsed == true` attempting to set `isUsed: false` or re-stamp `checkedInAt` by Staff -> `PERMISSION_DENIED`.
10. **Attendee Self-Check-In**: `UPDATE /tickets/t1` setting `isUsed: true` by the attendee (`u1`) instead of Staff/Admin -> `PERMISSION_DENIED`.
11. **Timestamp Forgery**: `CREATE /bookings/b1` with backdated client `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
12. **Cross-User Booking Read**: `LIST /bookings` without filtering to `userId == request.auth.uid` or `organizerId == request.auth.uid` -> `PERMISSION_DENIED`.
