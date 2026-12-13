// Seam 2 for the Sources page: list followed sources with their health, add
// one, remove one, as the browser does over HTTP on the loopback address.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { startServer } from "../src/server/server.ts";
import type { Clock } from "../src/engine/clock.ts";
import { brokenEmbedder, fixedClock, recordedFetcher, tempSetup } from "./support/world.ts";

// These tests are about collecting, not ranking: with no local model the editions are newest first.
const embedder = brokenEmbedder();

const SIMON = "https://simonwillison.net/atom/everything/";
const BROKEN = "https://example.org/feed.xml";
const HN = "https://news.ycombinator.com/rss";
const RECORDINGS = { [SIMON]: "feeds/simonwillison-atom.xml", [BROKEN]: "feeds/hn-rss-truncated.xml", [HN]: "feeds/hn-rss.xml" };

async function withServer(dataDir: string, clock: Clock, fn: (base: string) => Promise<void>) {
  const server = await startServer({ dataDir, clock, port: 0 });
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the Sources page lists each followed source with its last success, last failure and last delivered item", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: BROKEN, name: "Example feed" }]);
  await runDay({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), fetcher: recordedFetcher(RECORDINGS), embedder });
  await runDay({ dataDir, clock: fixedClock("2026-11-29T10:00:00Z"), fetcher: recordedFetcher(RECORDINGS), embedder });

  await withServer(dataDir, fixedClock("2026-11-29T11:00:00Z"), async (base) => {
    const res = await fetch(`${base}/api/sources`);
    assert.equal(res.status, 200);
    const { sources } = await res.json();
    assert.deepEqual(
      sources.map((s: { name: string }) => s.name),
      ["Example feed", "Simon Willison's Weblog"],
    );
    const [broken, simon] = sources;
    assert.deepEqual(simon, {
      id: simon.id,
      url: SIMON,
      name: "Simon Willison's Weblog",
      health: "healthy",
      lastSuccess: { at: "2026-11-29T10:00:00.000Z", age: "1h" },
      lastFailure: null,
      lastItem: { at: "2026-11-29T08:00:00.000Z", age: "3h" },
      failureCount: 0,
    });
    assert.equal(broken.health, "failing");
    assert.equal(broken.lastSuccess, null);
    assert.deepEqual(broken.lastFailure, { at: "2026-11-29T10:00:00.000Z", age: "1h" });
    assert.equal("lastError" in broken, false);
    assert.equal("nextAttemptAt" in broken, false);
    assert.equal(broken.failureCount, 2);
    assert.equal(broken.lastItem, null);
  });
});

test("the owner adds a source on the page and the next run collects it", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const clock = fixedClock("2026-11-29T08:00:00Z");
  await withServer(dataDir, clock, async (base) => {
    const res = await fetch(`${base}/api/sources`, json({ url: ` ${HN} ` }));
    assert.equal(res.status, 201);
    const { source } = await res.json();
    assert.equal(source.url, HN);
    assert.equal(source.health, "new");

    const again = await fetch(`${base}/api/sources`, json({ url: HN }));
    assert.equal(again.status, 200, "adding a followed source twice keeps one");
  });

  const fetcher = recordedFetcher(RECORDINGS);
  const report = await runDay({ dataDir, clock, fetcher, embedder });
  assert.ok(fetcher.calls.includes(HN));
  assert.deepEqual(report.failedSources, []);

  await withServer(dataDir, clock, async (base) => {
    const { sources } = await (await fetch(`${base}/api/sources`)).json();
    assert.deepEqual(
      sources.map((s: { name: string; health: string }) => [s.name, s.health]),
      [
        ["Hacker News", "healthy"],
        ["Simon Willison's Weblog", "healthy"],
      ],
    );
  });
});

test("an address that is not a web feed URL is refused with a reason", async () => {
  const { dataDir } = tempSetup([]);
  await withServer(dataDir, fixedClock("2026-11-29T08:00:00Z"), async (base) => {
    for (const url of ["not a url", "javascript:alert(1)", "file:///etc/passwd", "", 42]) {
      const res = await fetch(`${base}/api/sources`, json({ url }));
      assert.equal(res.status, 400, `refuses ${JSON.stringify(url)}`);
      assert.match((await res.json()).error, /http/);
    }
    const { sources } = await (await fetch(`${base}/api/sources`)).json();
    assert.deepEqual(sources, []);
  });
});

test("a removed source stays removed: it is no longer listed or fetched, even though config.json still names it", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: HN }]);
  const clock = fixedClock("2026-11-29T08:00:00Z");
  await runDay({ dataDir, clock, fetcher: recordedFetcher(RECORDINGS), embedder });

  await withServer(dataDir, clock, async (base) => {
    const { sources } = await (await fetch(`${base}/api/sources`)).json();
    const hn = sources.find((s: { url: string }) => s.url === HN);
    const res = await fetch(`${base}/api/sources/${hn.id}`, { method: "DELETE" });
    assert.equal(res.status, 204);
    assert.equal((await fetch(`${base}/api/sources/${hn.id}`, { method: "DELETE" })).status, 404);
    const after = await (await fetch(`${base}/api/sources`)).json();
    assert.deepEqual(after.sources.map((s: { url: string }) => s.url), [SIMON]);
  });

  const fetcher = recordedFetcher(RECORDINGS);
  await runDay({ dataDir, clock: fixedClock("2026-11-30T08:00:00Z"), fetcher, embedder });
  assert.deepEqual(fetcher.calls, [SIMON]);
});

test("another website cannot change the sources: cross-origin and non-JSON writes are refused", async () => {
  const { dataDir } = tempSetup([]);
  await withServer(dataDir, fixedClock("2026-11-29T08:00:00Z"), async (base) => {
    const crossOrigin = await fetch(`${base}/api/sources`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example.com" },
      body: JSON.stringify({ url: HN }),
    });
    assert.equal(crossOrigin.status, 403);
    const form = await fetch(`${base}/api/sources`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `url=${encodeURIComponent(HN)}`,
    });
    assert.equal(form.status, 415);
    const { sources } = await (await fetch(`${base}/api/sources`)).json();
    assert.deepEqual(sources, []);
  });
});
