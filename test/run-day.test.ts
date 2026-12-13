// Seam 1: the run command. Recorded feed responses, a fixed date and a
// temporary data folder go in; the day's edition comes out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, tempSetup, withoutItemId } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";

test("a run collects one Atom feed and makes an edition of the four items closest to the profile and one exploration pick", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const clock = fixedClock("2026-11-29T08:00:00Z");
  const fetcher = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" });

  await runDay({ dataDir, clock, fetcher, embedder: recordedEmbedder() });

  const edition = readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29");
  assert.ok(edition);
  assert.deepEqual(
    edition.entries.map((e) => e.title),
    [
      "datasette-agent 0.7a1",
      "Quoting Scott Aaronson",
      "Three LLM inflection points in twelve months",
      "Quoting Jack Despain Zhou",
      "Ladybird's first alpha release",
    ],
  );
  const { summary, ...first } = withoutItemId(edition.entries[0])!;
  assert.match(summary ?? "", /^Release: datasette-agent 0\.7a1 A small improvement to Datasette Agent/);
  assert.deepEqual(first, {
    title: "datasette-agent 0.7a1",
    url: "https://simonwillison.net/2026/Nov/24/datasette-agent/",
    type: "article",
    source: "Simon Willison's Weblog",
    publishedAt: "2026-11-24T03:45:57.000Z",
    age: "5d",
    reaction: "neutral",
    reactedAt: null,
    saved: false,
    why: {
      score: 0.6088,
      closeness: 0.6088,
      model: "Xenova/bge-small-en-v1.5",
      learning: { adjustment: null, reactions: 0 },
      usefulness: null,
      rank: 1,
      poolSize: 30,
      exploration: false,
    },
    note: null,
    fromEarlierDay: false,
    foundBy: null,
  });
});

test("running a second time on the same day changes nothing and adds no duplicates", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const fetcher = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" });

  const first = await runDay({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), fetcher, embedder: recordedEmbedder() });
  const before = readEdition({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z") }, "kb-llm-web", "2026-11-29");
  const second = await runDay({ dataDir, clock: fixedClock("2026-11-29T15:00:00Z"), fetcher, embedder: recordedEmbedder() });
  const after = readEdition({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z") }, "kb-llm-web", "2026-11-29");

  assert.equal(first.newItems, 30);
  assert.deepEqual(first.editionsMade, ["kb-llm-web"]);
  assert.equal(second.newItems, 0);
  assert.deepEqual(second.editionsMade, []);
  assert.deepEqual(after, before);
});

const HN = "https://news.ycombinator.com/rss";
const BROKEN = "https://example.org/feed.xml";

test("an RSS feed with unknown fields is collected, and a broken feed is skipped without stopping the run", async () => {
  const { dataDir } = tempSetup([{ url: BROKEN }, { url: HN }]);
  const clock = fixedClock("2026-11-29T08:00:00Z");
  const fetcher = recordedFetcher({ [HN]: "feeds/hn-rss.xml", [BROKEN]: "feeds/hn-rss-truncated.xml" });

  const report = await runDay({ dataDir, clock, fetcher, embedder: recordedEmbedder() });

  assert.deepEqual(report.failedSources.map((f) => f.url), [BROKEN]);
  const edition = readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29");
  assert.deepEqual(
    edition?.entries.map((e) => [e.title, e.source]),
    [
      ["Why stop at Emacs? Native apps you or an AI reprogram in Clojure while they run", "Hacker News"],
      ["Lua as a Query Language", "Hacker News"],
      ["Show HN: Venndetta, daily Venn diagram puzzles about real-world data", "Hacker News"],
      ["A World of Maps, Folded Flat", "Hacker News"],
      ["Nightmare mode: simulating disk failures", "Hacker News"],
    ],
  );
  const { why, ...lua } = withoutItemId(edition!.entries[1])!;
  assert.deepEqual(lua, {
    title: "Lua as a Query Language",
    url: "https://remy.wang/blog/lua-ql.html",
    type: "discussion",
    source: "Hacker News",
    publishedAt: "2026-11-29T00:09:06.000Z",
    age: "7h",
    reaction: "neutral",
    reactedAt: null,
    saved: false,
    note: null,
    foundBy: null,
    summary: "Comments",
    fromEarlierDay: false,
  });
  assert.equal(why.rank, 2);
});

test("the engine keeps its data in its own folder and writes nothing into the project", async () => {
  const { dataDir, projectDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }), embedder: recordedEmbedder() });

  assert.deepEqual(readdirSync(projectDir).sort(), [".git", "source-feed-profile.md"]);
  assert.ok(readdirSync(dataDir).includes("source-feed.sqlite"));
});
