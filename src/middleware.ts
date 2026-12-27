import { NextRequest, NextResponse } from 'next/server';

/** Edge-layer rate limiting (per-IP fixed window, in-memory per instance;
 *  production: Redis/Cloudflare). In-memory limits are defense-in-depth only. */
const LIMITS: Record<string, { max: number; windowMs: number }> = {
  '/api/auth/login': { max: 10, windowMs: 15 * 60_000 },
  '/api/auth/signup': { max: 5, windowMs: 3600_000 },
  '/api/auth/resend-code': { max: 3, windowMs: 15 * 60_000 },
  '/api/auth/verify-email': { max: 8, windowMs: 15 * 60_000 },
  '/api/auth/mfa': { max: 8, windowMs: 15 * 60_000 },
  '/api/auth/mfa/enroll': { max: 5, windowMs: 15 * 60_000 },
  '/api/auth/mfa/enroll/confirm': { max: 8, windowMs: 15 * 60_000 },
  '/api/auth/mfa/recovery': { max: 6, windowMs: 15 * 60_000 },
  '/api/auth/mfa/recovery-codes': { max: 3, windowMs: 60 * 60_000 },
  '/api/auth/mfa/reset': { max: 3, windowMs: 60 * 60_000 },
  '/api/admin/users': { max: 60, windowMs: 60_000 },
  '/api/superadmin/balances': { max: 20, windowMs: 60_000 },
  '/api/superadmin/bots': { max: 20, windowMs: 60_000 },
  '/api/superadmin/site-config': { max: 20, windowMs: 60_000 },
  '/api/kyc/submit': { max: 4, windowMs: 60 * 60_000 },
  '/api/admin/kyc': { max: 60, windowMs: 60_000 },
  '/api/copy/follow': { max: 20, windowMs: 60_000 },
  '/api/swap/quote': { max: 20, windowMs: 60_000 },
  '/api/swap/execute': { max: 20, windowMs: 60_000 },
  '/api/internal-exchange': { max: 60, windowMs: 60_000 },
  '/api/internal-exchange/sync': { max: 4, windowMs: 60_000 },
  '/api/internal-exchange/quote': { max: 12, windowMs: 60_000 },
  '/api/internal-exchange/execute': { max: 8, windowMs: 60_000 },
  '/api/superadmin/internal-exchange/reverse': { max: 5, windowMs: 60_000 },
  '/api/history': { max: 20, windowMs: 60_000 },
  '/api/orders': { max: 20, windowMs: 60_000 },
  '/api/indexer/pools/positions': { max: 120, windowMs: 60_000 },
  '/api/memecoins': { max: 40, windowMs: 60_000 },
  '/api/tokens/risk': { max: 20, windowMs: 60_000 },
  '/api/gas-estimate': { max: 20, windowMs: 60_000 },
  '/api/trade': { max: 30, windowMs: 60_000 },
  '/api/kyc/webhook': { max: 600, windowMs: 60_000 },
};

const buckets = new Map<string, { count: number; reset: number }>();

export function middleware(req: NextRequest) {
  const pathname = req.nextUrl.pathname;
  const limit = LIMITS[pathname] ?? (pathname.startsWith('/api/admin/kyc/') ? LIMITS['/api/admin/kyc'] : undefined);
  if (!limit) return NextResponse.next();
  const key = `${req.nextUrl.pathname}:${req.headers.get('x-forwarded-for') ?? 'local'}`;
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now > b.reset) {
    buckets.set(key, { count: 1, reset: now + limit.windowMs });
  } else if (++b.count > limit.max) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }
  return NextResponse.next();
}

export const config = { matcher: ['/api/auth/:path*', '/api/admin/users', '/api/superadmin/:path*', '/api/trade', '/api/kyc/webhook', '/api/kyc/submit', '/api/admin/kyc/:path*', '/api/copy/follow', '/api/swap/quote', '/api/swap/execute', '/api/internal-exchange/:path*', '/api/history', '/api/orders', '/api/indexer/pools/positions', '/api/memecoins', '/api/tokens/risk', '/api/gas-estimate'] };
