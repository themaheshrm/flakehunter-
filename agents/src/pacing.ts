// Pacing and "fix pending" rules for the night shift. Pure functions, unit-tested in test/pacing.test.ts.

/**
 * Passes the shift is paced for. The workflow's loop edge allows MAX_TICKS (1000) passes; pacing for 950 leaves
 * 50 spare for passes cut short by resumes after a kill.
 */
export const PACED_PASSES = 950;

/** The shortest a loop pass may take: hours * 3600 / 950 seconds, so 950 passes cover the whole shift. */
export function minPassMs(hours: number): number {
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  return Math.ceil((hours * 3_600_000) / PACED_PASSES);
}

/** When the pass starting at `passStartMs` lets the next one start (never after the deadline). */
export function nextPassAt(passStartMs: number, minMs: number, deadlineMs: number): number {
  return Math.min(passStartMs + Math.max(0, minMs), deadlineMs);
}

/** How long to idle before a pass may start: 0 when there is no wait or the time has already come. */
export function idleWaitMs(nowMs: number, nextPassAtMs: number | undefined, deadlineMs: number): number {
  if (nextPassAtMs === undefined || !Number.isFinite(nextPassAtMs)) return 0;
  return Math.max(0, Math.min(nextPassAtMs, deadlineMs) - nowMs);
}

/** The parts of a Proof Receipt that say whether a fix is waiting in a PR. */
export interface ReceiptFixInfo {
  readonly status?: string;
  readonly fix?: { readonly branch?: string | null; readonly pullRequest?: { readonly number: number; readonly url: string } | null };
}

/**
 * A VERIFIED receipt with a PR: the PR to check. The test is "fix pending" only while that PR is still open (checked
 * with GitHub by the caller); a closed PR means the fix was rejected and the test is worked on again.
 */
export function verifiedPr(receipt: ReceiptFixInfo | undefined): { number: number; url: string; branch: string } | undefined {
  const pr = receipt?.fix?.pullRequest;
  const branch = receipt?.fix?.branch;
  if (receipt?.status !== "VERIFIED" || !pr || !branch) return undefined;
  return { number: pr.number, url: pr.url, branch };
}
