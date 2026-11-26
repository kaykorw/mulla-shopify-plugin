import { pollDuePayments, type PollDeps } from "./poller.server";

/**
 * Runs the payment poller inside the server every minute, so a deployment needs no external cron.
 * Webhooks normally settle payments within seconds; this catches anything they miss.
 *
 * Several server instances can each run it safely (every update is idempotent), but it's wasted
 * work: with more than one instance, set MULLA_INTERNAL_POLLER=off and call POST /api/cron/poll
 * from one cron job instead.
 */
export const POLL_INTERVAL_MS = 60_000;

declare global {
  // Survives dev-server module reloads, so reloading never starts a second timer.
  // eslint-disable-next-line no-var -- global declarations must use var
  var __mullaPollerTimer: ReturnType<typeof setInterval> | undefined;
}

export function internalPollerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !["off", "false", "0"].includes((env.MULLA_INTERNAL_POLLER ?? "").trim().toLowerCase());
}

/** One poll run that never overlaps the previous one and never throws. */
export function createPollTick(deps: PollDeps, log: Pick<Console, "info" | "error"> = console): () => Promise<void> {
  let running = false;

  return async () => {
    if (running) return;
    running = true;
    try {
      const summary = await pollDuePayments(deps);
      if (summary.checked > 0) log.info(`[mulla] Poller: ${JSON.stringify(summary)}`);
    } catch (error) {
      log.error("[mulla] Poller run failed:", error);
    } finally {
      running = false;
    }
  };
}

export function startInternalPoller(deps: PollDeps): void {
  if (!internalPollerEnabled() || globalThis.__mullaPollerTimer) return;
  const timer = setInterval(createPollTick(deps), POLL_INTERVAL_MS);
  // Don't keep the process alive just for the poller.
  timer.unref?.();
  globalThis.__mullaPollerTimer = timer;
}
