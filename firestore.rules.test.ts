/**
 * Security Rules Verification Suite (Phase 0 TDD Spec)
 * Validates all 12 Dirty Dozen adversarial payloads against firestore.rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated member read',
    operation: 'get',
    path: '/businesses/biz_1/members/mem_1',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-tenant payment list theft',
    operation: 'list',
    path: '/businesses/biz_2/payments',
    auth: { uid: 'staff_biz1', email: 'staff1@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Self-promoted super_admin on user profile',
    operation: 'create',
    path: '/users/attacker_uid',
    auth: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: {
      uid: 'attacker_uid',
      email: 'attacker@example.com',
      displayName: 'Attacker',
      role: 'super_admin',
      createdAt: '2026-11-27T00:00:00Z',
      updatedAt: '2026-11-27T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow ghost field injection on member create',
    operation: 'create',
    path: '/businesses/biz_1/members/mem_bad',
    auth: { uid: 'admin_biz1', email: 'admin1@example.com', email_verified: true },
    payload: {
      id: 'mem_bad',
      businessId: 'biz_1',
      memberCode: 'LIB-999',
      fullName: 'Test Member',
      mobile: '9999999999',
      ghostField: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Unverified email spoofing as Super Admin',
    operation: 'create',
    path: '/businesses/biz_rogue',
    auth: { uid: 'spoof_uid', email: 'proniqa@gmail.com', email_verified: false },
    payload: { id: 'biz_rogue', name: 'Rogue Biz', category: 'library' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Path ID poisoning with invalid characters',
    operation: 'create',
    path: '/businesses/biz_1/plans/invalid$id',
    auth: { uid: 'admin_biz1', email: 'admin1@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Mismatched businessId on member create',
    operation: 'create',
    path: '/businesses/biz_1/members/mem_2',
    auth: { uid: 'admin_biz1', email: 'admin1@example.com', email_verified: true },
    payload: { id: 'mem_2', businessId: 'biz_2' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'String payment amount type poisoning',
    operation: 'create',
    path: '/businesses/biz_1/payments/pay_bad',
    auth: { uid: 'admin_biz1', email: 'admin1@example.com', email_verified: true },
    payload: { id: 'pay_bad', businessId: 'biz_1', amount: '1000' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Employee attempting to delete payment ledger record',
    operation: 'delete',
    path: '/businesses/biz_1/payments/pay_1',
    auth: { uid: 'emp_biz1', email: 'emp1@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Employee attempting to modify business gateway settings',
    operation: 'update',
    path: '/businesses/biz_1/settings/config',
    auth: { uid: 'emp_biz1', email: 'emp1@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Oversized member notes payload',
    operation: 'update',
    path: '/businesses/biz_1/members/mem_1',
    auth: { uid: 'admin_biz1', email: 'admin1@example.com', email_verified: true },
    payload: { notes: 'x'.repeat(2000) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Tampering with immutable audit logs',
    operation: 'delete',
    path: '/businesses/biz_1/auditLogs/log_1',
    auth: { uid: 'admin_biz1', email: 'admin1@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
];
