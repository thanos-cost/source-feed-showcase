// Seam 1, Learn: the owner's thumbs on one day change the order of the next
// day's edition for that profile only. Vectors are real recordings from the
// local model; reactions go in through the same function the page uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runDay } from "../src/engine/run.ts";
import { readEdition, type Entry } from "../src/engine/editions.ts";
import { openDb } from "../src/engine/db.ts";
import { setReaction } from "../src/engine/reactions.ts";
import { startServer } from "../src/server/server.ts";
import type { AddressInfo } from "node:net";
import type { TodayResponse } from "../web/api-types.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const HN = "https://news.ycombinator.com/rss";
const FEEDS = { [SIMON]: "feeds/simonwillison-atom.xml", [HN]: "feeds/hn-rss.xml" };
const DAY1 = fixedClock("2026-11-29T08:00:00Z");
const DAY2 = fixedClock("2026-11-30T08:00:00Z");
const TWO_PROJECTS = [
  { id: "kb-llm-web", profile: "kb-llm-web.md" },
  { id: "sqlite-explorer", profile: "sqlite-explorer.md" },
];

const fetcher = () => recordedFetcher(FEEDS);
const day2 = (dataDir: string, profile: string): Entry[] => readEdition({ dataDir, clock: DAY2 }, profile, "2026-11-30")!.entries;

/** Thumbs for a profile's day-one entries, chosen by title. */
function react(dataDir: string, profile: string, choose: (title: string) => "up" | "down" | undefined) {
  const entries = readEdition({ dataDir, clock: DAY1 }, profile, "2026-11-29")!.entries;
  const db = openDb(dataDir);
  try {
    for (const e of entries) {
      const r = choose(e.title);
      if (r) setReaction(db, profile, e.itemId, r, new Date("2026-11-29T12:00:00Z"));
    }
  } finally {
    db.close();
  }
}

/** Two days for two projects; between them, the given thumbs. */
async function twoDays(thumbs: (dataDir: string) => void) {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: HN }], TWO_PROJECTS);
  await runDay({ dataDir, clock: DAY1, fetcher: fetcher(), embedder: recordedEmbedder() });
  thumbs(dataDir);
  await runDay({ dataDir, clock: DAY2, fetcher: fetcher(), embedder: recordedEmbedder() });
  return dataDir;
}

const likeSqliteDislikeDatasette = (title: string) => (/^datasette-charts/.test(title) ? "down" : "up");

test("reactions on one day change the order of the next day's edition for that profile only", async () => {
  const control = await twoDays(() => {});
  const learned = await twoDays((dataDir) => react(dataDir, "sqlite-explorer", likeSqliteDislikeDatasette));

  const titles = (entries: Entry[]) => entries.map((e) => e.title);
  assert.notDeepEqual(titles(day2(learned, "sqlite-explorer")), titles(day2(control, "sqlite-explorer")));
  assert.deepEqual(titles(day2(learned, "kb-llm-web")), titles(day2(control, "kb-llm-web")));
  assert.ok(
    day2(learned, "sqlite-explorer").filter((e) => /^datasette-charts/.test(e.title)).length <
      day2(control, "sqlite-explorer").filter((e) => /^datasette-charts/.test(e.title)).length,
    "disliked kinds of item sink",
  );
});

test("before a profile has enough reactions, its score is plain closeness and the next edition is unchanged", async () => {
  const control = await twoDays(() => {});
  let reacted = 0;
  const fewer = await twoDays((dataDir) =>
    react(dataDir, "sqlite-explorer", (title) => (reacted++ < 4 ? likeSqliteDislikeDatasette(title) : undefined)),
  );

  assert.deepEqual(day2(fewer, "sqlite-explorer").map((e) => e.title), day2(control, "sqlite-explorer").map((e) => e.title));
  for (const entry of day2(fewer, "sqlite-explorer")) {
    assert.deepEqual(entry.why.learning, { adjustment: null, reactions: 4 });
    assert.equal(entry.why.score, entry.why.closeness);
  }
});

test("once it has enough, learning's part of each score is recorded beside plain closeness", async () => {
  const learned = await twoDays((dataDir) => react(dataDir, "sqlite-explorer", likeSqliteDislikeDatasette));

  for (const entry of day2(learned, "sqlite-explorer")) {
    const { adjustment, reactions } = entry.why.learning!;
    assert.equal(reactions, 5);
    assert.ok(adjustment !== null && Math.abs(adjustment) <= 0.1);
    assert.equal(entry.why.score, Math.round((entry.why.closeness! + adjustment) * 10000) / 10000);
  }
  for (const entry of day2(learned, "kb-llm-web")) assert.deepEqual(entry.why.learning, { adjustment: null, reactions: 0 });
});

test("thumbs that are all up teach nothing yet: learning needs both kinds", async () => {
  const control = await twoDays(() => {});
  const allUp = await twoDays((dataDir) => react(dataDir, "sqlite-explorer", () => "up"));

  assert.deepEqual(day2(allUp, "sqlite-explorer").map((e) => e.title), day2(control, "sqlite-explorer").map((e) => e.title));
  assert.equal(day2(allUp, "sqlite-explorer")[0]!.why.learning!.adjustment, null);
});

test("the page sends thumbs, and the next day's 'why shown' says whether learning contributed", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: HN }], TWO_PROJECTS);
  let at = new Date("2026-11-29T08:00:00Z");
  const clock = { now: () => new Date(at) };
  await runDay({ dataDir, clock, fetcher: fetcher(), embedder: recordedEmbedder() });
  const server = await startServer({ dataDir, clock, port: 0 });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const day1 = (await (await fetch(`${base}/api/today?project=sqlite-explorer`)).json()) as TodayResponse;
    for (const e of day1.editions[0]!.entries) {
      const reaction = likeSqliteDislikeDatasette(e.title);
      const res = await fetch(`${base}/api/reaction`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profileId: "sqlite-explorer", itemId: e.itemId, reaction }),
      });
      assert.equal(res.status, 200);
    }
    at = new Date("2026-11-30T08:00:00Z");
    await runDay({ dataDir, clock, fetcher: fetcher(), embedder: recordedEmbedder() });

    const day2 = (await (await fetch(`${base}/api/today`)).json()) as TodayResponse;
    const why = (id: string) => day2.editions.find((e) => e.profile.id === id)!.entries.map((e) => e.why.learning);
    for (const learning of why("sqlite-explorer")) {
      assert.equal(learning?.reactions, 5);
      assert.equal(typeof learning?.adjustment, "number");
    }
    for (const learning of why("kb-llm-web")) assert.deepEqual(learning, { adjustment: null, reactions: 0 });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
