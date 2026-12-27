/** Pure reserve alert rules. Observations must come from live RPC or the custody provider. */

export function evaluateReserveAlerts(rows) {
  const alerts = [];
  for (const row of rows || []) {
    const reserve = row.onChainReserve === null || row.onChainReserve === undefined ? null : Number(row.onChainReserve);
    const liabilities = Number(row.customerLiabilities || 0);
    const holds = Number(row.withdrawalHolds || 0);
    const buffer = Number(row.networkFeeBuffer || 0);
    const required = liabilities + holds + buffer;
    if (reserve === null || !Number.isFinite(reserve)) {
      alerts.push(alert(row, 'critical', 'reserve_observation_unavailable', 'A reserve address could not be read from RPC or the custody provider.'));
    } else {
      if (liabilities > reserve) alerts.push(alert(row, 'critical', 'customer_liabilities_exceed_reserves', 'Customer liabilities exceed the live on-chain reserve.'));
      if (reserve < required) alerts.push(alert(row, 'critical', 'reserve_address_below_required_balance', 'The reserve address is below liabilities, holds and the fee buffer.'));
      if (reserve < buffer || (holds > 0 && reserve < holds + buffer)) alerts.push(alert(row, 'warning', 'withdrawal_fees_cannot_be_covered', 'Withdrawal fees cannot be covered from the observed reserve.'));
    }
    if (Number(row.uncreditedDeposits || 0) > 0) alerts.push(alert(row, 'warning', 'deposit_detected_not_credited', 'A deposit was detected but has not been credited.'));
    if (Number(row.unresolvedPayouts || 0) > 0) alerts.push(alert(row, 'warning', 'payout_unresolved', 'A payout remains unresolved past provider submission.'));
  }
  return alerts;
}

function alert(row, severity, code, message) {
  return {
    severity,
    code,
    message,
    chain: row.chain || null,
    asset: row.asset || null,
    address: row.address || null,
  };
}
