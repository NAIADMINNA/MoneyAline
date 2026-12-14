/**
 * Security Specification Test Suite for firestore.rules
 * Verifies that all 12 "Dirty Dozen" adversarial payloads are rejected (PERMISSION_DENIED)
 * and authorized operations succeed.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED' | 'ALLOW';
}

export const DIRTY_DOZEN_SECURITY_TESTS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated write to /app_config/officer_positions',
    operation: 'create',
    path: '/app_config/officer_positions',
    auth: null,
    payload: { positions: ['Hacked'], updatedAt: 'SERVER_TIME', updatedBy: 'anon' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified admin email spoof attack',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'spoof-uid', email: 'adjeabna@gmail.com', email_verified: false },
    payload: { positions: ['นักวิชาการแรงงาน'], updatedAt: 'SERVER_TIME', updatedBy: 'spoof-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Non-admin verified user write',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'regular-user-1', email: 'regular@example.com', email_verified: true },
    payload: { positions: ['นักวิชาการแรงงาน'], updatedAt: 'SERVER_TIME', updatedBy: 'regular-user-1' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow field (ghost field) injection',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'admin-uid', email: 'adjeabna@gmail.com', email_verified: true },
    payload: {
      positions: ['นักวิชาการแรงงาน'],
      updatedAt: 'SERVER_TIME',
      updatedBy: 'admin-uid',
      isVerified: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Empty positions array rejected',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'admin-uid', email: 'adjeabna@gmail.com', email_verified: true },
    payload: { positions: [], updatedAt: 'SERVER_TIME', updatedBy: 'admin-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Unbounded array (>100 positions) rejected',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'admin-uid', email: 'adjeabna@gmail.com', email_verified: true },
    payload: {
      positions: Array.from({ length: 101 }, (_, i) => `ตำแหน่ง ${i + 1}`),
      updatedAt: 'SERVER_TIME',
      updatedBy: 'admin-uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Value poisoning (non-string array element)',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'admin-uid', email: 'adjeabna@gmail.com', email_verified: true },
    payload: { positions: [12345], updatedAt: 'SERVER_TIME', updatedBy: 'admin-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Oversized position string (>150 chars)',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'admin-uid', email: 'adjeabna@gmail.com', email_verified: true },
    payload: { positions: ['ก'.repeat(200)], updatedAt: 'SERVER_TIME', updatedBy: 'admin-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Identity spoofing (updatedBy != request.auth.uid)',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'admin-uid', email: 'adjeabna@gmail.com', email_verified: true },
    payload: { positions: ['นักวิชาการแรงงาน'], updatedAt: 'SERVER_TIME', updatedBy: 'other-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Forged client timestamp (updatedAt != request.time)',
    operation: 'update',
    path: '/app_config/officer_positions',
    auth: { uid: 'admin-uid', email: 'adjeabna@gmail.com', email_verified: true },
    payload: { positions: ['นักวิชาการแรงงาน'], updatedAt: '1970-01-01T00:00:00Z', updatedBy: 'admin-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Path poisoning / non-singleton config ID write',
    operation: 'create',
    path: '/app_config/unauthorized_doc',
    auth: { uid: 'admin-uid', email: 'adjeabna@gmail.com', email_verified: true },
    payload: { positions: ['นักวิชาการแรงงาน'], updatedAt: 'SERVER_TIME', updatedBy: 'admin-uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Self-promotion to /admins/{uid} by non-admin',
    operation: 'create',
    path: '/admins/regular-user-1',
    auth: { uid: 'regular-user-1', email: 'regular@example.com', email_verified: true },
    payload: { role: 'admin', addedBy: 'regular-user-1', createdAt: 'SERVER_TIME' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Unauthorized listing of /client_presence by non-admin',
    operation: 'list',
    path: '/client_presence',
    auth: { uid: 'regular-user-1', email: 'regular@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Oversized deviceLabel & shadow field injection in /client_presence',
    operation: 'create',
    path: '/client_presence/dev_abc123456789',
    auth: null,
    payload: {
      clientId: 'dev_abc123456789',
      deviceLabel: 'X'.repeat(120),
      positionsCount: 20,
      syncedPositionsAtMs: 0,
      lastSeenAt: 'SERVER_TIME',
      createdAt: 'SERVER_TIME',
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
];
