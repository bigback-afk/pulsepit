import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole, isSuperadmin, hasAdminPermission, type AdminPermission } from '@/lib/admin-access';

export async function requireUser() {
  const s = await getSession();
  if (!s) redirect('/login');
  return s;
}

export async function requireAdmin(permission: AdminPermission = 'dashboard.view') {
  const s = await requireUser();
  const user = await prisma.user.findUnique({ where: { id: s.userId }, select: { role: true } });
  if (!isStaffRole(user?.role) || !(await hasAdminPermission(user?.role, permission, user?.id))) redirect('/admin');
  return s;
}

export async function requireSuperadmin() {
  const s = await requireUser();
  const user = await prisma.user.findUnique({ where: { id: s.userId }, select: { role: true } });
  if (!isSuperadmin(user?.role)) redirect('/admin');
  return s;
}
