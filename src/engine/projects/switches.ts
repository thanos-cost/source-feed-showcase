// The owner's on/off switch per profile: whether it gets a feed.
// Keyed by profile id, so it does not assume the profile is a folder.
import type { Db } from "../db.ts";

export function setFeedSwitch(db: Db, profileId: string, on: boolean, now: Date): void {
  db.prepare(
    `INSERT INTO feed_switches (profile_id, enabled, changed_at) VALUES (?, ?, ?)
     ON CONFLICT(profile_id) DO UPDATE SET enabled = excluded.enabled, changed_at = excluded.changed_at`,
  ).run(profileId, on ? 1 : 0, now.toISOString());
}

export function switchedOn(db: Db): Set<string> {
  const rows = db.prepare("SELECT profile_id FROM feed_switches WHERE enabled = 1").all() as { profile_id: string }[];
  return new Set(rows.map((r) => r.profile_id));
}

/** The owner's focused-search switch per profile. Only a profile switched on here has its richer context sent to a model. */
export function setFocusedSearch(db: Db, profileId: string, on: boolean, now: Date): void {
  db.prepare(
    `INSERT INTO focused_search_switches (profile_id, enabled, changed_at) VALUES (?, ?, ?)
     ON CONFLICT(profile_id) DO UPDATE SET enabled = excluded.enabled, changed_at = excluded.changed_at`,
  ).run(profileId, on ? 1 : 0, now.toISOString());
}

export function focusedSearchOn(db: Db): Set<string> {
  const rows = db.prepare("SELECT profile_id FROM focused_search_switches WHERE enabled = 1").all() as { profile_id: string }[];
  return new Set(rows.map((r) => r.profile_id));
}
