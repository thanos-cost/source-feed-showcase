// Seam 2, the page interface, for the second ranking stage: the scoring switch
// and its key on the paid switchboard, its spending, and the rating and the
// disagreement flag in each entry's "why shown".
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDay } from "../src/engine/run.ts";
import { startServer } from "../src/server/server.ts";
import { createJevScorer } from "../src/engine/score/jev-scorer.ts";
import type { TodayResponse } from "../web/api-types.ts";
import { approveProfile, embedderAsWhenJevWasRecorded, fixedClock, recordedFetcher, recordedJev, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const KEY_VALUE = "jev-test-value-that-must-never-appear-987";
const clock = fixedClock("2026-11-29T08:00:00Z");

async function withPage(options: { paid?: Record<string, unknown>; secrets?: string; replies?: string[] }, fn: (base: string) => Promise<void>) {
  const { dataDir, secretsFile, projectDir } = tempSetup([{ url: SIMON }], [{ id: "kb-llm-web", profile: "kb-llm-web-approved.md" }], options);
  const file = join(dataDir, "config.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), scoring: { dailyLimit: 10 } }));
  approveProfile(dataDir, projectDir);
  await runDay({
    dataDir,
    clock,
    fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }),
    embedder: embedderAsWhenJevWasRecorded(),
    ...(options.replies ? { scorer: createJevScorer(recordedJev(options.replies)) } : {}),
  });
  const server = await startServer({ dataDir, clock, port: 0, secretsFile });
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("the switchboard lists usefulness scoring, off by default, with its key's presence but never its value", async () => {
  await withPage({ secrets: `TYPESAFE_API_KEY='${KEY_VALUE}'\n` }, async (base) => {
    const text = await (await fetch(`${base}/api/paid`)).text();
    const scoring = JSON.parse(text).features.find((f: { id: string }) => f.id === "scoring");
    assert.deepEqual(scoring, { id: "scoring", name: "Usefulness scoring", on: false, key: "TYPESAFE_API_KEY", keyPresent: true });
    assert.ok(!text.includes(KEY_VALUE));
  });
});

test("scoring requests count towards this month's spending at Jev's reported cost", async () => {
  await withPage({ paid: { scoring: true }, replies: ["jev-simon-top10"] }, async (base) => {
    const body = await (await fetch(`${base}/api/paid`)).json();
    assert.equal(body.features.find((f: { id: string }) => f.id === "scoring").on, true);
    assert.equal(body.spent.unknownRequests, 0);
    assert.equal(body.spent.knownUsd.toFixed(9), "0.000140322", "3341 input tokens at $0.042 per million; output is free");
  });
});

test("why shown carries the scorer's rating, the weighting and the disagreement flag", async () => {
  await withPage({ paid: { scoring: true }, replies: ["jev-simon-top10"] }, async (base) => {
    const body = (await (await fetch(`${base}/api/today`)).json()) as TodayResponse;
    const [first, second] = body.editions[0]!.entries;
    assert.equal(first!.title, "External sandboxes for coding agents");
    assert.deepEqual(first!.why.usefulness, { score: 0.67, model: "jev-1.14.0", weight: 0.7, local: 0.5829, average: 0.188, disagree: true });
    assert.equal(second!.title, "Three LLM inflection points in twelve months");
    assert.equal(second!.why.usefulness?.disagree, false);
  });
});
