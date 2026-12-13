// Rank: give every candidate item (candidates.ts) a closeness score against each active
// profile, using the local Embedder. Scores only sort; nothing is removed here.
// Item vectors are stored, so each item is embedded once per model.
import type { Db } from "./db.ts";
import type { Embedder } from "./embed/embedder.ts";
import { parseProfile, rankingText } from "./profile.ts";
import { learnerFor, type LearningPart } from "./learn.ts";
import { isCandidate } from "./candidates.ts";
import type { UsefulnessPart } from "./score/usefulness.ts";

/**
 * What a score is made of. Stored as JSON in scores.parts and on each edition entry.
 * The score is closeness, adjusted by the owner's questions and things to avoid (combine()),
 * plus learning's adjustment; learning is null when closeness was not measured.
 * question and avoid are present only when the profile has questions or things to avoid:
 * the item's closeness to the nearest one.
 */
export type ScoreParts = {
  closeness: number | null;
  model: string | null;
  learning: LearningPart | null;
  question?: number;
  avoid?: number;
  /** The second stage's rating (score/usefulness.ts), null until the profile has ratings; the score then combines it with the local score. */
  usefulness: UsefulnessPart | null;
};

/**
 * The bge models' instruction for short search queries. Questions and things
 * to avoid are short, so they are embedded as queries against the items.
 */
export const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";
/** How much of the gap by which an item is closer to a question than to the profile is added to its score. Starting values, to tune with the replay measure. */
export const QUESTION_WEIGHT = 0.5;
/** How much of the gap by which an item is closer to a thing to avoid than to the profile is taken off its score. */
export const AVOID_WEIGHT = 1;

/**
 * Closeness adjusted by the owner's profile: plus half of any lead a question
 * has over it, minus any lead a thing to avoid has over it.
 */
export function combine(closeness: number, question: number | undefined, avoid: number | undefined): number {
  const lift = question === undefined ? 0 : QUESTION_WEIGHT * Math.max(0, question - closeness);
  const drop = avoid === undefined ? 0 : AVOID_WEIGHT * Math.max(0, avoid - closeness);
  return round(closeness + lift - drop);
}

const MAX_TEXT = 2000;

