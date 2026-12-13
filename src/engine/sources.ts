// Followed sources and their health. The sources table is the list the owner
// follows: config.json and the starter set only add sources it has never seen,
// so a source removed on the Sources page stays removed. A failing source is
// skipped and retried after a delay that doubles with each failure. One that
// has failed for a month without a success is no longer followed.
import type { Db } from "./db.ts";
import type { FeedConfig } from "./config.ts";

export const FIRST_RETRY_MS = 60 * 60 * 1000;
export const MAX_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
/** How long a source may keep failing before it is no longer followed. */
export const GIVE_UP_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export type SourceRow = {
  id: number;
  url: string;
  name: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  lastItemAt: string | null;
  failureCount: number;
  nextAttemptAt: string | null;
};

const COLUMNS = `id, url, name, last_success_at AS lastSuccessAt, last_failure_at AS lastFailureAt,
  last_error AS lastError, last_item_at AS lastItemAt, failure_count AS failureCount, next_attempt_at AS nextAttemptAt`;

/** Add sources from config (or the starter set) that the database has never seen. */
export function addUnseenSources(db: Db, feeds: FeedConfig[]): void {
  const insert = db.prepare("INSERT INTO sources (url, name) VALUES (?, ?) ON CONFLICT(url) DO NOTHING");
  for (const feed of feeds) insert.run(feed.url, feed.name ?? null);
}

/** Followed sources in the order they were first added (config order, then page additions). */
export function followedSources(db: Db): SourceRow[] {
  return db.prepare(`SELECT ${COLUMNS} FROM sources WHERE followed = 1 ORDER BY id`).all() as SourceRow[];
}

export function getSource(db: Db, id: number): SourceRow | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM sources WHERE id = ? AND followed = 1`).get(id) as SourceRow | undefined;
}

/** True when a source is not waiting out a retry delay. */
export function isDue(source: SourceRow, now: Date): boolean {
  return !source.nextAttemptAt || source.nextAttemptAt <= now.toISOString();
}

export function retryDelayMs(failureCount: number): number {
  return Math.min(FIRST_RETRY_MS * 2 ** Math.max(0, failureCount - 1), MAX_RETRY_MS);
}

export function recordSuccess(db: Db, id: number, now: Date, name: string | null, newItems: number): void {
  db.prepare(
    `UPDATE sources SET name = COALESCE(?, name), last_success_at = ?, failure_count = 0, next_attempt_at = NULL, failing_since = NULL,
       last_item_at = CASE WHEN ? > 0 THEN ? ELSE last_item_at END WHERE id = ?`,
  ).run(name, now.toISOString(), newItems, now.toISOString(), id);
}

export function recordFailure(db: Db, id: number, now: Date, error: string): string {
  const { failureCount } = db.prepare("SELECT failure_count AS failureCount FROM sources WHERE id = ?").get(id) as { failureCount: number };
  const count = failureCount + 1;
  const next = new Date(now.getTime() + retryDelayMs(count)).toISOString();
  db.prepare("UPDATE sources SET last_failure_at = ?, last_error = ?, failure_count = ?, next_attempt_at = ?, failing_since = COALESCE(failing_since, ?) WHERE id = ?").run(
    now.toISOString(),
    error.slice(0, 500),
    count,
    next,
    now.toISOString(),
    id,
  );
  return next;
}

/**
 * Stop following every source that has failed for a month with no success in between.
 * Rows and items are kept, and the owner can follow one again on the Sources page.
 * Returns the addresses dropped.
 */
export function dropLongFailing(db: Db, now: Date): string[] {
  const cutoff = new Date(now.getTime() - GIVE_UP_AFTER_MS).toISOString();
  const rows = db.prepare("SELECT id, url FROM sources WHERE followed = 1 AND failing_since IS NOT NULL AND failing_since <= ?").all(cutoff) as {
    id: number;
    url: string;
  }[];
  for (const row of rows) unfollowSource(db, row.id);
  return rows.map((r) => r.url);
}

export class InvalidSourceUrlError extends Error {}

/** Follow a source from the Sources page. Re-following a removed source clears its retry delay. */
export function followSource(db: Db, rawUrl: unknown): { source: SourceRow; created: boolean } {
  const url = feedUrl(rawUrl);
  const existing = db.prepare("SELECT id, followed FROM sources WHERE url = ?").get(url) as { id: number; followed: number } | undefined;
  if (existing?.followed) return { source: getSource(db, existing.id)!, created: false };
  if (existing) {
    db.prepare("UPDATE sources SET followed = 1, failure_count = 0, next_attempt_at = NULL, failing_since = NULL WHERE id = ?").run(existing.id);
    return { source: getSource(db, existing.id)!, created: true };
  }
  const { lastInsertRowid } = db.prepare("INSERT INTO sources (url) VALUES (?)").run(url);
  return { source: getSource(db, Number(lastInsertRowid))!, created: true };
}

/** Stop following a source. Its row and items are kept (everything is retained). Returns false if it was not followed. */
export function unfollowSource(db: Db, id: number): boolean {
  const { changes } = db.prepare("UPDATE sources SET followed = 0 WHERE id = ? AND followed = 1").run(id);
  return Number(changes) > 0;
}

function feedUrl(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new InvalidSourceUrlError("Enter a feed address starting with http:// or https://");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new InvalidSourceUrlError("Only http:// and https:// feed addresses can be followed");
  }
  return url.href;
}
