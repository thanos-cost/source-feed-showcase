// Seam 1, the run command, over many days: the standing query set (#68).
// The full-set reply is the real Sonnet recording from #67; the top-up reply is
// derived from it (queries-top-up-derived.json, no real top-up has been recorded).
// Parallel responses are the real #67 recordings; arXiv, GitHub and Hacker News
// responses are real recordings made by scripts/record-free-searches.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDay } from "../src/engine/run.ts";
import { openDb } from "../src/engine/db.ts";
import { GH_ISSUES_ARGS, GIT_LOG_ARGS } from "../src/engine/projects/project-material.ts";
import type { SearchRequest } from "../src/engine/search/search-client.ts";
import type { ModelRequest } from "../src/engine/model/model-client.ts";
import {
  approveProfile,
  brokenEmbedder,
  fixedClock,
  freeSearchFetcher,
  recordedCommands,
  recordedModel,
  recordedSearch,
  setProfileSettings,
  switchFocusedSearch,
  tempSetup,
} from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const NEW_ISSUE = "Feed fetch hangs on slow servers";
const ISSUES = "commands/scratch-reader-gh-issues-sample.json";
const ISSUES_WITH_NEW = "commands/scratch-reader-gh-issues-new-issue-derived.json";
const noWait = async () => {};
// Recorded Parallel responses: 1-3 answer the specific queries, 4 and 5 the broad ones.
const FULL_SET = ["scratch-reader-1", "scratch-reader-2", "scratch-reader-3", "scratch-reader-4", "scratch-reader-5"];
const BROAD = ["scratch-reader-4", "scratch-reader-5"];

function setup() {
  const s = tempSetup([{ url: SIMON }], [{ id: "scratch-reader", profile: "scratch-reader.md" }], { paid: { focusedSearch: true } });
  switchFocusedSearch(s.dataDir, "scratch-reader", true);
  approveProfile(s.dataDir, s.projectDir, "scratch-reader");
  return s;
}

function commands(issues = ISSUES) {
  return recordedCommands({
    [["git", ...GIT_LOG_ARGS].join(" ")]: "commands/scratch-reader-git-log.txt",
    [["gh", ...GH_ISSUES_ARGS].join(" ")]: issues,
  });
}

/** The date `n` days after 2026-11-28, the first day. */
function day(n: number): string {
  return new Date(Date.UTC(2026, 10, 28 + n)).toISOString().slice(0, 10);
}

type Day = { model: ModelRequest[]; parallel: SearchRequest[]; free: string[]; failures: string[] };

/** Run one day at 08:00 UTC with the given recorded replies; returns what was sent. */
async function runOn(
  dataDir: string,
  date: string,
  replies: { model?: string[]; search?: string[]; issues?: string },
  fetcher = freeSearchFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }, { anyDate: true }),
): Promise<Day> {
  const model = recordedModel(replies.model ?? []);
  const search = recordedSearch(replies.search ?? []);
  const report = await runDay({
    wait: noWait,
    dataDir,
    clock: fixedClock(`${date}T08:00:00Z`),
    fetcher,
    embedder: brokenEmbedder(),
    commands: commands(replies.issues),
    model,
    search,
  });
  return { model: model.requests, parallel: search.requests, free: fetcher.calls.filter((u) => u !== SIMON), failures: report.focusedSearch.failures };
}

function rows<T>(dataDir: string, sql: string): T[] {
  const db = openDb(dataDir);
  try {
    return db.prepare(sql).all() as T[];
  } finally {
    db.close();
  }
}

