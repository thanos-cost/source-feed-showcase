// Keeps requests to one service at least its published interval apart (see
// MIN_INTERVAL_MS in feeds/source-kinds.ts). One pacer lives for one run.
import type { Clock } from "./clock.ts";
import { MIN_INTERVAL_MS, type Service } from "./feeds/source-kinds.ts";

/** Waits the given number of milliseconds. Tests pass one that records the wait and returns at once. */
export type Wait = (ms: number) => Promise<void>;

export const realWait: Wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createPacer(clock: Clock, wait: Wait) {
  const last = new Map<Service, number>();
  return {
    /** Call just before a request to the service; returns once the request may go. */
    async before(service: Service | undefined): Promise<void> {
      if (!service) return;
      const previous = last.get(service);
      if (previous !== undefined) {
        const gap = previous + MIN_INTERVAL_MS[service] - clock.now().getTime();
        if (gap > 0) await wait(gap);
      }
      last.set(service, Math.max(clock.now().getTime(), (previous ?? 0) + MIN_INTERVAL_MS[service]));
    },
  };
}
