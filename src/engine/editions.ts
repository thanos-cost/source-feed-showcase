// Select and read editions. An edition is stored once made and never changes
// if the same day is run again.
import type { Db } from "./db.ts";
import { openDb } from "./db.ts";
import type { Clock } from "./clock.ts";
import { localDate } from "./clock.ts";
import { formatAge } from "./age.ts";
import type { ScoreParts } from "./rank.ts";
import type { Reaction } from "./reactions.ts";
import { titleKey } from "./canonical-url.ts";
import { plainText } from "./plain-text.ts";
import { isCandidate } from "./candidates.ts";

export const EDITION_SIZE = 5;

/**
 * Why an entry was shown: its score, the parts it was built from, its rank among the profile's
 * unshown items that day, and whether it was the exploration pick.
 */
export type Why = ScoreParts & { score: number | null; rank: number | null; poolSize: number | null; exploration: boolean };
/** `note` is the two-line note when one was written; `summary` is the source's own summary, shown when there is no note. */
export type Entry = {
  itemId: number;
  title: string; url: string; type: string; source: string; publishedAt: string | null; age: string;
  reaction: Reaction;
  /** When the current reaction was given (ISO time), or null when neutral. */
  reactedAt: string | null;
  saved: boolean;
  why: Why;
  note: string | null;
  summary: string | null;
  /** Collected before the edition's date: an earlier unshown item, as on a thin day. */
  fromEarlierDay: boolean;
  /** Set when focused search found the item for this profile: the query and the issue or question behind it. */
  foundBy: FoundBy | null;
};
export type FoundBy = { kind: "specific" | "broad"; query: string; answers: string };
/** notice: a plain statement when the edition is empty or thinner than its size; otherwise null. */
export type Edition = { profileId: string; date: string; madeAt: string; size: number | null; notice: string | null; entries: Entry[] };
export type EmptyReason = "nothing-collected" | "all-shown";

/**
 * Make today's edition for a profile unless one already exists. Returns true if it made one.
 * The candidates are the items not yet shown to this profile (and, for focused-search finds, found
 * by its own searches: candidates.ts), best score first; items without
 * a score follow the scored ones, newest first. A title already shown or already picked,
 * ignoring case and punctuation, is a duplicate and skipped. See selectEntries for the rules.
 */
