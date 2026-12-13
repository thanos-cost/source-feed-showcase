// Seam 2, the page interface, for focused search: the per-project switch, the
// searches run for a project, what an entry answers, and the paid switchboard row.
// Recordings as in test/focused-search.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { openDb } from "../src/engine/db.ts";
import { startServer } from "../src/server/server.ts";
import { GH_ISSUES_ARGS, GIT_LOG_ARGS } from "../src/engine/projects/project-material.ts";
import type { ModelClient } from "../src/engine/model/model-client.ts";
import type { SearchClient } from "../src/engine/search/search-client.ts";
import { approveProfile, fixedClock, recordedCommands, recordedEmbedder, freeSearchFetcher, recordedModel, recordedSearch, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const clock = fixedClock("2026-11-29T08:00:00Z");
/** Pacing waits between free search requests return at once in tests. */
const noWait = async () => {};
const ALL_SEARCHES = ["scratch-reader-1", "scratch-reader-2", "scratch-reader-3", "scratch-reader-4", "scratch-reader-5"];
const KEY_VALUE = "parallel-test-value-that-must-never-appear-42";

/** A page over the scratch project, with `run` to run the day while the page is up. */
async function withPage(
  options: { secrets?: string; model?: ModelClient; search?: SearchClient; switchOn?: boolean },
  fn: (base: string, run: () => Promise<unknown>, dataDir: string) => Promise<void>,
) {
  const { dataDir, projectDir, secretsFile } = tempSetup([{ url: SIMON }], [{ id: "scratch-reader", profile: "scratch-reader.md" }], {
    paid: { focusedSearch: true },
    secrets: options.secrets,
  });
  approveProfile(dataDir, projectDir, "scratch-reader");
  const run = () =>
    runDay({ wait: noWait,
      dataDir,
      clock,
      fetcher: freeSearchFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }),
      embedder: recordedEmbedder(),
      commands: recordedCommands({
        [["git", ...GIT_LOG_ARGS].join(" ")]: "commands/scratch-reader-git-log.txt",
        [["gh", ...GH_ISSUES_ARGS].join(" ")]: "commands/scratch-reader-gh-issues-sample.json",
      }),
      model: options.model,
      search: options.search,
    });
  const server = await startServer({ dataDir, clock, port: 0, secretsFile });
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, run, dataDir);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const switchSearch = (base: string, on: boolean) =>
  fetch(`${base}/api/projects/scratch-reader`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ focusedSearch: on }),
  });

test("the owner switches focused search on for a project from the page, and only then does the next run search for it", async () => {
  const model = recordedModel(["queries-written"]);
  const search = recordedSearch(ALL_SEARCHES);
  await withPage({ model, search }, async (base, run) => {
    const before = (await (await fetch(`${base}/api/projects`)).json()).projects[0];
    assert.deepEqual(before, {
      id: "scratch-reader",
      name: "scratch-reader",
      on: true,
      hasProfile: true,
      profileEmpty: false,
      profileWriting: false,
      profileWriteStopped: false,
      focusedSearch: false,
      editionSize: 5,
    });

    const res = await switchSearch(base, true);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      id: "scratch-reader",
      name: "scratch-reader",
      on: true,
      hasProfile: true,
      profileEmpty: false,
      profileWriting: false,
      profileWriteStopped: false,
      focusedSearch: true,
      editionSize: 5,
    });

    await run();
    assert.equal(model.requests.length, 1);
    assert.equal(search.requests.length, 5);
  });
});

test("switching focused search off again stops the next day's search", async () => {
  const model = recordedModel(["queries-written"]);
  await withPage({ model, search: recordedSearch(ALL_SEARCHES) }, async (base, run) => {
    await switchSearch(base, true);
    await switchSearch(base, false);
    await run();
    assert.equal(model.requests.length, 0);
  });
});

test("the switch route refuses bad bodies and foreign origins", async () => {
  await withPage({}, async (base) => {
    const bad = await fetch(`${base}/api/projects/scratch-reader`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ focusedSearch: "yes" }),
    });
    assert.equal(bad.status, 400);
    const empty = await fetch(`${base}/api/projects/scratch-reader`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: "{}",
    });
    assert.equal(empty.status, 400);
    const foreign = await fetch(`${base}/api/projects/scratch-reader`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://example.com" },
      body: JSON.stringify({ focusedSearch: true }),
    });
    assert.equal(foreign.status, 403);
  });
});

