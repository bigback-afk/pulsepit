import { getFeeWallet, quoteDepositFee } from '@/lib/platform-fees';

const PRICE_IDS: Record<string, string> = { solana: 'solana', ethereum: 'ethereum', bsc: 'binancecoin', bitcoin: 'bitcoin' };
const DECIMALS: Record<string, number> = { solana: 9, ethereum: 18, bsc: 18, bitcoin: 8 };
const ASSETS: Record<string, string> = { solana: 'SOL', ethereum: 'ETH', bsc: 'BNB', bitcoin: 'BTC' };

const priceCache = globalThis as typeof globalThis & { __pulsepitNativePriceCache?: { expiresAt: number; observedAt: number; value: Record<string, number> } };
export async function getNativeUsdPrices(): Promise<Record<string, number>> {
  if (priceCache.__pulsepitNativePriceCache && priceCache.__pulsepitNativePriceCache.expiresAt > Date.now()) return priceCache.__pulsepitNativePriceCache.value;
  const ids = [...new Set(Object.values(PRICE_IDS))].join(',');
  const headers: Record<string, string> = {};
  if (process.env.COINGECKO_DEMO_API_KEY) headers['x-cg-demo-api-key'] = process.env.COINGECKO_DEMO_API_KEY;
  const response = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd`, { headers, cache: 'no-store', signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`price_provider_http_${response.status}`);
  const raw = await response.json() as Record<string, { usd?: number }>;
  const prices: Record<string, number> = {};
  for (const [chain, id] of Object.entries(PRICE_IDS)) {
    const price = Number(raw[id]?.usd);
    if (Number.isFinite(price) && price > 0) prices[chain] = price;
  }
  priceCache.__pulsepitNativePriceCache = { expiresAt: Date.now() + 60_000, observedAt: Date.now(), value: prices };
  return prices;
}

export async function getNativeUsdPriceSnapshot(): Promise<{ prices: Record<string, number>; observedAt: Date }> {
  await getNativeUsdPrices();
  const cached = priceCache.__pulsepitNativePriceCache;
  if (!cached) throw new Error('price_snapshot_unavailable');
  return { prices: cached.value, observedAt: new Date(cached.observedAt) };
}

export async function buildCryptoFeeQuote(chain: string, grossUsd: number) {
  const quote = quoteDepositFee(grossUsd);
  const price = (await getNativeUsdPrices())[chain];
  if (!price) throw new Error('native_asset_price_unavailable');
  const feeAmount = quote.feeUsd / price;
  const decimals = DECIMALS[chain];
  return {
    ...quote,
    chain,
    asset: ASSETS[chain],
    nativeUsdPrice: price,
    feeAmount: Number(feeAmount.toFixed(Math.min(decimals, 12))),
    feeAmountExact: formatFeeNativeAmount(chain, quote.feeUsd, price),
    feeRecipient: getFeeWallet(chain),
    feeDecimals: decimals,
  };
}

export function formatFeeNativeAmount(chain: string, feeUsd: number, nativeUsdPrice: number) {
  const decimals = DECIMALS[chain];
  if (decimals === undefined || !Number.isFinite(feeUsd) || feeUsd < 0 || !Number.isFinite(nativeUsdPrice) || nativeUsdPrice <= 0) throw new Error('invalid_fee_conversion');
  const precision = Math.min(decimals, 12);
  const unit = 10 ** precision;
  // Round up to the smallest supported base unit so a positive fee does not
  // silently become zero for very small deposits.
  const raw = feeUsd / nativeUsdPrice;
  const roundedUp = Math.ceil(raw * unit - Number.EPSILON * Math.max(1, raw * unit)) / unit;
  return roundedUp.toFixed(precision);
}

export function toNativeUnitAmount(chain: string, amount: string) {
  const decimals = DECIMALS[chain];
  if (decimals === undefined || !/^\d+(?:\.\d{1,18})?$/.test(amount)) throw new Error('invalid_native_amount');
  return BigInt(Math.round(Number(amount) * 10 ** decimals));
}
