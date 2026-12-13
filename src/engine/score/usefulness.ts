// Rank, stage two: a cheap scoring model rates how likely each leading
// candidate is to help the project, and that rating is combined with the local
// score. Paid, so it runs only when the owner has switched scoring on, a key is
// present and each request fits under the monthly cap. Scores only sort: a
// missing or failed rating leaves that one item on its local score.
import { createHash } from "node:crypto";
import type { Db } from "../db.ts";
import type { PaidConfig, ScoringConfig } from "../config.ts";
import type { Scorer, Candidate, ScoringContext } from "./scorer.ts";
import { parseProfile } from "../profile.ts";
import { approvedParts } from "../projects/profile-upkeep.ts";
import { plainText } from "../plain-text.ts";
import { isCandidate } from "../candidates.ts";
import { fitsUnderCap, recordPaidRequest } from "../paid/ledger.ts";

/**
 * What the second stage added to an item's score, stored in scores.parts and on
 * each edition entry. local is the stage-one score (closeness plus learning).
 * The final score is weight x score + (1 - weight) x local. An item without a
 * rating (not sent, or its rating missing or failed) has score null and keeps
 * its local score, with the profile's average rating standing in for the
 * missing one so that rated and unrated items sort on the same scale.
 * disagree marks a rated item the two stages placed far apart.
 */
export type UsefulnessPart = {
  score: number | null;
  model: string | null;
  weight: number;
  local: number;
  average: number;
  disagree: boolean;
};

export type ScoringReport = {
  /** Paid requests sent this run. */
  requests: number;
  /** Candidates sent, and how many came back with a usable rating. */
  sent: number;
  rated: number;
  /** Why rating stopped early, or null when every profile got its candidates rated. */
  stopped: null | "off" | "no-key" | "cap" | "not-ranked";
};

/** Two stages disagree strongly when their rank positions among the rated items are at least this far apart (0 to 1). */
export const DISAGREEMENT = 0.5;
/** Too few rated items make rank positions meaningless, so no flag below this. */
const MIN_FOR_DISAGREEMENT = 5;

/**
 * What the profile's candidates are judged against, and its hash. Only a
 * summary the owner approved in its current wording is sent (#73); the
 * profile's questions and interests go too only when focused search is on for
 * it. Null when there is no approved summary.
 */
function scoringContext(db: Db, profile: { id: string; text: string }, withQuestions: ReadonlySet<string>): { context: ScoringContext; hash: string } | null {
  const parsed = parseProfile(profile.text);
  const summary = approvedParts(db, profile.id, parsed).summary;
  if (!summary) return null;
  const questions = withQuestions.has(profile.id) ? parsed.questions : [];
  if (questions.length === 0) return { context: { summary }, hash: summaryHash(summary) };
  return { context: { summary, questions }, hash: summaryHash(`${summary}\n${questions.join("\n")}`) };
}

/** Ties a rating to the text it was judged against; an edited summary (or questions, when sent) means fresh ratings. */
export function summaryHash(summary: string): string {
  return createHash("sha256").update(summary).digest("hex").slice(0, 16);
}

/**
 * Send today's leading candidates to the scorer and store the ratings. Must run
 * after rank() (so scores.score holds the local score) and before makeEdition().
 * Candidates are each profile's unshown items in local-score order, minus items
 * already rated against the current summary or already tried today, up to the
 * daily limit less what was tried earlier today. Items found by the profile's
 * focused search are always sent, first and on top of the limit.
 */
