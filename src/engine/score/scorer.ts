/**
 * The second ranking stage's one interface. A Scorer rates how likely each
 * candidate is to help a project, as a number between 0 and 1. The stage
 * (usefulness.ts) chooses candidates, keeps spending under the cap and records
 * every request; a Scorer only builds the request, sends it and reads the reply,
 * so another model can replace Jev without touching the rest.
 */
export type Candidate = { title: string; type: string; source: string; summary: string };

/**
 * What the scorer judges each candidate against: the profile's approved
 * summary, plus its questions and interests only when focused search is on for
 * the project (owner decision, spec #54).
 */
export type ScoringContext = { summary: string; questions?: string[] };

/** One candidate's rating as read from a reply. Anything but "rated" leaves the item on its local score. */
export type Rating = { status: "rated"; score: number } | { status: "missing" | "malformed"; reason: string };

export type Scorer = {
  /** The provider, as recorded in the paid-request ledger. */
  service: string;
  model: string;
  /** The most candidates sent in one request. */
  batchSize: number;
  /** The request for one batch, and the most it could cost. Outside text goes in as data. */
  prepare(context: ScoringContext, candidates: Candidate[]): { request: unknown; maxCostUsd: number };
  /** Send one request. Throws when the provider answers with an error or cannot be reached. */
  send(request: unknown): Promise<unknown>;
  /**
   * Read a reply leniently: one rating per candidate, in the order sent, and the
   * cost (null when the reply reports no usage). Never throws.
   */
  read(reply: unknown, count: number): { ratings: Rating[]; costUsd: number | null };
};
