// Focused search: for each profile the owner has switched on, a model writes a
// standing set of searches from the brief, and the searches run on Parallel and
// on the free endpoints of arXiv, GitHub and Hacker News. Results join the
// shared pool tagged with the query and the issue or question behind it, and
// are ranked like any other item.
// The standing set is rewritten in full once a week. Between rewrites, a change
// in the brief (a new open issue or question, an edited profile part) asks the
// model only for queries covering that change; a day with no change makes no
// model request. Broad queries run daily and ask only for results newer than
// their last run; a specific query runs when written and then weekly.
// Paid, so it runs only when switched on, with both keys, under the cap.
// Any failure is recorded and skipped; it never stops the run.
import type { Db } from "./db.ts";
import type { FocusedSearchSettings, PaidConfig } from "./config.ts";
import type { ModelClient, ModelRequest } from "./model/model-client.ts";
import type { SearchClient } from "./search/search-client.ts";
import type { Fetcher } from "./net/fetcher.ts";
import type { Service } from "./feeds/source-kinds.ts";
import { canonicalUrl, titleKey } from "./canonical-url.ts";
import { costOfReply, costOfSearch, maxCostOfRequest, maxCostOfSearch } from "./paid/prices.ts";
import { fitsUnderCap, recordPaidRequest } from "./paid/ledger.ts";
import {
  buildQueryRequest,
  buildSearchRequest,
  buildTopUpRequest,
  MAX_SPECIFIC,
  readQueryReply,
  readSearchReply,
  topUpLimits,
  type Brief,
  type BriefChange,
  type QueryLimits,
  type WrittenQuery,
} from "./focused-search-prompt.ts";
import { FREE_SERVICES, freeSearchUrl, PACED_AS, readFreeResults, type FreeService } from "./search/free-search.ts";

export const SEARCH_SERVICE = "parallel";
/** Days between full rewrites of a standing set, and between runs of a specific query. */
export const REWRITE_DAYS = 7;

export type FocusedSearchReport = {
  /** Paid model requests sent this run (full rewrites and top-ups). */
  modelRequests: number;
  /** Paid Parallel searches sent this run. */
  searches: number;
  /** Requests to the free search endpoints (arXiv, GitHub, Hacker News) this run. */
  freeSearches: number;
  /** Items the searches added to the pool (results already in the pool are tagged, not counted). */
  newItems: number;
  /** Why the stage stopped early, or null when every switched-on profile was tried. */
  stopped: null | "off" | "no-key" | "cap";
  /** One line per failure, also written to the run log. */
  failures: string[];
};

/** A profile to search for. The brief is built only when needed, since building it runs git and gh. */
export type SearchTarget = { profileId: string; brief: () => Promise<Brief> };

type Opts = {
  paid: PaidConfig;
  model: ModelClient | undefined;
  search: SearchClient | undefined;
  /** Reaches the free search endpoints. */
  fetcher: Fetcher;
  /** Waits until a request to a rate-limited service may go. */
  pace: (service: Service) => Promise<void>;
  settings: (profileId: string) => FocusedSearchSettings;
  targets: SearchTarget[];
  date: string;
  month: string;
  now: () => Date;
  log: (message: string) => void;
};
type Ready = Opts & { model: ModelClient; search: SearchClient };
type Fail = (message: string) => void;

