// Seam 2: the page's interface. The browser sends thumbs up, thumbs down and
// undo for an entry; the test checks what the page then shows and what later
// learning reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { runDay } from "../src/engine/run.ts";
import { startServer } from "../src/server/server.ts";
import { readLearningReactions } from "../src/engine/reactions.ts";
import type { Clock } from "../src/engine/clock.ts";
import { fixedClock, recordedEmbedder, recordedFetcher, switchProject, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";

/** A clock the test can move forward, so each reaction gets its own timestamp. */
function steppingClock(iso: string): Clock & { set(iso: string): void } {
  let at = new Date(iso);
  return { now: () => new Date(at), set: (next) => (at = new Date(next)) };
}

async function withServer(
  fn: (ctx: { base: string; dataDir: string; clock: ReturnType<typeof steppingClock> }) => Promise<void>,
  opts: { twoProjects?: boolean } = {},
) {
  const { dataDir, projectsDir } = tempSetup([{ url: SIMON }]);
  if (opts.twoProjects) {
    const other = join(projectsDir, "source-feed");
    mkdirSync(join(other, ".git"), { recursive: true });
    writeFileSync(join(other, "source-feed-profile.md"), "# source-feed\n\nA personal daily feed.\n");
    switchProject(dataDir, "source-feed", true);
  }
  const clock = steppingClock("2026-11-29T08:00:00Z");
  await runDay({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }), embedder: recordedEmbedder() });
  const server = await startServer({ dataDir, clock, port: 0 });
  const { port } = server.address() as { port: number };
  try {
    await fn({ base: `http://127.0.0.1:${port}`, dataDir, clock });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function today(base: string) {
  const res = await fetch(`${base}/api/today`);
  assert.equal(res.status, 200);
  return res.json();
}

function react(base: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${base}/api/reaction`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("every entry starts neutral, and nothing is stored for learning", async () => {
  await withServer(async ({ base, dataDir }) => {
    const body = await today(base);
    for (const entry of body.editions[0].entries) assert.equal(entry.reaction, "neutral");
    assert.deepEqual(readLearningReactions(dataDir, "kb-llm-web"), []);
  });
});

test("thumbs up is stored per profile with a timestamp and shown on the entry", async () => {
  await withServer(async ({ base, dataDir, clock }) => {
    const entry = (await today(base)).editions[0].entries[0];
    clock.set("2026-11-29T09:15:00Z");
    const res = await react(base, { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "up" });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "up" });

    assert.equal((await today(base)).editions[0].entries[0].reaction, "up");
    assert.deepEqual(readLearningReactions(dataDir, "kb-llm-web"), [
      { itemId: entry.itemId, reaction: "up", at: "2026-11-29T09:15:00.000Z" },
    ]);
  });
});

test("thumbs down replaces thumbs up, and undo leaves nothing for learning to read", async () => {
  await withServer(async ({ base, dataDir, clock }) => {
    const entry = (await today(base)).editions[0].entries[1];
    await react(base, { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "up" });
    clock.set("2026-11-29T09:20:00Z");
    assert.equal((await react(base, { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "down" })).status, 200);
    assert.equal((await today(base)).editions[0].entries[1].reaction, "down");
    assert.deepEqual(readLearningReactions(dataDir, "kb-llm-web"), [
      { itemId: entry.itemId, reaction: "down", at: "2026-11-29T09:20:00.000Z" },
    ]);

    const undo = await react(base, { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "neutral" });
    assert.equal(undo.status, 200);
    assert.deepEqual(await undo.json(), { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "neutral" });
    assert.equal((await today(base)).editions[0].entries[1].reaction, "neutral");
    assert.deepEqual(readLearningReactions(dataDir, "kb-llm-web"), []);
  });
});

test("a reaction for one project has no effect on the same item in another project", async () => {
  await withServer(
    async ({ base, dataDir }) => {
      const body = await today(base);
      const [kb, sf] = ["kb-llm-web", "source-feed"].map((id) => body.editions.find((e: any) => e.profile.id === id));
      const shared = kb.entries[0];
      assert.equal(sf.entries.find((e: any) => e.itemId === shared.itemId)?.reaction, "neutral");

      await react(base, { profileId: "kb-llm-web", itemId: shared.itemId, reaction: "down" });

      const after = await today(base);
      const sfAfter = after.editions.find((e: any) => e.profile.id === "source-feed");
      assert.equal(sfAfter.entries.find((e: any) => e.itemId === shared.itemId).reaction, "neutral");
      assert.equal(readLearningReactions(dataDir, "kb-llm-web").length, 1);
      assert.deepEqual(readLearningReactions(dataDir, "source-feed"), []);
    },
    { twoProjects: true },
  );
});

test("a reaction is refused for an item that was never shown to that profile, or with a bad value", async () => {
  await withServer(async ({ base, dataDir }) => {
    const entry = (await today(base)).editions[0].entries[0];
    assert.equal((await react(base, { profileId: "kb-llm-web", itemId: 999999, reaction: "up" })).status, 404);
    assert.equal((await react(base, { profileId: "nobody", itemId: entry.itemId, reaction: "up" })).status, 404);
    assert.equal((await react(base, { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "love" })).status, 400);
    assert.deepEqual(readLearningReactions(dataDir, "kb-llm-web"), []);
  });
});

test("another website cannot send a reaction: a form post or a foreign origin is refused", async () => {
  await withServer(async ({ base, dataDir }) => {
    const entry = (await today(base)).editions[0].entries[0];
    const form = await fetch(`${base}/api/reaction`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ profileId: "kb-llm-web", itemId: entry.itemId, reaction: "up" }),
    });
    assert.equal(form.status, 415);
    const foreign = await react(base, { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "up" }, { origin: "https://evil.example.com" });
    assert.equal(foreign.status, 403);
    assert.deepEqual(readLearningReactions(dataDir, "kb-llm-web"), []);
  });
});

test("an entry carries when it was reacted to, so the page can file a dated stamp, and undo clears it", async () => {
  await withServer(async ({ base, clock }) => {
    const entry = (await today(base)).editions[0].entries[0];
    assert.equal(entry.reactedAt, null);
    clock.set("2026-11-29T09:15:00Z");
    assert.equal((await react(base, { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "up" })).status, 200);
    assert.equal((await today(base)).editions[0].entries[0].reactedAt, "2026-11-29T09:15:00.000Z");
    await react(base, { profileId: "kb-llm-web", itemId: entry.itemId, reaction: "neutral" });
    assert.equal((await today(base)).editions[0].entries[0].reactedAt, null);
  });
});
