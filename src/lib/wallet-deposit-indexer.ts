import { prisma } from '@/lib/prisma';
import { quoteDepositFee, PLATFORM_FEE_WALLETS } from '@/lib/platform-fees';
import { formatFeeNativeAmount, getNativeUsdPrices } from '@/lib/wallet-chain';

type Chain = 'solana' | 'ethereum' | 'bsc' | 'bitcoin';
type AddressRow = { userId: number; chain: string; address: string };

const REQUIRED_CONFIRMATIONS: Record<Chain, number> = { solana: 1, ethereum: 3, bsc: 15, bitcoin: 2 };
const ASSET: Record<Chain, string> = { solana: 'SOL', ethereum: 'ETH', bsc: 'BNB', bitcoin: 'BTC' };
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function unitsToDecimal(value: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}
function fromHex(value: string) { return BigInt(value || '0x0'); }
function safeDate(seconds: unknown): Date | null {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null;
}

async function getPrices() {
  try { return await getNativeUsdPrices(); }
  catch { return {} as Record<string, number>; }
}

async function recordDeposit(input: {
  userId: number; chain: Chain; txHash: string; eventIndex: string; fromAddress: string | null;
  toAddress: string; amount: string; confirmations: number; blockTime: Date | null; source: string; raw: unknown;
}, prices: Record<string, number>) {
  if (!/^\d+(?:\.\d+)?$/.test(input.amount) || Number(input.amount) <= 0) return false;
  const price = prices[input.chain] || 0;
  const amountUsd = price > 0 ? Number(input.amount) * price : null;
  const requiredConfirms = REQUIRED_CONFIRMATIONS[input.chain];
  const status = input.confirmations >= requiredConfirms ? 'confirmed' : 'confirming';
  // Price/fee quotes are fixed only after the deposit reaches the chain's
  // confirmation threshold; later polling never changes an issued quote.
  const fee = status === 'confirmed' && amountUsd != null && Number.isFinite(amountUsd) && amountUsd > 0 ? quoteDepositFee(amountUsd) : null;
  const feeAmount = fee && price > 0 ? formatFeeNativeAmount(input.chain, fee.feeUsd, price) : null;
  const unique = { chain_txHash_eventIndex: { chain: input.chain, txHash: input.txHash, eventIndex: input.eventIndex } };
  const prior = await prisma.walletDeposit.findUnique({ where: unique });
  if (prior) {
    // Never change a paid fee or its original quote when later confirmations arrive.
    await prisma.walletDeposit.update({ where: { id: prior.id }, data: {
      confirmations: Math.max(prior.confirmations, input.confirmations),
      status: prior.status === 'confirmed' ? 'confirmed' : status,
      blockTime: prior.blockTime || input.blockTime,
      rawProviderEvent: prior.rawProviderEvent || JSON.stringify({ source: input.source, event: input.raw }).slice(0, 20_000),
      ...(prior.feeStatus === 'paid' || prior.feeStatus === 'confirming' || (prior.feeAmount !== null && prior.feeUsd !== null) ? {} : {
        amountUsd: amountUsd == null ? undefined : String(amountUsd),
        feeUsd: fee == null ? undefined : String(fee.feeUsd),
        feeAmount: feeAmount == null ? undefined : feeAmount,
        feeRate: fee == null ? undefined : String(fee.rate),
        feeRecipient: fee ? PLATFORM_FEE_WALLETS[input.chain] : undefined,
        feeStatus: fee ? 'pending' : undefined,
      }),
    } });
    return true;
  }
  await prisma.walletDeposit.create({ data: {
    userId: input.userId, chain: input.chain, asset: ASSET[input.chain], txHash: input.txHash,
    eventIndex: input.eventIndex, fromAddress: input.fromAddress, toAddress: input.toAddress,
    amount: input.amount, amountUsd: amountUsd == null ? null : String(amountUsd),
    confirmations: input.confirmations, requiredConfirms, status,
    feeUsd: fee == null ? null : String(fee.feeUsd), feeAmount,
    feeRate: fee == null ? null : String(fee.rate), feeRecipient: PLATFORM_FEE_WALLETS[input.chain],
    feeStatus: fee == null ? 'not_quoted' : 'pending', blockTime: input.blockTime,
    rawProviderEvent: JSON.stringify({ source: input.source, event: input.raw }).slice(0, 20_000),
  } });
  return true;
}

async function rpc(url: string, method: string, params: unknown[]) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`rpc_http_${response.status}`);
  const payload = await response.json() as { result?: any; error?: { message?: string } };
  if (payload.error) throw new Error(payload.error.message || 'rpc_error');
  return payload.result;
}

