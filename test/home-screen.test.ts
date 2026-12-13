// Adding Source Feed to the iPhone home screen (#79): the page links a web app
// manifest and an Apple touch icon, and the server serves them with the right types.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { startServer } from "../src/server/server.ts";
import { fixedClock, tempSetup } from "./support/world.ts";

async function withServer(fn: (base: string) => Promise<void>) {
  const { dataDir } = tempSetup([]);
  const server = await startServer({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), port: 0 });
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(bytes: Buffer): [number, number] {
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "not a PNG");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

test("the page links the manifest and the touch icon and opens full screen on the iPhone", async () => {
  await withServer(async (base) => {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /<link rel="manifest" href="\/manifest.webmanifest">/);
    assert.match(html, /<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon.png">/);
    assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
    assert.match(html, /<meta name="apple-mobile-web-app-title" content="Source Feed">/);
    assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">/);
    assert.match(html, /viewport-fit=cover/);
  });
});

test("the manifest names the app, starts at Today and opens standalone", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/manifest+json; charset=utf-8");
    const manifest = await res.json();
    assert.equal(manifest.name, "Source Feed");
    assert.equal(manifest.short_name, "Source Feed");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.background_color, "#EEE5D3");
    assert.equal(manifest.theme_color, "#EEE5D3");
    assert.deepEqual(
      manifest.icons.map((i: { src: string; sizes: string }) => [i.src, i.sizes]),
      [["/icons/icon-192.png", "192x192"], ["/icons/icon-512.png", "512x512"]],
    );
  });
});

test("each icon is served as a PNG of its stated size", async () => {
  await withServer(async (base) => {
    for (const [path, size] of [["/icons/apple-touch-icon.png", 180], ["/icons/icon-192.png", 192], ["/icons/icon-512.png", 512]] as const) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, path);
      assert.equal(res.headers.get("content-type"), "image/png", path);
      assert.deepEqual(pngSize(Buffer.from(await res.arrayBuffer())), [size, size], path);
    }
    assert.equal((await fetch(`${base}/icons/nothing.png`)).status, 404);
  });
});
