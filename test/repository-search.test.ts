// New GitHub repositories matching each switched-on profile's approved search
// terms (user story 20). Seam 1, the run command. Each approved term is a
// followed source on GitHub's free repository search, collected like any other
// source into the shared pool. Responses are real recordings from 2026-11-29
// (test/fixtures/sources/github-new-repos-*.json), made without a token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { openDb } from "../src/engine/db.ts";
import { followedSources } from "../src/engine/sources.ts";
import { approveProfile, brokenEmbedder, fixedClock, recordedFetcher, switchProject, tempSetup } from "./support/world.ts";

// These tests are about collecting, not ranking: with no local model the editions are newest first.
const embedder = brokenEmbedder();
const clock = fixedClock("2026-11-29T08:00:00Z");
const PROJECT = [{ id: "kb-llm-web", profile: "kb-llm-web-approved.md" }];

const search = (term: string, since: string) => `https://api.github.com/search/repositories?q=${encodeURIComponent(`${term} created:>=${since}`)}`;
const LOCAL_MODELS = search("local language models", "2026-11-22");
const CITATION = search("citation accuracy", "2026-11-22");
const LOCAL_MODELS_FILE = "sources/github-new-repos-local-language-models.json";
const CITATION_FILE = "sources/github-new-repos-citation-accuracy.json";
const RECORDINGS = { [LOCAL_MODELS]: LOCAL_MODELS_FILE, [CITATION]: CITATION_FILE };

function setup() {
  const s = tempSetup([], PROJECT, { repositorySearch: true });
  approveProfile(s.dataDir, s.projectDir);
  return s;
}

function run(dataDir: string, routes: Record<string, string> = RECORDINGS, at = "2026-11-29T08:00:00Z") {
  const fetcher = recordedFetcher(routes);
  const waits: number[] = [];
  const done = runDay({ dataDir, clock: fixedClock(at), fetcher, embedder, wait: async (ms) => void waits.push(ms) });
  return done.then((report) => ({ report, fetcher, waits }));
}

test("new repositories matching each approved search term join the shared pool as repositories, a week back on the first run", async () => {
  const { dataDir } = setup();

  const { report, fetcher, waits } = await run(dataDir);

  assert.deepEqual(fetcher.calls, [LOCAL_MODELS, CITATION]);
  assert.deepEqual(report.failedSources, []);
  assert.equal(report.newItems, 45, "30 and 15 repositories in the two recorded responses");
  assert.deepEqual(waits, [6000], "GitHub's unauthenticated search limit keeps the two requests 6 s apart");
  const entries = readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29")!.entries;
  assert.ok(entries.length > 0);
  assert.ok(entries.every((e) => e.type === "repository"));
  const citationBench = entries.find((e) => e.url === "https://github.com/kabilme/RAG_High_Accuracy");
  assert.equal(citationBench?.title, "kabilme/RAG_High_Accuracy");
  assert.equal(citationBench?.source, "GitHub repositories: citation accuracy");
});

test("each search term is a followed source with health, shown by its term", async () => {
  const { dataDir } = setup();
  await run(dataDir);

  const db = openDb(dataDir);
  try {
    const sources = followedSources(db);
    assert.deepEqual(
      sources.map((s) => [s.url, s.name, s.failureCount, s.lastSuccessAt]),
      [
        ["https://api.github.com/search/repositories?q=local%20language%20models", "GitHub repositories: local language models", 0, "2026-11-29T08:00:00.000Z"],
        ["https://api.github.com/search/repositories?q=citation%20accuracy", "GitHub repositories: citation accuracy", 0, "2026-11-29T08:00:00.000Z"],
      ],
    );
  } finally {
    db.close();
  }
});

test("a later run asks only for repositories created since the last successful search", async () => {
  const { dataDir } = setup();
  await run(dataDir);
  // The same recordings stand in for the next day's answers.
  const next = {
    [search("local language models", "2026-11-29")]: LOCAL_MODELS_FILE,
    [search("citation accuracy", "2026-11-29")]: CITATION_FILE,
  };

  const { report, fetcher } = await run(dataDir, next, "2026-11-30T08:00:00Z");

  assert.deepEqual(fetcher.calls, Object.keys(next));
  assert.equal(report.newItems, 0, "repositories already in the pool are merged, not added");
});

test("a failed search waits out the retry delay, as any source does", async () => {
  const { dataDir } = setup();
  const first = await run(dataDir, { [LOCAL_MODELS]: LOCAL_MODELS_FILE });
  assert.deepEqual(
    first.report.failedSources.map((f) => f.url),
    ["https://api.github.com/search/repositories?q=citation%20accuracy"],
  );

  const again = await run(dataDir, RECORDINGS, "2026-11-29T08:30:00Z");

  assert.ok(!again.fetcher.calls.includes(CITATION), "retried only after an hour");
  assert.deepEqual(
    again.report.deferredSources.map((d) => d.url),
    ["https://api.github.com/search/repositories?q=citation%20accuracy"],
  );
});

test("only search terms approved in their current wording, of switched-on profiles, are ever searched", async () => {
  const unapproved = tempSetup([], PROJECT, { repositorySearch: true });
  const { fetcher } = await run(unapproved.dataDir);
  assert.deepEqual(fetcher.calls, [], "terms the owner has not approved never leave the Mac");

  const off = setup();
  await run(off.dataDir);
  switchProject(off.dataDir, "kb-llm-web", false);
  const later = await run(off.dataDir, {}, "2026-11-30T08:00:00Z");
  assert.deepEqual(later.fetcher.calls, [], "a switched-off profile's terms are not searched, though their sources stay followed");
});
