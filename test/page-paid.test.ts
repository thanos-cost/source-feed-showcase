// Seam 2, the page interface, for paid features: the switchboard, key
// presence, this month's spending, and notes on Today's entries.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { startServer } from "../src/server/server.ts";
import type { ModelClient } from "../src/engine/model/model-client.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { approveProfile, brokenEmbedder, fixedClock, recordedFetcher, recordedModel, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const PROFILE = "# kb-llm-web\n\n## Approved summary\n\nA native Swift app that keeps a personal knowledge base as plain files.\n";
const KEY_VALUE = "test-value-that-must-never-appear-0123456789";
const clock = fixedClock("2026-11-29T08:00:00Z");

async function withPage(
  options: { paid?: Record<string, unknown>; secrets?: string; model?: ModelClient },
  fn: (base: string) => Promise<void>,
) {
  const { dataDir, secretsFile, projectDir } = tempSetup([{ url: SIMON }], undefined, { paid: options.paid, secrets: options.secrets });
  writeFileSync(join(projectDir, "source-feed-profile.md"), PROFILE);
  approveProfile(dataDir, projectDir);
  const fetcher = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" });
  await runDay({ dataDir, clock, fetcher, embedder: brokenEmbedder(), model: options.model });
  const server = await startServer({ dataDir, clock, port: 0, secretsFile });
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("by default the page shows notes switched off, a five dollar cap, no key, and nothing spent", async () => {
  await withPage({}, async (base) => {
    const body = await (await fetch(`${base}/api/paid`)).json();
    assert.deepEqual(body, {
      month: "2026-11",
      capUsd: 5,
      spent: { knownUsd: 0, unknownRequests: 0 },
      features: [
        { id: "notes", name: "Two-line notes", on: false, key: "ANTHROPIC_API_KEY", keyPresent: false },
        { id: "briefings", name: "Briefings", on: false, key: "ANTHROPIC_API_KEY", keyPresent: false },
        {
          id: "focusedSearch",
          name: "Focused search",
          on: false,
          key: "PARALLEL_API_KEY",
          keyPresent: false,
          moreKeys: [{ key: "ANTHROPIC_API_KEY", keyPresent: false }],
        },
        { id: "scoring", name: "Usefulness scoring", on: false, key: "TYPESAFE_API_KEY", keyPresent: false },
        { id: "profiles", name: "Profile writing", on: false, key: "ANTHROPIC_API_KEY", keyPresent: false },
      ],
      // 3,000 tokens in and 1,200 out at $0.10/$0.50 (Haiku) and $2/$10 (Sonnet) per million.
      briefingCostUsd: { write: 0.0009, rewrite: 0.018 },
    });
  });
});

test("the page shows that a key is present but never its value", async () => {
  await withPage({ secrets: `ANTHROPIC_API_KEY='${KEY_VALUE}'\nOTHER='x'\n` }, async (base) => {
    const res = await fetch(`${base}/api/paid`);
    const text = await res.text();
    assert.equal(JSON.parse(text).features[0].keyPresent, true);
    assert.ok(!text.includes(KEY_VALUE));
    assert.ok(!(await (await fetch(`${base}/api/today`)).text()).includes(KEY_VALUE));
  });
});

test("a key named with an empty value counts as absent", async () => {
  await withPage({ secrets: `ANTHROPIC_API_KEY=''\nTYPESAFE_API_KEY=""\nPARALLEL_API_KEY=\n` }, async (base) => {
    const body = await (await fetch(`${base}/api/paid`)).json();
    assert.deepEqual(body.features.map((f: { keyPresent: boolean }) => f.keyPresent), [false, false, false, false, false]);
  });
});

test("the page shows this month's spending, with unknown costs counted apart and never as zero", async () => {
  const model = recordedModel(["note-written", "note-hostile-item", new Error("Connection reset"), "note-truncated", "note-empty-item"]);
  await withPage({ paid: { notes: true, monthlyCapUsd: 2 }, model }, async (base) => {
    const body = await (await fetch(`${base}/api/paid`)).json();
    assert.equal(body.capUsd, 2);
    assert.equal(body.features[0].on, true);
    // Recorded usage: 419/117, 426/7, 419/16 and 349/7 input/output tokens at $0.10/$0.50 per million.
    assert.ok(Math.abs(body.spent.knownUsd - 0.0002348) < 1e-9, `spent ${body.spent.knownUsd}`);
    assert.equal(body.spent.unknownRequests, 1);
  });
});

test("Today's entries carry the note when one was written, and the source's summary otherwise", async () => {
  const model = recordedModel(["note-written", "note-hostile-item"]);
  await withPage({ paid: { notes: true }, model }, async (base) => {
    const body = await (await fetch(`${base}/api/today`)).json();
    const [first, second] = body.editions[0].entries;
    assert.match(first.note, /^datasette-mcp 0\.4 is a release note/);
    assert.equal(second.note, null);
    assert.equal(second.summary, "Release: datasette-charts-pie 0.1a0 I don't like pie charts or donut charts, so I left them out of datasette-charts - but then I needed to build a plugin to exercise the ability to add new chart types... and here we are! Here are live demos (in Datasette Lite) of Pie, Donut, Sunburst, Rose. Tags: datasette-charts, datasette, visualization",
    );
  });
});
