// Seam 2: opening the page refreshes the feed when the data is more than six
// hours old. The page's first request is GET /api/today.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { startServer } from "../src/server/server.ts";
import type { Clock } from "../src/engine/clock.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";

async function openPage(lastRunIso: string | null, pageOpenedIso: string) {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const fetcher = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" });
  if (lastRunIso) await runDay({ dataDir, clock: fixedClock(lastRunIso), fetcher, embedder: recordedEmbedder() });
  const clock: Clock = fixedClock(pageOpenedIso);
  const callsBefore = fetcher.calls.length;
  const server = await startServer({ dataDir, clock, port: 0, refresh: () => runDay({ dataDir, clock, fetcher, embedder: recordedEmbedder() }) });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const first = await (await fetch(`${base}/api/today`)).json();
    let latest = first;
    for (let i = 0; latest.refreshing && i < 100; i++) {
      await new Promise((r) => setTimeout(r, 10));
      latest = await (await fetch(`${base}/api/today`)).json();
    }
    return { first, latest, refreshCalls: fetcher.calls.length - callsBefore };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("opening the page when the data is more than six hours old starts a refresh", async () => {
  const { first, latest, refreshCalls } = await openPage("2026-11-28T20:00:00Z", "2026-11-29T08:00:00Z");
  assert.equal(first.refreshing, true);
  assert.equal(first.lastRunAt, "2026-11-28T20:00:00.000Z");
  assert.equal(first.editions.length, 0, "yesterday's edition is not today's");
  assert.equal(refreshCalls, 1);
  assert.equal(latest.refreshing, false);
  assert.equal(latest.lastRunAt, "2026-11-29T08:00:00.000Z");
  assert.equal(latest.editions[0].entries.length, 5);
});

test("opening the page within six hours of the last run does not refresh", async () => {
  const { first, refreshCalls } = await openPage("2026-11-29T08:00:00Z", "2026-11-29T13:59:00Z");
  assert.equal(first.refreshing, false);
  assert.equal(refreshCalls, 0);
});

test("opening the page when the feed has never run starts a refresh", async () => {
  const { first, latest, refreshCalls } = await openPage(null, "2026-11-29T08:00:00Z");
  assert.equal(first.refreshing, true);
  assert.equal(first.lastRunAt, null);
  assert.equal(refreshCalls, 1);
  assert.equal(latest.editions.length, 1);
});
