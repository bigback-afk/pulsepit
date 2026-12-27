# External AMM protocol integrations

## Current application behaviour

Pulsepit pool creation stores a dashboard configuration. The internal LP ledger moves only pre-existing simulated USD from a user's paper wallet to an internal pool record. It is not a token pool, custody mechanism, LP NFT, or on-chain redemption promise.

For real positions, the Pools dashboard links out to the official external protocol interface. The protocol, chain and deployment are identified below so that a user can review the actual pool and sign directly in their own wallet. Pulsepit does not bridge an internal practice-pool record into an external protocol position.

## Protocol registry

| Network | Protocol | Deployment | Official interface |
|---|---|---|---|
| Ethereum (chain 1) | Uniswap V3 | Factory `0x1F98431c8aD98523631AE4a59f267346ea31F984`; NonfungiblePositionManager `0xC36442b4a4522E871399CD717aBDD847Ab11FE88` | https://app.uniswap.org/positions |
| BNB Chain (chain 56) | Uniswap V3 | Factory `0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7`; NonfungiblePositionManager `0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613` | https://app.uniswap.org/positions |
| Solana mainnet | Raydium CPMM | Program `CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C` | https://raydium.io/liquidity/ |

Before signing, users must check that the token mints/contracts, pool state, network and token program are correct in the official application. Never use a token symbol alone to identify an asset.

## Audit scope and deployment

Uniswap's documentation publishes core and periphery audits, including ABDK and Trail of Bits reviews of Uniswap V3 components. These audits are scoped to the reviewed protocol code and versions; they do not audit Pulsepit's UI, transaction construction, RPC configuration, custom adapters, server, dependencies or deployment.

Raydium publishes canonical program documentation and CPMM/CLMM operational guides. The Raydium program IDs above are protocol identifiers, not a claim that a particular pool address or this application's integration has been audited. Verify current program deployment and pool state against official Raydium documentation and chain RPC before interacting.

## Why custom adapter deposits remain gated

A complete direct adapter needs chain-specific token decimals, pool existence and fee-tier validation, token approvals/associated token accounts, slippage and minimum amounts, transaction simulation, wallet signing, receipt/finality checks, indexer reconciliation, reorg/error handling and audit coverage. A contract address alone is insufficient. Pulsepit therefore does not mark its own pool configs `isOnchain=true` or accept on-chain LP deposits through the practice-ledger route.

## Requirements to graduate to direct in-app operations

1. Select the protocol and exact contracts/programs to support.
2. Add maintained SDK/ABI packages and pin audited versions.
3. Implement chain-specific position mint/increase/decrease/collect flows.
4. Simulate every transaction before wallet signing.
5. Verify the resulting position state and token movements against an independent RPC/indexer.
6. Add external security review of the Pulsepit adapter and integration tests on fork/devnet.
7. Release behind per-chain feature flags after operational monitoring and incident procedures are active.
