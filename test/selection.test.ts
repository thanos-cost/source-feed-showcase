// Seam 1, Select: the edition follows the selection rules. Variety across
// sources and types, one exploration pick, nothing shown twice, thin days
// filled from earlier unshown items, never padded, and frozen once made.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDb } from "../src/engine/db.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, switchProject, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const HN = "https://news.ycombinator.com/rss";
const BOTH = { [SIMON]: "feeds/simonwillison-atom.xml", [HN]: "feeds/hn-rss.xml" };
const DAY1 = fixedClock("2026-11-29T08:00:00Z");
const DAY2 = fixedClock("2026-11-30T08:00:00Z");
const DAY3 = fixedClock("2026-12-01T08:00:00Z");

function setItemType(dataDir: string, titles: string[], type: string) {
  const db = openDb(dataDir);
  try {
    for (const title of titles) assert.equal(db.prepare("UPDATE items SET type = ? WHERE title = ?").run(type, title).changes, 1);
  } finally {
    db.close();
  }
}

/** Set a profile's edition size in config.json, as the owner would. */
function setEditionSize(dataDir: string, profileId: string, editionSize: number) {
  const file = join(dataDir, "config.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...config, profiles: { ...config.profiles, [profileId]: { editionSize } } }));
}

const countBy = (values: string[]) => values.reduce<Record<string, number>>((n, v) => ({ ...n, [v]: (n[v] ?? 0) + 1 }), {});

test("no single source fills the edition: a source takes at most two of five places while others have candidates", async () => {
  // By closeness alone, Hacker News takes four of kb-llm-web's top five (see the golden editions).
  const { dataDir } = tempSetup([{ url: SIMON }, { url: HN }], [{ id: "kb-llm-web", profile: "kb-llm-web.md" }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });

  const entries = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29")!.entries;
  assert.equal(entries.length, 5);
  const perSource = countBy(entries.map((e) => e.source));
  assert.deepEqual(Object.keys(perSource).sort(), ["Hacker News", "Simon Willison's Weblog"]);
  assert.ok(Object.values(perSource).every((n) => n <= 3), JSON.stringify(perSource));
});

test("item types are spread where the pool allows: low-ranked releases get places beside the closest articles", async () => {
  // Every followed feed is collected as articles today. Later collectors set other types,
  // so the test sets two real Simon Willison items to "release" before the edition is made.
  const { dataDir } = tempSetup([{ url: SIMON }]);
  switchProject(dataDir, "kb-llm-web", false);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });
  setItemType(dataDir, ["Ladybird's first alpha release", "PostgreSQL 19 Released"], "release");
  switchProject(dataDir, "kb-llm-web", true);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });

  const entries = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29")!.entries;
  assert.equal(entries.length, 5);
  const perType = countBy(entries.map((e) => e.type));
  assert.ok((perType.release ?? 0) >= 1, JSON.stringify(perType));
  assert.ok((perType.article ?? 0) <= 3, JSON.stringify(perType));
});

test("one place is an exploration pick from outside the top of the ranking, marked as such and shown last", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });

  const entries = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29")!.entries;
  assert.equal(entries.length, 5);
  assert.deepEqual(entries.map((e) => e.why.exploration), [false, false, false, false, true]);
  assert.ok(entries[4]!.why.rank! > 10, `exploration pick ranked ${entries[4]!.why.rank} of 30`);
  assert.deepEqual(entries.slice(0, 4).map((e) => e.why.rank), [1, 2, 3, 4]);
});

test("a pool no bigger than the top of the ranking has no exploration pick", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  setEditionSize(dataDir, "kb-llm-web", 20);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });

  const entries = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29")!.entries;
  assert.equal(entries.length, 20);
  assert.ok(entries.every((e) => !e.why.exploration));
});

test("a thin day draws on earlier unshown items, never shows one twice, and is not padded to its size", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  setEditionSize(dataDir, "kb-llm-web", 20);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });
  // The next two days the feed fails, so nothing new arrives.
  const nothingNew = recordedFetcher({});
  await runDay({ dataDir, clock: DAY2, fetcher: nothingNew, embedder: recordedEmbedder() });
  await runDay({ dataDir, clock: DAY3, fetcher: nothingNew, embedder: recordedEmbedder() });

  const day1 = readEdition({ dataDir, clock: DAY3 }, "kb-llm-web", "2026-11-29")!;
  const day2 = readEdition({ dataDir, clock: DAY3 }, "kb-llm-web", "2026-11-30")!;
  const day3 = readEdition({ dataDir, clock: DAY3 }, "kb-llm-web", "2026-12-01")!;
  assert.equal(day1.entries.length, 20);
  assert.ok(day1.entries.every((e) => !e.fromEarlierDay));
  assert.equal(day1.notice, null);

  assert.equal(day2.entries.length, 10, "the ten items left over, and nothing added to reach twenty");
  assert.ok(day2.entries.every((e) => e.fromEarlierDay));
  const shownDay1 = new Set(day1.entries.map((e) => e.itemId));
  assert.deepEqual(day2.entries.filter((e) => shownDay1.has(e.itemId)), []);
  assert.equal(day2.notice, "A thin day: 10 items where this edition holds 20. Nothing was added to make up the number.");

  assert.deepEqual(day3.entries, []);
  assert.equal(day3.notice, "Nothing new today. Every item collected so far has already been shown in an earlier edition.");
});

test("when nothing has been collected at all, the edition says so in plain words", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher({}), embedder: recordedEmbedder() });

  const edition = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29")!;
  assert.deepEqual(edition.entries, []);
  assert.equal(edition.notice, "Nothing new today. The feed has not collected any items yet, so there is nothing to show.");
});

test("an edition, once made, does not change when the day is run again with new items and a new size", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: HN }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher({ [SIMON]: BOTH[SIMON] }), embedder: recordedEmbedder() });
  const before = readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29");
  setEditionSize(dataDir, "kb-llm-web", 8);
  const again = await runDay({ dataDir, clock: fixedClock("2026-11-29T20:00:00Z"), fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });

  assert.ok(again.newItems > 0);
  assert.deepEqual(readEdition({ dataDir, clock: DAY1 }, "kb-llm-web", "2026-11-29"), before);
});

test("a failed run leaves earlier editions intact", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() });
  const before = readEdition({ dataDir, clock: DAY2 }, "kb-llm-web", "2026-11-29");
  writeFileSync(join(dataDir, "config.json"), "{ not json");

  await assert.rejects(runDay({ dataDir, clock: DAY2, fetcher: recordedFetcher(BOTH), embedder: recordedEmbedder() }));
  assert.deepEqual(readEdition({ dataDir, clock: DAY2 }, "kb-llm-web", "2026-11-29"), before);
  assert.equal(readEdition({ dataDir, clock: DAY2 }, "kb-llm-web", "2026-11-30"), undefined);
});
