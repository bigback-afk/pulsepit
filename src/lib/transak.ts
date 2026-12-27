let cachedAccessToken: string | null = null;
let cachedAccessTokenExpiresAt = 0;
let refreshInFlight: Promise<string> | null = null;
let cardFiatCache: { expiresAt: number; currencies: TransakCardFiatCurrency[] } | null = null;
let cardFiatInFlight: Promise<TransakCardFiatCurrency[]> | null = null;

function transakOrigins() {
  const staging = (process.env.TRANSAK_ENVIRONMENT || 'STAGING').toUpperCase() !== 'PRODUCTION';
  return {
    partner: staging ? 'https://api-stg.transak.com' : 'https://api.transak.com',
    widget: staging ? 'https://api-gateway-stg.transak.com' : 'https://api-gateway.transak.com',
    widgetOrigin: staging ? 'https://global-stg.transak.com' : 'https://global.transak.com',
  };
}

export function transakEnvironment() {
  return transakOrigins();
}

export type TransakCardFiatCurrency = {
  symbol: string;
  name: string;
  supportingCountries: string[];
};

/** Fetch current buy-side fiat currencies for which Transak exposes an active card method. */
export async function getTransakCardFiatCurrencies(): Promise<TransakCardFiatCurrency[]> {
  const apiKey = process.env.TRANSAK_API_KEY;
  if (!apiKey) throw new Error('transak_partner_credentials_missing');
  if (cardFiatCache && cardFiatCache.expiresAt > Date.now()) return cardFiatCache.currencies;
  if (cardFiatInFlight) return cardFiatInFlight;
  cardFiatInFlight = (async () => {
    const { partner } = transakOrigins();
    const response = await fetch(`${partner}/fiat/public/v1/currencies/fiat-currencies`, {
      headers: { 'x-api-key': apiKey, accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    const payload = await response.json().catch(() => ({}));
    const rows = Array.isArray(payload?.response) ? payload.response : [];
    if (!response.ok || !Array.isArray(payload?.response)) throw new Error(`transak_fiat_currency_lookup_failed:${response.status}`);
    const currencies = rows.flatMap((row: any) => {
      if (row?.isAllowed !== true || typeof row?.symbol !== 'string' || typeof row?.name !== 'string') return [];
      const card = Array.isArray(row.paymentOptions) ? row.paymentOptions.find((option: any) =>
        option?.id === 'credit_debit_card' && option?.isActive === true && option?.isBuyAllowed !== false
      ) : null;
      if (!card) return [];
      return [{
        symbol: row.symbol.toUpperCase(),
        name: row.name,
        supportingCountries: Array.isArray(row.supportingCountries) ? row.supportingCountries.filter((v: unknown): v is string => typeof v === 'string').slice(0, 100) : [],
      }];
    }).sort((a: TransakCardFiatCurrency, b: TransakCardFiatCurrency) => a.symbol.localeCompare(b.symbol));
    cardFiatCache = { expiresAt: Date.now() + 2 * 60_000, currencies };
    return currencies;
  })();
  try { return await cardFiatInFlight; }
  finally { cardFiatInFlight = null; }
}

export async function getTransakPartnerAccessToken(): Promise<string> {
  const apiKey = process.env.TRANSAK_API_KEY;
  const apiSecret = process.env.TRANSAK_API_SECRET;
  if (!apiKey || !apiSecret) throw new Error('transak_partner_credentials_missing');

  const now = Math.floor(Date.now() / 1000);
  const configuredToken = process.env.TRANSAK_PARTNER_ACCESS_TOKEN;
  const configuredExpiry = Number(process.env.TRANSAK_PARTNER_ACCESS_TOKEN_EXPIRES_AT || 0);
  if (configuredToken && configuredExpiry > now + 300) return configuredToken;
  if (cachedAccessToken && cachedAccessTokenExpiresAt > now + 300) return cachedAccessToken;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const { partner } = transakOrigins();
    const response = await fetch(`${partner}/partners/api/v2/refresh-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'api-secret': apiSecret,
      },
      body: JSON.stringify({ apiKey }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await response.json().catch(() => ({}));
    const token = payload?.data?.accessToken;
    const expiresAt = Number(payload?.data?.expiresAt || 0);
    if (!response.ok || typeof token !== 'string' || !token || !Number.isFinite(expiresAt)) {
      throw new Error(`transak_token_refresh_failed:${response.status}`);
    }
    cachedAccessToken = token;
    cachedAccessTokenExpiresAt = expiresAt;
    return token;
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

export async function createTransakWidgetUrl(args: {
  walletAddress: string;
  network: 'solana' | 'ethereum' | 'bsc';
  userIp: string;
  fiatCurrency?: string;
  partnerOrderId?: string;
  partnerCustomerId?: string;
  redirectURL?: string;
}) {
  const apiKey = process.env.TRANSAK_API_KEY;
  const referrerDomain = process.env.TRANSAK_REFERRER_DOMAIN;
  if (!apiKey || !process.env.TRANSAK_API_SECRET || !referrerDomain) {
    throw new Error('transak_partner_credentials_missing');
  }
  if (!args.walletAddress || args.walletAddress.length > 128) throw new Error('valid_wallet_address_required');
  if (!args.userIp || args.userIp.length > 64) throw new Error('trusted_user_ip_required');

  const accessToken = await getTransakPartnerAccessToken();
  const { widget, widgetOrigin } = transakOrigins();
  const response = await fetch(`${widget}/api/v2/auth/session`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'x-user-ip': args.userIp,
      'access-token': accessToken,
    },
    body: JSON.stringify({
      widgetParams: {
        apiKey,
        productsAvailed: 'BUY',
        paymentMethod: 'credit_debit_card',
        disableWalletAddressForm: true,
        referrerDomain,
        walletAddress: args.walletAddress,
        network: args.network,
        cryptoCurrencyCode: 'USDC',
        fiatCurrency: args.fiatCurrency || 'USD',
        ...(args.partnerOrderId ? { partnerOrderId: args.partnerOrderId } : {}),
        ...(args.partnerCustomerId ? { partnerCustomerId: args.partnerCustomerId } : {}),
        ...(args.redirectURL ? { redirectURL: args.redirectURL } : {}),
      },
    }),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => ({}));
  const widgetUrl = payload?.data?.widgetUrl;
  if (!response.ok || typeof widgetUrl !== 'string') {
    throw new Error(`transak_widget_session_failed:${response.status}`);
  }
  const parsed = new URL(widgetUrl);
  if (parsed.origin !== widgetOrigin) throw new Error('transak_returned_untrusted_widget_origin');
  return widgetUrl;
}


/**
 * Current partner access token is the HS256 signing secret documented by Transak.
 * The optional previous token permits a short overlap during partner token rotation.
 */
export async function getTransakWebhookVerificationSecrets(): Promise<string[]> {
  const secrets: string[] = [];
  try { secrets.push(await getTransakPartnerAccessToken()); } catch { /* fail closed when no current partner token is available */ }
  const previous = process.env.TRANSAK_PREVIOUS_PARTNER_ACCESS_TOKEN;
  if (previous && previous.length >= 16) secrets.push(previous);
  return [...new Set(secrets)];
}

/** Retrieve a single partner order as a webhook-loss reconciliation fallback. */
export async function getTransakOrderByPartnerId(partnerOrderId: string): Promise<Record<string, any> | null> {
  if (!/^[0-9a-f-]{36}$/i.test(partnerOrderId)) throw new Error('invalid_partner_order_id');
  const apiKey = process.env.TRANSAK_API_KEY;
  if (!apiKey) throw new Error('transak_partner_credentials_missing');
  const accessToken = await getTransakPartnerAccessToken();
  const { partner } = transakOrigins();
  const url = new URL(`${partner}/partners/api/v2/orders`);
  url.searchParams.set('filter[partnerOrderId]', partnerOrderId);
  url.searchParams.set('limit', '1');
  url.searchParams.set('skip', '0');
  const response = await fetch(url, {
    headers: { 'x-api-key': apiKey, 'access-token': accessToken, accept: 'application/json' },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(payload?.data)) throw new Error(`transak_order_lookup_failed_${response.status}`);
  const row = payload.data.find((item: any) => String(item?.partnerOrderId || '') === partnerOrderId);
  return row && typeof row === 'object' ? row as Record<string, any> : null;
}
