/**
 * The half-finished login: stage 1 passed, the one-time code is outstanding.
 *
 * Held in a module variable rather than router state so the lender's password
 * never lands in `history.state`, and deliberately memory-only — a reload sends
 * them back to /login instead of resuming a stale challenge.
 */
export type PendingOtp = { email: string; password: string; devCode: string };

let pending: PendingOtp | null = null;

export function setPendingOtp(next: PendingOtp) {
  pending = next;
}

export function getPendingOtp(): PendingOtp | null {
  return pending;
}

export function clearPendingOtp() {
  pending = null;
}
