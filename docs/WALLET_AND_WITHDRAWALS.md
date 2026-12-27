# Wallet and withdrawals: current implementation

This document supersedes the older custodial withdrawal-queue description below. The active implementation is the non-custodial native-asset wallet described in [`WALLET_DEPOSITS_AND_FEE_COLLECTION.md`](WALLET_DEPOSITS_AND_FEE_COLLECTION.md).

- `/wallet` creates/restores a browser-local encrypted BIP-39 wallet for SOL, ETH, BNB and BTC.
- The API registers public addresses only after an expiring chain-specific ownership signature.
- Native asset balances are read directly from RPC/provider APIs.
- `npm run worker:wallet-deposits` indexes direct incoming native transfers to verified user addresses.
- Fees are calculated from the observed USD value using 10% below $50, 5% from $50 through $5,000, and 2% above $5,000. Fee payment is a separate, signed native transfer to the chain's configured treasury address; it is marked paid only after chain verification.
- Withdrawals are signed and broadcast in the browser, then independently verified from chain data.
- `POST /api/wallet/withdrawals` is retired with HTTP 410. It is not a real asset transfer endpoint.

The principal stays in the user's own self-custody address. It is not sent to Pulsepit's treasury. This source does not support ERC-20/BEP-20/SPL token deposits and does not provide custodial balances.
