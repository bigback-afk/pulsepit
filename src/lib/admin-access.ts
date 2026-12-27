import { prisma } from '@/lib/prisma';

export function isStaffRole(role: string | null | undefined): boolean {
  return role === 'admin' || role === 'superadmin';
}

export function isSuperadmin(role: string | null | undefined): boolean {
  return role === 'superadmin';
}

export const ADMIN_PERMISSION_CATALOG = [
  { key: 'dashboard.view', label: 'View operations dashboard', group: 'Operations', description: 'Open the admin overview and operational KPIs.' },
  { key: 'analytics.view', label: 'View analytics', group: 'Analytics', description: 'Read platform usage, trade and operational analytics.' },
  { key: 'users.view', label: 'View user directory', group: 'Users', description: 'Search users and review account metadata.' },
  { key: 'users.manage', label: 'Manage user accounts', group: 'Users', description: 'Unlock accounts, suspend accounts and revoke sessions.' },
  { key: 'kyc.view', label: 'View KYC cases', group: 'Compliance', description: 'View identity case metadata and review queues.' },
  { key: 'kyc.review', label: 'Review KYC cases', group: 'Compliance', description: 'Approve, reject or request review of identity cases.' },
  { key: 'support.manage', label: 'Manage support tickets', group: 'Support', description: 'Respond to tickets and update their status.' },
  { key: 'moderation.manage', label: 'Manage moderation queue', group: 'Trust & safety', description: 'Resolve reports and quarantine reported tokens.' },
  { key: 'bots.view', label: 'View bot catalogue', group: 'Automation', description: 'Review bot profiles and published metadata.' },
  { key: 'bots.manage', label: 'Manage bot catalogue', group: 'Automation', description: 'Edit bot strategy settings and published status.' },
  { key: 'integrations.view', label: 'View integrations', group: 'Platform', description: 'Inspect integration readiness and provider configuration status.' },
] as const;

export type AdminPermission = typeof ADMIN_PERMISSION_CATALOG[number]['key'];
export const DEFAULT_ADMIN_PERMISSIONS: AdminPermission[] = [
  'dashboard.view', 'analytics.view', 'users.view', 'users.manage', 'kyc.view',
  'kyc.review', 'support.manage', 'moderation.manage', 'bots.view', 'integrations.view',
];

/** Root authority bypasses configurable admin grants. Standard admins use the DB-backed allow-list. */
export async function hasAdminPermission(role: string | null | undefined, permission: AdminPermission, userId?: number): Promise<boolean> {
  if (role === 'superadmin') return true;
  if (role !== 'admin' || !userId) return false;
  const staffGate = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true, isBootstrapAdmin: true, staffKycRequired: true, staffKycVerifiedAt: true } });
  if (!staffGate || staffGate.role !== 'admin' || staffGate.status !== 'active') return false;
  if (!staffGate.isBootstrapAdmin && staffGate.staffKycRequired && !staffGate.staffKycVerifiedAt) return false;
  const row = await prisma.platformSetting.findUnique({ where: { key: 'admin_role_permissions' }, select: { value: true } });
  if (!row) return DEFAULT_ADMIN_PERMISSIONS.includes(permission);
  try {
    const parsed: unknown = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return permission === 'dashboard.view';
    const allowed = new Set(parsed.filter((value): value is string => typeof value === 'string'));
    if (!allowed.has('dashboard.view')) return permission === 'dashboard.view';
    return allowed.has(permission);
  } catch {
    return permission === 'dashboard.view';
  }
}

/** Dangerous sandbox controls are never available in a production runtime. */
export function isAdminTestMode(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.PULSEPIT_ADMIN_TEST_MODE === '1';
}
