// Seam 1, Rank and Select: the edition is the five items closest to the
// profile, measured by the local embedding model. Vectors are real recordings
// from that model (test/fixtures/embeddings), served by recordedEmbedder().
import { test } from "node:test";
import assert from "node:assert/strict";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { brokenEmbedder, fixedClock, recordedEmbedder, recordedFetcher, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const HN = "https://news.ycombinator.com/rss";
const BOTH = { [SIMON]: "feeds/simonwillison-atom.xml", [HN]: "feeds/hn-rss.xml" };
const DAY1 = fixedClock("2026-11-29T08:00:00Z");
const DAY2 = fixedClock("2026-11-30T08:00:00Z");

const titles = (dataDir: string, profile: string, date: string, clock = DAY1) =>
  readEdition({ dataDir, clock }, profile, date)?.entries.map((e) => e.title);

test("the edition is the items closest to the profile, in score order, not the five newest", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }], [{ id: "sqlite-explorer", profile: "sqlite-explorer.md" }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });

  const edition = readEdition({ dataDir, clock: DAY1 }, "sqlite-explorer", "2026-11-29");
  assert.ok(edition);
  const newest = [
    "Code-driven AI illustrations are more useful than images from dedicated image models",
    "datasette-charts-pie 0.1a0",
    "datasette-charts 0.4a0",
    "datasette-mcp 0.4",
    "Quoting Jack Despain Zhou",
  ];
  assert.notDeepEqual(edition.entries.map((e) => e.title), newest);
  assert.equal(edition.entries[0]?.title, "sqlite3_rsync: Database Remote-Copy Tool For SQLite");
  const scores = edition.entries.filter((e) => !e.why.exploration).map((e) => e.why.score ?? -1);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
});

test("each entry carries the parts of its score: closeness, the model that measured it, and its rank in the pool", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });

  const entries = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29")!.entries;
  assert.equal(entries.length, 5);
  assert.deepEqual(entries.map((e) => e.why.rank), [1, 2, 3, 4, 15], "the last place is the exploration pick");
  entries.forEach((entry) => {
    assert.equal(entry.why.model, "Xenova/bge-small-en-v1.5");
    assert.equal(entry.why.poolSize, 30, "every item in the pool was scored against the profile");
    assert.ok(entry.why.closeness! > 0 && entry.why.closeness! < 1);
    assert.equal(entry.why.score, entry.why.closeness);
  });
});

test("golden editions: the same pool gives each project its own edition", async () => {
  const { dataDir } = tempSetup(
    [{ url: SIMON }, { url: HN }],
    [
      { id: "kb-llm-web", profile: "kb-llm-web.md" },
      { id: "sqlite-explorer", profile: "sqlite-explorer.md" },
    ],
  );
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });

  assert.deepEqual(titles(dataDir, "kb-llm-web", "2026-11-29"), GOLDEN_KB_LLM_WEB);
  assert.deepEqual(titles(dataDir, "sqlite-explorer", "2026-11-29"), GOLDEN_SQLITE_EXPLORER);
});

test("an item already shown to a profile is not shown to it again; the next day gets the next best", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: HN }], [{ id: "sqlite-explorer", profile: "sqlite-explorer.md" }]);
  const fetcher = recordedFetcher(BOTH);
  await runDay({ dataDir, clock: DAY1, fetcher, embedder: recordedEmbedder() });
  await runDay({ dataDir, clock: DAY2, fetcher, embedder: recordedEmbedder() });

  const day1 = titles(dataDir, "sqlite-explorer", "2026-11-29")!;
  const day2 = readEdition({ dataDir, clock: DAY2 }, "sqlite-explorer", "2026-11-30")!.entries;
  assert.equal(day2.length, 5);
  assert.deepEqual(day2.filter((e) => day1.includes(e.title)), []);
  assert.deepEqual(day2.slice(0, 2).map((e) => e.why.rank), [1, 2]);
  assert.equal(day2[4]!.why.exploration, true);
  assert.equal(day2[0]!.why.poolSize, 55);
});

test("a second link with the same title, give or take case and punctuation, is a duplicate and appears once", async () => {
  const { dataDir } = tempSetup([{ url: HN }], [{ id: "sqlite-explorer", profile: "sqlite-explorer.md" }]);
  await runDay({
    dataDir,
    clock: DAY1,
    fetcher: recordedFetcher({ [HN]: "feeds/hn-rss-duplicate-title.xml" }),
    embedder: recordedEmbedder(),
  });

  const shown = titles(dataDir, "sqlite-explorer", "2026-11-29")!;
  assert.equal(shown.length, 5);
  assert.equal(shown.filter((t) => /^\s*lua as a query language/i.test(t)).length, 1);
});

test("items are embedded once: a rerun embeds only the profile text, not the pool again", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const fetcher = recordedFetcher(BOTH);
  await runDay({ dataDir, clock: DAY1, fetcher, embedder: recordedEmbedder() });
  const second = recordedEmbedder();
  await runDay({ dataDir, clock: DAY2, fetcher, embedder: second });

  assert.equal(second.calls.length, 1);
  assert.match(second.calls[0]!, /^# kb-llm-web/);
});

test("when the local model cannot run, the edition is still made, newest first, and says no closeness was measured", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const report = await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: brokenEmbedder() });

  assert.match(report.rankingError ?? "", /not installed/);
  const entries = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29")!.entries;
  assert.equal(entries.length, 5);
  assert.equal(entries[0]!.title, "Code-driven AI illustrations are more useful than images from dedicated image models");
  assert.deepEqual(entries[0]!.why, { score: null, closeness: null, model: null, learning: null, usefulness: null, rank: 1, poolSize: 30, exploration: false });
});

// Pinned from the first run with recorded bge-small-en-v1.5 vectors on 2026-11-29,
// and again on the same pool when the selection rules (#61) arrived: at most two places
// per source while another source has candidates, and the last place an exploration pick.
// A change here means ranking or selection changed: check it was intended before updating.
// Hacker News items carry only a title, so the local model sees little of them.
const GOLDEN_KB_LLM_WEB = [
  "Why stop at Emacs? Native apps you or an AI reprogram in Clojure while they run",
  "Language Modeling Is Compression [pdf]",
  "datasette-mcp 0.4",
  "datasette-arrows 0.1a0",
  "Show HN: Pippin – Message your agents from any device",
];
const GOLDEN_SQLITE_EXPLORER = [
  "sqlite3_rsync: Database Remote-Copy Tool For SQLite",
  "datasette-charts 0.2a0",
  "Lua as a Query Language",
  "Show HN: Peat, a fork of Neon's serverless Postgres, on Postgres 18 and 19",
  "llm-gemini 0.38",
];
