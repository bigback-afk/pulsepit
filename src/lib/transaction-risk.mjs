/** Flags suspicious money movement and account changes. Does not block a legal posted entry by itself. */

export function assessAdjustmentRisk({ amount, ordinaryLimit, direction }) {
  const flags = [];
  if (Number(amount) > Number(ordinaryLimit) * 5) {
    flags.push({ code: 'suspicious_balance_adjustment', severity: 'high', detail: `${direction} of ${amount} is more than five times the ordinary limit ${ordinaryLimit}.` });
  } else if (Number(amount) > Number(ordinaryLimit)) {
    flags.push({ code: 'large_balance_adjustment', severity: 'medium', detail: `${direction} of ${amount} exceeds the ordinary limit ${ordinaryLimit}.` });
  }
  return flags;
}

export function assessWithdrawalRisk({ amount, asset, ordinaryLimit }) {
  if (Number(amount) > Number(ordinaryLimit) * 4) {
    return [{ code: 'unusually_large_withdrawal', severity: 'high', detail: `${amount} ${asset} is an unusually large withdrawal against the ordinary limit ${ordinaryLimit}.` }];
  }
  return [];
}

export function assessFailedDeposits(failedCount) {
  if (Number(failedCount) >= 3) {
    return [{ code: 'repeated_failed_deposits', severity: 'medium', detail: `${failedCount} deposits failed or stayed uncredited for this customer.` }];
  }
  return [];
}

export function assessAccountChange({ kind, asset, reference }) {
  return [{ code: 'unexpected_account_change', severity: kind === 'freeze' ? 'high' : 'medium', detail: `${kind} on ${asset}. Reference ${reference}.` }];
}