export async function rateUsefulness(
  db: Db,
  opts: {
    paid: PaidConfig;
    scoring: ScoringConfig;
    scorer: Scorer | undefined;
    profiles: { id: string; text: string }[];
    /** Profiles with focused search on: their questions and interests go to the scorer too. */
    withQuestions: ReadonlySet<string>;
    ranked: boolean;
    date: string;
    month: string;
    now: Date;
  },
): Promise<ScoringReport> {
  const report: ScoringReport = { requests: 0, sent: 0, rated: 0, stopped: null };
  if (!opts.paid.scoring) return { ...report, stopped: "off" };
  if (!opts.scorer) return { ...report, stopped: "no-key" };
  if (!opts.ranked) return { ...report, stopped: "not-ranked" };
  const scorer = opts.scorer;

  const insert = db.prepare(
    `INSERT OR IGNORE INTO usefulness (profile_id, item_id, date, rated_at, summary_hash, status, score, reason, model, paid_request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const profile of opts.profiles) {
    const judged = scoringContext(db, profile, opts.withQuestions);
    if (!judged) continue; // nothing approved to send; the profile stays on local scores
    const { context, hash } = judged;
    const tried = (db.prepare("SELECT COUNT(*) AS n FROM usefulness WHERE profile_id = ? AND date = ?").get(profile.id, opts.date) as { n: number }).n;
    const room = Math.max(0, opts.scoring.dailyLimit - tried);
    // Unshown items not yet rated against this summary or tried today, in local-score order.
    const open = `FROM scores s JOIN items i ON i.id = s.item_id JOIN sources src ON src.id = i.source_id
         WHERE s.profile_id = ?1 AND s.score IS NOT NULL AND ${isCandidate("i", "?1")}
           AND i.id NOT IN (SELECT e.item_id FROM edition_entries e JOIN editions d ON d.id = e.edition_id WHERE d.profile_id = ?1)
           AND NOT EXISTS (SELECT 1 FROM usefulness u WHERE u.profile_id = ?1 AND u.item_id = i.id
                           AND (u.date = ?2 OR (u.summary_hash = ?3 AND u.status = 'rated')))`;
    const found = `SELECT r.item_id FROM search_results r JOIN searches q ON q.id = r.search_id WHERE q.profile_id = ?1`;
    const columns = "SELECT i.id, i.title, i.type, COALESCE(src.name, src.url) AS source, i.summary";
    const order = "ORDER BY s.score DESC, COALESCE(i.published_at, i.first_seen_at) DESC, i.id ASC";
    type Row = { id: number; title: string; type: string; source: string; summary: string | null };
    // Items this profile's focused search found always go forward, past the daily
    // limit and first, so a cap that stops the batches early cuts the others (spec #54).
    const searched = db.prepare(`${columns} ${open} AND i.id IN (${found}) ${order}`).all(profile.id, opts.date, hash) as Row[];
    const leading = db.prepare(`${columns} ${open} AND i.id NOT IN (${found}) ${order} LIMIT ?4`).all(profile.id, opts.date, hash, room) as Row[];
    const candidates = [...searched, ...leading];
    if (candidates.length === 0) continue;

    for (let start = 0; start < candidates.length; start += scorer.batchSize) {
      const batch = candidates.slice(start, start + scorer.batchSize);
      const sent: Candidate[] = batch.map((c) => ({ title: c.title, type: c.type, source: c.source, summary: plainText(c.summary, 2000) ?? "" }));
      const { request, maxCostUsd } = scorer.prepare(context, sent);
      if (!fitsUnderCap(db, opts.month, opts.paid.monthlyCapUsd, maxCostUsd)) {
        report.stopped = "cap";
        return report;
      }
      let reply: unknown;
      let error: string | null = null;
      try {
        reply = await scorer.send(request);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      report.requests++;
      report.sent += batch.length;
      const read = error === null ? scorer.read(reply, batch.length) : { ratings: [], costUsd: null };
      db.exec("BEGIN");
      try {
        const paidRequestId = recordPaidRequest(db, {
          at: opts.now,
          month: opts.month,
          service: scorer.service,
          feature: "scoring",
          model: scorer.model,
          request,
          reply,
          error,
          costUsd: read.costUsd,
          maxCostUsd,
        });
        batch.forEach((c, i) => {
          const rating = read.ratings[i] ?? { status: "failed" as const, reason: error ?? "no rating" };
          const score = rating.status === "rated" ? rating.score : null;
          const reason = "reason" in rating ? rating.reason : null;
          if (score !== null) report.rated++;
          insert.run(profile.id, c.id, opts.date, opts.now.toISOString(), hash, rating.status, score, reason, scorer.model, paidRequestId);
        });
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    }
  }
  return report;
}

/**
 * Combine each rated item's usefulness with its local score, in scores.score
 * and scores.parts. Uses the latest rating judged against the profile's current
 * approved summary; unrated items get the average rating in its place. Runs
 * every run after rank(), which rewrites the local scores, so ratings from
 * earlier days keep counting when the scorer is not reachable today. A profile
 * with no ratings keeps its local scores unchanged.
 */
export function applyUsefulness(db: Db, profiles: { id: string; text: string }[], weight: number, withQuestions: ReadonlySet<string>): void {
  const update = db.prepare("UPDATE scores SET score = ?, parts = ? WHERE profile_id = ? AND item_id = ?");
  db.exec("BEGIN");
  try {
    for (const profile of profiles) {
      const judged = scoringContext(db, profile, withQuestions);
      if (!judged) continue;
      const rows = db
        .prepare(
          `SELECT s.item_id, s.score AS local, s.parts, u.score AS usefulness, u.model
           FROM scores s
           JOIN usefulness u ON u.profile_id = s.profile_id AND u.item_id = s.item_id
           WHERE s.profile_id = ? AND s.score IS NOT NULL AND u.summary_hash = ? AND u.status = 'rated'
             AND u.date = (SELECT MAX(date) FROM usefulness v WHERE v.profile_id = u.profile_id AND v.item_id = u.item_id
                           AND v.summary_hash = u.summary_hash AND v.status = 'rated')
           ORDER BY s.item_id`,
        )
        .all(profile.id, judged.hash) as { item_id: number; local: number; parts: string; usefulness: number; model: string }[];
      if (rows.length === 0) continue;
      const average = round(rows.reduce((n, r) => n + r.usefulness, 0) / rows.length);
      const localPlace = positions(rows.map((r) => r.local));
      const usefulPlace = positions(rows.map((r) => r.usefulness));
      const rated = new Set<number>();
      rows.forEach((r, i) => {
        rated.add(r.item_id);
        const disagree = rows.length >= MIN_FOR_DISAGREEMENT && Math.abs(localPlace[i]! - usefulPlace[i]!) >= DISAGREEMENT;
        const part: UsefulnessPart = { score: r.usefulness, model: r.model, weight, local: r.local, average, disagree };
        const parts = { ...(JSON.parse(r.parts) as object), usefulness: part };
        update.run(round(weight * r.usefulness + (1 - weight) * r.local), JSON.stringify(parts), profile.id, r.item_id);
      });
      const others = db.prepare("SELECT item_id, score AS local, parts FROM scores WHERE profile_id = ? AND score IS NOT NULL").all(profile.id) as {
        item_id: number;
        local: number;
        parts: string;
      }[];
      for (const r of others) {
        if (rated.has(r.item_id)) continue;
        const part: UsefulnessPart = { score: null, model: null, weight, local: r.local, average, disagree: false };
        const parts = { ...(JSON.parse(r.parts) as object), usefulness: part };
        update.run(round(weight * average + (1 - weight) * r.local), JSON.stringify(parts), profile.id, r.item_id);
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Each value's place among the others, from 1 (highest) to 0 (lowest). Ties share the higher place. */
function positions(values: number[]): number[] {
  if (values.length < 2) return values.map(() => 1);
  return values.map((v) => 1 - values.filter((w) => w > v).length / (values.length - 1));
}

function round(x: number): number {
  return Math.round(x * 10000) / 10000;
}
