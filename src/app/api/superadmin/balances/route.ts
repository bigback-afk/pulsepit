import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isAdminTestMode, isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';

function controlsEnabled() {
  return isAdminTestMode() && process.env.PAPER_TRADING_ENABLED === '1';
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role)) return NextResponse.json({ error: 'superadmin_required' }, { status: 403 });
  if (!controlsEnabled()) return NextResponse.json({ enabled: false, users: [], message: 'Test balance controls are disabled. They require a non-production runtime, PULSEPIT_ADMIN_TEST_MODE=1 and PAPER_TRADING_ENABLED=1.' });
  const q = String(req.nextUrl.searchParams.get('q') || '').trim().slice(0, 100);
  const users = await prisma.user.findMany({ where: { role: 'user', ...(q ? { OR: [ { email: { contains: q } }, { username: { contains: q } }, { fullName: { contains: q } }, ...( /^\d+$/.test(q) ? [{ id: Number(q) }] : []) ] } : {}) }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, username: true, fullName: true, email: true, status: true, wallets: { where: { asset: 'USD' }, select: { id: true, balance: true, locked: true } } } });
  return NextResponse.json({ enabled: true, users: users.map(user => ({ id: user.id, username: user.username, fullName: user.fullName, email: user.email, status: user.status, balanceUsd: Number(user.wallets[0]?.balance ?? 0), lockedUsd: Number(user.wallets[0]?.locked ?? 0) })) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role)) return NextResponse.json({ error: 'superadmin_required' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (!controlsEnabled()) return NextResponse.json({ error: 'test_balance_controls_disabled' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { userId?: number; direction?: string; amount?: string | number; reason?: string };
  const amountText = String(body.amount ?? '');
  const reason = String(body.reason || '').trim();
  if (!Number.isSafeInteger(body.userId) || !['credit', 'debit'].includes(String(body.direction)) || !/^\d{1,12}(?:\.\d{1,8})?$/.test(amountText) || reason.length < 8 || reason.length > 240) return NextResponse.json({ error: 'invalid_adjustment_require_user_direction_amount_and_reason' }, { status: 400 });
  const amount = new Prisma.Decimal(amountText);
  if (!amount.isFinite() || amount.lte(0) || amount.gt(1000000000)) return NextResponse.json({ error: 'amount_out_of_range' }, { status: 400 });
  const target = await prisma.user.findUnique({ where: { id: Number(body.userId) }, select: { id: true, role: true, email: true, username: true } });
  if (!target || target.role !== 'user') return NextResponse.json({ error: 'user_not_found_or_not_editable' }, { status: 404 });

  const result = await prisma.$transaction(async tx => {
    const current = await tx.wallet.findUnique({ where: { userId_asset: { userId: target.id, asset: 'USD' } } });
    const before = new Prisma.Decimal(current?.balance?.toString() || '0');
    const next = body.direction === 'credit' ? before.plus(amount) : before.minus(amount);
    if (next.lt(0)) throw new Error('insufficient_practice_balance');
    const wallet = await tx.wallet.upsert({
      where: { userId_asset: { userId: target.id, asset: 'USD' } },
      create: { userId: target.id, asset: 'USD', balance: next },
      update: { balance: next },
      select: { id: true, balance: true },
    });
    const detail = `practice_usd ${body.direction} ${amount.toFixed(8)}; before=${before.toFixed(8)}; after=${next.toFixed(8)}; reason=${reason}`;
    await tx.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'practice_wallet', targetId: wallet.id, action: `balance_${body.direction}`, reason: `${target.username || target.email}: ${detail}`.slice(0, 240) } });
    return { before: before.toString(), after: wallet.balance.toString(), walletId: wallet.id };
  }).catch(error => { throw error; });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: `practice_balance_${body.direction}`, resource: 'practice_wallet', resourceId: result.walletId, severity: 'critical', reason, metadata: { targetUserId: target.id, amount: amount.toString(), before: result.before, after: result.after }, request: req });
  return NextResponse.json({ ok: true, ...result, asset: 'USD', ledger: 'internal_practice_only' });
}
