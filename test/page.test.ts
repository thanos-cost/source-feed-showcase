// Seam 2: the page's interface. After a run, the test requests the page and
// the edition over HTTP on the loopback address, as the browser does.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { startServer } from "../src/server/server.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, tempSetup, withoutItemId } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";

async function withServer(fn: (base: string, address: AddressInfo) => Promise<void>) {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const clock = fixedClock("2026-11-29T08:00:00Z");
  await runDay({ dataDir, clock, fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }), embedder: recordedEmbedder() });
  const server = await startServer({ dataDir, clock, port: 0 });
  const address = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${address.port}`, address);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("the page asks for today's editions and gets type, source, age, title, link and why it was shown", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/api/today`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.date, "2026-11-29");
    assert.equal(body.editions.length, 1);
    assert.equal(body.editions[0].profile.name, "kb-llm-web");
    assert.equal(body.editions[0].entries.length, 5);
    const { summary, ...entry } = withoutItemId(body.editions[0].entries[3])!;
    assert.match(summary, /^Among the many already existing effects of AI has been a great de-individualization\./);
    assert.deepEqual(entry, {
      title: "Quoting Jack Despain Zhou",
      url: "https://simonwillison.net/2026/Nov/26/jack-despain-zhou/",
      type: "article",
      source: "Simon Willison's Weblog",
      publishedAt: "2026-11-26T15:09:31.000Z",
      age: "2d",
      reaction: "neutral",
      reactedAt: null,
      saved: false,
      why: {
        score: 0.6011,
        closeness: 0.6011,
        model: "Xenova/bge-small-en-v1.5",
        learning: { adjustment: null, reactions: 0 },
        usefulness: null,
        rank: 4,
        poolSize: 30,
        exploration: false,
      },
      note: null,
      fromEarlierDay: false,
      briefing: null,
      foundBy: null,
    });
  });
});

test("the page itself is served, and the server listens only on the loopback address", async () => {
  await withServer(async (base, address) => {
    assert.equal(address.address, "127.0.0.1");
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/html/);
    const html = await res.text();
    assert.match(html, /<div id="root">/);
    assert.match(html, /<script type="module" src="\/app\.js">/);
  });
});

test("an unknown path is not found", async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/api/nothing`)).status, 404);
  });
});

test("a request naming a non-loopback host is refused, so another website cannot read the feed", async () => {
  await withServer(async (_base, address) => {
    const { request } = await import("node:http");
    const status = await new Promise<number | undefined>((resolve, reject) => {
      request({ host: "127.0.0.1", port: address.port, path: "/api/today", headers: { host: "evil.example.com" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
        .on("error", reject)
        .end();
    });
    assert.equal(status, 403);
  });
});
