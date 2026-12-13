// Saved entries: the owner's read-later list. A save is a bookmark for one
// profile's entry. It stays until the owner removes it, outlives its edition,
// and is never read by ranking or stored as a reaction.
import type { Db } from "./db.ts";
import type { Clock } from "./clock.ts";
import { formatAge } from "./age.ts";

export type SavedEntry = {
  profile: { id: string; name: string };
  itemId: number;
  title: string;
  url: string;
  type: string;
  source: string;
  publishedAt: string | null;
  age: string;
  savedAt: string;
  editionDate: string;
};

/**
 * Save an entry the profile has been shown. Saving twice keeps the first save.
 * Returns false when the item was never in one of this profile's editions.
 */
export function saveEntry(db: Db, profileId: string, itemId: number, now: Date): boolean {
  const shown = db
    .prepare(
      `SELECT MAX(ed.date) AS date FROM editions ed JOIN edition_entries ee ON ee.edition_id = ed.id
       WHERE ed.profile_id = ? AND ee.item_id = ?`,
    )
    .get(profileId, itemId) as { date: string | null };
  if (!shown.date) return false;
  db.prepare(
    "INSERT OR IGNORE INTO saved_entries (profile_id, item_id, saved_at, edition_date) VALUES (?, ?, ?, ?)",
  ).run(profileId, itemId, now.toISOString(), shown.date);
  return true;
}

/** Remove a saved entry. Removing one that is not saved does nothing. */
export function removeSaved(db: Db, profileId: string, itemId: number): void {
  db.prepare("DELETE FROM saved_entries WHERE profile_id = ? AND item_id = ?").run(profileId, itemId);
}

/** Saved entries, newest save first, optionally filtered by text in the title, summary, source or project. */
export function listSaved(db: Db, clock: Clock, query = ""): SavedEntry[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const textMatch = "(i.title || ' ' || COALESCE(i.summary, '') || ' ' || COALESCE(s.name, s.url) || ' ' || p.name) LIKE ? ESCAPE '\\'";
  const where = words.length ? `WHERE ${words.map(() => textMatch).join(" AND ")}` : "";
  const rows = db
    .prepare(
      `SELECT sv.profile_id, p.name AS profile_name, i.id AS item_id, i.title, i.url, i.type,
         COALESCE(s.name, s.url) AS source, i.published_at, i.first_seen_at, sv.saved_at, sv.edition_date
       FROM saved_entries sv
       JOIN profiles p ON p.id = sv.profile_id
       JOIN items i ON i.id = sv.item_id
       JOIN sources s ON s.id = i.source_id
       ${where}
       ORDER BY sv.saved_at DESC, sv.rowid DESC`,
    )
    .all(...words.map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)) as {
    profile_id: string;
    profile_name: string;
    item_id: number;
    title: string;
    url: string;
    type: string;
    source: string;
    published_at: string | null;
    first_seen_at: string;
    saved_at: string;
    edition_date: string;
  }[];
  const now = clock.now();
  return rows.map((r) => ({
    profile: { id: r.profile_id, name: r.profile_name },
    itemId: r.item_id,
    title: r.title,
    url: r.url,
    type: r.type,
    source: r.source,
    publishedAt: r.published_at,
    age: formatAge(new Date(r.published_at ?? r.first_seen_at), now),
    savedAt: r.saved_at,
    editionDate: r.edition_date,
  }));
}
