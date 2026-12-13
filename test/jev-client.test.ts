// The Jev network adapter, with an injected transport in place of the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createJevClient, JEV_URL } from "../src/engine/score/jev-client.ts";
import { buildJevRequest } from "../src/engine/score/jev-scorer.ts";
import { FIXTURES } from "./support/world.ts";

const KEY = "jev-key-that-must-never-appear-in-errors";
const recorded = JSON.parse(readFileSync(join(FIXTURES, "scorer", "jev-simon-top10.json"), "utf8"));
const request = buildJevRequest({ summary: "A project." }, [{ title: "An item", type: "article", source: "example.org", summary: "" }]);

test("the client posts the request as JSON to System One with the key as a bearer token and returns the reply", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const client = createJevClient(KEY, async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(recorded.reply), { status: 200 });
  });

  const reply = await client.send(request);

  assert.deepEqual(reply, recorded.reply);
  assert.equal(seen[0]!.url, JEV_URL);
  assert.equal(seen[0]!.init.method, "POST");
  assert.equal(seen[0]!.init.redirect, "error");
  assert.deepEqual(seen[0]!.init.headers, { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" });
  assert.deepEqual(JSON.parse(String(seen[0]!.init.body)), request);
});

test("an error status or a reply that is not JSON throws, and the error never contains the key", async () => {
  for (const [status, body, message] of [
    [401, '{"detail":"bad key"}', "Jev answered HTTP 401"],
    [200, "<html>gateway</html>", "Jev reply is not JSON"],
  ] as const) {
    const client = createJevClient(KEY, async () => new Response(body, { status }));
    await assert.rejects(client.send(request), (err: Error) => {
      assert.equal(err.message, message);
      assert.ok(!err.message.includes(KEY));
      return true;
    });
  }
});
