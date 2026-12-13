// Seam 2, the page interface, for Send to tasks. The page asks its own server,
// which posts the item to Desk's Add from Source Feed API. Desk is a fake server
// on a free loopback port, so no test reaches the real Desk or the network.
// Model replies and pages are the recordings the notes and briefing tests use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDay } from "../src/engine/run.ts";
import { readConfig } from "../src/engine/config.ts";
import { startServer } from "../src/server/server.ts";
import { approveProfile, brokenEmbedder, fixedClock, recordedFetcher, recordedModel, tempSetup } from "./support/world.ts";
import { BRIEFING_PAGES, DATASETTE_MCP } from "./support/briefing-pages.ts";
import { sendLabel } from "../web/send-to-tasks.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const clock = fixedClock("2026-11-29T08:00:00Z");
const APPROVED = "A native Swift app that keeps a personal knowledge base as plain files and writes wiki pages with language models.";
const PROFILE = `# kb-llm-web\n\n## Private description\n\nNotes about the client deal.\n\n## Approved summary\n\n${APPROVED}\n`;

type Posted = { method: string; url: string; body: Record<string, unknown> };
type DeskReply = { status: number; body: unknown };

/** A fake Desk: records each request and answers with the next reply (the last one repeats). */
async function fakeDesk(replies: DeskReply[]) {
  const posted: Posted[] = [];
  let next = 0;
  const server: Server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    posted.push({ method: req.method ?? "", url: req.url ?? "", body: JSON.parse(raw) });
    const reply = replies[Math.min(next++, replies.length - 1)]!;
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    posted,
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const created = { status: 201, body: { task: { id: 1 }, created: true } };
const existing = { status: 200, body: { task: { id: 1 }, created: false } };

type Page = {
  base: string;
  dataDir: string;
  projectDir: string;
  entries: () => Promise<{ itemId: number; url: string; title: string; note: string | null; summary: string | null }[]>;
  send: (itemId: number, headers?: Record<string, string>) => Promise<Response>;
};

/** Today's edition for kb-llm-web: the first item has a written note, the rest have only the source's summary. */
async function withPage(deskUrl: string | undefined, fn: (page: Page) => Promise<void>) {
  const { dataDir, projectDir, secretsFile } = tempSetup([{ url: SIMON }], undefined, { paid: { notes: true, briefings: true } });
  writeFileSync(join(projectDir, "source-feed-profile.md"), PROFILE);
  approveProfile(dataDir, projectDir);
  const fetcher = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml", ...BRIEFING_PAGES });
  const notes = recordedModel(["note-written", "note-hostile-item", "note-truncated", "note-classifier-refusal-derived", new Error("Connection reset")]);
  await runDay({ dataDir, clock, fetcher, embedder: brokenEmbedder(), model: notes });
  if (deskUrl !== undefined) {
    const file = join(dataDir, "config.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), deskUrl }));
  }
  const server = await startServer({ dataDir, clock, port: 0, secretsFile, fetcher, model: recordedModel(["briefing-datasette-mcp"]) });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await fn({
      base,
      dataDir,
      projectDir,
      entries: async () => (await (await fetch(`${base}/api/today`)).json()).editions[0].entries,
      send: (itemId, headers = {}) =>
        fetch(`${base}/api/send-to-tasks`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ profileId: "kb-llm-web", itemId }),
        }),
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("Desk's address is a setting, and defaults to the usual local Desk", () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  assert.equal(readConfig(dataDir).deskUrl, "http://127.0.0.1:7780");
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ deskUrl: "http://127.0.0.1:9999/" }));
  assert.equal(readConfig(dataDir).deskUrl, "http://127.0.0.1:9999");
});

test("sending an item posts its headline, link and note to Desk, and reports it as sent", async () => {
  const desk = await fakeDesk([created]);
  try {
    await withPage(desk.address, async ({ entries, send, projectDir }) => {
      const first = (await entries())[0]!;
      assert.ok(first.note && first.summary);
      const res = await send(first.itemId);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { result: "sent" });
      assert.equal(desk.posted.length, 1);
      assert.equal(desk.posted[0]!.method, "POST");
      assert.equal(desk.posted[0]!.url, "/api/source-feed/tasks");
      assert.deepEqual(desk.posted[0]!.body, { headline: first.title, link: first.url, note: first.note, summary: first.summary, project: { name: "kb-llm-web", folder: projectDir } });
    });
  } finally {
    await desk.close();
  }
});

