// Collect: fetch one followed source and add its entries to the shared pool.
// Every source type (feeds, arXiv, Hugging Face, Hacker News, GitHub releases,
// YouTube, podcasts) lands in the one items table with its type. An entry is
// merged into an existing item, not added, when its canonical link or its
// normalised title is already in the pool.
// A failure is recorded on the source with a retry delay and returned; it never
// throws, so one bad source cannot stop the run. run.ts decides which sources
// are due and loops over them.
import type { Db } from "./db.ts";
import type { Fetcher } from "./net/fetcher.ts";
import { sourceKind } from "./feeds/source-kinds.ts";
import { canonicalUrl, titleKey } from "./canonical-url.ts";
import { recordFailure, recordSuccess, type SourceRow } from "./sources.ts";

export type CollectResult = { newItems: number } | { error: string };

export async function collectSource(db: Db, source: SourceRow, fetcher: Fetcher, now: Date): Promise<CollectResult> {
  try {
    const kind = sourceKind(source.url);
    const address = kind.request ? kind.request(source.url, source.lastSuccessAt, now) : source.url;
    const parsed = kind.parse(await fetcher.fetchText(address), source.url);
    fillTitleKeys(db);
    const sameTitle = db.prepare("SELECT 1 FROM items WHERE title_key = ? LIMIT 1");
    const insert = db.prepare(
      `INSERT INTO items (canonical_url, url, title, type, summary, published_at, first_seen_at, source_id, title_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(canonical_url) DO NOTHING`,
    );
    // An item focused search brought in that a followed source also has is shared by every profile (candidates.ts).
    const shareByLink = db.prepare("UPDATE items SET search_only = 0 WHERE canonical_url = ? AND search_only = 1");
    const shareByTitle = db.prepare("UPDATE items SET search_only = 0 WHERE title_key = ? AND search_only = 1");
    let added = 0;
    db.exec("BEGIN");
    for (const entry of parsed.entries) {
      let link: URL;
      try {
        link = new URL(entry.url, source.url); // relative links resolve against the feed
      } catch {
        continue;
      }
      if (link.protocol !== "https:" && link.protocol !== "http:") continue; // javascript:, data: and the like are never items
      const key = titleKey(entry.title);
      const canonical = canonicalUrl(link.href);
      shareByLink.run(canonical);
      if (key) shareByTitle.run(key);
      if (key && sameTitle.get(key)) continue;
      const { changes } = insert.run(
        canonical,
        link.href,
        entry.title,
        kind.type ?? entry.type ?? "article",
        entry.summary ?? null,
        entry.publishedAt?.toISOString() ?? null,
        now.toISOString(),
        source.id,
        key,
      );
      added += Number(changes);
    }
    recordSuccess(db, source.id, now, source.name ? null : (parsed.title ?? null), added);
    db.exec("COMMIT");
    return { newItems: added };
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    const error = err instanceof Error ? err.message : String(err);
    recordFailure(db, source.id, now, error);
    return { error };
  }
}

/** Items collected before titles were keyed (migration 10) get their key on the next collect. */
function fillTitleKeys(db: Db): void {
  const rows = db.prepare("SELECT id, title FROM items WHERE title_key IS NULL").all() as { id: number; title: string }[];
  if (rows.length === 0) return;
  const update = db.prepare("UPDATE items SET title_key = ? WHERE id = ?");
  for (const row of rows) update.run(titleKey(row.title), row.id);
}
