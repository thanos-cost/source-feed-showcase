// Test doubles for the outside world: a fixed clock, a fetcher that serves
// recorded responses from disk, an embedder that serves recorded vectors, and a
// temporary data folder with a projects folder holding one or more projects.
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clock } from "../../src/engine/clock.ts";
import type { Fetcher } from "../../src/engine/net/fetcher.ts";
import type { Embedder } from "../../src/engine/embed/embedder.ts";
import type { CommandRunner } from "../../src/engine/projects/command-runner.ts";
import { openDb } from "../../src/engine/db.ts";
import { setFeedSwitch, setFocusedSearch } from "../../src/engine/projects/switches.ts";
import { approve, storeProfile } from "../../src/engine/projects/profile-upkeep.ts";
import { parseProfile } from "../../src/engine/profile.ts";
import type { SearchClient, SearchRequest } from "../../src/engine/search/search-client.ts";
import type { ModelClient, ModelRequest } from "../../src/engine/model/model-client.ts";
import type { JevClient, JevRequest } from "../../src/engine/score/jev-scorer.ts";

export const FIXTURES = new URL("../fixtures/", import.meta.url).pathname;

export function fixedClock(iso: string): Clock {
  const at = new Date(iso);
  return { now: () => new Date(at) };
}

/** Serves recorded fixture files by URL. Any other URL fails, so a test can never reach the network. */
export function recordedFetcher(routes: Record<string, string>): Fetcher & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async fetchText(url: string) {
      calls.push(url);
      const file = routes[url];
      if (!file) throw new Error(`No recording for ${url}`);
      return readFileSync(join(FIXTURES, file), "utf8");
    },
  };
}

/** The file of real vectors written by scripts/record-embeddings.ts. */
export const RECORDED_EMBEDDINGS = "embeddings/bge-small-en-v1.5.json";

/**
 * Serves vectors recorded from the real local model, keyed by the exact text.
 * Unrecorded text throws, like an unrecorded URL in recordedFetcher, so a change
 * to what the engine embeds shows up as a failing test, never as made-up vectors.
 */
export function recordedEmbedder(file = RECORDED_EMBEDDINGS): Embedder & { calls: string[] } {
  const recording = JSON.parse(readFileSync(join(FIXTURES, file), "utf8")) as { model: string; vectors: Record<string, number[]> };
  const calls: string[] = [];
  return {
    calls,
    model: recording.model,
    async embed(texts: string[]) {
      return texts.map((text) => {
        calls.push(text);
        const vector = recording.vectors[text];
        if (!vector) throw new Error(`No recorded embedding for: ${text.slice(0, 80)}`);
        return Float32Array.from(vector);
      });
    },
  };
}

/**
 * recordedEmbedder for the tests that replay real Jev ratings. Jev answers by
 * position in the local order, and those replies were recorded on 2026-11-29,
 * when a profile's ranking text still ended with its "Private description"
 * section. That section is no longer ranked on, which shifts the local order,
 * and recording Jev again needs paid requests. So a profile's ranking text is
 * served the vector recorded for the same text with the description after it,
 * and the local order stays the one the ratings were given for. Once
 * scripts/record-jev-replies.ts has been run again, use recordedEmbedder().
 */
export function embedderAsWhenJevWasRecorded(): Embedder {
  const recording = JSON.parse(readFileSync(join(FIXTURES, RECORDED_EMBEDDINGS), "utf8")) as { vectors: Record<string, number[]> };
  const keys = Object.keys(recording.vectors);
  const recorded = recordedEmbedder();
  const earlier = (text: string) => (text.startsWith("# ") ? keys.find((k) => k.startsWith(`${text}\n\n## Private description\n\n`)) : undefined);
  return { model: recorded.model, embed: (texts) => recorded.embed(texts.map((t) => earlier(t) ?? t)) };
}

/** An embedder whose model cannot be loaded, as when it was never installed. */
export function brokenEmbedder(): Embedder {
  return {
    model: "Xenova/bge-small-en-v1.5",
    async embed() {
      throw new Error("Local model Xenova/bge-small-en-v1.5 is not installed");
    },
  };
}