test("an item with no note and no briefing sends only its headline, link and summary", async () => {
  const desk = await fakeDesk([created]);
  try {
    await withPage(desk.address, async ({ entries, send, projectDir }) => {
      const item = (await entries()).find((e) => e.url === DATASETTE_MCP.url)!;
      assert.equal(item.note, null);
      await send(item.itemId);
      assert.deepEqual(desk.posted[0]!.body, { headline: item.title, link: item.url, summary: item.summary, project: { name: "kb-llm-web", folder: projectDir } });
    });
  } finally {
    await desk.close();
  }
});

test("a briefing the owner asked for is sent as text with each of its five parts labelled", async () => {
  const desk = await fakeDesk([created]);
  try {
    await withPage(desk.address, async ({ base, entries, send }) => {
      const item = (await entries()).find((e) => e.url === DATASETTE_MCP.url)!;
      const asked = await fetch(`${base}/api/briefing`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ profileId: "kb-llm-web", itemId: item.itemId }),
      });
      const { briefing } = await asked.json();
      await send(item.itemId);
      const sent = desk.posted[0]!.body.briefing as string;
      const s = briefing.sections;
      assert.equal(sent, `Solves:\n${s.solves}\n\nTry:\n${s.try}\n\nCommunity:\n${s.community}\n\nEvidence:\n${s.evidence}\n\nRisks:\n${s.risks}`);
    });
  } finally {
    await desk.close();
  }
});

test("an item Desk already has is reported as already on Desk", async () => {
  const desk = await fakeDesk([existing]);
  try {
    await withPage(desk.address, async ({ entries, send }) => {
      const res = await send((await entries())[0]!.itemId);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { result: "already" });
    });
  } finally {
    await desk.close();
  }
});

test("when Desk does not answer, the item is reported as not sent because Desk is down", async () => {
  const desk = await fakeDesk([created]);
  const address = desk.address;
  await desk.close(); // nothing listens on this free port now
  await withPage(address, async ({ entries, send }) => {
    const res = await send((await entries())[0]!.itemId);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { result: "down" });
  });
});

test("when Desk refuses the item, its reason comes back in words", async () => {
  const desk = await fakeDesk([{ status: 400, body: { error: "The link must be a web address." } }]);
  try {
    await withPage(desk.address, async ({ entries, send }) => {
      const res = await send((await entries())[0]!.itemId);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { result: "refused", error: "The link must be a web address." });
    });
  } finally {
    await desk.close();
  }
});

test("an item that was not shown to the project is not sent, and a request from another site is refused", async () => {
  const desk = await fakeDesk([created]);
  try {
    await withPage(desk.address, async ({ entries, send }) => {
      assert.equal((await send(999999)).status, 404);
      assert.equal((await send((await entries())[0]!.itemId, { origin: "https://evil.example" })).status, 403);
      assert.equal(desk.posted.length, 0);
    });
  } finally {
    await desk.close();
  }
});

test("the button's label follows Desk's reply", () => {
  assert.deepEqual(sendLabel({ result: "sent" }), { text: "Sent to Desk", detail: null });
  assert.deepEqual(sendLabel({ result: "already" }), { text: "Already on Desk", detail: null });
  assert.deepEqual(sendLabel({ result: "down" }), { text: "Desk is down", detail: "Desk did not answer. Start Desk and try again." });
  assert.deepEqual(sendLabel({ result: "refused", error: "Bad link." }), { text: "Not sent", detail: "Desk refused it: Bad link." });
  assert.deepEqual(sendLabel(null), { text: "Send to Desk", detail: null });
});

test("an item saved earlier is sent from Saved with the same texts as from Today, and sending it twice makes no copy", async () => {
  const desk = await fakeDesk([created, existing]);
  try {
    await withPage(desk.address, async ({ base, entries, send }) => {
      const first = (await entries())[0]!;
      await send(first.itemId); // the send from Today
      await fetch(`${base}/api/saved/kb-llm-web/${first.itemId}`, { method: "PUT" });
      const saved = (await (await fetch(`${base}/api/saved`)).json()).entries[0] as { profile: { id: string }; itemId: number };
      const post = (itemId: number) =>
        fetch(`${base}/api/send-to-tasks`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ profileId: saved.profile.id, itemId }),
        });
      const again = await post(saved.itemId); // the send from Saved
      assert.deepEqual(await again.json(), { result: "already" });
      assert.equal(desk.posted.length, 2);
      assert.deepEqual(desk.posted[1]!.body, desk.posted[0]!.body);
    });
  } finally {
    await desk.close();
  }
});