async function refreshEvmPendingDeposits(chain: 'ethereum' | 'bsc', url: string, head: bigint) {
  const required = REQUIRED_CONFIRMATIONS[chain];
  const pending = await prisma.walletDeposit.findMany({ where: { chain, status: 'confirming' }, orderBy: { observedAt: 'asc' }, take: 250 });
  for (const row of pending) {
    try {
      const receipt = await rpc(url, 'eth_getTransactionReceipt', [row.txHash]);
      if (!receipt) continue;
      if (receipt.status !== '0x1') {
        await prisma.walletDeposit.update({ where: { id: row.id }, data: { status: 'failed', confirmations: 0 } });
        continue;
      }
      const block = fromHex(receipt.blockNumber);
      const confirmations = Number(head - block + 1n);
      await prisma.walletDeposit.update({ where: { id: row.id }, data: {
        confirmations: Math.max(0, confirmations),
        status: confirmations >= required ? 'confirmed' : 'confirming',
      } });
    } catch (error) { console.warn(`[wallet-deposit-indexer] confirmation refresh failed for ${row.txHash}`, error); }
    await delay(50);
  }
}

async function scanEvm(chain: 'ethereum' | 'bsc', addresses: AddressRow[], prices: Record<string, number>) {
  const url = chain === 'ethereum' ? process.env.ETH_RPC_URL : process.env.BSC_RPC_URL;
  if (!url || !addresses.length) return 0;
  const chainId = Number(fromHex(await rpc(url, 'eth_chainId', [])));
  if (chainId !== (chain === 'ethereum' ? 1 : 56)) throw new Error(`${chain}_rpc_chain_id_mismatch`);
  const head = fromHex(await rpc(url, 'eth_blockNumber', []));
  await refreshEvmPendingDeposits(chain, url, head);
  const cursorKey = `evm:${chain}`;
  const cursor = await prisma.walletIndexerCursor.findUnique({ where: { key: cursorKey } });
  // First activation: scan a short lookback to catch transfers made during setup.
  let next = cursor ? cursor.blockNumber + 1n : (head > 64n ? head - 64n : 0n);
  const addressOwners = new Map(addresses.map(row => [row.address.toLowerCase(), row.userId]));
  let processed = 0;
  const maxBlocksPerRun = chain === 'ethereum' ? 24 : 48;
  let count = 0;
  while (next <= head && count < maxBlocksPerRun) {
    const blockTag = `0x${next.toString(16)}`;
    const block = await rpc(url, 'eth_getBlockByNumber', [blockTag, true]);
    if (!block) { await prisma.walletIndexerCursor.upsert({ where: { key: cursorKey }, create: { key: cursorKey, chain, blockNumber: next }, update: { blockNumber: next } }); next++; count++; continue; }
    const timestamp = safeDate(fromHex(block.timestamp));
    for (const tx of (block.transactions || [])) {
      const to = String(tx.to || '').toLowerCase();
      const userId = addressOwners.get(to);
      if (!userId || fromHex(tx.value) <= 0n) continue;
      const confirmations = Number(head - next + 1n);
      const amount = unitsToDecimal(fromHex(tx.value), 18);
      const ok = await recordDeposit({ userId, chain, txHash: String(tx.hash), eventIndex: '0',
        fromAddress: String(tx.from || ''), toAddress: String(tx.to || ''), amount, confirmations,
        blockTime: timestamp, source: `${chain}-rpc-poller`, raw: { blockNumber: block.number, tx } }, prices);
      if (ok) processed++;
    }
    await prisma.walletIndexerCursor.upsert({ where: { key: cursorKey }, create: { key: cursorKey, chain, blockNumber: next }, update: { blockNumber: next } });
    next++; count++;
    await delay(50);
  }
  return processed;
}

function parsedSolTransfer(instruction: any) {
  const parsed = instruction?.parsed;
  if (instruction?.program !== 'system' || !['transfer', 'transferWithSeed'].includes(parsed?.type)) return null;
  const info = parsed.info || {};
  const lamports = BigInt(String(info.lamports || '0'));
  if (lamports <= 0n || !info.destination || !info.source) return null;
  return { from: String(info.source), to: String(info.destination), amount: unitsToDecimal(lamports, 9) };
}

