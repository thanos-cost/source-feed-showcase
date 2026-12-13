// A brand-new data folder has no config.json yet. The page must still answer
// with an honest empty Today, not an internal error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { startServer } from "../src/server/server.ts";
import { readConfig } from "../src/engine/config.ts";
import { fixedClock } from "./support/world.ts";

test("a data folder without config.json uses the defaults", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "sf-first-run-"));
  const config = readConfig(dataDir);
  assert.equal(config.paid.notes, false);
  assert.equal(config.paid.scoring, false);
  assert.equal(config.projectsFolder, undefined);
});

test("the page answers Today on a brand-new data folder", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "sf-first-run-"));
  const server = await startServer({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), port: 0 });
  const { port } = server.address() as AddressInfo;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/today`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.editions, []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
