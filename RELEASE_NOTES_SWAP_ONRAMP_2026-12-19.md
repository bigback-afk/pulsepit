> Historical release note for the earlier card-onramp-only cross-chain state. Bitcoin-origin and Solana-origin adapters were integrated in a later release; see `RELEASE_NOTES_BITCOIN_SOLANA_ORIGIN_SWAPS_2026-12-19.md`.

# Pulsepit release notes — swap policy and card on-ramp

This update is applied to the unified Next.js/Prisma application. The superadmin route manager persists directional route restrictions and the server applies the restriction before quote retrieval and again before execution. The user wallet page now mounts the card-purchase component, which retrieves card-supported fiat options dynamically and creates a single-use provider checkout session on the server.

The supported card method is credit/debit card through Transak. Actual card, country, currency, fee, KYC and limit eligibility is determined by the payment provider. M-Pesa, Cash App and other mobile-money options are displayed as coming soon, not enabled. The hosted provider session is created for the user's ownership-verified self-custody address.

Cross-chain swap provider support is not included in this release. Bitcoin and cross-chain routes remain unavailable even when an administrator removes a deny rule. The current swap-provider integrations are same-chain only.

See `docs/SWAP_ROUTE_POLICY_AND_FIAT_CARD_BUY_2026-12-19.md` and `BUILD_VALIDATION_2026-12-19-SWAP-ONRAMP.md` for detailed prerequisites and limits.
