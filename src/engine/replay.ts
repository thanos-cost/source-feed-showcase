// The replay measure: run the stored reaction history back through the ranking
// and report how well it orders what the owner liked above what they disliked.
// Each day is scored with a classifier trained only on reactions from earlier
// days, as the real ranking would have been. It is a measure, never a pass mark.
import type { Db } from "./db.ts";
import { openDb } from "./db.ts";
import { readConfig } from "./config.ts";
import { localDate } from "./clock.ts";
import { learningReactions, type LearningReaction } from "./reactions.ts";
import { train } from "./learn.ts";
import { toVector, type ScoreParts } from "./rank.ts";

/**
 * Quality is pairwise: of all (liked, disliked) pairs reacted to on the same day,
 * the share where the liked item scored higher. Ties count half. 1 is perfect;
 * 0.5 is no better than chance. Null when there are no pairs yet.
 * learned is the local ranking (closeness plus learning), the ranking without the
 * second stage; withScorer adds the scorer's stored ratings, combined as the run
 * combines them (score/usefulness.ts).
 */
export type ProfileReplay = {
  id: string;
  days: number;
  learnedDays: number;
  pairs: number;
  learned: number | null;
  withScorer: number | null;
  closeness: number | null;
};
export type ReplayReport = {
  days: number;
  pairs: number;
  learned: number | null;
  withScorer: number | null;
  closeness: number | null;
  profiles: ProfileReplay[];
};

export function replay(dataDir: string): ReplayReport {
  const { timeZone } = readConfig(dataDir);
  const db = openDb(dataDir);
  try {
    const ids = (db.prepare("SELECT id FROM profiles ORDER BY id").all() as { id: string }[]).map((r) => r.id);
    const tallies = ids.map((id) => replayProfile(db, id, timeZone));
    const profiles = tallies.filter((t) => t.pairs > 0).map(({ id, days, learnedDays, pairs, learnedHits, scorerHits, closenessHits }) => ({
      id, days, learnedDays, pairs, learned: share(learnedHits, pairs), withScorer: share(scorerHits, pairs), closeness: share(closenessHits, pairs),
    }));
    const sum = (key: "days" | "pairs" | "learnedHits" | "scorerHits" | "closenessHits") => tallies.reduce((n, t) => n + t[key], 0);
    return {
      days: sum("days"),
      pairs: sum("pairs"),
      learned: share(sum("learnedHits"), sum("pairs")),
      withScorer: share(sum("scorerHits"), sum("pairs")),
      closeness: share(sum("closenessHits"), sum("pairs")),
      profiles,
    };
  } finally {
    db.close();
  }
}

type Tally = { id: string; days: number; learnedDays: number; pairs: number; learnedHits: number; scorerHits: number; closenessHits: number };

function replayProfile(db: Db, profileId: string, timeZone: string): Tally {
  const tally: Tally = { id: profileId, days: 0, learnedDays: 0, pairs: 0, learnedHits: 0, scorerHits: 0, closenessHits: 0 };
  const scored = new Map(
    (db.prepare("SELECT item_id, parts FROM scores WHERE profile_id = ?").all(profileId) as { item_id: number; parts: string }[]).map(
      (r) => [r.item_id, JSON.parse(r.parts) as ScoreParts],
    ),
  );
  const vectorOf = db.prepare("SELECT vector FROM embeddings WHERE item_id = ? AND model = ?");
  const known = learningReactions(db, profileId).flatMap((r) => {
    const parts = scored.get(r.itemId);
    const row = parts?.closeness != null && parts.model ? (vectorOf.get(r.itemId, parts.model) as { vector: Uint8Array } | undefined) : undefined;
    return row
      ? [{ ...r, closeness: parts!.closeness!, usefulness: parts!.usefulness ?? null, vector: toVector(row.vector), day: localDate(new Date(r.at), timeZone) }]
      : [];
  });
  const days = [...new Set(known.map((r) => r.day))].sort();
  for (const day of days) {
    const today = known.filter((r) => r.day === day);
    const ups = today.filter(isUp);
    const downs = today.filter((r) => !isUp(r));
    if (ups.length === 0 || downs.length === 0) continue;
    const learner = train(known.filter((r) => r.day < day).map((r) => ({ vector: r.vector, up: isUp(r) })));
    const learned = (r: (typeof known)[number]) => r.closeness + (learner ? learner.adjust(r.vector) : 0);
    // The second stage: the stored rating (or the profile's average for an unrated item) with the stored weight.
    const withScorer = (r: (typeof known)[number]) => {
      const u = r.usefulness;
      return u ? u.weight * (u.score ?? u.average) + (1 - u.weight) * learned(r) : learned(r);
    };
    tally.days++;
    if (learner) tally.learnedDays++;
    for (const up of ups) {
      for (const down of downs) {
        tally.pairs++;
        tally.learnedHits += hit(learned(up), learned(down));
        tally.scorerHits += hit(withScorer(up), withScorer(down));
        tally.closenessHits += hit(up.closeness, down.closeness);
      }
    }
  }
  return tally;
}

const isUp = (r: LearningReaction) => r.reaction === "up";
const hit = (up: number, down: number) => (up > down ? 1 : up === down ? 0.5 : 0);
const share = (hits: number, pairs: number) => (pairs === 0 ? null : Math.round((hits / pairs) * 1000) / 1000);