test("over two weeks with a fixed clock, the model is asked three times and the searches follow the schedule", async () => {
  const { dataDir } = setup();
  const days: Day[] = [];
  for (let n = 0; n < 14; n++) {
    const date = day(n);
    const issues = n >= 3 ? ISSUES_WITH_NEW : ISSUES;
    let replies: { model?: string[]; search?: string[]; issues?: string } = { search: BROAD, issues };
    // Day 1: the first full set. Day 4: a new open issue, so a top-up and its one specific search.
    // Day 8: a week after the first set, the full set is rewritten and every query runs.
    if (n === 0 || n === 7) replies = { model: ["queries-written"], search: FULL_SET, issues };
    if (n === 3) replies = { model: ["queries-top-up-derived"], search: [...BROAD, "scratch-reader-2"], issues };
    days.push(await runOn(dataDir, date, replies));
  }

  assert.deepEqual(
    days.map((d) => d.model.length),
    [1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
    "a model request on the first day, the day the brief changed and a week later; none on a day with no change",
  );
  assert.deepEqual(
    days.map((d) => d.parallel.length),
    [5, 2, 2, 3, 2, 2, 2, 5, 2, 2, 2, 2, 2, 2],
    "broad queries daily; specific ones when written and a week later",
  );
  assert.equal(days.reduce((n, d) => n + d.parallel.length, 0), 35);
  assert.deepEqual(
    days.map((d) => d.free.length),
    days.map((d) => d.parallel.length * 3),
    "every search also runs on arXiv, GitHub and Hacker News",
  );
  assert.ok(days.every((d) => d.failures.length === 0), JSON.stringify(days.flatMap((d) => d.failures)));

  // The top-up asks only for the change, with the brief as context.
  const topUp = days[3]!.model[0]!;
  assert.match(topUp.system, /Write searches only for that change/);
  const change = JSON.parse(/<change>\n([\s\S]*)\n<\/change>/.exec(topUp.messages[0]!.content)![1]!);
  assert.deepEqual(change, { newIssues: [NEW_ISSUE], newQuestions: [], editedParts: [] });
  assert.match(topUp.system, /"broad": at most 0/, "a new issue needs no broad query");
  assert.deepEqual(days[3]!.parallel[2]!.search_queries, ["feed fetch timeout slow servers Node.js"]);
  // The weekly rewrite asks for the full set again.
  assert.doesNotMatch(days[7]!.model[0]!.system, /only for that change/);
  assert.match(days[7]!.model[0]!.system, /"broad": at most 4/);

  // Broad queries ask only for results newer than their last run; specific ones ask for any date.
  assert.equal(days[0]!.parallel[3]!.advanced_settings.source_policy, undefined);
  assert.deepEqual(days[1]!.parallel.map((r) => [r.search_queries[0], r.advanced_settings.source_policy?.after_date]), [
    ["RSS reader semantic ranking local embeddings", "2026-11-28"],
    ["SQLite FTS5 vector search new", "2026-11-28"],
  ]);
  assert.equal(days[9]!.parallel[0]!.advanced_settings.source_policy?.after_date, "2026-12-06");
  assert.equal(days[7]!.parallel[0]!.advanced_settings.source_policy, undefined, "a specific query has no date bound");
  assert.deepEqual(
    days[1]!.free.filter((u) => u.includes("RSS")).map((u) => decodeURIComponent(u)),
    [
      "https://export.arxiv.org/api/query?search_query=(all:RSS OR all:reader OR all:semantic OR all:ranking OR all:local OR all:embeddings) AND submittedDate:[202611280800 TO 999912312359]&sortBy=relevance&max_results=10",
      "https://api.github.com/search/repositories?q=RSS OR reader OR semantic OR ranking OR local OR embeddings created:>=2026-11-28&per_page=10",
      "https://hn.algolia.com/api/v1/search?query=RSS reader semantic ranking local embeddings&tags=story&hitsPerPage=10&optionalWords=RSS reader semantic ranking local embeddings&numericFilters=created_at_i>1795852800",
    ],
  );

  // The rewrite kept the queries it wrote again and retired the top-up query it did not.
  const standing = rows<{ query: string; retired_on: string | null }>(dataDir, "SELECT query, retired_on FROM standing_queries ORDER BY id");
  assert.equal(standing.length, 6);
  assert.deepEqual(standing.filter((q) => q.retired_on).map((q) => [q.query, q.retired_on]), [["feed fetch timeout slow servers Node.js", "2026-12-05"]]);
  // Every paid request is in the ledger: 3 model requests and 35 searches.
  assert.equal(rows(dataDir, "SELECT * FROM paid_requests WHERE feature = 'focused-search'").length, 38);
});

test("a question the owner adds to the profile asks the model only for that question", async () => {
  const { dataDir, projectDir } = setup();
  await runOn(dataDir, day(0), { model: ["queries-written"], search: FULL_SET });
  const file = join(projectDir, "source-feed-profile.md");
  const question = "How do feed readers poll servers politely?";
  writeFileSync(file, readFileSync(file, "utf8").replace("## Things to avoid", `- ${question}\n\n## Things to avoid`));

  const next = await runOn(dataDir, day(1), { model: ["queries-top-up-derived"], search: [...BROAD, "scratch-reader-2"] });

  assert.equal(next.model.length, 1);
  const change = JSON.parse(/<change>\n([\s\S]*)\n<\/change>/.exec(next.model[0]!.messages[0]!.content)![1]!);
  assert.deepEqual(change, { newIssues: [], newQuestions: [question], editedParts: [] });
  // The day after, nothing has changed: no model request.
  assert.equal((await runOn(dataDir, day(2), { search: BROAD })).model.length, 0);
});

test("edited search terms ask for a top-up that may include broad queries", async () => {
  const { dataDir, projectDir } = setup();
  await runOn(dataDir, day(0), { model: ["queries-written"], search: FULL_SET });
  const file = join(projectDir, "source-feed-profile.md");
  writeFileSync(file, readFileSync(file, "utf8").replace("- SQLite full-text search", "- SQLite full-text search\n- OPML import"));
  // The owner approves the new wording on the page, so it can be sent.
  approveProfile(dataDir, projectDir, "scratch-reader");

  const next = await runOn(dataDir, day(1), { model: ["queries-top-up-derived"], search: [...BROAD, "scratch-reader-2"] });

  const change = JSON.parse(/<change>\n([\s\S]*)\n<\/change>/.exec(next.model[0]!.messages[0]!.content)![1]!);
  assert.deepEqual(change.editedParts, ["search terms"]);
  assert.match(next.model[0]!.system, /"broad": at most 4/);
});

test("a day when the issue list could not be read does not make every issue new the day after", async () => {
  const { dataDir } = setup();
  await runOn(dataDir, day(0), { model: ["queries-written"], search: FULL_SET });
  // gh fails (no recording): the brief has no open issues. Removed issues need no new queries.
  const missing = await runOn(dataDir, day(1), { search: BROAD, issues: "commands/does-not-exist.json" });
  const back = await runOn(dataDir, day(2), { search: BROAD });

  assert.equal(missing.model.length + back.model.length, 0);
});

test("searches per day, results per search and the search tier are settings per profile", async () => {
  const { dataDir } = setup();
  setProfileSettings(dataDir, "scratch-reader", { focusedSearch: { searchesPerDay: 1, resultsPerSearch: 5, tier: "basic" } });
  // Free endpoints asked for 5 results have no recording; those searches fail and are logged.
  const fetcher = () => freeSearchFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" });

  const first = await runOn(dataDir, day(0), { model: ["queries-written"], search: FULL_SET.slice(0, 4) }, fetcher());
  const second = await runOn(dataDir, day(1), { search: BROAD.slice(0, 1) }, fetcher());

  assert.match(first.model[0]!.system, /"broad": at most 1/);
  assert.deepEqual(
    first.parallel.map((r) => [r.search_queries[0], r.mode, r.advanced_settings.max_results]),
    [
      ["near-duplicate news article clustering embeddings feed reader", "basic", 5],
      ["reduce embedding model cold start Node.js ONNX", "basic", 5],
      ["small sentence embedding models CPU benchmark", "basic", 5],
      ["RSS reader semantic ranking local embeddings", "basic", 5],
    ],
    "the reply's second broad query is beyond the setting and dropped",
  );
  assert.deepEqual(second.parallel.map((r) => r.search_queries[0]), ["RSS reader semantic ranking local embeddings"]);
  assert.equal(second.free.length, 3);
  assert.ok(second.free.every((u) => /[?&](max_results|per_page|hitsPerPage)=5(&|$)/.test(u)));
  // The basic tier costs $0.005 a search (prices.ts).
  const costs = rows<{ cost_usd: number }>(dataDir, "SELECT cost_usd FROM paid_requests WHERE service = 'parallel'");
  assert.ok(costs.every((c) => c.cost_usd === 0.005));
});