/** Serves recorded command output (git, gh) from fixture files. Any other command fails, as a missing tool would. */
export function recordedCommands(routes: Record<string, string>): CommandRunner & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async run(command, args, cwd) {
      const line = [command, ...args].join(" ");
      calls.push(`${cwd}: ${line}`);
      const file = routes[line];
      if (!file) throw new Error(`No recording for ${line}`);
      return readFileSync(join(FIXTURES, file), "utf8");
    },
  };
}

export type TestSetup = { dataDir: string; projectsDir: string; projectDir: string; secretsFile: string };

/** A project for tempSetup: its folder name (and id) and the profile fixture in test/fixtures/profiles/. */
export type TestProject = { id: string; profile: string };

/**
 * A temporary data folder and a separate projects folder. Each project gets a
 * profile file copied from the fixtures and is switched on. The default is one
 * project, kb-llm-web. Pass undefined feeds to leave `feeds` out of
 * config.json, which means "use the starter set". `paid` goes into config.json;
 * `secrets` is written to secretsFile (otherwise that file does not exist).
 */
export function tempSetup(
  feeds?: { url: string; name?: string }[],
  projects: TestProject[] = [{ id: "kb-llm-web", profile: "kb-llm-web-short.md" }],
  options: { paid?: Record<string, unknown>; secrets?: string; repositorySearch?: boolean } = {},
): TestSetup {
  const root = mkdtempSync(join(tmpdir(), "source-feed-test-"));
  const dataDir = join(root, "data");
  const projectsDir = join(root, "projects");
  mkdirSync(dataDir, { recursive: true });
  const dirs = projects.map((p) => {
    const dir = join(projectsDir, p.id);
    mkdirSync(join(dir, ".git"), { recursive: true });
    writeFileSync(join(dir, "source-feed-profile.md"), readFileSync(join(FIXTURES, "profiles", p.profile), "utf8"));
    return dir;
  });
  const secretsFile = join(root, "private", "secrets.env");
  if (options.secrets !== undefined) {
    mkdirSync(join(root, "private"));
    writeFileSync(secretsFile, options.secrets);
  }
  writeFileSync(
    join(dataDir, "config.json"),
    // Repository search is off unless a test asks for it: it would search GitHub for every approved profile's terms.
    JSON.stringify({
      timeZone: "Europe/London",
      projectsFolder: projectsDir,
      feeds,
      repositorySearch: options.repositorySearch === true,
      ...(options.paid ? { paid: options.paid } : {}),
    }),
  );
  for (const p of projects) switchProject(dataDir, p.id, true);
  return { dataDir, projectsDir, projectDir: dirs[0]!, secretsFile };
}

/** Copy a recorded project folder from test/fixtures/projects into the projects folder. */
export function addFixtureProject(projectsDir: string, name: string): string {
  const dir = join(projectsDir, name);
  cpSync(join(FIXTURES, "projects", name), dir, { recursive: true });
  // A project is a git repository (discover.ts).
  mkdirSync(join(dir, ".git"));
  return dir;
}

/** Switch a project's feed on or off, as the page does. */
export function switchProject(dataDir: string, id: string, on: boolean): void {
  const db = openDb(dataDir);
  try {
    setFeedSwitch(db, id, on, new Date("2026-11-28T12:00:00Z"));
  } finally {
    db.close();
  }
}

/**
 * Replays recorded real model replies from test/fixtures/model, one per
 * request, in order. A step may instead be an Error, which the client throws
 * (a provider or network failure). Running out of recordings throws.
 */
export function recordedModel(steps: (string | Error)[]): ModelClient & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  let next = 0;
  return {
    requests,
    async send(request: ModelRequest) {
      requests.push(request);
      const step = steps[next++];
      if (step === undefined) throw new Error("No recorded model reply left");
      if (step instanceof Error) throw step;
      return JSON.parse(readFileSync(join(FIXTURES, "model", `${step}.json`), "utf8")).reply;
    },
  };
}

/**
 * Replays recorded real Jev replies from test/fixtures/scorer, one per request,
 * in order, like recordedModel. A step may be an Error, which the client throws.
 */
export function recordedJev(steps: (string | Error)[]): JevClient & { requests: JevRequest[] } {
  const requests: JevRequest[] = [];
  let next = 0;
  return {
    requests,
    async send(request: JevRequest) {
      requests.push(request);
      const step = steps[next++];
      if (step === undefined) throw new Error("No recorded Jev reply left");
      if (step instanceof Error) throw step;
      return JSON.parse(readFileSync(join(FIXTURES, "scorer", `${step}.json`), "utf8")).reply;
    },
  };
}

