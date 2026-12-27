import { prisma } from '@/lib/prisma';

/** Platform deposit addresses (demo configuration).
 *
 *  These are the addresses shown in the Wallet → Deposit section. Amounts sent
 *  to them are credited to the user's account balance once network
 *  confirmations are observed by the chain watcher.
 *
 *  PRODUCTION NOTE: per-user addresses are generated via the custody API
 *  (fireblocks/Fordefi/BitGo style) so the web layer never holds keys. These
 *  shared platform addresses are the demo/staging configuration.
 */
export const PLATFORM_DEPOSIT_ADDRESSES = {
  BTC: 'bc1qmsstyyvqdfgf2trm36ctzdvpyv8gfnw0xjy7ph',
  SOL: 'HE5FBt1c1Csh1iC6weFkGGCAV6nR2QpgdYnNF3m1FV56',
  USDT: '0x3de37eb6b90D75797CAC026aEa942D53A2A53eB3',
} as const;

export const DEPOSIT_ASSETS = [
  { network: 'bitcoin', asset: 'BTC', label: 'Bitcoin (BTC)', confirmations: 2, address: PLATFORM_DEPOSIT_ADDRESSES.BTC },
  { network: 'solana', asset: 'SOL', label: 'Solana (SOL)', confirmations: 32, address: PLATFORM_DEPOSIT_ADDRESSES.SOL },
  { network: 'ethereum', asset: 'USDT', label: 'USDT (ERC-20)', confirmations: 12, address: PLATFORM_DEPOSIT_ADDRESSES.USDT },
  { network: 'ethereum', asset: 'ETH', label: 'Ethereum (ETH)', confirmations: 12, address: null },
  { network: 'bsc', asset: 'BNB', label: 'BNB Smart Chain (BNB)', confirmations: 15, address: null },
];

/** In production this reads the deposits table written by the chain watcher. */
export async function getDeposits(): Promise<Array<{ id: number; asset: string; amount: string; status: string }>> {
  return [];
}
