import { runWalletDepositIndexer } from '../src/lib/wallet-deposit-indexer';

runWalletDepositIndexer().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
