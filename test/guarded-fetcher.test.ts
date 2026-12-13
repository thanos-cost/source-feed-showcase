// The engine's network adapter. DNS and the HTTP transport are injected, so
// these tests check the guards without any network access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGuardedFetcher } from "../src/engine/net/guarded-fetcher.ts";

type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;

function world(dns: Record<string, string>, respond: (url: string) => Response) {
  const requested: string[] = [];
  const lookup: Lookup = async (host) => {
    const address = dns[host];
    if (!address) throw new Error(`ENOTFOUND ${host}`);
    return [{ address, family: address.includes(":") ? 6 : 4 }];
  };
  const transport = async (url: string) => {
    requested.push(url);
    return respond(url);
  };
  return { requested, lookup, transport };
}

test("fetches a feed from a public address", async () => {
  const w = world({ "feeds.example.com": "93.184.216.34" }, () => new Response("<rss/>"));
  const fetcher = createGuardedFetcher({ lookup: w.lookup, transport: w.transport });
  assert.equal(await fetcher.fetchText("https://feeds.example.com/rss"), "<rss/>");
});

test("refuses private, loopback and link-local addresses before sending any request", async () => {
  const w = world({ "intranet.example.com": "10.0.0.5", "sneaky.example.com": "::ffff:192.168.1.1" }, () => new Response("secret"));
  const fetcher = createGuardedFetcher({ lookup: w.lookup, transport: w.transport });
  for (const url of [
    "http://127.0.0.1/feed",
    "http://localhost/feed",
    "http://192.168.1.10/feed",
    "http://172.20.0.1/feed",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/feed",
    "http://[fd00::1]/feed",
    "https://intranet.example.com/feed",
    "https://sneaky.example.com/feed",
    "file:///etc/passwd",
  ]) {
    await assert.rejects(fetcher.fetchText(url), /refused/i, url);
  }
  assert.deepEqual(w.requested, []);
});

test("refuses a redirect to a private address", async () => {
  const w = world({ "feeds.example.com": "93.184.216.34" }, () =>
    new Response(null, { status: 302, headers: { location: "http://10.1.2.3/admin" } }),
  );
  const fetcher = createGuardedFetcher({ lookup: w.lookup, transport: w.transport });
  await assert.rejects(fetcher.fetchText("https://feeds.example.com/rss"), /refused/i);
  assert.deepEqual(w.requested, ["https://feeds.example.com/rss"]);
});

test("refuses oversized responses, whether or not they declare their size", async () => {
  const big = "x".repeat(2048);
  const declared = world({ "a.example.com": "93.184.216.34" }, () => new Response(big, { headers: { "content-length": "2048" } }));
  const undeclared = world({ "a.example.com": "93.184.216.34" }, () =>
    new Response(new Blob([big]).stream()),
  );
  for (const w of [declared, undeclared]) {
    const fetcher = createGuardedFetcher({ lookup: w.lookup, transport: w.transport, maxBytes: 1024 });
    await assert.rejects(fetcher.fetchText("https://a.example.com/feed"), /too large/i);
  }
});

test("refuses an error status", async () => {
  const w = world({ "a.example.com": "93.184.216.34" }, () => new Response("gone", { status: 404 }));
  const fetcher = createGuardedFetcher({ lookup: w.lookup, transport: w.transport });
  await assert.rejects(fetcher.fetchText("https://a.example.com/feed"), /404/);
});
