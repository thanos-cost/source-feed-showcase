// Seam 2: Save and the Saved page, through the page's interface. Saving is a
// read-later bookmark: it outlives its edition and teaches the ranking nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { readLearningReactions } from "../src/engine/reactions.ts";
import { startServer } from "../src/server/server.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixedClock, recordedEmbedder, recordedFetcher, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const HN = "https://news.ycombinator.com/rss";
const DAY1 = "2026-11-29T08:00:00Z";
const DAY2 = "2026-11-30T08:00:00Z";

async function setup() {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: fixedClock(DAY1), fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }), embedder: recordedEmbedder() });
  return dataDir;
}

async function withServer(dataDir: string, iso: string, fn: (base: string) => Promise<void>) {
  const server = await startServer({ dataDir, clock: fixedClock(iso), port: 0 });
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const json = (res: Response) => res.json();
const savePath = (base: string, profileId: string, itemId: number) =>
  `${base}/api/saved/${encodeURIComponent(profileId)}/${itemId}`;

test("an entry offers Save, and a saved entry appears on the Saved page with its project, source and date", async () => {
  const dataDir = await setup();
  await withServer(dataDir, DAY1, async (base) => {
    const today = await fetch(`${base}/api/today`).then(json);
    const entry = today.editions[0].entries[3];
    assert.equal(entry.saved, false);
    assert.equal(typeof entry.itemId, "number");

    const res = await fetch(savePath(base, "kb-llm-web", entry.itemId), { method: "PUT" });
    assert.equal(res.status, 200);

    const after = await fetch(`${base}/api/today`).then(json);
    assert.equal(after.editions[0].entries[3].saved, true);

    const saved = await fetch(`${base}/api/saved`).then(json);
    assert.deepEqual(saved, {
      entries: [
        {
          profile: { id: "kb-llm-web", name: "kb-llm-web" },
          itemId: entry.itemId,
          title: "Quoting Jack Despain Zhou",
          url: "https://simonwillison.net/2026/Nov/26/jack-despain-zhou/",
          type: "article",
          source: "Simon Willison's Weblog",
          publishedAt: "2026-11-26T15:09:31.000Z",
          age: "2d",
          savedAt: "2026-11-29T08:00:00.000Z",
          editionDate: "2026-11-29",
        },
      ],
    });
  });
});

/** Switch the followed feed to Hacker News and run the next day, so the next edition holds other items. */
async function runNextDayOnHackerNews(dataDir: string) {
  const configFile = join(dataDir, "config.json");
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  writeFileSync(configFile, JSON.stringify({ ...config, feeds: [{ url: HN }] }));
  await runDay({ dataDir, clock: fixedClock(DAY2), fetcher: recordedFetcher({ [HN]: "feeds/hn-rss.xml" }), embedder: recordedEmbedder() });
}

test("a saved entry stays after its edition has gone, until the owner removes it", async () => {
  const dataDir = await setup();
  let itemId = 0;
  await withServer(dataDir, DAY1, async (base) => {
    itemId = (await fetch(`${base}/api/today`).then(json)).editions[0].entries[3].itemId;
    await fetch(savePath(base, "kb-llm-web", itemId), { method: "PUT" });
  });

  await runNextDayOnHackerNews(dataDir);

  await withServer(dataDir, DAY2, async (base) => {
    const today = await fetch(`${base}/api/today`).then(json);
    assert.equal(today.date, "2026-11-30");
    assert.ok(!today.editions[0].entries.some((e: { itemId: number }) => e.itemId === itemId), "the saved entry has left Today");

    const saved = await fetch(`${base}/api/saved`).then(json);
    assert.deepEqual(saved.entries.map((e: { title: string; editionDate: string; age: string }) => [e.title, e.editionDate, e.age]), [
      ["Quoting Jack Despain Zhou", "2026-11-29", "3d"],
    ]);

    const removed = await fetch(savePath(base, "kb-llm-web", itemId), { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.deepEqual(await fetch(`${base}/api/saved`).then(json), { entries: [] });
  });
});

test("the Saved page can be searched by text", async () => {
  const dataDir = await setup();
  await withServer(dataDir, DAY1, async (base) => {
    const entries = (await fetch(`${base}/api/today`).then(json)).editions[0].entries;
    for (const e of entries) await fetch(savePath(base, "kb-llm-web", e.itemId), { method: "PUT" });
    const titles = async (q: string) =>
      (await fetch(`${base}/api/saved?q=${encodeURIComponent(q)}`).then(json)).entries.map((e: { title: string }) => e.title);

    assert.equal((await titles("")).length, 5);
    assert.deepEqual((await titles("QUOTING")).sort(), ["Quoting Jack Despain Zhou", "Quoting Scott Aaronson"]);
    assert.deepEqual(await titles("zhou quoting"), ["Quoting Jack Despain Zhou"], "every word must match, in any order");
    assert.equal((await titles("simon willison")).length, 5, "the source name is searched");
    assert.deepEqual(await titles("data_ette"), [], "search text is literal, not a pattern");
    assert.deepEqual(await titles("nothing like this"), []);
  });
});

test("saving is not stored as a reaction", async () => {
  const dataDir = await setup();
  await withServer(dataDir, DAY1, async (base) => {
    const entry = (await fetch(`${base}/api/today`).then(json)).editions[0].entries[0];
    await fetch(savePath(base, "kb-llm-web", entry.itemId), { method: "PUT" });
    const after = (await fetch(`${base}/api/today`).then(json)).editions[0].entries[0];
    assert.equal(after.saved, true);
    assert.equal(after.reaction, "neutral");
  });
  assert.deepEqual(readLearningReactions(dataDir, "kb-llm-web"), []);
});

test("saving has no effect on the next edition", async () => {
  const withSaves = await setup();
  const without = await setup();
  await withServer(withSaves, DAY1, async (base) => {
    const entries = (await fetch(`${base}/api/today`).then(json)).editions[0].entries;
    for (const e of entries.slice(2)) await fetch(savePath(base, "kb-llm-web", e.itemId), { method: "PUT" });
  });
  await runNextDayOnHackerNews(withSaves);
  await runNextDayOnHackerNews(without);

  const titles = (dataDir: string) => readEdition({ dataDir, clock: fixedClock(DAY2) }, "kb-llm-web", "2026-11-30")!.entries.map((e) => e.title);
  assert.equal(titles(without).length, 5);
  assert.deepEqual(titles(withSaves), titles(without));
});

test("only an entry the project was shown can be saved", async () => {
  const dataDir = await setup();
  await withServer(dataDir, DAY1, async (base) => {
    assert.equal((await fetch(savePath(base, "kb-llm-web", 9999), { method: "PUT" })).status, 404);
    assert.equal((await fetch(savePath(base, "another-project", 1), { method: "PUT" })).status, 404);
    assert.deepEqual(await fetch(`${base}/api/saved`).then(json), { entries: [] });
  });
});

test("another website cannot save or remove entries", async () => {
  const dataDir = await setup();
  await withServer(dataDir, DAY1, async (base) => {
    const itemId = (await fetch(`${base}/api/today`).then(json)).editions[0].entries[0].itemId;
    const res = await fetch(savePath(base, "kb-llm-web", itemId), { method: "PUT", headers: { origin: "https://evil.example.com" } });
    assert.equal(res.status, 403);
    assert.deepEqual(await fetch(`${base}/api/saved`).then(json), { entries: [] });
  });
});

test("the Saved page itself is served", async () => {
  const dataDir = await setup();
  await withServer(dataDir, DAY1, async (base) => {
    const res = await fetch(`${base}/saved`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<div id="root">/);
  });
});