async function scanSolana(addresses: AddressRow[], prices: Record<string, number>) {
  const url = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
  let processed = 0;
  for (const address of addresses) {
    const cursorKey = `solana:${address.address}`;
    const cursor = await prisma.walletIndexerCursor.findUnique({ where: { key: cursorKey } });
    const signatures: any[] = [];
    let before: string | undefined;
    let cursorFound = !cursor?.lastSignature;
    for (let page = 0; page < 10; page++) {
      const pageRows = await rpc(url, 'getSignaturesForAddress', [address.address, { limit: 1000, commitment: 'finalized', ...(before ? { before } : {}) }]);
      if (!Array.isArray(pageRows) || pageRows.length === 0) break;
      signatures.push(...pageRows);
      if (cursor?.lastSignature && pageRows.some((item: any) => item.signature === cursor.lastSignature)) { cursorFound = true; break; }
      if (pageRows.length < 1000) break;
      before = String(pageRows[pageRows.length - 1].signature);
    }
    const newest = signatures.length ? String(signatures[0].signature) : null;
    const cursorIndex = cursor?.lastSignature ? signatures.findIndex((item: any) => item.signature === cursor.lastSignature) : -1;
    // Do not advance the cursor if a high-volume wallet requires more than the bounded
    // ten-page scan; the next poll resumes from the latest signature and remains idempotent.
    const fresh = cursor ? (cursorIndex >= 0 ? signatures.slice(0, cursorIndex) : (cursorFound ? signatures : signatures)) : signatures;
    for (const item of fresh) {
      if (item.err || !item.signature) continue;
      const tx = await rpc(url, 'getTransaction', [item.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'finalized' }]);
      if (!tx?.meta || tx.meta.err) continue;
      const candidates: Array<{ instruction: any; index: string }> = [];
      (tx.transaction?.message?.instructions || []).forEach((instruction: any, i: number) => candidates.push({ instruction, index: `outer:${i}` }));
      for (const group of (tx.meta.innerInstructions || [])) {
        (group.instructions || []).forEach((instruction: any, i: number) => candidates.push({ instruction, index: `inner:${group.index}:${i}` }));
      }
      for (const candidate of candidates) {
        const transfer = parsedSolTransfer(candidate.instruction);
        if (!transfer || transfer.to !== address.address) continue;
        const ok = await recordDeposit({ userId: address.userId, chain: 'solana', txHash: String(item.signature),
          eventIndex: candidate.index, fromAddress: transfer.from, toAddress: transfer.to, amount: transfer.amount,
          confirmations: 1, blockTime: safeDate(tx.blockTime), source: 'solana-rpc-poller', raw: { signature: item.signature, slot: tx.slot, eventIndex: candidate.index } }, prices);
        if (ok) processed++;
      }
    }
    if (newest) await prisma.walletIndexerCursor.upsert({
      where: { key: cursorKey },
      create: { key: cursorKey, chain: 'solana', lastSignature: newest },
      update: { lastSignature: newest },
    });
    await delay(100);
  }
  return processed;
}

