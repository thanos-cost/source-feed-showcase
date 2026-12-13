// The run log: one plain text file per local day in <data>/logs/YYYY-MM-DD.log,
// one line per event, stamped with the local time. Appended, never rewritten.
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "./clock.ts";
import { localDate } from "./clock.ts";

export type RunLog = { write(message: string): void };

export function openRunLog(dataDir: string, clock: Clock, timeZone: string): RunLog {
  const dir = join(dataDir, "logs");
  mkdirSync(dir, { recursive: true });
  return {
    write(message) {
      const now = clock.now();
      const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(now);
      // Outside text (feed errors) goes on one line so each line is one event.
      appendFileSync(join(dir, `${localDate(now, timeZone)}.log`), `${time} ${message.replace(/\s+/g, " ")}\n`);
    },
  };
}