export function makeEdition(
  db: Db,
  profileId: string,
  date: string,
  now: Date,
  options: { size?: number; timeZone?: string } = {},
): boolean {
  const size = options.size ?? EDITION_SIZE;
  const timeZone = options.timeZone ?? "UTC";
  const existing = db.prepare("SELECT id FROM editions WHERE profile_id = ? AND date = ?").get(profileId, date);
  if (existing) return false;
  const rows = db
    .prepare(
      `SELECT i.id, i.title, i.type, i.source_id, i.first_seen_at, s.score, s.parts FROM items i
       LEFT JOIN scores s ON s.item_id = i.id AND s.profile_id = ?
       WHERE i.id NOT IN (SELECT e.item_id FROM edition_entries e JOIN editions d ON d.id = e.edition_id WHERE d.profile_id = ?)
         AND ${isCandidate("i", "?")}
       ORDER BY s.score IS NULL, s.score DESC, COALESCE(i.published_at, i.first_seen_at) DESC, i.id ASC`,
    )
    .all(profileId, profileId, profileId) as {
    id: number;
    title: string;
    type: string;
    source_id: number;
    first_seen_at: string;
    score: number | null;
    parts: string | null;
  }[];
  const seenTitles = new Set(
    (
      db
        .prepare(
          `SELECT i.title FROM edition_entries e JOIN editions d ON d.id = e.edition_id JOIN items i ON i.id = e.item_id
           WHERE d.profile_id = ?`,
        )
        .all(profileId) as { title: string }[]
    ).map((r) => titleKey(r.title)),
  );
  const candidates: Candidate[] = [];
  for (const [index, row] of rows.entries()) {
    const key = titleKey(row.title);
    if (key && seenTitles.has(key)) continue;
    seenTitles.add(key);
    const parts: ScoreParts = { ...NO_PARTS, ...(row.parts ? (JSON.parse(row.parts) as Partial<ScoreParts>) : {}) };
    candidates.push({
      id: row.id,
      source: row.source_id,
      type: row.type,
      fromEarlierDay: localDate(new Date(row.first_seen_at), timeZone) < date,
      why: { score: row.score, ...parts, rank: index + 1, poolSize: rows.length, exploration: false },
    });
  }
  const picks = selectEntries(candidates, size, `${profileId} ${date}`);
  let emptyReason: EmptyReason | null = null;
  if (picks.length === 0) {
    const collected = db.prepare("SELECT COUNT(*) AS n FROM items").get() as { n: number };
    emptyReason = collected.n === 0 ? "nothing-collected" : "all-shown";
  }
  db.exec("BEGIN");
  try {
    const { lastInsertRowid } = db
      .prepare("INSERT INTO editions (profile_id, date, made_at, size, empty_reason) VALUES (?, ?, ?, ?, ?)")
      .run(profileId, date, now.toISOString(), size, emptyReason);
    const add = db.prepare(
      "INSERT INTO edition_entries (edition_id, position, item_id, why, from_earlier_day) VALUES (?, ?, ?, ?, ?)",
    );
    picks.forEach((p, i) => add.run(lastInsertRowid, i + 1, p.id, JSON.stringify(p.why), p.fromEarlierDay ? 1 : 0));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return true;
}

export function getEdition(db: Db, clock: Clock, profileId: string, date: string): Edition | undefined {
  const edition = db
    .prepare("SELECT id, made_at, size, empty_reason FROM editions WHERE profile_id = ? AND date = ?")
    .get(profileId, date) as { id: number; made_at: string; size: number | null; empty_reason: EmptyReason | null } | undefined;
  if (!edition) return undefined;
  const rows = db
    .prepare(
      `SELECT i.id, i.title, i.url, i.type, COALESCE(s.name, s.url) AS source, i.published_at, i.first_seen_at, i.summary,
              COALESCE(r.reaction, 'neutral') AS reaction, r.reacted_at, sv.item_id IS NOT NULL AS saved, e.why, e.from_earlier_day,
              CASE WHEN n.status = 'written' THEN n.text END AS note,
              (SELECT json_object('kind', se.kind, 'query', se.query, 'answers', se.answers)
                 FROM search_results sr JOIN searches se ON se.id = sr.search_id
                 WHERE sr.item_id = i.id AND se.profile_id = ? ORDER BY se.id LIMIT 1) AS found_by
       FROM edition_entries e JOIN items i ON i.id = e.item_id JOIN sources s ON s.id = i.source_id
       LEFT JOIN reactions r ON r.profile_id = ? AND r.item_id = i.id
       LEFT JOIN saved_entries sv ON sv.profile_id = ? AND sv.item_id = i.id
       LEFT JOIN notes n ON n.edition_id = e.edition_id AND n.position = e.position
       WHERE e.edition_id = ? ORDER BY e.position`,
    )
    .all(profileId, profileId, profileId, edition.id) as {
    id: number;
    reaction: Reaction;
    reacted_at: string | null;
    saved: number;
    title: string;
    url: string;
    type: string;
    source: string;
    published_at: string | null;
    first_seen_at: string;
    why: string | null;
    summary: string | null;
    note: string | null;
    from_earlier_day: number;
    found_by: string | null;
  }[];
  const now = clock.now();
  return {
    profileId,
    date,
    madeAt: edition.made_at,
    size: edition.size,
    notice: editionNotice(rows.length, edition.size, edition.empty_reason),
    entries: rows.map((r) => ({
      itemId: r.id,
      title: r.title,
      url: r.url,
      type: r.type,
      source: r.source,
      publishedAt: r.published_at,
      age: formatAge(new Date(r.published_at ?? r.first_seen_at), now),
      reaction: r.reaction,
      reactedAt: r.reacted_at,
      saved: r.saved === 1,
      why: r.why ? { ...NO_WHY, ...(JSON.parse(r.why) as Partial<Why>) } : NO_WHY,
      note: r.note,
      summary: plainText(r.summary),
      fromEarlierDay: r.from_earlier_day === 1,
      foundBy: r.found_by ? (JSON.parse(r.found_by) as FoundBy) : null,
    })),
  };
}

/** The plain statement an empty or thin edition carries. */
function editionNotice(count: number, size: number | null, emptyReason: EmptyReason | null): string | null {
  if (count === 0) {
    return emptyReason === "nothing-collected"
      ? "Nothing new today. The feed has not collected any items yet, so there is nothing to show."
      : "Nothing new today. Every item collected so far has already been shown in an earlier edition.";
  }
  if (size !== null && count < size) {
    return `A thin day: ${count} ${count === 1 ? "item" : "items"} where this edition holds ${size}. Nothing was added to make up the number.`;
  }
  return null;
}

type Candidate = { id: number; source: number; type: string; fromEarlierDay: boolean; why: Why };

/** At most this many places in an edition go to one source, or to one item type, while other candidates remain. */
export function varietyLimit(size: number): number {
  return Math.max(1, Math.ceil(size * 0.4));
}

/**
 * Pick an edition of up to size entries from candidates in rank order: the regular picks in
 * rank order, then one exploration pick. Fewer candidates than places gives a shorter
 * edition; nothing is added to fill it.
 */
function selectEntries(candidates: Candidate[], size: number, seed: string): Candidate[] {
  // The exploration pick comes from below the top 2 x size of the ranking. With nothing
  // there, every place is a regular pick.
  const outsideTop = candidates.filter((c) => c.why.rank! > 2 * size);
  const exploring = size > 1 && outsideTop.length > 0;
  const regular = pickVaried(candidates, exploring ? size - 1 : size, varietyLimit(size));
  if (!exploring) return regular;
  const regularSources = new Set(regular.map((c) => c.source));
  const regularTypes = new Set(regular.map((c) => c.type));
  // Prefer a source the edition does not have, then a type it does not have.
  const pool = [
    outsideTop.filter((c) => !regularSources.has(c.source)),
    outsideTop.filter((c) => !regularTypes.has(c.type)),
    outsideTop,
  ].find((list) => list.length > 0)!;
  const pick = pool[hash(seed) % pool.length]!;
  return [...regular, { ...pick, why: { ...pick.why, exploration: true } }];
}

/** FNV-1a: a stable number from a string, so the exploration pick is the same on every rerun. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h;
}

/**
 * The regular picks: the top candidates by rank, with variety first. No source and no item type
 * takes more than limit places. If places remain, the type limit is dropped, then the source
 * limit, then both, so a source or type fills more places only when nothing else is left.
 */
function pickVaried(candidates: Candidate[], size: number, limit: number): Candidate[] {
  const picked = new Set<Candidate>();
  const bySource = new Map<number, number>();
  const byType = new Map<string, number>();
  const pass = (fits: (c: Candidate) => boolean) => {
    for (const c of candidates) {
      if (picked.size === size) return;
      if (picked.has(c) || !fits(c)) continue;
      picked.add(c);
      bySource.set(c.source, (bySource.get(c.source) ?? 0) + 1);
      byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
    }
  };
  pass((c) => (bySource.get(c.source) ?? 0) < limit && (byType.get(c.type) ?? 0) < limit);
  pass((c) => (bySource.get(c.source) ?? 0) < limit);
  pass((c) => (byType.get(c.type) ?? 0) < limit);
  pass(() => true);
  return candidates.filter((c) => picked.has(c));
}

const NO_PARTS: ScoreParts = { closeness: null, model: null, learning: null, usefulness: null };
const NO_WHY: Why = { score: null, ...NO_PARTS, rank: null, poolSize: null, exploration: false };

/** Convenience for callers outside a run: open the data folder and read one edition. */
export function readEdition(ctx: { dataDir: string; clock: Clock }, profileId: string, date: string): Edition | undefined {
  const db = openDb(ctx.dataDir);
  try {
    return getEdition(db, ctx.clock, profileId, date);
  } finally {
    db.close();
  }
}
