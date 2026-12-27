const SCALE = 10n ** 18n;

function decimal18(value) {
  const text = String(value);
  const match = text.match(/^(-?)(\d+)(?:\.(\d{1,18}))?$/);
  if (!match) throw new Error('invalid_integrity_decimal');
  const fraction = (match[3] || '').padEnd(18, '0');
  const units = BigInt(match[2]) * SCALE + BigInt(fraction || '0');
  return match[1] === '-' ? -units : units;
}

/**
 * Full-count append-only custody ledger integrity audit. A transaction with no
 * postings, too few postings, postings under the wrong asset, or a non-zero
 * signed total is invalid. The account cache is compared with all its postings.
 */
export function analyzeCustodyLedgerIntegrity({ transactions, transactionGroups, accounts, accountGroups, accountAssetGroups }) {
  const byTransaction = new Map();
  for (const group of transactionGroups) {
    const rows = byTransaction.get(group.transactionId) || [];
    rows.push(group);
    byTransaction.set(group.transactionId, rows);
  }

  let transactionImbalances = 0;
  for (const transaction of transactions) {
    const groups = byTransaction.get(transaction.id) || [];
    if (groups.length !== 1 || groups[0].asset !== transaction.asset ||
        Number(groups[0].count) < 2 || decimal18(groups[0].sum) !== 0n) {
      transactionImbalances += 1;
    }
  }
  // Also catch orphan posting groups, which should be impossible with the FK
  // but can appear after out-of-band restores or broken integrity constraints.
  const transactionIds = new Set(transactions.map(row => row.id));
  transactionImbalances += transactionGroups.filter(group => !transactionIds.has(group.transactionId)).length;

  const sumsByAccount = new Map(accountGroups.map(group => [group.accountId, decimal18(group.sum)]));
  const accountCacheMismatches = accounts.filter(account =>
    decimal18(account.balance) !== (sumsByAccount.get(account.id) ?? 0n)
  ).length;
  const accountsById = new Map(accounts.map(account => [account.id, account]));
  const accountAssetMismatches = accountAssetGroups.filter(group => {
    const account = accountsById.get(group.accountId);
    return !account || account.asset !== group.asset;
  }).length;

  return {
    ok: transactionImbalances === 0 && accountCacheMismatches === 0 && accountAssetMismatches === 0,
    transactionsChecked: transactions.length,
    accountsChecked: accounts.length,
    transactionImbalances,
    accountCacheMismatches,
    accountAssetMismatches,
  };
}