export async function runFocusedSearch(db: Db, opts: Opts): Promise<FocusedSearchReport> {
  const report: FocusedSearchReport = { modelRequests: 0, searches: 0, freeSearches: 0, newItems: 0, stopped: null, failures: [] };
  if (!opts.paid.focusedSearch) return { ...report, stopped: "off" };
  if (opts.targets.length === 0) return report;
  if (!opts.model || !opts.search) return { ...report, stopped: "no-key" };
  const fail = (message: string) => {
    report.failures.push(message);
    opts.log(message);
  };
  for (const target of opts.targets) {
    try {
      const outcome = await searchProfile(db, target, { ...opts, model: opts.model, search: opts.search }, report, fail);
      if (outcome === "cap") {
        report.stopped = "cap";
        break;
      }
    } catch (err) {
      fail(`Focused search for ${target.profileId} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return report;
}

async function searchProfile(db: Db, target: SearchTarget, opts: Ready, report: FocusedSearchReport, fail: Fail): Promise<"done" | "cap"> {
  const settings = opts.settings(target.profileId);
  // At most one model request per profile per day: a set written earlier today
  // (an interrupted or repeated run) means today's writing is done.
  const writtenToday = db.prepare("SELECT 1 FROM query_sets WHERE profile_id = ? AND date = ?").get(target.profileId, opts.date);
  if (!writtenToday) {
    const brief = await target.brief();
    if (!brief.approvedSummary) {
      opts.log(`Focused search for ${target.profileId}: no new queries, the profile has no approved summary`);
    } else {
      const plan = planWrite(db, target.profileId, brief, opts.date);
      if (plan && (await writeQueries(db, target.profileId, brief, plan, settings, opts, report, fail)) === "cap") return "cap";
    }
  }
  scheduleRuns(db, target.profileId, opts.date, settings);
  return runWaiting(db, target.profileId, settings, opts, report, fail);
}

type Plan = { kind: "full" } | { kind: "top-up"; change: BriefChange };

/**
 * What to ask the model for today: the full set when the last full set is a
 * week old (or there is none), else only what changed in the brief since the
 * sets written after it, or nothing. Commit titles are context only: they
 * change on most working days, and would otherwise cost a request each time.
 * A set that failed (provider error) is not counted, so it is retried tomorrow.
 */
function planWrite(db: Db, profileId: string, brief: Brief, date: string): Plan | null {
  const full = db
    .prepare("SELECT id, date FROM query_sets WHERE profile_id = ? AND kind = 'full' AND status != 'failed' ORDER BY id DESC LIMIT 1")
    .get(profileId) as { id: number; date: string } | undefined;
  if (!full || daysBetween(full.date, date) >= REWRITE_DAYS) return { kind: "full" };
  const briefs = (
    db.prepare("SELECT brief FROM query_sets WHERE profile_id = ? AND id >= ? AND status != 'failed' ORDER BY id").all(profileId, full.id) as {
      brief: string;
    }[]
  ).map((r) => JSON.parse(r.brief) as Brief);
  // An issue or question counts as new only if no set since the last full one has seen it,
  // so a day when gh could not list issues does not make them all new the day after.
  const seenIssues = new Set(briefs.flatMap((b) => b.openIssues ?? []));
  const seenQuestions = new Set(briefs.flatMap((b) => b.questions ?? []));
  const last = briefs[briefs.length - 1]!;
  const editedParts: string[] = [];
  if (brief.approvedSummary !== last.approvedSummary) editedParts.push("summary");
  if (!sameList(brief.approvedSearchTerms, last.approvedSearchTerms)) editedParts.push("search terms");
  if (!sameList(brief.avoid, last.avoid)) editedParts.push("things to avoid");
  const change: BriefChange = {
    newIssues: brief.openIssues.filter((i) => !seenIssues.has(i)),
    newQuestions: brief.questions.filter((q) => !seenQuestions.has(q)),
    editedParts,
  };
  return change.newIssues.length || change.newQuestions.length || change.editedParts.length ? { kind: "top-up", change } : null;
}

async function writeQueries(
  db: Db,
  profileId: string,
  brief: Brief,
  plan: Plan,
  settings: FocusedSearchSettings,
  opts: Ready,
  report: FocusedSearchReport,
  fail: Fail,
): Promise<"done" | "cap"> {
  const limits: QueryLimits = plan.kind === "full" ? { specific: MAX_SPECIFIC, broad: settings.searchesPerDay } : topUpLimits(plan.change, settings.searchesPerDay);
  const request = plan.kind === "full" ? buildQueryRequest(brief, limits) : buildTopUpRequest(brief, plan.change, limits);
  const maxCostUsd = maxCostOfRequest(request.model, request);
  if (!fitsUnderCap(db, opts.month, opts.paid.monthlyCapUsd, maxCostUsd)) return "cap";
  let reply: unknown;
  let error: string | null = null;
  try {
    reply = await opts.model.send(request);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  report.modelRequests++;
  const outcome = error === null ? readQueryReply(reply, limits) : { status: "failed" as const, queries: [] as WrittenQuery[], reason: error };
  writeQuerySet(db, opts, profileId, plan.kind, brief, request, reply, error, maxCostUsd, outcome);
  const what = plan.kind === "full" ? "the weekly set" : `a top-up for ${describeChange(plan.change)}`;
  if (outcome.status !== "written") fail(`Focused search for ${profileId}: no queries (${outcome.reason})`);
  else opts.log(`Focused search for ${profileId}: the model wrote ${outcome.queries.length} queries, ${what}`);
  return "done";
}

function describeChange(change: BriefChange): string {
  const parts = [
    change.newIssues.length ? `${change.newIssues.length} new issue${change.newIssues.length === 1 ? "" : "s"}` : "",
    change.newQuestions.length ? `${change.newQuestions.length} new question${change.newQuestions.length === 1 ? "" : "s"}` : "",
    ...change.editedParts.map((p) => `edited ${p}`),
  ];
  return parts.filter(Boolean).join(", ");
}

function writeQuerySet(
  db: Db,
  opts: Opts,
  profileId: string,
  kind: Plan["kind"],
  brief: Brief,
  request: ModelRequest,
  reply: unknown,
  error: string | null,
  maxCostUsd: number,
  outcome: { status: string; queries: WrittenQuery[]; reason?: string },
): void {
  const now = opts.now();
  db.exec("BEGIN");
  try {
    const paidRequestId = recordPaidRequest(db, {
      at: now,
      month: opts.month,
      service: "anthropic",
      feature: "focused-search",
      model: request.model,
      request,
      reply,
      error,
      costUsd: error === null ? costOfReply(request.model, reply) : null,
      maxCostUsd,
    });
    const setId = Number(
      db
        .prepare("INSERT INTO query_sets (profile_id, date, written_at, brief, status, reason, paid_request_id, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(profileId, opts.date, now.toISOString(), JSON.stringify(brief), outcome.status, outcome.reason ?? null, paidRequestId, kind).lastInsertRowid,
    );
    if (outcome.status === "written") updateStandingSet(db, profileId, setId, kind, outcome.queries, opts.date);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/**
 * A full set replaces the standing set: a query written again with the same
 * words keeps its row (so its last run still counts), the rest are retired.
 * A top-up only adds queries the set does not have.
 */
function updateStandingSet(db: Db, profileId: string, setId: number, kind: Plan["kind"], queries: WrittenQuery[], date: string): void {
  const active = db.prepare("SELECT id, kind, query FROM standing_queries WHERE profile_id = ? AND retired_on IS NULL").all(profileId) as {
    id: number;
    kind: string;
    query: string;
  }[];
  const key = (q: { kind: string; query: string }) => `${q.kind} ${q.query.toLowerCase()}`;
  const byKey = new Map(active.map((a) => [key(a), a.id]));
  const kept = new Set<number>();
  const insert = db.prepare(
    "INSERT INTO standing_queries (profile_id, query_set_id, kind, query, objective, answers, written_on) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const rewrite = db.prepare("UPDATE standing_queries SET query_set_id = ?, objective = ?, answers = ? WHERE id = ?");
  for (const q of queries) {
    const existing = byKey.get(key(q));
    if (existing === undefined) insert.run(profileId, setId, q.kind, q.query, q.objective, q.answers, date);
    else {
      kept.add(existing);
      if (kind === "full") rewrite.run(setId, q.objective, q.answers, existing);
    }
  }
  if (kind === "full") {
    const retire = db.prepare("UPDATE standing_queries SET retired_on = ? WHERE id = ?");
    for (const a of active) if (!kept.has(a.id)) retire.run(date, a.id);
  }
}

type StandingQuery = WrittenQuery & { id: number; query_set_id: number };

/**
 * Today's due runs, one row per service, each waiting until it runs. Broad
 * queries are due daily (the newest `searchesPerDay` of them); a specific query
 * when it has not run for a week. A row left waiting on an earlier day (the cap
 * stopped it) is marked skipped, so it does not count as a run.
 */
function scheduleRuns(db: Db, profileId: string, date: string, settings: FocusedSearchSettings): void {
  db.prepare("UPDATE searches SET status = 'skipped' WHERE profile_id = ? AND status = 'waiting' AND date < ?").run(profileId, date);
  const active = db
    .prepare("SELECT id, query_set_id, kind, query, objective, answers FROM standing_queries WHERE profile_id = ? AND retired_on IS NULL ORDER BY id")
    .all(profileId) as StandingQuery[];
  const broad = active
    .filter((q) => q.kind === "broad")
    .reverse()
    .slice(0, settings.searchesPerDay);
  const ranToday = db.prepare("SELECT 1 FROM searches WHERE standing_query_id = ? AND date = ?");
  const lastRun = db.prepare("SELECT MAX(date) AS date FROM searches WHERE standing_query_id = ? AND status != 'skipped'");
  const due = [
    ...active.filter((q) => q.kind === "specific").filter((q) => {
      const last = (lastRun.get(q.id) as { date: string | null }).date;
      return !last || daysBetween(last, date) >= REWRITE_DAYS;
    }),
    ...broad.reverse().filter((q) => !ranToday.get(q.id, date)),
  ].sort((a, b) => a.id - b.id);
  const lastDone = db.prepare("SELECT MAX(ran_at) AS at FROM searches WHERE standing_query_id = ? AND service = ? AND status = 'done'");
  const insert = db.prepare(
    `INSERT INTO searches (query_set_id, profile_id, kind, query, objective, answers, service, status, standing_query_id, date, since)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?)`,
  );
  for (const q of due) {
    for (const service of [SEARCH_SERVICE, ...FREE_SERVICES]) {
      // A broad query asks only for results newer than its last run on that service.
      const since = q.kind === "broad" ? (lastDone.get(q.id, service) as { at: string | null }).at : null;
      insert.run(q.query_set_id, profileId, q.kind, q.query, q.objective, q.answers, service, q.id, date, since);
    }
  }
}

type WaitingSearch = WrittenQuery & { id: number; service: string; since: string | null };
type Found = { url: string; title: string; publishedAt: string | null; excerpt: string | null; type?: string };

async function runWaiting(
  db: Db,
  profileId: string,
  settings: FocusedSearchSettings,
  opts: Ready,
  report: FocusedSearchReport,
  fail: Fail,
): Promise<"done" | "cap"> {
  const waiting = db
    .prepare("SELECT id, kind, query, objective, answers, service, since FROM searches WHERE profile_id = ? AND date = ? AND status = 'waiting' ORDER BY id")
    .all(profileId, opts.date) as WaitingSearch[];
  for (const s of waiting) {
    let results: Found[] = [];
    let error: string | null = null;
    let paid: Parameters<typeof recordPaidRequest>[1] | null = null;
    if (s.service === SEARCH_SERVICE) {
      const request = buildSearchRequest(s, settings, s.since ? s.since.slice(0, 10) : null);
      const maxCostUsd = maxCostOfSearch(request);
      if (!fitsUnderCap(db, opts.month, opts.paid.monthlyCapUsd, maxCostUsd)) return "cap";
      let reply: unknown;
      try {
        reply = await opts.search.search(request);
        results = readSearchReply(reply);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      report.searches++;
      paid = {
        at: opts.now(),
        month: opts.month,
        service: SEARCH_SERVICE,
        feature: "focused-search",
        model: request.mode,
        request,
        reply,
        error,
        costUsd: reply === undefined ? null : costOfSearch(request.mode, reply),
        maxCostUsd,
      };
    } else {
      const service = s.service as FreeService;
      const url = freeSearchUrl(service, s.query, { results: settings.resultsPerSearch, since: s.since ? new Date(s.since) : null });
      try {
        await opts.pace(PACED_AS[service]);
        results = readFreeResults(service, await opts.fetcher.fetchText(url), url);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      report.freeSearches++;
    }
    const now = opts.now();
    db.exec("BEGIN");
    try {
      const paidRequestId = paid ? recordPaidRequest(db, paid) : null;
      const added = error === null ? addResults(db, s.id, s.service, results, now) : 0;
      db.prepare("UPDATE searches SET status = ?, ran_at = ?, error = ?, result_count = ?, new_items = ?, paid_request_id = ? WHERE id = ?").run(
        error === null ? "done" : "failed",
        now.toISOString(),
        error === null ? null : error.slice(0, 500),
        error === null ? results.length : null,
        added,
        paidRequestId,
        s.id,
      );
      db.exec("COMMIT");
      report.newItems += added;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    const on = s.service === SEARCH_SERVICE ? "" : ` on ${s.service}`;
    if (error === null) opts.log(`Searched "${s.query}"${on} for ${profileId}: ${results.length} results`);
    else fail(`Search "${s.query}"${on} for ${profileId} failed: ${error}`);
  }
  return "done";
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function sameList(a: string[] | undefined, b: string[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

/** Put a search's results into the shared pool and tag them with the search. Returns how many were new to the pool. */
function addResults(db: Db, searchId: number, service: string, results: Found[], now: Date): number {
  const source = db.prepare("INSERT INTO sources (url, name, followed) VALUES (?, ?, 0) ON CONFLICT(url) DO NOTHING");
  const sourceId = db.prepare("SELECT id FROM sources WHERE url = ?");
  const insert = db.prepare(
    `INSERT INTO items (canonical_url, url, title, type, summary, published_at, first_seen_at, source_id, title_key, search_only)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT(canonical_url) DO NOTHING`,
  );
  const byLink = db.prepare("SELECT id FROM items WHERE canonical_url = ?");
  const byTitle = db.prepare("SELECT id FROM items WHERE title_key = ? ORDER BY id LIMIT 1");
  const tag = db.prepare("INSERT OR IGNORE INTO search_results (search_id, position, item_id) VALUES (?, ?, ?)");
  let added = 0;
  results.forEach((r, i) => {
    const host = new URL(r.url).hostname.replace(/^www\./, "");
    // A search result's source is its website. The row is not followed, so Collect never fetches it.
    const sourceUrl = `search:${service}/${host}`;
    source.run(sourceUrl, host);
    const { id: sid } = sourceId.get(sourceUrl) as { id: number };
    // The same item under another link or title already in the pool is tagged, not added again.
    const link = canonicalUrl(r.url);
    const title = titleKey(r.title);
    let found = (byLink.get(link) ?? (title ? byTitle.get(title) : undefined)) as { id: number } | undefined;
    if (!found) {
      insert.run(link, r.url, r.title, r.type ?? itemType(host), r.excerpt, r.publishedAt, now.toISOString(), sid, title);
      found = byLink.get(link) as { id: number };
      added++;
    }
    tag.run(searchId, i + 1, found.id);
  });
  return added;
}

function itemType(host: string): string {
  if (host === "github.com" || host === "gitlab.com") return "repository";
  if (host === "youtube.com" || host === "youtu.be" || host === "vimeo.com") return "video";
  if (host === "arxiv.org" || host === "aclanthology.org" || host === "openreview.net") return "paper";
  if (host === "news.ycombinator.com" || host === "lobste.rs") return "discussion";
  return "article";
}
