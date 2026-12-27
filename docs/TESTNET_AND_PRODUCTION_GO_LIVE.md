# Bitcoin/Solana testnet validation and production go-live

## Important provider distinction

LI.FI is the production/mainnet routing provider in Pulsepit. LI.FI's own support article, updated 2 January 2026, states that it no longer supports testnet routes and recommends small-value mainnet integration tests on low-fee networks instead. Therefore a LI.FI Bitcoin/Solana testnet transaction cannot be run or certified.

For isolated testnet route validation, this release includes a separate Tidepool testnet harness. Tidepool documents testnet-only, trusted-relayer bridges for Bitcoin Testnet4 and Solana Devnet through NEAR testnet. Its test assets have no value and the relayer is custodial/trusted; it is not LI.FI and is not used for production/mainnet routing.

The published Tidepool limits used by the smoke harness are 0.0001–0.005 BTC per Bitcoin leg and a maximum 0.005 SOL per Solana leg. The harness quotes 0.001 tBTC and 0.002 SOL, both within those documented bounds. Provider liquidity/health can change; every route is checked dynamically.

## Run public endpoint and dry-quote checks

Use Node.js 20.19 or newer. Copy `.env.example` to `.env` for development and leave `TIDEPOOL_TESTNET_ENABLED=0` in production. For the testnet harness set:

```dotenv
TIDEPOOL_TESTNET_API_URL="https://www.usetidepool.tech"
BITCOIN_TESTNET4_API_URL="https://blockstream.info/testnet4/api"
SOLANA_DEVNET_RPC_URL="https://api.devnet.solana.com"
PULSE_TESTNET_NEAR_RECIPIENT="user.testnet"
```

Run local unit checks first:

```bash
npm run test:chains:testnet:self
```

Run actual public endpoint and dry quote checks (no funds move):

```bash
npm run test:chains:testnet
```

The command checks the Bitcoin Testnet4 Esplora tip, Solana Devnet `getHealth` and `getEpochInfo`, Tidepool service health, current BTC/SOL bridge health, the supported token list and provider dry quotes for BTC→NEAR test USDC and SOL→NEAR test USDC. A dry quote does not create a deposit address and never submits a transaction.

## Create actual testnet deposit quotes

Only do this after reviewing the provider trust model. These quotes create real deposit addresses on testnets but do not send funds themselves. Configure public refund addresses controlled by your test wallets:

```dotenv
PULSE_TESTNET_BTC_REFUND_ADDRESS="tb1...your-testnet4-refund-address"
PULSE_TESTNET_SOLANA_REFUND_ADDRESS="your-solana-devnet-public-address"
PULSE_TESTNET_NEAR_RECIPIENT="your-near-testnet-account.testnet"
PULSE_TESTNET_CREATE_QUOTES="I_UNDERSTAND_TESTNET_ONLY"
```

Then run:

```bash
npm run test:chains:testnet:quotes
```

The quote output is saved under `.testnet-runs/` with mode 0600. It contains public quote data and deposit addresses only; no private keys or seed phrases are accepted. Send only the quoted testnet asset and exact amount from the matching testnet. Never send mainnet BTC, SOL, ETH, stablecoins or other real assets to a testnet deposit address.

After funding, optionally notify Tidepool and inspect status:

```bash
node scripts/testnet-integration.mjs --submit-deposit <depositAddress> <txHash-or-signature>
node scripts/testnet-integration.mjs --status <depositAddress>
```

Tidepool polls the origin chain itself; the submit call is optional. Do not treat a submitted transaction hash as settlement. Wait for provider status `SUCCESS` and inspect the destination-chain explorer link. `REFUNDED` and `FAILED` are not successful swaps.

### Testnet availability limitations

- Bitcoin route: native BTC on Bitcoin Testnet4 to/from NEAR testnet assets; maximum 0.005 BTC per leg, minimum 0.0001 BTC. Tidepool does not supply BTC from its faucet; obtain valueless testnet4 BTC from a public testnet4 faucet. Testnet3 BTC is a different network.
- Solana route: native SOL and Tidepool test USDC/USDT on Solana Devnet to/from NEAR testnet assets. Native SOL leg cap is 0.005 SOL. Tidepool's faucet can mint its test SPL tokens but does not drip native SOL. Public Solana devnet/testnet RPC `requestAirdrop` is closed; use the documented faucet/provider.
- These are separate source-to-NEAR routes. They do not prove a direct BTC↔SOL route on LI.FI. LI.FI mainnet route liquidity and supported token pairs are checked dynamically at quote time.
- Tidepool's bridge is a community-built trusted relayer, not a trustless bridge and not affiliated with NEAR/Defuse/LI.FI. Use valueless test tokens only.

## Production mode (not demo/paper mode)

Production mode and live financial execution are separate controls. `.env.production.example` sets the application to production/mainnet mode, disables demo seeding, email-code logging, admin test controls, paper trading and the Tidepool testnet bridge. The application does not silently enable real-money trading just because `NODE_ENV=production`.

Copy the file to `.env.production`, replace every placeholder, configure your production database, secrets, dedicated mainnet RPCs and provider accounts, then run:

```bash
npm run preflight:production
```

This checks the production configuration and reports if trading remains fail-closed. Only after KYC/AML, security review, monitoring, wallet-signing, mainnet canary, provider permissions, and legal/compliance sign-off should the operator explicitly set `LIVE_TRADING_ENABLED=1`, `LIVE_CROSS_CHAIN_ENABLED=1` and the specific chain flags. Then run:

```bash
npm run preflight:production:strict
npm run validate:all
npm test
npm run build
```

The strict preflight intentionally fails when any requested chain is not enabled or mainnet infrastructure is missing. Do not enable all chain flags indiscriminately; only enable the routes you have actually verified and intend to support.

## What was validated in the packaging environment

- Source-level admin, superadmin, payment and cross-chain validators run without external network access.
- Provider helper runtime smoke tests use mocked responses and cryptographic helper verification; they are not chain transactions.
- The networked testnet command requires outbound DNS/HTTP access. In this packaging environment outbound DNS resolution is blocked, so actual public endpoint checks and dry quotes could not be completed here.
- The application production build could not run because Next.js, Vitest and Prisma packages are not installed and npm registry access is unavailable in this environment. A successful build, database test and a fully funded testnet swap must be performed in network-enabled staging.