/** The text the model reads for an item: its title, then its summary without markup. */
export function embeddingText(item: { title: string; summary: string | null }): string {
  const summary = (item.summary ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `${item.title.trim()}\n${summary}`.slice(0, MAX_TEXT).trim();
}

/**
 * Score every item against each profile and store the scores with their parts.
 * Returns an error message instead of throwing when the model cannot run; the
 * edition is then built without closeness scores.
 */
export async function rank(
  db: Db,
  profiles: { id: string; text: string }[],
  embedder: Embedder,
  now: Date,
): Promise<{ error?: string }> {
  try {
    await embedNewItems(db, embedder);
    const items = (
      db.prepare("SELECT item_id, vector FROM embeddings WHERE model = ?").all(embedder.model) as { item_id: number; vector: Uint8Array }[]
    ).map((r) => ({ id: r.item_id, vector: toVector(r.vector) }));
    const profileVectors = await embedder.embed(profiles.map((p) => rankingText(p.text)));
    const parsed = profiles.map((p) => parseProfile(p.text));
    const queries = [...new Set(parsed.flatMap((p) => [...p.questions, ...p.avoid]))];
    const queryVectors = new Map<string, Float32Array>();
    if (queries.length > 0) {
      const vectors = await embedder.embed(queries.map((q) => QUERY_PREFIX + q));
      queries.forEach((q, i) => queryVectors.set(q, normalise(vectors[i]!)));
    }
    const upsert = db.prepare(
      `INSERT INTO scores (profile_id, item_id, score, parts, scored_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(profile_id, item_id) DO UPDATE SET score = excluded.score, parts = excluded.parts, scored_at = excluded.scored_at`,
    );
    // Another profile's focused-search finds are not this profile's candidates: they get no score.
    const candidates = db.prepare(`SELECT i.id FROM items i WHERE ${isCandidate("i", "?")}`);
    const dropOthers = db.prepare(
      `DELETE FROM scores WHERE profile_id = ?1 AND item_id IN (SELECT i.id FROM items i WHERE NOT ${isCandidate("i", "?1")})`,
    );
    db.exec("BEGIN");
    try {
      const vectors = new Map(items.map((item) => [item.id, item.vector]));
      profiles.forEach((profile, i) => {
        const p = normalise(profileVectors[i]!);
        const questions = parsed[i]!.questions.map((q) => queryVectors.get(q)!);
        const avoid = parsed[i]!.avoid.map((a) => queryVectors.get(a)!);
        const { learner, reactions } = learnerFor(db, profile.id, vectors);
        const open = new Set((candidates.all(profile.id) as { id: number }[]).map((r) => r.id));
        dropOthers.run(profile.id);
        for (const item of items) {
          if (!open.has(item.id)) continue;
          const closeness = round(dot(p, item.vector));
          const adjustment = learner ? learner.adjust(item.vector) : null;
          const parts: ScoreParts = { closeness, model: embedder.model, learning: { adjustment, reactions }, usefulness: null };
          if (questions.length) parts.question = nearest(questions, item.vector);
          if (avoid.length) parts.avoid = nearest(avoid, item.vector);
          const score = round(combine(closeness, parts.question, parts.avoid) + (adjustment ?? 0));
          upsert.run(profile.id, item.id, score, JSON.stringify(parts), now.toISOString());
        }
      });
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return {};
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

async function embedNewItems(db: Db, embedder: Embedder): Promise<void> {
  const pending = db
    .prepare(
      `SELECT i.id, i.title, i.summary FROM items i
       WHERE NOT EXISTS (SELECT 1 FROM embeddings e WHERE e.item_id = i.id AND e.model = ?) ORDER BY i.id`,
    )
    .all(embedder.model) as { id: number; title: string; summary: string | null }[];
  if (pending.length === 0) return;
  const vectors = await embedder.embed(pending.map(embeddingText));
  const insert = db.prepare("INSERT INTO embeddings (item_id, model, vector) VALUES (?, ?, ?)");
  db.exec("BEGIN");
  try {
    pending.forEach((item, i) => {
      const v = normalise(vectors[i]!);
      insert.run(item.id, embedder.model, new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function nearest(queries: Float32Array[], item: Float32Array): number {
  return round(Math.max(...queries.map((q) => dot(q, item))));
}

export function toVector(blob: Uint8Array): Float32Array {
  return new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));
}

function normalise(v: Float32Array): Float32Array {
  const length = Math.hypot(...v) || 1;
  return v.map((x) => x / length);
}

function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

/** Four decimals: enough to order items, and stable across platforms for golden editions. */
function round(x: number): number {
  return Math.round(x * 10000) / 10000;
}

/**
 * Keep today's final scores (after stage two) in score_history: one row per
 * profile, item and run date. A rerun on the same date replaces that date's
 * rows; earlier dates are never changed. scores keeps only the latest.
 */
export function keepScoreHistory(db: Db, profiles: { id: string }[], date: string): void {
  const copy = db.prepare(
    `INSERT INTO score_history (profile_id, item_id, date, score, parts, scored_at)
       SELECT profile_id, item_id, ?, score, parts, scored_at FROM scores WHERE profile_id = ?
     ON CONFLICT(profile_id, item_id, date) DO UPDATE SET score = excluded.score, parts = excluded.parts, scored_at = excluded.scored_at`,
  );
  db.exec("BEGIN");
  try {
    for (const p of profiles) copy.run(date, p.id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Every kept breakdown of one item for one profile, oldest run date first. */
export function scoreHistory(db: Db, profileId: string, itemId: number): { date: string; score: number | null; parts: ScoreParts }[] {
  const rows = db
    .prepare("SELECT date, score, parts FROM score_history WHERE profile_id = ? AND item_id = ? ORDER BY date")
    .all(profileId, itemId) as { date: string; score: number | null; parts: string }[];
  return rows.map((r) => ({ date: r.date, score: r.score, parts: JSON.parse(r.parts) as ScoreParts }));
}
