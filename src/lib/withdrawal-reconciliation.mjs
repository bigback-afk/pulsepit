/** Payout lifecycle. This does not broadcast a transaction. */

export const WITHDRAWAL_STATES = ['requested', 'provider_submitted', 'broadcast', 'confirming', 'confirmed', 'failed', 'timeout', 'duplicate', 'manual_review'];

const NEXT = {
  requested: ['provider_submitted', 'failed', 'timeout', 'duplicate', 'manual_review'],
  provider_submitted: ['broadcast', 'failed', 'timeout', 'manual_review'],
  broadcast: ['confirming', 'failed', 'timeout', 'manual_review'],
  confirming: ['confirmed', 'failed', 'timeout', 'manual_review'],
  failed: ['manual_review'],
  timeout: ['manual_review'],
  duplicate: [],
  manual_review: ['confirmed', 'failed'],
  confirmed: [],
};

export function advanceWithdrawal(current, event) {
  const from = String(current || '');
  const to = String(event || '');
  if (!WITHDRAWAL_STATES.includes(from)) throw new Error('unknown_withdrawal_status');
  if (!NEXT[from].includes(to)) throw new Error('illegal_withdrawal_transition');
  return { fromStatus: from, toStatus: to, chainBroadcast: false };
}
