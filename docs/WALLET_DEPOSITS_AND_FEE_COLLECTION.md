# Pulsepit non-custodial wallet, deposits, withdrawals and fee settlement

## Architecture and custody boundary

Pulsepit generates a BIP-39 recovery phrase in the user's browser. The phrase is encrypted in browser local storage using PBKDF2-SHA256 (310,000 iterations) and AES-256-GCM. The mnemonic and private keys are never sent to the Pulsepit API. The user signs native-asset transactions locally. The server stores only public receive addresses, ownership-proof timestamps, transaction hashes and public chain observations.

Every registered chain address must pass a short-lived, single-use signed challenge. EVM addresses use `personal_sign`-compatible signatures; Solana uses Ed25519; Bitcoin uses a domain/account/chain-scoped application challenge signed by the native SegWit key. The challenge proves control of an address only; it is not a token approval or transfer authorization.

**Principal is not sent to the Pulsepit fee treasury.** In this self-custody model, a user deposits to their own generated receive address and retains control of that asset. The configured treasury receives the platform fee as a separate user-signed transfer. Sending all principal to a fee wallet would make it the platform's asset and would not create a user-controlled deposit balance; Pulsepit does not claim that custodial model.

This wallet release supports native SOL, ETH, BNB and BTC transfers only. SPL tokens, ERC-20/BEP-20 tokens, wrapped assets, Lightning and account-abstraction smart wallets are not currently indexed or signed by this native wallet flow.

## Deposit indexing

The long-running worker polls only ownership-verified addresses and records native transfers in `WalletDeposit`:

- Solana: finalized `getSignaturesForAddress` and parsed System Program transfer instructions.
- Ethereum: direct native-value transactions discovered by scanning `eth_getBlockByNumber` using an EVM block cursor; chain ID 1 is enforced.
- BNB Smart Chain: direct native-value transactions discovered by scanning `eth_getBlockByNumber`; chain ID 56 is enforced.
- Bitcoin: public mempool.space address transaction/UTXO data; inbound outputs are stored by transaction ID and output index.

The repository `.env.example` provides public Ethereum and BNB RPC starter URLs from PublicNode, a public Solana RPC and mempool.space for initial low-volume evaluation. Public RPCs are shared and rate-limited; they are not a production availability commitment. The worker is deliberately a low-volume reference poller. It processes verified addresses only; a registered verified address cannot currently be silently replaced with a different address, because old pending deposits and fee invoices must remain associated with the key that controls them. Wallet rotation requires a separate migration flow. Production should use a paid RPC/indexer plan or Helius/Alchemy/QuickNode webhooks, a shared worker queue, distributed locks, reorg reconciliation and monitoring. The webhook adapter at `POST /api/webhooks/wallet-deposits` accepts normalized batches signed with HMAC-SHA256 (`x-wallet-deposit-signature`). Only a trusted backend indexer may hold `WALLET_DEPOSIT_WEBHOOK_SECRET`; it must verify the transaction against the target chain and report finalized/confirmed facts accurately.

Generate a unique webhook secret (do not use the example placeholder) with `openssl rand -hex 32`; set it in the Pulsepit app and in the trusted backend indexer. The webhook deliberately rejects known placeholder values and secrets shorter than 32 characters.

For the worker:

```dotenv
WALLET_DEPOSIT_INDEXER_ENABLED=1
WALLET_DEPOSIT_POLL_MS=30000
SOLANA_RPC_URL=https://YOUR_SOLANA_RPC
ETH_RPC_URL=https://YOUR_ETHEREUM_RPC
BSC_RPC_URL=https://YOUR_BSC_RPC
BITCOIN_MEMPOOL_API_URL=https://YOUR_MEMPOOL_API/api
```

Run it as a separate monitored process:

```bash
npm run worker:wallet-deposits
```

Keep it running under systemd, supervisord, container orchestration or a process manager. The worker starts only if `WALLET_DEPOSIT_INDEXER_ENABLED=1`. It has a bounded initial EVM lookback of 64 blocks and stores a cursor; older deposits require a reviewed backfill. The default Bitcoin provider is mempool.space; use a service with a production SLA for business-critical settlement.

Confirmation policy in this release: Solana finalized commitment (one finalized observation), Ethereum 3 confirmations, BNB Smart Chain 15 confirmations, Bitcoin 2 confirmations. These are Pulsepit application thresholds, not a universal definition of economic finality. Set policy with your risk/legal operator before production.

## Deposit fee schedule