/** Approve a project's summary and search terms as they stand in its profile file, as the owner does on the Profiles page. */
export function approveProfile(dataDir: string, projectDir: string, id = "kb-llm-web"): void {
  const db = openDb(dataDir);
  try {
    const text = readFileSync(join(projectDir, "source-feed-profile.md"), "utf8");
    const at = new Date("2026-11-28T12:00:00Z");
    storeProfile(db, { id, name: id, path: projectDir }, text, at);
    for (const part of ["summary", "searchTerms"] as const) approve(db, id, parseProfile(text), part, at);
  } finally {
    db.close();
  }
}

/** An entry without its database id, which depends on insertion order, so tests can compare the rest exactly. */
export function withoutItemId<T extends { itemId: number }>(entry: T | undefined): Omit<T, "itemId"> | undefined {
  if (!entry) return undefined;
  const { itemId, ...rest } = entry;
  if (!Number.isInteger(itemId)) throw new Error("entry has no integer itemId");
  return rest;
}

/**
 * Replays recorded real search responses from test/fixtures/search, one per
 * request, in order. A step may instead be an Error, which the client throws.
 * Running out of recordings throws.
 */
export function recordedSearch(steps: (string | Error)[]): SearchClient & { requests: SearchRequest[] } {
  const requests: SearchRequest[] = [];
  let next = 0;
  return {
    requests,
    async search(request: SearchRequest) {
      requests.push(request);
      const step = steps[next++];
      if (step === undefined) throw new Error("No recorded search response left");
      if (step instanceof Error) throw step;
      return JSON.parse(readFileSync(join(FIXTURES, "search", `${step}.json`), "utf8")).reply;
    },
  };
}

/**
 * Serves the real free-search recordings (test/fixtures/free-search/index.json,
 * made by scripts/record-free-searches.ts) by URL, then falls back to `routes`.
 * A later day's broad query asks for results newer than its last run, so its
 * URL carries that day's date bound; `anyDate` serves it the recording made
 * with the recorded bound, so a test can run many days on one recording.
 */
export function freeSearchFetcher(routes: Record<string, string> = {}, options: { anyDate?: boolean } = {}): Fetcher & { calls: string[] } {
  const index = JSON.parse(readFileSync(join(FIXTURES, "free-search/index.json"), "utf8")) as { since: string; urls: Record<string, string> };
  const since = new Date(index.since);
  const recordedBound = (url: string) =>
    url
      .replace(/submittedDate%3A%5B\d{12}/, `submittedDate%3A%5B${since.toISOString().slice(0, 16).replace(/[-T:]/g, "")}`)
      .replace(/created%3A%3E%3D\d{4}-\d{2}-\d{2}/, `created%3A%3E%3D${since.toISOString().slice(0, 10)}`)
      .replace(/created_at_i%3E\d+/, `created_at_i%3E${Math.floor(since.getTime() / 1000)}`);
  const calls: string[] = [];
  return {
    calls,
    async fetchText(url: string) {
      calls.push(url);
      const file = routes[url] ?? index.urls[url] ?? (options.anyDate ? index.urls[recordedBound(url)] : undefined);
      if (!file) throw new Error(`No recording for ${url}`);
      return readFileSync(join(FIXTURES, file), "utf8");
    },
  };
}

/** Switch a profile's focused search on or off, as the Profiles page does. */
export function switchFocusedSearch(dataDir: string, id: string, on: boolean): void {
  const db = openDb(dataDir);
  try {
    setFocusedSearch(db, id, on, new Date("2026-11-28T12:00:00Z"));
  } finally {
    db.close();
  }
}

/** Set one profile's settings in config.json, as the owner would by editing it. */
export function setProfileSettings(dataDir: string, id: string, settings: Record<string, unknown>): void {
  const file = join(dataDir, "config.json");
  const config = JSON.parse(readFileSync(file, "utf8")) as { profiles?: Record<string, unknown> };
  config.profiles = { ...config.profiles, [id]: settings };
  writeFileSync(file, JSON.stringify(config, null, 2));
}
