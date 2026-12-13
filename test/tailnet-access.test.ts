// Reaching the page from the owner's phone through Tailscale (#77). `tailscale serve`
// forwards https://<mac>.<tailnet>.ts.net to the loopback server and keeps that
// name in the Host header, so the server accepts the names listed in config.json
// as allowedHosts, and refuses every other name exactly as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { startServer } from "../src/server/server.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const TAILNET = "owner-mac.tail1234.ts.net";

async function withServer(allowedHosts: string[] | undefined, fn: (port: number) => Promise<void>) {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  if (allowedHosts) {
    const file = join(dataDir, "config.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), allowedHosts }));
  }
  const clock = fixedClock("2026-11-29T08:00:00Z");
  await runDay({ dataDir, clock, fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }), embedder: recordedEmbedder() });
  const server = await startServer({ dataDir, clock, port: 0 });
  try {
    await fn((server.address() as AddressInfo).port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/** fetch() will not set a Host header, so these requests go through node:http. */
function call(port: number, method: string, path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode!, text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

async function firstEntry(port: number): Promise<{ profileId: string; itemId: number }> {
  const today = JSON.parse((await call(port, "GET", "/api/today", { host: TAILNET })).text);
  return { profileId: today.editions[0].profile.id, itemId: today.editions[0].entries[0].itemId };
}

test("without allowedHosts the Tailscale name is refused, as before", async () => {
  await withServer(undefined, async (port) => {
    assert.equal((await call(port, "GET", "/", { host: TAILNET })).status, 403);
    assert.equal((await call(port, "GET", "/api/today", { host: `127.0.0.1:${port}` })).status, 200);
  });
});

test("a listed Tailscale name can read the page and the editions; other names are still refused", async () => {
  await withServer([TAILNET], async (port) => {
    assert.equal((await call(port, "GET", "/", { host: TAILNET })).status, 200);
    assert.equal((await call(port, "GET", "/api/today", { host: `${TAILNET}:443` })).status, 200);
    assert.equal((await call(port, "GET", "/api/today", { host: "other-mac.tail1234.ts.net" })).status, 403);
    assert.equal((await call(port, "GET", "/api/today", { host: "evil.example.com" })).status, 403);
  });
});

test("a name copied with Tailscale's trailing dot or in capitals still matches", async () => {
  await withServer([`${TAILNET.toUpperCase()}.`], async (port) => {
    assert.equal((await call(port, "GET", "/api/today", { host: TAILNET })).status, 200);
  });
});

test("the phone can react, save and unsave from the https Tailscale address", async () => {
  await withServer([TAILNET], async (port) => {
    const { profileId, itemId } = await firstEntry(port);
    const headers = { host: TAILNET, origin: `https://${TAILNET}`, "content-type": "application/json" };
    const reacted = await call(port, "POST", "/api/reaction", headers, JSON.stringify({ profileId, itemId, reaction: "up" }));
    assert.equal(reacted.status, 200, reacted.text);
    const saved = await call(port, "PUT", `/api/saved/${encodeURIComponent(profileId)}/${itemId}`, headers);
    assert.deepEqual(JSON.parse(saved.text), { saved: true });
    const unsaved = await call(port, "DELETE", `/api/saved/${encodeURIComponent(profileId)}/${itemId}`, headers);
    assert.deepEqual(JSON.parse(unsaved.text), { saved: false });
  });
});

test("writes from another origin are refused even when the Host is listed", async () => {
  await withServer([TAILNET], async (port) => {
    const { profileId, itemId } = await firstEntry(port);
    const body = JSON.stringify({ profileId, itemId, reaction: "up" });
    for (const origin of ["https://evil.example.com", "https://other-mac.tail1234.ts.net", `http://${TAILNET}`]) {
      const headers = { host: TAILNET, origin, "content-type": "application/json" };
      assert.equal((await call(port, "POST", "/api/reaction", headers, body)).status, 403, origin);
      assert.equal((await call(port, "PUT", `/api/saved/${encodeURIComponent(profileId)}/${itemId}`, headers)).status, 403, origin);
    }
  });
});
