// Source health and the Sources page. Seam 1 (run command) for skipping and
// backoff; seam 2 (page interface) for listing, adding and removing sources.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runDay } from "../src/engine/run.ts";
import { openDb } from "../src/engine/db.ts";
import { followedSources } from "../src/engine/sources.ts";
import { readEdition } from "../src/engine/editions.ts";
import { brokenEmbedder, fixedClock, recordedFetcher, tempSetup } from "./support/world.ts";

// These tests are about collecting, not ranking: with no local model the editions are newest first.
const embedder = brokenEmbedder();

const SIMON = "https://simonwillison.net/atom/everything/";
const BROKEN = "https://example.org/feed.xml";

test("a failing source is retried with increasing delay, and a working one is fetched every run", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: BROKEN }]);
  const fetcher = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml", [BROKEN]: "feeds/hn-rss-truncated.xml" });
  const fetchedAt = async (iso: string) => {
    fetcher.calls.length = 0;
    await runDay({ dataDir, clock: fixedClock(iso), fetcher, embedder });
    return fetcher.calls.includes(BROKEN);
  };

  assert.equal(await fetchedAt("2026-11-29T08:00:00Z"), true); // fails: next try in 1h
  assert.equal(await fetchedAt("2026-11-29T08:30:00Z"), false);
  assert.equal(await fetchedAt("2026-11-29T09:00:00Z"), true); // fails again: next try in 2h
  assert.equal(await fetchedAt("2026-11-29T10:30:00Z"), false);
  assert.equal(await fetchedAt("2026-11-29T11:00:00Z"), true); // third failure: next try in 4h
  assert.equal(await fetchedAt("2026-11-29T14:59:00Z"), false);
  assert.equal(await fetchedAt("2026-11-29T15:00:00Z"), true);
  assert.ok(fetcher.calls.includes(SIMON));
});

test("a source that fails for a month is no longer followed, and one that recovers starts its month again", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: BROKEN }]);
  const broken = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml", [BROKEN]: "feeds/hn-rss-truncated.xml" });
  const working = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml", [BROKEN]: "feeds/hn-rss.xml" });
  const followed = () => {
    const db = openDb(dataDir);
    try {
      return followedSources(db).map((s) => s.url);
    } finally {
      db.close();
    }
  };
  const runAt = (iso: string, fetcher = broken) => runDay({ dataDir, clock: fixedClock(iso), fetcher, embedder });

  await runAt("2026-11-01T08:00:00Z"); // first failure
  await runAt("2026-11-20T08:00:00Z");
  assert.deepEqual(followed(), [SIMON, BROKEN]);

  // A success in between ends the run of failures.
  await runAt("2026-11-29T08:00:00Z", working);
  await runAt("2026-12-05T08:00:00Z"); // fails again: the month starts here
  await runAt("2026-12-20T08:00:00Z");
  assert.deepEqual(followed(), [SIMON, BROKEN]);

  await runAt("2027-01-04T08:00:00Z"); // 30 days after 5 December
  assert.deepEqual(followed(), [SIMON]);
  const log = readFileSync(join(dataDir, "logs", "2027-01-04.log"), "utf8");
  assert.match(log, /Stopped following https:\/\/example\.org\/feed\.xml: it has failed for a month/);
});

const STARTER_RECORDINGS: Record<string, string> = {
  [SIMON]: "feeds/simonwillison-atom.xml",
  "https://news.ycombinator.com/rss": "feeds/hn-rss.xml",
  "https://lobste.rs/rss": "feeds/lobsters-rss.xml",
  "https://huggingface.co/blog/feed.xml": "feeds/huggingface-blog-rss.xml",
  "https://huggingface.co/api/daily_papers": "sources/hf-daily-papers.json",
  "https://rss.arxiv.org/rss/cs.IR": "sources/arxiv-rss-cs-ir-weekend-empty.xml",
};

test("with no sources configured, the starter set of free feeds and paper sources produces a first-day edition", async () => {
  const { dataDir } = tempSetup();
  const clock = fixedClock("2026-11-29T08:00:00Z");
  const fetcher = recordedFetcher(STARTER_RECORDINGS);

  const report = await runDay({ dataDir, clock, fetcher, embedder });

  assert.deepEqual([...fetcher.calls].sort(), Object.keys(STARTER_RECORDINGS).sort());
  assert.deepEqual(report.failedSources, []);
  assert.deepEqual(report.editionsMade, ["kb-llm-web"]);
  assert.equal(readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29")?.entries.length, 5);
});

test("malformed and hostile feed responses are skipped, and the run still makes an edition", async () => {
  const bad = {
    "https://bomb.example/feed": "feeds/hn-rss-entity-bomb.xml",
    "https://deep.example/feed": "feeds/hn-rss-deep-nesting.xml",
    "https://html.example/feed": "feeds/example-com-html-page.html",
    "https://empty.example/feed": "feeds/empty-response.xml",
    "https://truncated.example/feed": "feeds/hn-rss-truncated.xml",
  };
  const unreachable = "https://unreachable.example/feed"; // the fetcher throws, as on a timeout or refused address
  const { dataDir } = tempSetup([...Object.keys(bad), unreachable, SIMON].map((url) => ({ url })));
  const clock = fixedClock("2026-11-29T08:00:00Z");
  const fetcher = recordedFetcher({ ...bad, [SIMON]: "feeds/simonwillison-atom.xml" });

  const started = Date.now();
  const report = await runDay({ dataDir, clock, fetcher, embedder });
  assert.ok(Date.now() - started < 5000, "hostile input must not stall the run");

  assert.deepEqual(report.failedSources.map((f) => f.url).sort(), [
    "https://deep.example/feed",
    "https://empty.example/feed",
    "https://html.example/feed",
    "https://truncated.example/feed",
    unreachable,
  ]);
  assert.deepEqual(report.editionsMade, ["kb-llm-web"]);
  const edition = readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29");
  assert.equal(edition?.entries.length, 5);
  for (const entry of edition!.entries) assert.doesNotMatch(entry.title, /lollollol/, "declared entities are never expanded");
});

test("links that are not web addresses are dropped, relative links resolve, and markup in a title stays text", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const clock = fixedClock("2026-11-29T08:00:00Z");
  await runDay({ dataDir, clock, fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom-hostile-links.xml" }), embedder });

  const entries = readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29")!.entries;
  assert.deepEqual(
    entries.map((e) => [e.title, e.url]),
    [
      ["datasette-charts 0.4a0", "https://simonwillison.net/2026/relative-link/"],
      ["<script>alert(1)</script>datasette-mcp 0.4", "https://simonwillison.net/2026/Nov/27/datasette-mcp/"],
      ["Quoting Jack Despain Zhou", "https://simonwillison.net/2026/Nov/26/jack-despain-zhou/"],
      ["sqlite3_rsync: Database Remote-Copy Tool For SQLite", "https://simonwillison.net/2026/Nov/26/sqlite3-rsync/"],
      ["Quoting Daniel Stenberg", "https://simonwillison.net/2026/Nov/18/daniel-stenberg/"],
    ],
  );
});
