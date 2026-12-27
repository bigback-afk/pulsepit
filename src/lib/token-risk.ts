const GOPLUS_BASE = process.env.GOPLUS_BASE_URL || 'https://api.gopluslabs.io/api/v1';
const CHAIN_IDS: Record<string, string> = { ethereum: '1', bsc: '56' };
const BOOLEAN_RISK_FIELDS = [
  'is_honeypot', 'cannot_sell_all', 'cannot_sell', 'cannot_buy', 'owner_change_balance', 'hidden_owner',
  'selfdestruct', 'external_call', 'is_blacklisted', 'is_whitelisted', 'trading_cooldown',
  'transfer_pausable', 'is_mintable', 'is_proxy', 'can_take_back_ownership',
];
const CRITICAL_FIELDS = ['is_honeypot', 'cannot_sell', 'cannot_sell_all', 'cannot_buy', 'selfdestruct'];

export type TokenRiskResult = {
  chain: string;
  address: string;
  available: boolean;
  decision: 'blocked' | 'high' | 'caution' | 'low' | 'unknown';
  score: number | null;
  flags: string[];
  unknownFields: string[];
  buyTax: number | null;
  sellTax: number | null;
  provider: 'GoPlus';
  raw?: Record<string, unknown>;
};

export async function inspectTokenRisk(chain: string, address: string): Promise<TokenRiskResult> {
  const unknown: TokenRiskResult = {
    chain, address, available: false, decision: 'unknown', score: null,
    flags: ['No reliable provider assessment is available'],
    unknownFields: ['honeypot', 'sellability', 'buy tax', 'sell tax', 'owner controls'],
    buyTax: null, sellTax: null, provider: 'GoPlus',
  };
  if (!['ethereum', 'bsc', 'solana'].includes(chain) || !address) return unknown;
  const url = chain === 'solana'
    ? `${GOPLUS_BASE}/solana/token_security?contract_addresses=${encodeURIComponent(address)}`
    : `${GOPLUS_BASE}/token_security/${CHAIN_IDS[chain]}?contract_addresses=${encodeURIComponent(address)}`;
  const response = await fetch(url, {
    headers: process.env.GOPLUS_API_KEY ? { Authorization: `Bearer ${process.env.GOPLUS_API_KEY}` } : {},
    next: { revalidate: 120 },
  });
  if (!response.ok) return unknown;
  const payload = await response.json();
  const result = payload?.result || {};
  const record = result[address.toLowerCase()] || result[address] || result[Object.keys(result)[0]] || null;
  if (!record || typeof record !== 'object') return unknown;

  const hasEvidence = [...BOOLEAN_RISK_FIELDS, 'buy_tax', 'sell_tax', 'is_open_source', 'is_in_dex']
    .some(key => (record as any)[key] !== undefined && (record as any)[key] !== null && (record as any)[key] !== '');
  if (!hasEvidence) return unknown;

  const flags: string[] = [];
  const active = new Set<string>();
  for (const key of BOOLEAN_RISK_FIELDS) {
    const value = String((record as any)[key] ?? '');
    if (value === '1') { active.add(key); flags.push(key.replaceAll('_', ' ')); }
  }
  const parseTax = (value: unknown) => value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  const buyTax = parseTax((record as any).buy_tax);
  const sellTax = parseTax((record as any).sell_tax);
  if (buyTax !== null && buyTax > 0) flags.push(`Buy tax ${(buyTax * 100).toFixed(2)}%`);
  if (sellTax !== null && sellTax > 0) flags.push(`Sell tax ${(sellTax * 100).toFixed(2)}%`);
  if (String((record as any).is_open_source ?? '') === '0') flags.push('Contract source is not verified open source');
  if (String((record as any).is_in_dex ?? '') === '0') flags.push('No qualifying DEX market reported');

  const critical = CRITICAL_FIELDS.some(key => active.has(key)) ||
    (buyTax !== null && buyTax >= 0.99) || (sellTax !== null && sellTax >= 0.99);
  const high = active.has('owner_change_balance') || active.has('hidden_owner') || active.has('is_blacklisted') ||
    active.has('can_take_back_ownership') || active.has('transfer_pausable') ||
    (buyTax !== null && buyTax > 0.10) || (sellTax !== null && sellTax > 0.10) || String((record as any).is_open_source ?? '') === '0';
  const caution = active.size > 0 || (buyTax !== null && buyTax > 0.02) || (sellTax !== null && sellTax > 0.02) || String((record as any).is_proxy ?? '') === '1';
  const unknownFields = ['is_honeypot', 'cannot_sell', 'cannot_sell_all', 'buy_tax', 'sell_tax', 'owner_address', 'is_open_source']
    .filter(key => (record as any)[key] === undefined || (record as any)[key] === null || (record as any)[key] === '');
  const coreChecks = ['is_honeypot', 'cannot_sell', 'buy_tax', 'sell_tax'];
  const coreUnknown = coreChecks.some(key => (record as any)[key] === undefined || (record as any)[key] === null || (record as any)[key] === '');
  const decision: TokenRiskResult['decision'] = critical ? 'blocked' : high ? 'high' : caution ? 'caution' : coreUnknown ? 'unknown' : 'low';
  const knownTaxPenalty = (buyTax ?? 0) * 100 + (sellTax ?? 0) * 100;
  const score = decision === 'unknown' ? null : critical ? 0 : Math.max(0, Math.round(100 - active.size * 12 - Math.min(35, knownTaxPenalty)));
  return {
    chain, address, available: true, decision, score, flags,
    unknownFields, buyTax, sellTax, provider: 'GoPlus',
    raw: {
      is_honeypot: (record as any).is_honeypot,
      cannot_sell: (record as any).cannot_sell,
      cannot_buy: (record as any).cannot_buy,
      is_open_source: (record as any).is_open_source,
      is_proxy: (record as any).is_proxy,
      holder_count: (record as any).holder_count,
      lp_holder_count: (record as any).lp_holder_count,
      creator_address: (record as any).creator_address,
    },
  };
}
