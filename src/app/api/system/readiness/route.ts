import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { prisma } from '@/lib/prisma';
import { isBirdeyeConfigured } from '@/lib/birdeye';
import { isDexScreenerConfigured } from '@/lib/dexscreener';
import { getBlockedSwapPairs, swapPairKey, SWAP_CHAINS, hasIntegratedSwapProvider } from '@/lib/swap-route-policy';

const on = (name: string) => process.env[name] === '1';
const has = (name: string) => Boolean(process.env[name]?.trim());

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const [kyc, wallets] = await Promise.all([
    kycApproved(session.userId),
    prisma.walletAddress.findMany({ where: { userId: session.userId, ownershipVerifiedAt: { not: null } }, select: { chain: true } }),
  ]);
  const walletChains = new Set(wallets.map(row => row.chain));
  const chains = ['solana', 'bsc', 'ethereum'] as const;
  const allSwapChains = SWAP_CHAINS;
  const blockedSwapPairs = await getBlockedSwapPairs();
  const crossChainGlobalEnabled = on('LIVE_TRADING_ENABLED') && on('LIVE_CROSS_CHAIN_ENABLED');
  const chainFlag: Record<(typeof allSwapChains)[number], string> = {
    bitcoin: 'LIVE_BITCOIN_ENABLED', solana: 'LIVE_SOLANA_ENABLED', ethereum: 'LIVE_ETHEREUM_ENABLED', bsc: 'LIVE_BSC_ENABLED',
  };
  const crossChainRoutes = allSwapChains.flatMap(from => allSwapChains.filter(to => to !== from).map(to => {
    const key = swapPairKey(from, to);
    const blocked = blockedSwapPairs.includes(key);
    const enabled = crossChainGlobalEnabled && hasIntegratedSwapProvider(from, to) && !blocked;
    return {
      from, to, key, blocked, enabled,
      sourceAdapterConfigured: from === 'bitcoin' ? has('BITCOIN_MEMPOOL_API_URL') : from === 'solana' ? has('SOLANA_RPC_URL') : from === 'ethereum' ? has('ETH_RPC_URL') && has('NEXT_PUBLIC_ETHEREUM_RPC_URL') : has('BSC_RPC_URL') && has('NEXT_PUBLIC_BSC_RPC_URL'),
      sourceChainFlag: on(chainFlag[from]), destinationChainFlag: on(chainFlag[to]),
    };
  }));

  const swapChains = Object.fromEntries(chains.map(chain => {
    const flag = chain === 'solana' ? 'LIVE_SOLANA_ENABLED' : chain === 'bsc' ? 'LIVE_BSC_ENABLED' : 'LIVE_ETHEREUM_ENABLED';
    const providerReady = chain === 'solana' ? true : has('ZEROX_API_KEY');
    const rpcConfigured = has(chain === 'solana' ? 'SOLANA_RPC_URL' : chain === 'bsc' ? 'BSC_RPC_URL' : 'ETH_RPC_URL');
    const enabled = on('LIVE_TRADING_ENABLED') && on(flag);
    return [chain, {
      enabled,
      providerConfigured: providerReady,
      rpcConfigured,
      walletConnected: walletChains.has(chain),
      kycApproved: kyc,
      readyForUser: enabled && providerReady && rpcConfigured && walletChains.has(chain) && kyc,
      action: !enabled ? 'Operator must enable global and chain-specific live trading.' : !providerReady ? 'Configure the chain swap provider API key.' : !rpcConfigured ? 'Configure this chain RPC endpoint.' : !walletChains.has(chain) ? 'Connect and register a wallet for this chain.' : !kyc ? 'Complete KYC before trading.' : 'Wallet-signed swaps are enabled; review every quote and transaction before signing.',
    }];
  }));

  const report = {
    generatedAt: new Date().toISOString(),
    account: { kycApproved: kyc, connectedWalletChains: [...walletChains] },
    features: {
      realSwaps: {
        enabled: on('LIVE_TRADING_ENABLED'),
        ready: Object.values(swapChains).some((item: any) => item.readyForUser),
        chains: swapChains,
        action: 'Swaps are signed in the connected browser wallet. Pulsepit does not store private keys.',
      },
      liquidityOperations: {
        internalLedgerEnabled: on('PAPER_TRADING_ENABLED'),
        internalLedgerReady: on('PAPER_TRADING_ENABLED'),
        onchainEnabled: false,
        ready: on('PAPER_TRADING_ENABLED'),
        action: on('PAPER_TRADING_ENABLED')
          ? 'Internal practice-ledger deposits/withdrawals are active and move only existing simulated USD. They do not represent tokens or on-chain liquidity. For real positions, users are routed to official Uniswap V3 (Ethereum/BNB) or Raydium (Solana) interfaces; Pulsepit does not claim an audited custom AMM adapter.'
          : 'Set PAPER_TRADING_ENABLED=1 to enable internal practice-ledger accounting. Real on-chain LP operations remain provider-owned until a reviewed and verified position adapter is deployed.',
      },
      limitTwapOrders: {
        enabled: has('CRON_SECRET'),
        ready: has('CRON_SECRET') && chains.some(chain => Boolean(chain === 'solana' ? process.env.SOLANA_RPC_URL : chain === 'bsc' ? process.env.BSC_RPC_URL : process.env.ETH_RPC_URL)),
        action: !has('CRON_SECRET')
          ? 'Set CRON_SECRET and schedule POST /api/cron/orders/evaluate every minute.'
          : 'Cron secret is configured. The external scheduler must still be deployed and monitored; configure the matching chain RPC so completed transactions can be verified. Triggered slices require the user to sign in their wallet.',
      },
      copyTrading: {
        paperEnabled: on('PAPER_TRADING_ENABLED'),
        assistedLiveEnabled: on('LIVE_COPY_ASSISTED_ENABLED'),
        automatedLiveEnabled: on('COPY_AUTOMATION_ENABLED') && on('LIVE_COPY_AUTOMATION_ENABLED'),
        executorConfigured: has('COPY_AUTOMATION_PROVIDER_URL') && has('COPY_AUTOMATION_PROVIDER_API_KEY') && has('COPY_AUTOMATION_RESPONSE_SECRET'),
        webhookConfigured: has('COPY_TRADE_WEBHOOK_SECRET'),
        cronConfigured: has('CRON_SECRET'),
        rpcConfigured: has('SOLANA_RPC_URL') || has('ETH_RPC_URL') || has('BSC_RPC_URL'),
        ready: on('LIVE_TRADING_ENABLED') && on('COPY_AUTOMATION_ENABLED') && on('LIVE_COPY_AUTOMATION_ENABLED') && has('COPY_AUTOMATION_PROVIDER_URL') && has('COPY_AUTOMATION_PROVIDER_API_KEY') && has('COPY_AUTOMATION_RESPONSE_SECRET') && has('CRON_SECRET') && has('COPY_TRADE_WEBHOOK_SECRET') && (has('SOLANA_RPC_URL') || has('ETH_RPC_URL') || has('BSC_RPC_URL')) && (on('LIVE_SOLANA_ENABLED') || on('LIVE_BSC_ENABLED') || on('LIVE_ETHEREUM_ENABLED')),
        action: !(has('COPY_AUTOMATION_PROVIDER_URL') && has('COPY_AUTOMATION_PROVIDER_API_KEY') && has('COPY_AUTOMATION_RESPONSE_SECRET'))
          ? 'Paper copy is automatic inside the virtual ledger. To enable automated live mode, configure a delegated MPC/smart-account executor, provider HMAC secret, cron schedule and chain RPCs. The executor must verify wallet-scoped session permissions and restrict assets, spend and expiry.'
          : 'Automated-copy execution adapter is configured. Enable global/chain flags only after verifying delegated permissions, independent on-chain reconciliation, KYC, monitoring and kill-switch behaviour. The worker runs at POST /api/cron/copy/automate.',
      },
      kycVault: {
        configured: (has('KYC_DATA_ENCRYPTION_KEY') || has('KYC_DATA_ENCRYPTION_KEYS_JSON')) && has('KYC_DATA_ENCRYPTION_KEY_ID'),
        ready: (has('KYC_DATA_ENCRYPTION_KEY') || has('KYC_DATA_ENCRYPTION_KEYS_JSON')) && has('KYC_DATA_ENCRYPTION_KEY_ID'),
        action: (has('KYC_DATA_ENCRYPTION_KEY') || has('KYC_DATA_ENCRYPTION_KEYS_JSON')) ? 'Dedicated KYC AES-256-GCM key is present. Confirm key rotation, backups, retention schedule and admin reviewer access before production.' : 'Set KYC_DATA_ENCRYPTION_KEY to a secret 32-byte key and configure the database before accepting ID uploads.',
      },
      emailVerification: {
        configured: has('RESEND_API_KEY') && has('EMAIL_FROM'),
        webhookConfigured: has('RESEND_WEBHOOK_SECRET'),
        ready: has('RESEND_API_KEY') && has('EMAIL_FROM') && has('RESEND_WEBHOOK_SECRET'),
        action: !has('RESEND_API_KEY') || !has('EMAIL_FROM')
          ? 'Set RESEND_API_KEY and EMAIL_FROM on a Resend-verified sender domain.'
          : !has('RESEND_WEBHOOK_SECRET')
            ? 'The send API is configured. Add a Resend webhook to /api/webhooks/resend and set RESEND_WEBHOOK_SECRET to confirm delivered, bounced and complained events.'
            : 'Send a real verification email and monitor the status. Resend delivery means the recipient mail server accepted the message; it cannot guarantee inbox placement.',
      },
      marketData: {
        birdeyeConfigured: isBirdeyeConfigured(),
        birdeyeReady: isBirdeyeConfigured(),
        geckoTerminalPublicEnabled: process.env.GECKOTERMINAL_PUBLIC_API_ENABLED !== '0',
        geckoTerminalApiBaseConfigured: has('GECKOTERMINAL_BASE_URL') || process.env.GECKOTERMINAL_PUBLIC_API_ENABLED !== '0',
        dexscreenerEnabled: on('DEXSCREENER_API_ENABLED'),
        dexscreenerAuthorized: isDexScreenerConfigured(),
        firstPartyIndexerSecretConfigured: has('MARKET_INDEXER_SECRET'),
        ready: isBirdeyeConfigured() || process.env.GECKOTERMINAL_PUBLIC_API_ENABLED !== '0' || has('MARKET_INDEXER_SECRET') || isDexScreenerConfigured(),
        action: isBirdeyeConfigured()
          ? 'Birdeye Data API key is configured. Validate the account plan, supported chain coverage, CU quotas, commercial redistribution rights and live request health. First-party chain indexing remains the historical source of truth.'
          : process.env.GECKOTERMINAL_PUBLIC_API_ENABLED !== '0'
            ? 'GeckoTerminal public DEX pool data is enabled as the no-key fallback. It is beta, cached for at least 60 seconds and limited to about 10 calls/minute; use a licensed commercial plan (Birdeye or CoinGecko Onchain) and shared Redis quota controls before scaling. New-pair discovery is per-network.'
            : 'Configure BIRDEYE_API_KEY from an approved data plan or enable the GeckoTerminal public fallback for low-volume evaluation. DexScreener API remains disabled unless express written authorization for competing use is obtained; first-party chain indexing remains available.',
      },
      walletDeposits: {
        indexerEnabled: on('WALLET_DEPOSIT_INDEXER_ENABLED'),
        solanaRpcConfigured: has('SOLANA_RPC_URL'),
        ethereumRpcConfigured: has('ETH_RPC_URL'),
        bnbRpcConfigured: has('BSC_RPC_URL'),
        bitcoinProviderConfigured: has('BITCOIN_MEMPOOL_API_URL'),
        webhookSecretConfigured: has('WALLET_DEPOSIT_WEBHOOK_SECRET'),
        ready: on('WALLET_DEPOSIT_INDEXER_ENABLED') && (has('SOLANA_RPC_URL') || has('ETH_RPC_URL') || has('BSC_RPC_URL') || has('BITCOIN_MEMPOOL_API_URL')),
        action: !on('WALLET_DEPOSIT_INDEXER_ENABLED')
          ? 'Set WALLET_DEPOSIT_INDEXER_ENABLED=1 and run npm run worker:wallet-deposits as a monitored worker. Deposits are indexed to each user address; the worker never holds signing keys.'
          : 'Deposit poller is enabled. Confirm the worker process is running and configure paid/provider RPC endpoints for production scale. SOL/ETH/BNB/BTC native transfers are supported; SPL/ERC-20 token deposits are not yet indexed by this worker.',
      },
      memecoinDiscovery: {
        enabled: isBirdeyeConfigured() || process.env.GECKOTERMINAL_PUBLIC_API_ENABLED !== '0' || has('MARKET_INDEXER_SECRET') || isDexScreenerConfigured(),
        ready: isBirdeyeConfigured() || process.env.GECKOTERMINAL_PUBLIC_API_ENABLED !== '0' || has('MARKET_INDEXER_SECRET') || isDexScreenerConfigured(),
        action: 'Memecoin listings are actual on-chain addresses and pair records from the authorized connector or Pulsepit indexer. The API may return fewer than 1,000 eligible distinct coins; no placeholders are generated.',
      },
      tokenRisk: {
        configured: true,
        ready: true,
        action: 'GoPlus public token checks are queried per asset; an API key is optional for basic access. Provider outages and unknown fields remain explicitly unknown. Scores are heuristics, not safety guarantees.',
      },
      aiCopyMarketplace: {
        cryptoCheckoutConfigured: has('NOWPAYMENTS_API_KEY') && has('NOWPAYMENTS_IPN_SECRET'),
        aiProfileGenerationConfigured: has('OPENAI_API_KEY'),
        profileGenerationEnabled: on('AI_BOT_PROFILE_GENERATION_ENABLED') && has('OPENAI_API_KEY') && has('CRON_SECRET'),
        signalGenerationEnabled: on('AI_BOT_SIGNALS_ENABLED') && has('OPENAI_API_KEY') && has('CRON_SECRET'),
        automationEnabled: on('AI_BOT_AUTOMATION_ENABLED') && on('COPY_AUTOMATION_ENABLED') && on('LIVE_TRADING_ENABLED'),
        executionProviderConfigured: has('COPY_AUTOMATION_PROVIDER_URL') && has('COPY_AUTOMATION_PROVIDER_API_KEY') && has('COPY_AUTOMATION_RESPONSE_SECRET'),
        ready: has('NOWPAYMENTS_API_KEY') && has('NOWPAYMENTS_IPN_SECRET') && has('OPENAI_API_KEY') && has('CRON_SECRET'),
        action: !has('NOWPAYMENTS_API_KEY') || !has('NOWPAYMENTS_IPN_SECRET')
          ? 'Configure NOWPAYMENTS_API_KEY and NOWPAYMENTS_IPN_SECRET, register /api/webhooks/nowpayments in the provider and complete test invoices.'
          : !has('OPENAI_API_KEY')
            ? 'Crypto checkout is configured; add OPENAI_API_KEY to generate bot descriptions and market signals.'
            : 'Schedule POST /api/cron/ai-bots/generate every 15 minutes. Automated live bot trades additionally require a verified MPC/smart-account provider, KYC, connected wallets, per-user delegations, chain RPCs and all live flags.',
      },
      sponsoredCoinMarketing: {
        configured: has('NOWPAYMENTS_API_KEY') && has('NOWPAYMENTS_IPN_SECRET'),
        ready: has('NOWPAYMENTS_API_KEY') && has('NOWPAYMENTS_IPN_SECRET'),
        action: 'Coin promotions use paid, time-bounded sponsored placements with an explicit Sponsored label; organic safety and liquidity scores are not changed. Activation waits for a verified NOWPayments IPN.',
      },
      traderMessaging: {
        configured: true,
        ready: true,
        action: 'Trader conversations and message history are stored in the database. Only active/paused copy relationships can use private chat; messages are rate limited.',
      },
      auditedAmmProtocols: {
        configured: true,
        ready: false,
        externalProtocolAccess: true,
        inAppPositionAdapter: false,
        action: 'External official interfaces are linked for Uniswap v3 on Ethereum and BNB Chain and Raydium CPMM on Solana. This is not an in-app AMM integration: Pulsepit has no deployed AMM contract, no audited position adapter, and does not import or redeem positions from those protocols. Verify the exact deployed contract/program, chain and audit scope independently before signing.',
      },
      nonCustodialWallet: {
        enabled: true,
        keyCustody: 'browser_local_encrypted_vault',
        balances: has('SOLANA_RPC_URL') || has('ETH_RPC_URL') || has('BSC_RPC_URL') || has('BITCOIN_MEMPOOL_API_URL'),
        depositIndexerConfigured: on('WALLET_DEPOSIT_INDEXER_ENABLED') && (has('SOLANA_RPC_URL') || has('ETH_RPC_URL') || has('BSC_RPC_URL') || has('BITCOIN_MEMPOOL_API_URL')),
        depositWebhookConfigured: has('WALLET_DEPOSIT_WEBHOOK_SECRET'),
        feeRecipientsConfigured: true,
        indexerWorkerEnabled: on('WALLET_DEPOSIT_INDEXER_ENABLED'),
        nativePriceOracleConfigured: has('COINGECKO_DEMO_API_KEY'),
        ready: on('WALLET_DEPOSIT_INDEXER_ENABLED') && (has('SOLANA_RPC_URL') || has('ETH_RPC_URL') || has('BSC_RPC_URL') || has('BITCOIN_MEMPOOL_API_URL')),
        action: !on('WALLET_DEPOSIT_INDEXER_ENABLED')
          ? 'Create/import a browser-local encrypted wallet. To index deposits, configure production RPC endpoints, a native USD price feed and set WALLET_DEPOSIT_INDEXER_ENABLED=1, then run npm run worker:wallet-deposits as a monitored worker. Deposits are native SOL/ETH/BNB/BTC only; ERC-20/SPL/BEP-20 transfers need token-log indexers.'
          : !has('COINGECKO_DEMO_API_KEY')
            ? 'Wallet balance and native transfer indexing are enabled, but USD fee quotes need a CoinGecko Demo/paid API key. Confirmed deposits remain not_quoted until a price feed is available; configure the key and the worker will retry unquoted fees.'
            : 'Native deposits are indexed to each user-owned address and user-signed withdrawals are verified on-chain. Fee transfers are separate user-approved transactions to the published treasury addresses. The server never controls wallet signing keys.'
      },
      fiatOnramp: {
        configured: has('TRANSAK_API_KEY') && has('TRANSAK_API_SECRET') && has('TRANSAK_REFERRER_DOMAIN'),
        webhookVerificationConfigured: has('TRANSAK_PARTNER_ACCESS_TOKEN') || (has('TRANSAK_API_KEY') && has('TRANSAK_API_SECRET')),
        reconciliationCronConfigured: has('CRON_SECRET'),
        ready: has('TRANSAK_API_KEY') && has('TRANSAK_API_SECRET') && has('TRANSAK_REFERRER_DOMAIN') && has('CRON_SECRET'),
        action: 'Transak card orders are reconciled through HS256-signed Transak callbacks and the partnerOrderId order-lookup API. Register /api/webhooks/transak and schedule /api/cron/transak-reconcile. Production requires partner approval, webhook/IP allowlisting and regional availability.',
      },
      crossChainSwaps: {
        provider: 'LI.FI',
        providerApiKeyConfigured: has('LIFI_API_KEY'),
        providerBaseUrl: process.env.LIFI_BASE_URL || 'https://li.quest/v1',
        enabled: crossChainGlobalEnabled,
        sourceRpcConfigured: has('ETH_RPC_URL') || has('BSC_RPC_URL') || has('SOLANA_RPC_URL') || has('BITCOIN_MEMPOOL_API_URL'),
        sourceAdapters: { ethereum: has('ETH_RPC_URL') && has('NEXT_PUBLIC_ETHEREUM_RPC_URL'), bsc: has('BSC_RPC_URL') && has('NEXT_PUBLIC_BSC_RPC_URL'), solana: has('SOLANA_RPC_URL'), bitcoin: has('BITCOIN_MEMPOOL_API_URL') },
        browserSignerRpcConfigured: has('NEXT_PUBLIC_ETHEREUM_RPC_URL') && has('NEXT_PUBLIC_BSC_RPC_URL'),
        routes: crossChainRoutes,
        ready: crossChainRoutes.some(route => route.enabled),
        action: crossChainRoutes.some(route => route.enabled)
          ? 'At least one LI.FI cross-chain route is configured and unblocked. Bitcoin uses a BIP84 PSBT signer and configured broadcast API; Solana uses a versioned-transaction signer and Solana RPC; EVM sources use the browser wallet and monitored source RPC. KYC, verified source/destination wallets, token risk checks and route policy are still checked per quote. Test the exact route on testnet and verify bridge finality before production.'
          : 'No cross-chain route is currently live-ready. Configure the relevant source adapter (BITCOIN_MEMPOOL_API_URL, SOLANA_RPC_URL, or EVM server/browser RPCs), enable LIVE_TRADING_ENABLED, LIVE_CROSS_CHAIN_ENABLED and both endpoint chain flags, then unblock the desired direction in superadmin. LI.FI quotes are unsigned; source signing remains local to the user browser.',
      },
      deepHistory: {
        configured: has('HELIUS_API_KEY') && has('ETHERSCAN_API_KEY'),
        ready: has('HELIUS_API_KEY') || has('ETHERSCAN_API_KEY'),
        action: 'Configure Helius for Solana and Etherscan API V2 for Ethereum/BNB Chain to enable provider-backed pagination.',
      },
      gasEstimation: {
        configured: has('SOLANA_RPC_URL') && has('ETH_RPC_URL') && has('BSC_RPC_URL'),
        ready: has('SOLANA_RPC_URL') || has('ETH_RPC_URL') || has('BSC_RPC_URL'),
        action: 'Configure reliable RPC URLs for the chains you support. Estimates are indicative and final network fees may change.',
      },
    },
  };
  return NextResponse.json(report, { headers: { 'Cache-Control': 'no-store' } });
}
