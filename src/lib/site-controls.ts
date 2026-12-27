import { prisma } from '@/lib/prisma';

export const SITE_FEATURES = [
  { key: 'markets', label: 'Market discovery', description: 'Public market pages and token discovery.' },
  { key: 'paperTrading', label: 'Paper trading', description: 'Internal simulated trading.' },
  { key: 'liveTrading', label: 'Live trading', description: 'Wallet-signed live swap and trade flows.' },
  { key: 'crossChainSwaps', label: 'Cross-chain swaps', description: 'LI.FI wallet-signed cross-network transfers with EVM, Solana and Bitcoin source adapters; pair liquidity and live gates are checked at quote time.' },
  { key: 'internalExchange', label: 'Internal exchange ledger', description: 'Clearly labelled virtual, non-redeemable positions with double-entry conversion postings.' },
  { key: 'custodyLedger', label: 'Backed custody ledger', description: 'Provider-custodied deposits, live reserve checks and real withdrawals from segregated custody addresses.' },
  { key: 'copyTrading', label: 'Copy trading', description: 'Copy subscriptions and automation grants.' },
  { key: 'aiBots', label: 'AI bots', description: 'Bot subscriptions, grants and automation.' },
  { key: 'walletWithdrawals', label: 'Pulsepit withdrawal initiation', description: 'Disable the site withdrawal UI; on-chain transfers signed outside Pulsepit remain under user control and can still be reconciled.' },
  { key: 'deposits', label: 'Fiat on-ramp checkouts', description: 'Disable new provider checkout sessions. Native transfers sent directly to user-controlled addresses cannot be prevented.' },
  { key: 'promotions', label: 'Coin promotions', description: 'Paid token placement checkout.' },
  { key: 'liquidity', label: 'Liquidity tools', description: 'Pool and liquidity position tools.' },
] as const;
export type SiteFeatureKey = typeof SITE_FEATURES[number]['key'];
export type SiteLiveControl = { maintenanceMode: boolean; maintenanceMessage: string; featureFlags: Record<SiteFeatureKey, boolean> };
export const DEFAULT_SITE_LIVE_CONTROL: SiteLiveControl = {
  maintenanceMode: false,
  maintenanceMessage: 'Pulsepit is undergoing scheduled maintenance. Please check back shortly.',
  featureFlags: { markets: true, paperTrading: true, liveTrading: true, crossChainSwaps: true, internalExchange: true, custodyLedger: false, copyTrading: true, aiBots: true, walletWithdrawals: true, deposits: true, promotions: true, liquidity: true },
};

export async function getSiteLiveControl(): Promise<SiteLiveControl> {
  const row = await prisma.platformSetting.findUnique({ where: { key: 'site_live_control' }, select: { value: true } });
  if (!row) return DEFAULT_SITE_LIVE_CONTROL;
  try {
    const parsed = JSON.parse(row.value) as Partial<SiteLiveControl>;
    const flags = { ...DEFAULT_SITE_LIVE_CONTROL.featureFlags, ...(parsed.featureFlags || {}) };
    for (const key of Object.keys(DEFAULT_SITE_LIVE_CONTROL.featureFlags) as SiteFeatureKey[]) {
      if (typeof flags[key] !== 'boolean') flags[key] = DEFAULT_SITE_LIVE_CONTROL.featureFlags[key];
    }
    return { maintenanceMode: parsed.maintenanceMode === true, maintenanceMessage: typeof parsed.maintenanceMessage === 'string' ? parsed.maintenanceMessage.slice(0, 240) : DEFAULT_SITE_LIVE_CONTROL.maintenanceMessage, featureFlags: flags };
  } catch { return DEFAULT_SITE_LIVE_CONTROL; }
}

/** Server-side gate for API mutations; client-side banners are not an authorization boundary. */
export async function siteOperationBlocked(feature: SiteFeatureKey): Promise<'maintenance_mode' | 'feature_disabled' | null> {
  const control = await getSiteLiveControl();
  if (control.maintenanceMode) return 'maintenance_mode';
  return control.featureFlags[feature] ? null : 'feature_disabled';
}
