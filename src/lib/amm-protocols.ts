/**
 * Links to established protocol interfaces and deployments. Their protocol-level
 * audits do not constitute an audit of Pulsepit or a custom adapter. Pulsepit
 * does not submit add/remove-liquidity transactions for these protocols yet.
 */
export const AMM_PROTOCOLS = {
  ethereum: {
    name: 'Uniswap V3',
    url: 'https://app.uniswap.org/positions',
    chainId: 1,
    factory: '0x1F98431c8aD98523631AE4a59f267346ea31F984',
    positionManager: '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
  },
  bsc: {
    name: 'Uniswap V3',
    url: 'https://app.uniswap.org/positions',
    chainId: 56,
    factory: '0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7',
    positionManager: '0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613',
  },
  solana: {
    name: 'Raydium CPMM',
    url: 'https://raydium.io/liquidity/',
    programId: 'CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C',
  },
} as const;

export function ammForChain(chain: string) {
  return chain in AMM_PROTOCOLS ? AMM_PROTOCOLS[chain as keyof typeof AMM_PROTOCOLS] : null;
}
