import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { rejectSecretMaterial, SecretMaterialError, redactWalletSecrets } from '@/lib/wallet-server';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const tickets = await prisma.supportTicket.findMany({ where: { userId: session.userId }, orderBy: { updatedAt: 'desc' }, take: 50 });
  return NextResponse.json({ tickets: tickets.map(ticket => ({ ...ticket, subject: redactWalletSecrets(ticket.subject), body: redactWalletSecrets(ticket.body), adminReply: ticket.adminReply ? redactWalletSecrets(ticket.adminReply) : null })) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const subject = String(b.subject || '').trim(); const body = String(b.body || '').trim(); const category = String(b.category || 'general');
  if (subject.length < 4 || subject.length > 120 || body.length < 10 || body.length > 4000 || !['general', 'account', 'trading', 'wallet', 'kyc', 'security'].includes(category)) return NextResponse.json({ error: 'invalid_ticket' }, { status: 400 });
  try { rejectSecretMaterial({ subject, body }); } catch (error) {
    if (error instanceof SecretMaterialError) return NextResponse.json({ error: 'wallet_secret_not_allowed', message: 'Remove any recovery phrase, mnemonic, private key or signing secret. Pulsepit support will never need it.' }, { status: 400 });
    throw error;
  }
  const ticket = await prisma.supportTicket.create({ data: { userId: session.userId, subject, body, category } });
  return NextResponse.json({ ok: true, ticket }, { status: 201 });
}
