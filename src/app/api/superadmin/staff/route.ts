import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';

function passwordIsValid(password: string) {
  const minimum = process.env.NODE_ENV === 'production' ? 16 : 14;
  return password.length >= minimum && password.length <= 128 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password);
}

function isUsername(value: string) { return /^[a-z0-9_.-]{3,32}$/.test(value); }
function isEmail(value: string) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value); }

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return null;
  }
  return session;
}

export async function GET() {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const now = new Date();
  const [users, candidates] = await Promise.all([
    prisma.user.findMany({ where: { role: { in: ['admin', 'superadmin'] } }, orderBy: [{ role: 'desc' }, { createdAt: 'asc' }], select: {
      id: true, username: true, fullName: true, email: true, role: true, status: true, mfaEnabled: true, emailVerifiedAt: true, createdAt: true,
      isBootstrapAdmin: true, staffKycRequired: true, staffKycVerifiedAt: true, mustChangePassword: true,
      sessions: { where: { revokedAt: null, expiresAt: { gt: now } }, select: { lastSeenAt: true }, orderBy: { lastSeenAt: 'desc' }, take: 1 },
    } }),
    prisma.user.findMany({ where: { role: 'user', status: 'active', emailVerifiedAt: { not: null } }, orderBy: { createdAt: 'desc' }, take: 200, select: {
      id: true, username: true, fullName: true, email: true, role: true, status: true, mfaEnabled: true, emailVerifiedAt: true, createdAt: true,
      isBootstrapAdmin: true, staffKycRequired: true, staffKycVerifiedAt: true, mustChangePassword: true,
    } }),
  ]);
  return NextResponse.json({
    staff: users.map(u => ({ id: u.id, username: u.username, fullName: u.fullName, email: u.email, role: u.role, status: u.status, mfaEnabled: u.mfaEnabled, emailVerified: Boolean(u.emailVerifiedAt), isBootstrapAdmin: u.isBootstrapAdmin, staffKycRequired: u.staffKycRequired, staffKycVerified: Boolean(u.staffKycVerifiedAt), mustChangePassword: u.mustChangePassword, createdAt: u.createdAt.toISOString(), lastSeenAt: u.sessions[0]?.lastSeenAt.toISOString() ?? null })),
    candidates: candidates.map(u => ({ id: u.id, username: u.username, fullName: u.fullName, email: u.email, role: u.role, status: u.status, mfaEnabled: u.mfaEnabled, emailVerified: Boolean(u.emailVerifiedAt), isBootstrapAdmin: u.isBootstrapAdmin, staffKycRequired: u.staffKycRequired, staffKycVerified: Boolean(u.staffKycVerifiedAt), mustChangePassword: u.mustChangePassword, createdAt: u.createdAt.toISOString(), lastSeenAt: null })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action || (body.role ? 'role_change' : ''));

  if (action === 'create') {
    const username = String(body.username || '').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const fullName = String(body.fullName || '').trim().replace(/\s+/g, ' ');
    const password = String(body.password || '');
    if (!isUsername(username) || !isEmail(email) || fullName.length < 2 || fullName.length > 120 || !passwordIsValid(password)) {
      return NextResponse.json({ error: process.env.NODE_ENV === 'production' ? 'Provide a valid username, email, full name and a 16+ character strong temporary password.' : 'Provide a valid username, email, full name and a 14+ character strong temporary password.' }, { status: 400 });
    }
    const [existingEmail, existingUsername] = await Promise.all([
      prisma.user.findUnique({ where: { email }, select: { id: true } }),
      prisma.user.findUnique({ where: { username }, select: { id: true } }),
    ]);
    if (existingEmail || existingUsername) return NextResponse.json({ error: 'email_or_username_already_exists' }, { status: 409 });
    const created = await prisma.user.create({ data: {
      username, email, fullName, passwordHash: await bcrypt.hash(password, 12), role: 'admin', status: 'active', emailVerifiedAt: new Date(),
      isBootstrapAdmin: false, staffKycRequired: true, staffKycVerifiedAt: null, mustChangePassword: true,
    }, select: { id: true, username: true, email: true, fullName: true, role: true, status: true, createdAt: true } });
    await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'admin_account_created', resource: 'staff_user', resourceId: created.id, severity: 'critical', reason: `Created administrator account ${username}; first-login password change, MFA and staff KYC are required.`, metadata: { username, staffKycRequired: true, mustChangePassword: true }, request: req });
    await prisma.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'staff_user', targetId: created.id, action: 'admin_account_created', reason: `Provisioned ${username}; password is not logged or returned.` } });
    return NextResponse.json({ ok: true, staff: { ...created, emailVerified: true, mfaEnabled: false, isBootstrapAdmin: false, staffKycRequired: true, staffKycVerified: false, mustChangePassword: true, lastSeenAt: null } }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  }

  const userId = Number(body.userId);
  if (!Number.isSafeInteger(userId) || userId < 1 || userId === session.userId) return NextResponse.json({ error: 'valid_other_staff_user_required' }, { status: 400 });
  const target = await prisma.user.findUnique({ where: { id: userId }, select: {
    id: true, role: true, status: true, emailVerifiedAt: true, username: true, email: true, isBootstrapAdmin: true,
    staffKycRequired: true, staffKycVerifiedAt: true, passwordHash: true,
  } });
  if (!target) return NextResponse.json({ error: 'user_not_found' }, { status: 404 });
  if (target.role === 'superadmin') return NextResponse.json({ error: 'superadmin_accounts_are_provisioned_out_of_band' }, { status: 403 });

  if (action === 'reset_password' || action === 'reinstate') {
    const password = String(body.password || '');
    if (target.role !== 'admin' || (action === 'reinstate' && target.status !== 'offboarded') || (action === 'reset_password' && target.status !== 'active')) return NextResponse.json({ error: 'admin_account_state_does_not_allow_password_operation' }, { status: 409 });
    if (!passwordIsValid(password)) return NextResponse.json({ error: process.env.NODE_ENV === 'production' ? 'password_must_be_16_plus_characters_with_mixed_character_classes' : 'password_must_be_14_plus_characters_with_mixed_character_classes' }, { status: 400 });
    await prisma.$transaction(async tx => {
      await tx.user.update({ where: { id: userId }, data: {
        passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true,
        ...(action === 'reinstate' ? { status: 'active', mfaEnabled: false, mfaSecretEnc: null, mfaFailedAttempts: 0, mfaLockedUntil: null, staffKycRequired: true, staffKycVerifiedAt: null } : {}),
        failedLogins: 0, lockedUntil: null,
      } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      if (action === 'reinstate') await tx.staffMfaRecoveryCode.deleteMany({ where: { userId } });
      await tx.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'staff_user', targetId: userId, action: action === 'reinstate' ? 'admin_reinstated' : 'admin_password_reset', reason: action === 'reinstate' ? 'Credentials reissued; first-login password change, MFA and staff KYC are required.' : 'Superadmin rotated administrator password; active sessions were revoked and password change is required.' } });
    });
    await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: action === 'reinstate' ? 'admin_account_reinstated' : 'admin_password_reset', resource: 'staff_user', resourceId: userId, severity: 'critical', reason: action === 'reinstate' ? 'Credentials reissued for previously offboarded admin; MFA and KYC re-enrollment required.' : 'Admin password reset; sessions revoked; new password must be changed at next login.', metadata: { username: target.username, sessionsRevoked: true, mustChangePassword: true }, request: req });
    return NextResponse.json({ ok: true, action, mustChangePassword: true, mfaReenrollmentRequired: action === 'reinstate' });
  }

  if (action === 'offboard') {
    if (target.isBootstrapAdmin) return NextResponse.json({ error: 'original_bootstrap_admin_cannot_be_offboarded' }, { status: 403 });
    const offboardReason = String(body.reason || '').trim().slice(0, 240);
    if (offboardReason.length < 8) return NextResponse.json({ error: 'offboarding_reason_required' }, { status: 422 });
    if (target.role !== 'admin' || target.status === 'offboarded') return NextResponse.json({ error: 'active_admin_account_required' }, { status: 409 });
    await prisma.$transaction(async tx => {
      await tx.user.update({ where: { id: userId }, data: { status: 'offboarded', passwordHash: null, mustChangePassword: false, mfaSecretEnc: null, mfaEnabled: false, mfaFailedAttempts: 0, mfaLockedUntil: null } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.staffMfaRecoveryCode.deleteMany({ where: { userId } });
      await tx.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'staff_user', targetId: userId, action: 'admin_offboarded', reason: `Administrator offboarded. ${offboardReason}. Login password, MFA secret and recovery credentials removed; sessions revoked.`.slice(0, 240) } });
    });
    await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'admin_account_offboarded', resource: 'staff_user', resourceId: userId, severity: 'critical', reason: `Administrator offboarded: ${offboardReason}. Password hash, MFA secret, recovery codes and sessions removed; historical account and audit records retained.`, metadata: { username: target.username, credentialsRemoved: true, sessionsRevoked: true }, request: req });
    return NextResponse.json({ ok: true, offboarded: true, passwordRemoved: true, sessionsRevoked: true });
  }

  if (action !== 'role_change' || !['admin', 'user'].includes(String(body.role))) return NextResponse.json({ error: 'unsupported_staff_action' }, { status: 400 });
  const role = String(body.role);
  if (role === 'admin' && target.role !== 'user') return NextResponse.json({ error: 'only_standard_user_accounts_can_be_promoted' }, { status: 409 });
  if (role === 'admin' && (target.status !== 'active' || !target.emailVerifiedAt)) return NextResponse.json({ error: 'staff_account_must_be_active_and_email_verified' }, { status: 409 });
  const updated = await prisma.$transaction(async tx => {
    const row = await tx.user.update({ where: { id: userId }, data: role === 'admin'
      ? { role: 'admin', isBootstrapAdmin: false, staffKycRequired: true, staffKycVerifiedAt: null, mustChangePassword: true }
      : { role: 'user', staffKycRequired: false, staffKycVerifiedAt: null }, select: { id: true, role: true } });
    if (role === 'user') await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'staff_role', targetId: userId, action: 'role_change', reason: `${target.username || target.email}: ${target.role} -> ${role}` } });
    return row;
  });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'staff_role_changed', resource: 'staff_user', resourceId: userId, severity: 'critical', reason: `${target.role} -> ${role}; admin promotions require new staff KYC and MFA. Sessions revoked when admin access is removed.`, metadata: { staffKycRequired: role === 'admin' }, request: req });
  return NextResponse.json({ ok: true, staff: updated, staffKycRequired: role === 'admin' });
}
