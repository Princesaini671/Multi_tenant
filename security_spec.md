# Security Specification — Meridian Multi-Business ERP

## 1. Data Invariants
1. **Strict Multi-Tenant Isolation**: Every member, plan, payment, expense, staff record, WhatsApp log, notification, audit log, and setting belongs exclusively to a single `businessId` under `/businesses/{businessId}/...` and must match `businessId` in document payloads.
2. **Super Admin Exclusivity**: Only the verified Super Admin (`proniqa@gmail.com`) can register new businesses or suspend/delete businesses.
3. **Zero Privilege Escalation**: Regular users cannot self-assign `role: "super_admin"` on `/users/{uid}` or create unauthorized `/businesses/{businessId}/access/{uid}` grants.
4. **Immutable Ownership & Audit Integrity**: `createdAt`, `businessId`, and `createdByUid` / `recordedByUid` cannot be forged or reassigned on updates.
5. **Payment Verification Integrity**: Payment records require valid status enum (`pending`, `verified`, `failed`, `refunded`) and numeric amounts; employees cannot delete verified payment or expense records.
6. **PII Isolation**: Member phone numbers, addresses, and staff salary records are strictly restricted to verified users with active access to that exact `businessId`.

## 2. Dirty Dozen Adversarial Payloads
1. **Unauthenticated Member Read**: Anonymous request reading `/businesses/biz_1/members/mem_1` -> `PERMISSION_DENIED`.
2. **Cross-Tenant Data Theft**: Staff of `biz_1` attempting to read or list `/businesses/biz_2/payments` -> `PERMISSION_DENIED`.
3. **Self-Promoted Super Admin**: Authenticated user creating `/users/{uid}` with `role: "super_admin"` -> `PERMISSION_DENIED`.
4. **Shadow Ghost Field Injection**: Creating a member with extra field `isAdminBypass: true` -> `PERMISSION_DENIED`.
5. **Unverified Email Spoofing**: Request with matching email but `email_verified: false` -> `PERMISSION_DENIED`.
6. **Path ID Poisoning**: Creating a document with a 300-char invalid ID containing `$` or `/` -> `PERMISSION_DENIED`.
7. **Orphaned Business Reference**: Creating a member with mismatched `businessId` inside `/businesses/biz_1/members/m1` -> `PERMISSION_DENIED`.
8. **Negative / Non-Numeric Payment Amount**: Creating a payment with `amount: "1000"` (string instead of number) -> `PERMISSION_DENIED`.
9. **Employee Deleting Payment Ledger**: Non-admin employee attempting `delete` on `/businesses/biz_1/payments/pay_1` -> `PERMISSION_DENIED`.
10. **Employee Altering Business Gateway Settings**: Non-admin employee attempting `update` on `/businesses/biz_1/settings/config` -> `PERMISSION_DENIED`.
11. **Oversized Payload DoW**: Submitting a 200KB string in `member.notes` (exceeding `maxLength: 600`) -> `PERMISSION_DENIED`.
12. **Audit Log Tampering**: Staff attempting to `update` or `delete` an immutable `/businesses/biz_1/auditLogs/log_1` entry -> `PERMISSION_DENIED`.
