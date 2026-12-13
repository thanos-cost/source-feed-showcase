// Seam 2, Select on the page: earlier days' editions, the exploration mark and
// the plain statement on an empty or thin edition, requested over HTTP.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { startServer } from "../src/server/server.ts";
import type { TodayResponse } from "../web/api-types.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const FEED = { [SIMON]: "feeds/simonwillison-atom.xml" };
const DAY1 = fixedClock("2026-11-29T08:00:00Z");
const DAY2 = fixedClock("2026-11-30T08:00:00Z");

async function withTwoDays(fn: (base: string) => Promise<void>) {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher(FEED), embedder: recordedEmbedder() });
  await runDay({ dataDir, clock: DAY2, fetcher: recordedFetcher(FEED), embedder: recordedEmbedder() });
  const server = await startServer({ dataDir, clock: DAY2, port: 0 });
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const getToday = async (url: string) => {
  const res = await fetch(url);
  assert.equal(res.status, 200);
  return (await res.json()) as TodayResponse;
};

test("today's response lists the earlier days that have editions, newest first", async () => {
  await withTwoDays(async (base) => {
    const today = await getToday(`${base}/api/today`);
    assert.equal(today.date, "2026-11-30");
    assert.equal(today.today, "2026-11-30");
    assert.deepEqual(today.earlierDates, ["2026-11-29"]);
  });
});

test("an earlier day's editions can be viewed by date, unchanged", async () => {
  await withTwoDays(async (base) => {
    const earlier = await getToday(`${base}/api/today?date=2026-11-29`);
    assert.equal(earlier.date, "2026-11-29");
    assert.equal(earlier.today, "2026-11-30");
    assert.deepEqual(earlier.earlierDates, []);
    const edition = earlier.editions[0]!;
    assert.equal(edition.date, "2026-11-29");
    assert.equal(edition.entries.length, 5);
    assert.equal(edition.size, 5);
    assert.equal(edition.notice, null);
    assert.deepEqual(edition.entries.map((e) => e.why.exploration), [false, false, false, false, true]);
    assert.ok(edition.entries.every((e) => !e.fromEarlierDay));

    const today = await getToday(`${base}/api/today`);
    const shown = new Set(edition.entries.map((e) => e.itemId));
    assert.deepEqual(today.editions[0]!.entries.filter((e) => shown.has(e.itemId)), []);
    assert.ok(today.editions[0]!.entries.every((e) => e.fromEarlierDay), "day two's pool was all collected on day one");
  });
});

test("a date that is not a calendar date is refused", async () => {
  await withTwoDays(async (base) => {
    assert.equal((await fetch(`${base}/api/today?date=yesterday`)).status, 400);
    assert.equal((await fetch(`${base}/api/today?date=2026-13-45`)).status, 400);
  });
});

test("an empty edition reaches the page with its plain statement", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: DAY1, fetcher: recordedFetcher({}), embedder: recordedEmbedder() });
  const server = await startServer({ dataDir, clock: DAY1, port: 0 });
  try {
    const today = await getToday(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/today`);
    assert.deepEqual(today.editions[0]!.entries, []);
    assert.equal(today.editions[0]!.notice, "Nothing new today. The feed has not collected any items yet, so there is nothing to show.");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
