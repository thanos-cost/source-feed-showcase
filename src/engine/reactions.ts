// Thumbs up and thumbs down, per profile. The current reaction lives in the
// reactions table, which is what learning reads; undo removes the row, so an
// undone reaction leaves nothing there. Every change is also appended to
// reaction_events for the record. An item with no row is neutral.
import type { Db } from "./db.ts";
import { openDb } from "./db.ts";

export type Reaction = "up" | "down" | "neutral";
export const REACTIONS: readonly Reaction[] = ["up", "down", "neutral"];

export type LearningReaction = { itemId: number; reaction: "up" | "down"; at: string };

/** True if the item has appeared in one of this profile's editions. */
export function wasShown(db: Db, profileId: string, itemId: number): boolean {
  return !!db
    .prepare(
      `SELECT 1 FROM edition_entries e JOIN editions d ON d.id = e.edition_id
       WHERE d.profile_id = ? AND e.item_id = ? LIMIT 1`,
    )
    .get(profileId, itemId);
}

/** Set a profile's reaction to an item. "neutral" is the undo. */
export function setReaction(db: Db, profileId: string, itemId: number, reaction: Reaction, now: Date): void {
  const at = now.toISOString();
  db.exec("BEGIN");
  try {
    if (reaction === "neutral") {
      db.prepare("DELETE FROM reactions WHERE profile_id = ? AND item_id = ?").run(profileId, itemId);
    } else {
      db.prepare(
        `INSERT INTO reactions (profile_id, item_id, reaction, reacted_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (profile_id, item_id) DO UPDATE SET reaction = excluded.reaction, reacted_at = excluded.reacted_at`,
      ).run(profileId, itemId, reaction, at);
    }
    db.prepare("INSERT INTO reaction_events (profile_id, item_id, reaction, at) VALUES (?, ?, ?, ?)").run(profileId, itemId, reaction, at);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** What learning reads: the current thumbs up and down for one profile. Neutral items are absent. */
export function learningReactions(db: Db, profileId: string): LearningReaction[] {
  const rows = db
    .prepare("SELECT item_id, reaction, reacted_at FROM reactions WHERE profile_id = ? ORDER BY reacted_at, item_id")
    .all(profileId) as { item_id: number; reaction: "up" | "down"; reacted_at: string }[];
  return rows.map((r) => ({ itemId: r.item_id, reaction: r.reaction, at: r.reacted_at }));
}

/** Convenience for callers outside a run: open the data folder and read one profile's reactions. */
export function readLearningReactions(dataDir: string, profileId: string): LearningReaction[] {
  const db = openDb(dataDir);
  try {
    return learningReactions(db, profileId);
  } finally {
    db.close();
  }
}
