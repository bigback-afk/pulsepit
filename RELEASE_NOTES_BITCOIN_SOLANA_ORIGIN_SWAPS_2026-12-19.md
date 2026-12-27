# Pulsepit release notes — Bitcoin-origin and Solana-origin cross-chain swaps

Updated 19 December 2026. This release adds chain-specific Bitcoin and Solana source signing and server verification to the unified Pulsepit Next.js/Prisma application. It extends the existing LI.FI cross-chain route workflow, superadmin directional policy, system readiness checks, and wallet preview.

## What changed

- Bitcoin and Solana appear as selectable source and destination networks in the live wallet component and preview.
- Bitcoin-origin quotes accept LI.FI PSBT payloads serialized as hexadecimal or base64. The browser signs/finalizes the PSBT locally using the app's BIP84 P2WPKH receive-address key. The server compares the submitted raw transaction against the exact unsigned PSBT transaction, checks all ordered inputs and outputs, verifies input ownership against the registered source address, and broadcasts through the configured Bitcoin API.
- Solana-origin quotes accept LI.FI base64 versioned transaction data. The browser signs locally with the user's Ed25519 key. The server compares the serialized message with the quote, checks the verified source address is a required signer, verifies signatures, and broadcasts through the configured Solana RPC.
- Transfer status is polled through LI.FI and destination transaction hashes are stored after validation.
- The superadmin route manager exposes all four chain families and all directional pairs. It shows adapter configuration and environment live gates, and persists the route denylist with an audit event.
- The live website operations panel now shows Bitcoin, Solana, BNB and Ethereum environment flags.
- The system readiness report evaluates all twelve cross-network directions and describes the Bitcoin/Solana/EVM source adapters.
- A regression in same-chain route policy was corrected so the pre-existing Jupiter and 0x same-chain paths continue to be evaluated through their respective gates.

## Safety gates remain off by default

`.env.example` continues to set `LIVE_TRADING_ENABLED`, `LIVE_CROSS_CHAIN_ENABLED`, `LIVE_BITCOIN_ENABLED`, `LIVE_SOLANA_ENABLED`, `LIVE_BSC_ENABLED` and `LIVE_ETHEREUM_ENABLED` to `0`. This is intentional. The integrations are implemented in source, but mainnet broadcasting is not enabled by merely changing the UI or removing a deny rule. Configure monitored RPC/broadcast providers, test on testnets, review provider/compliance requirements, then enable only the intended route direction.

Bitcoin currently supports one BIP84 mainnet P2WPKH receive address. It does not yet support xpub/multi-address accounts, nested SegWit, Taproot or multiple source addresses in one PSBT. Routes with an unowned/unsupported input are rejected. LI.FI may not quote every token pair or route; the pair-specific quote is authoritative.

## Validation

Run `npm run validate:all`, `npm run test:providers:smoke`, `npm test`, `npx prisma validate`, `npx prisma generate` and `npm run build` in the deployment build environment. Static source checks and provider-helper smoke tests do not establish end-to-end live funds movement. Full production build and live testnet verification remain required before production.
