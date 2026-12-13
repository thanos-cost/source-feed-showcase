// The Parallel search adapter, with an injected transport in place of the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createParallelClient } from "../src/engine/search/parallel-client.ts";

const KEY = "parallel-key-that-must-never-appear-in-errors";
const request = { objective: "x", search_queries: ["x"] } as never;

test("an error status or a reply that is not JSON throws a short error that never contains the key or long reply text", async () => {
  const long = "secret-looking provider text ".repeat(50);
  for (const [status, body, starts] of [
    [500, long, "Parallel search answered HTTP 500"],
    [200, "<html>gateway</html>", "Parallel search reply is not JSON"],
  ] as const) {
    const client = createParallelClient(KEY, (async () => new Response(body, { status })) as typeof fetch);
    await assert.rejects(client.search(request), (err: Error) => {
      assert.ok(err.message.startsWith(starts), err.message);
      assert.ok(err.message.length <= 120, `message is ${err.message.length} chars`);
      assert.ok(!err.message.includes(KEY));
      return true;
    });
  }
});
