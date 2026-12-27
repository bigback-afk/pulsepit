# Pulsepit production-mode and testnet harness release — 2026-12-19

- Retained Bitcoin, Solana, Ethereum and BNB LI.FI source/destination adapters for production/mainnet behind per-chain fail-closed flags.
- Added a separate Tidepool testnet harness for Bitcoin Testnet4 and Solana Devnet to NEAR testnet routes.
- Added public endpoint health checks for Bitcoin Testnet4 Esplora, Solana Devnet RPC and Tidepool service/bridge/token catalogue.
- Added dry-quote validation for 0.001 tBTC and 0.002 SOL, both within documented testnet route caps.
- Added opt-in non-dry testnet quote creation, testnet deposit status lookup and optional deposit-hash notification. The tool accepts public refund addresses only and stores quote output with restrictive local permissions.
- Added 10 local testnet harness self-tests and a provider-independent production preflight script.
- Added `.env.production.example` with production/mainnet app mode and test/demo/paper/testnet features disabled. Mainnet execution flags remain fail-closed until operator provisioning and review.
- Fixed dotenv parsing for quoted values followed by inline comments and made the bootstrap admin/superadmin template passwords distinct.
- No private keys, mnemonics, payment API credentials or recovery secrets are included in the release.

See `docs/TESTNET_AND_PRODUCTION_GO_LIVE.md` and `BUILD_VALIDATION_PRODUCTION_TESTNET_2026-12-19.md` for limitations and command output summary.