The application quotes a fee against the provider USD price observed when the deposit is indexed. The fee is rounded up to the smallest amount unit supported by the native asset so a positive fee does not disappear due to decimal rounding.

| Gross USD deposit estimate | Platform fee |
|---|---:|
| Less than $50 | 10% |
| $50 through $5,000 | 5% |
| More than $5,000 | 2% |

The USD valuation depends on the configured spot-price provider and the time the indexer observes the deposit. It is not a locked exchange rate or a tax/accounting valuation. The fee quote is stored against the deposit and is not changed after a fee payment is confirmed.

### Fee treasury addresses

| Network | Fee recipient |
|---|---|
| Solana (SOL) | `5Yxg4u7F4RhPm5g3QLYUVqCeZLohr9UFgS3TUPfpYaN9` |
| Ethereum (ETH) | `0xc77fa08412dffc3e3cee968a8b34b297fa65853d` |
| BNB Smart Chain (BNB) | `0xc77fa08412dffc3e3cee968a8b34b297fa65853d` |
| Bitcoin (BTC) | `bc1pshyh8kvydfkmk07e9j5yyxurcdc0ylr8ehvqntm49lcvrz8nxuhqpmu54q` |

Fee settlement is a separate transaction signed by the user from the deposit's receiving wallet to the fee treasury. The server independently checks the transaction hash, chain ID, source, destination, amount and confirmation/finality before setting the fee status to paid. Retries reuse the same transaction hash; they do not broadcast another fee transfer. A pending transfer remains `confirming` until the configured finality threshold is reached.

Because this is a non-custodial wallet, Pulsepit cannot atomically split an incoming transaction into user principal and a treasury fee. The application cannot intercept the deposit. The user must settle the quoted fee as a second on-chain transfer. If the provider USD price is unavailable at deposit observation, the deposit remains `not_quoted`; the poller retries the quote on later cycles and promotes it to `pending` when a price becomes available.

## Withdrawals

The wallet screen derives the relevant native key locally, estimates/builds the native transaction, signs it in the browser and broadcasts it through the configured RPC/provider. The API `POST /api/wallet/transactions` verifies sender, recipient and amount from chain data before recording the transaction. Ethereum requires 3 confirmations, BNB 15, Solana finalized commitment and Bitcoin at least one confirmation for outbound-history finalization. The deposit poller's Bitcoin deposits require two confirmations.

The legacy `POST /api/wallet/withdrawals` paper-USD/custody-queue API returns HTTP 410 and is not an on-chain withdrawal path. The current native wallet sends directly from the user's wallet; the server does not keep a hot wallet, private key or spend authority.

## Environment and production checklist

1. Configure a production MySQL database, reviewed Prisma migration and backups.
2. Replace the shared starter RPCs with paid/monitored RPC or indexer endpoints for Ethereum, BNB and Solana; choose an SLA-backed Bitcoin mempool/indexer endpoint.
3. Set `WALLET_DEPOSIT_INDEXER_ENABLED=1`, deploy `npm run worker:wallet-deposits` as a monitored service and alert on worker lag/errors.
4. Configure a trusted chain webhook/indexer if you need higher-volume event delivery; set a random `WALLET_DEPOSIT_WEBHOOK_SECRET` only in the backend indexer and app secret store.
5. Set `COINGECKO_DEMO_API_KEY` (or replace the spot price provider) for crypto-denominated fee quotes. Verify fee rounding and quote amounts against independent sources.
6. Configure browser-visible RPC URLs with origin restrictions. Never place RPC vendor secret keys in public `NEXT_PUBLIC_*` values.
7. Complete testnet and mainnet small-value tests for wallet generation, ownership proofs, SOL/ETH/BNB/BTC receive, fee payment, transaction finality, chain outages, fee retries and withdrawal failures.
8. Arrange an independent security review of wallet derivation, browser signing, dependency supply chain, deposit indexing and fee accounting before users deposit meaningful funds.

## Limitations

- This is a self-custody native-asset wallet, not regulated custody, a hosted deposit account, or an omnibus wallet.
- The current poller recognizes direct EVM native transfers only. Internal contract value transfers and SPL/ERC-20 token transfers need chain-specific event adapters.
- The current balance endpoint reads native balances only. It does not display all token balances.
- Client-side key custody is vulnerable while the browser is compromised or the wallet is unlocked. Encourage hardware-wallet use for significant funds; the embedded phrase vault is not a certified hardware wallet.
- This code does not constitute a security audit, legal/regulatory approval, or a guarantee of transaction success or market-provider availability.
