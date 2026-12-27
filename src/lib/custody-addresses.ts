import { address as bitcoinAddress, networks as bitcoinNetworks } from 'bitcoinjs-lib';
import { isAddress as isEvmAddress } from 'ethers';
import { PublicKey } from '@solana/web3.js';
import type { CustodyChain } from '@/lib/reserve-custody-provider';

/** Strict address syntax validation for native mainnet customer payouts. */
export function isValidCustodyMainnetAddress(chain: CustodyChain, value: string): boolean {
  const address = value.trim();
  if (!address || address.length > 180 || /\s/.test(address)) return false;
  try {
    if (chain === 'ethereum' || chain === 'bsc') return isEvmAddress(address);
    if (chain === 'bitcoin') {
      // bitcoinjs validates the actual checksum and mainnet address version/HRP.
      return bitcoinAddress.toOutputScript(address, bitcoinNetworks.bitcoin).length > 0;
    }
    if (chain === 'solana') return new PublicKey(address).toBase58() === address;
  } catch {
    return false;
  }
  return false;
}