async function scanBitcoin(addresses: AddressRow[], prices: Record<string, number>) {
  const base = (process.env.BITCOIN_MEMPOOL_API_URL || 'https://mempool.space/api').replace(/\/$/, '');
  let tip = 0;
  try { const r = await fetch(`${base}/blocks/tip/height`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) }); if (r.ok) tip = Number((await r.text()).trim()); } catch {}
  let processed = 0;
  for (const address of addresses) {
    const cursorKey = `bitcoin:${address.address}`;
    const cursor = await prisma.walletIndexerCursor.findUnique({ where: { key: cursorKey } });
    const processTxs = async (transactions: any[]) => {
      for (const tx of transactions) {
        if (!tx?.txid || !Array.isArray(tx.vout)) continue;
        const fromAddress = (tx.vin || []).map((vin: any) => vin.prevout?.scriptpubkey_address).find(Boolean) || null;
        const confirmations = tx.status?.confirmed && tip >= Number(tx.status.block_height || 0)
          ? tip - Number(tx.status.block_height) + 1 : 0;
        for (let i = 0; i < tx.vout.length; i++) {
          const output = tx.vout[i];
          if (output.scriptpubkey_address !== address.address || Number(output.value) <= 0) continue;
          const ok = await recordDeposit({ userId: address.userId, chain: 'bitcoin', txHash: String(tx.txid),
            eventIndex: String(i), fromAddress, toAddress: address.address, amount: unitsToDecimal(BigInt(output.value), 8),
            confirmations, blockTime: safeDate(tx.status?.block_time), source: 'mempool.space-poller', raw: { txid: tx.txid, outputIndex: i, status: tx.status } }, prices);
          if (ok) processed++;
        }
      }
    };

    // Pending transactions are polled independently so they can be upgraded to
    // confirmed records on the next poll without depending on the chain-page cursor.
    const mempoolResponse = await fetch(`${base}/address/${encodeURIComponent(address.address)}/txs/mempool`, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
    if (mempoolResponse.ok) await processTxs(await mempoolResponse.json() as any[]);

    // Confirmed history uses mempool.space pagination. Keep a cursor at the
    // oldest fully scanned txid so bursts larger than one page are not skipped.
    let pageResponse = await fetch(`${base}/address/${encodeURIComponent(address.address)}/txs/chain`, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
    let pageRows: any[] = pageResponse.ok ? await pageResponse.json() as any[] : [];
    let newest: string | null = null;
    let lastProcessed: string | null = null;
    for (let page = 0; page < 20 && pageRows.length; page++) {
      if (!newest) newest = String(pageRows[0]?.txid || '') || null;
      const cursorIndex = cursor?.lastSignature ? pageRows.findIndex((tx: any) => tx.txid === cursor.lastSignature) : -1;
      const fresh = cursor && cursorIndex >= 0 ? pageRows.slice(0, cursorIndex) : pageRows;
      await processTxs(fresh);
      if (fresh.length) lastProcessed = String(fresh[fresh.length - 1]?.txid || '') || lastProcessed;
      if (cursor && cursorIndex >= 0) break;
      if (pageRows.length < 25) break;
      const lastSeen = String(pageRows[pageRows.length - 1]?.txid || '');
      if (!lastSeen) break;
      const nextResponse = await fetch(`${base}/address/${encodeURIComponent(address.address)}/txs/chain/${encodeURIComponent(lastSeen)}`, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
      if (!nextResponse.ok) break;
      pageRows = await nextResponse.json() as any[];
      if (!pageRows.length) break;
      await delay(100);
    }
    const cursorValue = lastProcessed || (newest && !cursor ? newest : null);
    if (cursorValue) await prisma.walletIndexerCursor.upsert({
      where: { key: cursorKey },
      create: { key: cursorKey, chain: 'bitcoin', lastSignature: cursorValue },
      update: { lastSignature: cursorValue },
    });
    await delay(150);
  }
  return processed;
}

async function refreshUnquotedDepositFees(prices: Record<string, number>) {
  const rows = await prisma.walletDeposit.findMany({
    where: { status: 'confirmed', feeStatus: 'not_quoted', observedAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60_000) } },
    orderBy: { observedAt: 'asc' }, take: 500,
  });
  let quoted = 0;
  for (const row of rows) {
    const price = prices[row.chain] || 0;
    const amount = Number(row.amount.toString());
    if (!(price > 0) || !(amount > 0) || !Number.isFinite(amount)) continue;
    try {
      const amountUsd = amount * price;
      const fee = quoteDepositFee(amountUsd);
      const feeAmount = formatFeeNativeAmount(row.chain, fee.feeUsd, price);
      const changed = await prisma.walletDeposit.updateMany({
        where: { id: row.id, status: 'confirmed', feeStatus: 'not_quoted', feePaymentTxHash: null },
        data: {
          amountUsd: String(amountUsd), feeUsd: String(fee.feeUsd), feeAmount,
          feeRate: String(fee.rate), feeRecipient: PLATFORM_FEE_WALLETS[row.chain as Chain], feeStatus: 'pending',
        },
      });
      quoted += changed.count;
    } catch (error) {
      console.warn(`[wallet-deposit-indexer] could not quote fee for deposit ${row.id}`, error);
    }
  }
  return quoted;
}

export async function pollWalletDepositsOnce() {
  const addresses = await prisma.walletAddress.findMany({ where: { ownershipVerifiedAt: { not: null } }, select: { userId: true, chain: true, address: true } }) as AddressRow[];
  if (!addresses.length) return { processed: 0, addressCount: 0 };
  const prices = await getPrices();
  const newlyQuotedFees = await refreshUnquotedDepositFees(prices);
  const byChain = (chain: Chain) => addresses.filter(row => row.chain === chain);
  const results = await Promise.allSettled([
    scanSolana(byChain('solana'), prices),
    scanEvm('ethereum', byChain('ethereum'), prices),
    scanEvm('bsc', byChain('bsc'), prices),
    scanBitcoin(byChain('bitcoin'), prices),
  ]);
  const totals = results.reduce((sum, item) => sum + (item.status === 'fulfilled' ? item.value : 0), 0);
  for (const result of results) if (result.status === 'rejected') console.error('[wallet-deposit-indexer]', result.reason);
  return { processed: totals, newlyQuotedFees, addressCount: addresses.length, chains: results.map(r => r.status === 'fulfilled' ? { ok: true, processed: r.value } : { ok: false, error: String(r.reason).slice(0, 200) }) };
}

export async function runWalletDepositIndexer() {
  const interval = Math.max(10_000, Number(process.env.WALLET_DEPOSIT_POLL_MS || 30_000));
  if (process.env.WALLET_DEPOSIT_INDEXER_ENABLED !== '1') throw new Error('Set WALLET_DEPOSIT_INDEXER_ENABLED=1 before starting the deposit indexer.');
  console.log(`[wallet-deposit-indexer] polling every ${interval}ms`);
  while (true) {
    try { console.log('[wallet-deposit-indexer]', await pollWalletDepositsOnce()); }
    catch (error) { console.error('[wallet-deposit-indexer] cycle failed', error); }
    await delay(interval);
  }
}