test("the page lists each day's searches in one row, then that day's found items with a link, a date and a ranking score", async () => {
  const search = recordedSearch(["scratch-reader-1", new Error("fetch failed"), "scratch-reader-3", "scratch-reader-4", "scratch-reader-5"]);
  await withPage({ model: recordedModel(["queries-written"]), search }, async (base, run) => {
    await switchSearch(base, true);
    await run();
    const body = await (await fetch(`${base}/api/searches?project=scratch-reader`)).json();
    assert.deepEqual(body.failedDays, []);
    // One row for the day, with the date and how many different items were found.
    assert.equal(body.days.length, 1);
    assert.deepEqual(Object.keys(body.days[0]).sort(), ["date", "items"]);
    assert.equal(body.days[0].date, "2026-11-29");
    assert.ok(body.days[0].items > 0);

    const found = await (await fetch(`${base}/api/searches/items?project=scratch-reader&date=2026-11-29`)).json();
    assert.equal(found.date, "2026-11-29");
    // Each item is listed once, however many searches found it.
    assert.equal(found.items.length, body.days[0].items);
    assert.equal(new Set(found.items.map((i: { itemId: number }) => i.itemId)).size, found.items.length);
    assert.deepEqual(Object.keys(found.items[0]).sort(), ["itemId", "publishedAt", "score", "title", "url"]);
    assert.ok(found.items.every((i: { title: string; url: string }) => i.title && /^https?:\/\//.test(i.url)));
    // Best ranking score first; items without a score come last.
    const scores = found.items.map((i: { score: number | null }) => i.score);
    assert.equal(typeof scores[0], "number");
    assert.deepEqual(scores, [...scores].sort((a, b) => (b ?? -1) - (a ?? -1)));

    assert.deepEqual((await (await fetch(`${base}/api/searches/items?project=scratch-reader&date=2026-11-28`)).json()).items, []);
    assert.equal((await fetch(`${base}/api/searches/items?project=scratch-reader&date=yesterday`)).status, 400);
    assert.equal((await fetch(`${base}/api/searches/items?project=scratch-reader`)).status, 400);
    assert.equal((await fetch(`${base}/api/searches/items?date=2026-11-29`)).status, 400);
    assert.equal((await fetch(`${base}/api/searches/items`)).status, 400);
    assert.equal((await fetch(`${base}/api/searches`)).status, 400);
  });
});

test("search results read each day's score from score history and fall back to latest scores only when that day has none", async () => {
  await withPage({ model: recordedModel(["queries-written"]), search: recordedSearch(ALL_SEARCHES) }, async (base, run, dataDir) => {
    await switchSearch(base, true);
    await run();
    const initial = await (await fetch(`${base}/api/searches/items?project=scratch-reader&date=2026-11-29`)).json();
    const [first, second] = initial.items as { itemId: number; score: number }[];
    assert.ok(first && second && typeof first.score === "number" && typeof second.score === "number");

    // Later changes or deletions in scores do not alter that day's recorded score in score_history.
    const db = openDb(dataDir);
    try {
      db.prepare("UPDATE scores SET score = 0.01 WHERE profile_id = 'scratch-reader' AND item_id = ?").run(first.itemId);
      db.prepare("DELETE FROM scores WHERE profile_id = 'scratch-reader' AND item_id = ?").run(second.itemId);
    } finally {
      db.close();
    }

    const afterScoresChange = await (await fetch(`${base}/api/searches/items?project=scratch-reader&date=2026-11-29`)).json();
    const byId = new Map((afterScoresChange.items as { itemId: number; score: number | null }[]).map((i) => [i.itemId, i.score]));
    assert.equal(byId.get(first.itemId), first.score);
    assert.equal(byId.get(second.itemId), second.score);

    // When score_history has no row for that day, fall back to the latest score in scores.
    const db2 = openDb(dataDir);
    try {
      db2.prepare("DELETE FROM score_history WHERE profile_id = 'scratch-reader' AND item_id = ? AND date = '2026-11-29'").run(first.itemId);
    } finally {
      db2.close();
    }

    const afterHistoryMissing = await (await fetch(`${base}/api/searches/items?project=scratch-reader&date=2026-11-29`)).json();
    const fallbackById = new Map((afterHistoryMissing.items as { itemId: number; score: number | null }[]).map((i) => [i.itemId, i.score]));
    assert.equal(fallbackById.get(first.itemId), 0.01);
  });
});

test("a day the model wrote no queries is listed with the reason", async () => {
  await withPage({ model: recordedModel([new Error("Overloaded")]), search: recordedSearch([]) }, async (base, run) => {
    await switchSearch(base, true);
    await run();
    const body = await (await fetch(`${base}/api/searches?project=scratch-reader`)).json();
    assert.deepEqual(body, { days: [], failedDays: [{ date: "2026-11-29", reason: "Overloaded" }] });
  });
});

test("an entry found by focused search tells the page which question or issue it answers", async () => {
  await withPage({ model: recordedModel(["queries-written"]), search: recordedSearch(ALL_SEARCHES) }, async (base, run) => {
    await switchSearch(base, true);
    await run();
    const entries = (await (await fetch(`${base}/api/today`)).json()).editions[0].entries;
    assert.deepEqual(entries[0].foundBy, {
      kind: "broad",
      query: "RSS reader semantic ranking local embeddings",
      answers: "What is new in RSS reader and sentence embeddings",
    });
    assert.equal(entries[0].source, "github.com");
  });
});

test("the paid switchboard shows focused search and both keys it needs, never a key's value", async () => {
  await withPage({ secrets: `PARALLEL_API_KEY='${KEY_VALUE}'\n` }, async (base) => {
    const text = await (await fetch(`${base}/api/paid`)).text();
    assert.ok(!text.includes(KEY_VALUE));
    const row = JSON.parse(text).features.find((f: { id: string }) => f.id === "focusedSearch");
    assert.deepEqual(row, {
      id: "focusedSearch",
      name: "Focused search",
      on: true,
      key: "PARALLEL_API_KEY",
      keyPresent: true,
      moreKeys: [{ key: "ANTHROPIC_API_KEY", keyPresent: false }],
    });
  });
});
