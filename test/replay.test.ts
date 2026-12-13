// The replay measure: the stored reaction history is run back through the
// ranking, one day at a time, training only on earlier days. It reports a
// number for ranking quality; the tests check what it counts, never a pass mark.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { openDb } from "../src/engine/db.ts";
import { setReaction } from "../src/engine/reactions.ts";
import { replay } from "../src/engine/replay.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, tempSetup } from "./support/world.ts";

const FEEDS = { "https://simonwillison.net/atom/everything/": "feeds/simonwillison-atom.xml", "https://news.ycombinator.com/rss": "feeds/hn-rss.xml" };
const PROJECT = [{ id: "sqlite-explorer", profile: "sqlite-explorer.md" }];

async function day(dataDir: string, date: string, choose: (position: number) => "up" | "down") {
  const clock = fixedClock(`${date}T08:00:00Z`);
  await runDay({ dataDir, clock, fetcher: recordedFetcher(FEEDS), embedder: recordedEmbedder() });
  const db = openDb(dataDir);
  try {
    for (const [i, e] of readEdition({ dataDir, clock }, "sqlite-explorer", date)!.entries.entries()) {
      setReaction(db, "sqlite-explorer", e.itemId, choose(i), new Date(`${date}T12:00:00Z`));
    }
  } finally {
    db.close();
  }
}

async function twoDaysOfThumbs() {
  const { dataDir } = tempSetup(Object.keys(FEEDS).map((url) => ({ url })), PROJECT);
  // By position, so the counts hold whatever the selection rules pick.
  await day(dataDir, "2026-11-29", (i) => (i < 2 ? "up" : "down")); // 2 up, 3 down
  await day(dataDir, "2026-11-30", (i) => (i >= 3 ? "up" : "down")); // 2 up, 3 down
  return dataDir;
}

test("replay scores each day's liked items against its disliked ones, learning only from earlier days", async () => {
  const report = replay(await twoDaysOfThumbs());

  assert.equal(report.pairs, 12, "two days, each with 2 liked and 3 disliked items");
  assert.equal(report.days, 2);
  assert.deepEqual(report.profiles.map((p) => [p.id, p.pairs, p.days, p.learnedDays]), [["sqlite-explorer", 12, 2, 1]]);
  for (const n of [report.learned, report.closeness]) assert.ok(n !== null && n >= 0 && n <= 1);
});

test("with no reactions, replay says so instead of reporting a number", async () => {
  const { dataDir } = tempSetup(Object.keys(FEEDS).map((url) => ({ url })), PROJECT);
  await runDay({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), fetcher: recordedFetcher(FEEDS), embedder: recordedEmbedder() });

  const report = replay(dataDir);
  assert.deepEqual([report.pairs, report.learned, report.closeness], [0, null, null]);
});

test("the replay command prints the quality number", async () => {
  const dataDir = await twoDaysOfThumbs();
  const out = execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/cli.ts", "replay", "--data", dataDir], { encoding: "utf8" });

  assert.match(out, /Ranking quality: \d\.\d\d over 12 reaction pairs on 2 days/);
  assert.match(out, /plain closeness alone: \d\.\d\d/);
  assert.match(out, /sqlite-explorer: \d\.\d\d over 12 pairs/);
});
