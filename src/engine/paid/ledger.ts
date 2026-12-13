// The paid-request ledger and the one monthly cap. Every paid request (model
// or search) is recorded here with its request, reply and cost. A cost the
// provider does not report is stored as NULL (unknown), never as zero.
import type { Db } from "../db.ts";
import { localDate } from "../clock.ts";

export type MonthSpend = {
  month: string;
  /** Sum of the requests whose cost is known. */
  knownUsd: number;
  /** Requests whose cost is unknown. */
  unknownRequests: number;
  /** What the cap is checked against: known costs plus each unknown cost at its most. */
  heldUsd: number;
};

export function monthOf(now: Date, timeZone: string): string {
  return localDate(now, timeZone).slice(0, 7);
}

export function monthSpend(db: Db, month: string): MonthSpend {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(cost_usd), 0) AS known, COALESCE(SUM(cost_usd IS NULL), 0) AS unknown,
              COALESCE(SUM(COALESCE(cost_usd, max_cost_usd)), 0) AS held
       FROM paid_requests WHERE month = ?`,
    )
    .get(month) as { known: number; unknown: number; held: number };
  return { month, knownUsd: row.known, unknownRequests: Number(row.unknown), heldUsd: row.held };
}

/** Whether a request costing at most maxCostUsd can be sent without the month going over the cap. */
export function fitsUnderCap(db: Db, month: string, capUsd: number, maxCostUsd: number): boolean {
  return monthSpend(db, month).heldUsd + maxCostUsd <= capUsd;
}

export type PaidRequestRecord = {
  at: Date;
  month: string;
  service: string;
  feature: string;
  model: string | null;
  request: unknown;
  reply: unknown;
  error: string | null;
  costUsd: number | null;
  maxCostUsd: number;
};

export function recordPaidRequest(db: Db, r: PaidRequestRecord): number {
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO paid_requests (at, month, service, feature, model, request, reply, error, cost_usd, max_cost_usd)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      r.at.toISOString(),
      r.month,
      r.service,
      r.feature,
      r.model,
      JSON.stringify(r.request),
      r.reply === undefined ? null : JSON.stringify(r.reply),
      r.error,
      r.costUsd,
      r.maxCostUsd,
    );
  return Number(lastInsertRowid);
}
