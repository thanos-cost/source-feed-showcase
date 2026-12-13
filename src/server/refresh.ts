// Refresh on open: when the page asks for today's editions and the last
// finished run is more than six hours old (or there has never been one), the
// server starts the run command in the background. Only one refresh runs at a
// time, and a failed refresh is not retried for another six hours.
import type { Db } from "../engine/db.ts";
import type { Clock } from "../engine/clock.ts";

export const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

export type RefreshState = { refreshing: boolean; lastRunAt: string | null };

export function createRefresher(db: Db, clock: Clock, refresh: (() => Promise<unknown>) | undefined) {
  let running: Promise<unknown> | null = null;
  let lastAttemptAt: number | null = null;

  function lastRunAt(): string | null {
    const row = db.prepare("SELECT MAX(finished_at) AS at FROM runs").get() as { at: string | null };
    return row.at;
  }

  return {
    refreshIfStale(): void {
      if (!refresh || running) return;
      const now = clock.now().getTime();
      const last = lastRunAt();
      if (last && now - new Date(last).getTime() <= STALE_AFTER_MS) return;
      if (lastAttemptAt !== null && now - lastAttemptAt <= STALE_AFTER_MS) return;
      lastAttemptAt = now;
      running = refresh()
        .catch((err: unknown) => console.error("Refresh failed:", err))
        .finally(() => {
          running = null;
        });
    },
    state(): RefreshState {
      return { refreshing: running !== null, lastRunAt: lastRunAt() };
    },
  };
}
