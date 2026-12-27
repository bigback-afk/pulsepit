# Build validation — Bitcoin-origin and Solana-origin swap release

Updated 19 December 2026.

## Final source validation results

Executed against the unified Pulsepit Next.js/Prisma project:

| Validation | Result |
|---|---:|
| `npm run validate:admin` | 17/17 passed |
| `npm run validate:superadmin` | 21/21 passed |
| `npm run validate:swap-onramp` | 38/38 passed |
| `npm run validate:payments` | 12/12 passed |
| `npm run test:providers:smoke` | 19/19 passed |
| TypeScript/TSX syntax transpilation (`src`, `scripts`, `prisma`, excluding declaration files) | 259 files, 0 syntax diagnostics |
| Preview inline JavaScript syntax | 4 script blocks passed across 3 HTML previews |
| Executable `.mjs`/`.js` syntax checks | Passed |
| Source ZIP integrity | Checked after packaging |
| Preview ZIP integrity | Checked after packaging |

Provider helper runtime smoke tests cover LI.FI chain ID mapping, token discovery for BTC and SOL, quote binding, Bitcoin PSBT hex/base64 detection, Transak HS256 webhook verification, expiry/tampering rejection, and NOWPayments HMAC-SHA512 verification. These tests run isolated provider helpers; they do not represent a full Next.js application or real-chain integration test.

## Production build and full runtime status

A real production build was attempted using `npm run build`. It could not start because project dependencies are not installed in this environment:

```text
> next build
sh: 1: next: not found
```

The full test command was also attempted and could not start:

```text
> vitest run
sh: 1: vitest: not found
```

`npx --no-install prisma validate` could not complete because Prisma CLI dependencies are not present and the package resolver timed out. No database-backed integration test, authenticated browser test, or live provider transaction was therefore run. Do not interpret the source validations or provider-helper smoke tests as a passing production build or end-to-end live funds test.

## Integrated Bitcoin and Solana source execution

The wallet, cross-chain quote/submit/status APIs, superadmin route manager, live-chain settings and readiness reporting now include Bitcoin and Solana source routes alongside Ethereum and BNB Chain.

Bitcoin uses local PSBT signing with `bitcoinjs-lib` and `tiny-secp256k1`. LI.FI PSBT data accepts hexadecimal or base64 encodings. The server independently checks the exact unsigned transaction inputs/outputs and ensures every input belongs to the registered BIP84 native-SegWit P2WPKH receive address before broadcasting through the configured Bitcoin API.

Solana uses local signing of LI.FI's base64 versioned transaction. The server verifies that the submitted message matches the stored quote, that the registered wallet is a required signer, verifies signatures, and broadcasts through the configured Solana RPC.

Bitcoin support is currently limited to the application's single BIP84 mainnet P2WPKH receive address (`m/84'/0'/0'/0/0`). It does not support xpub/multi-address accounts, nested SegWit, Taproot, or multiple source addresses in one PSBT. Unsupported inputs are rejected.

## Mainnet defaults and operator prerequisites

All live trading and chain feature flags remain disabled in `.env.example`:

- `LIVE_TRADING_ENABLED=0`
- `LIVE_CROSS_CHAIN_ENABLED=0`
- `LIVE_BITCOIN_ENABLED=0`
- `LIVE_SOLANA_ENABLED=0`
- `LIVE_BSC_ENABLED=0`
- `LIVE_ETHEREUM_ENABLED=0`

This is intentional. To activate a specific route, configure monitored HTTPS source RPC/broadcast endpoints, set the relevant flags in the deployment environment, complete testnet verification, satisfy KYC and verified-wallet requirements, ensure the superadmin route is not blocked, and request a valid LI.FI quote. Enabling a feature flag or clearing the route denylist alone does not guarantee provider liquidity or route availability. LI.FI may not return a route for every token pair.

No production build, database-backed end-to-end test, or real on-chain swap should be reported as passed until run successfully in a network-enabled staging environment with the deployment's actual dependencies and provider configuration.
