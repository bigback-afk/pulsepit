import { NextResponse } from 'next/server';
import { marketTick } from '@/lib/market-engine';

/**
 * Market engine tick — call every 5s from a scheduler (Vercel cron min interval
 * is 1 min, so production uses an external scheduler or a worker hitting this
 * endpoint with CRON_SECRET):
 *   while true; do curl -H "x-cron-secret: $SECRET" $URL/api/cron; sleep 5; done
 */
export async function GET(req: Request) {
  if (req.headers.get('x-cron-secret') !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const summary = await marketTick();
  return NextResponse.json({ ok: true, summary, at: new Date().toISOString() });
}
