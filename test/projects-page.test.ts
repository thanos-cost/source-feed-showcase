// The projects folder at the page-interface seam: the page lists the projects
// found, switches one on, and shows editions together or one project at a time.
// The profile of a newly switched-on project is written by a model; its reply
// here is a recorded Claude Haiku 5.5 fixture (profile-written).
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { runDay } from "../src/engine/run.ts";
import { PROFILE_FILE } from "../src/engine/profile.ts";
import { startServer } from "../src/server/server.ts";
import {
  addFixtureProject,
  approveProfile,
  brokenEmbedder,
  FIXTURES,
  fixedClock,
  recordedCommands,
  recordedEmbedder,
  recordedFetcher,
  recordedModel,
  tempSetup,
} from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const clock = fixedClock("2026-11-29T08:00:00Z");
const GIT_LOG = "git --no-optional-locks log --no-merges --format=%s -n 15";
const GH_ISSUES = "gh issue list --state open --limit 15 --json title";
/** A run in which the model writes source-feed's profile if it is asked to. */
const run = (dataDir: string) =>
  runDay({
    dataDir,
    clock,
    fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }),
    embedder: recordedEmbedder(),
    commands: recordedCommands({ [GIT_LOG]: "commands/source-feed-git-log.txt", [GH_ISSUES]: "commands/source-feed-gh-issues.json" }),
    model: recordedModel(["profile-written"]),
  });

/** Profile writing is switched on unless a test passes its own paid settings. */
async function withServer(fn: (base: string, ctx: { dataDir: string; projectsDir: string; port: number }) => Promise<void>, paid: Record<string, unknown> = { profiles: true }) {
  const { dataDir, projectsDir } = tempSetup([{ url: SIMON }], undefined, { paid });
  addFixtureProject(projectsDir, "source-feed");
  const server = await startServer({ dataDir, clock, port: 0 });
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`, { dataDir, projectsDir, port });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const switchOn = (base: string, id: string, on: boolean) =>
  fetch(`${base}/api/projects/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ on }),
  });

test("the page lists the projects found in the folder with their switch and profile state", async () => {
  await withServer(async (base) => {
    const body = await (await fetch(`${base}/api/projects`)).json();
    assert.deepEqual(body.projects, [
      { id: "kb-llm-web", name: "kb-llm-web", on: true, hasProfile: true, profileEmpty: false, profileWriting: true, profileWriteStopped: false, focusedSearch: false, editionSize: 5 },
      { id: "source-feed", name: "source-feed", on: false, hasProfile: false, profileEmpty: false, profileWriting: true, profileWriteStopped: false, focusedSearch: false, editionSize: 5 },
    ]);
  });
});

test("switching a project on from the page gives it a profile and an edition on the next run", async () => {
  await withServer(async (base, { dataDir }) => {
    const res = await switchOn(base, "source-feed", true);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      id: "source-feed",
      name: "source-feed",
      on: true,
      hasProfile: false,
      profileEmpty: false,
      profileWriting: true,
      profileWriteStopped: false,
      focusedSearch: false,
      editionSize: 5,
    });

    await run(dataDir);

    const projects = (await (await fetch(`${base}/api/projects`)).json()).projects;
    assert.deepEqual(projects[1], {
      id: "source-feed",
      name: "source-feed",
      on: true,
      hasProfile: true,
      profileEmpty: false,
      profileWriting: true,
      profileWriteStopped: false,
      focusedSearch: false,
      editionSize: 5,
    });
    const today = await (await fetch(`${base}/api/today`)).json();
    assert.deepEqual(today.editions.map((e: { profile: { id: string } }) => e.profile.id), ["kb-llm-web", "source-feed"]);
  });
});

test("with profile writing switched off the page says so, and a switched-on project waits without a profile or an edition", async () => {
  await withServer(async (base, { dataDir }) => {
    const res = await switchOn(base, "source-feed", true);
    assert.deepEqual(await res.json(), {
      id: "source-feed",
      name: "source-feed",
      on: true,
      hasProfile: false,
      profileEmpty: false,
      profileWriting: false,
      profileWriteStopped: false,
      focusedSearch: false,
      editionSize: 5,
    });

    await run(dataDir);

    const projects = (await (await fetch(`${base}/api/projects`)).json()).projects;
    assert.equal(projects[1].hasProfile, false);
    assert.equal((await fetch(`${base}/api/profiles/source-feed`)).status, 404);
    const today = await (await fetch(`${base}/api/today`)).json();
    assert.deepEqual(today.editions.map((e: { profile: { id: string } }) => e.profile.id), ["kb-llm-web"]);
  }, {});
});

test("the page can show one project's edition at a time", async () => {
  await withServer(async (base, { dataDir }) => {
    await switchOn(base, "source-feed", true);
    await run(dataDir);

    const one = await (await fetch(`${base}/api/today?project=source-feed`)).json();
    assert.deepEqual(one.editions.map((e: { profile: { id: string } }) => e.profile.id), ["source-feed"]);
    assert.equal(one.editions[0].entries.length, 5);
  });
});

test("switching a project off hides its edition from the page", async () => {
  await withServer(async (base, { dataDir }) => {
    await run(dataDir);
    assert.equal((await switchOn(base, "kb-llm-web", false)).status, 200);

    const today = await (await fetch(`${base}/api/today`)).json();
    assert.deepEqual(today.editions, []);
  });
});

test("a switch for a project that is not in the folder, or a malformed one, is refused", async () => {
  await withServer(async (base) => {
    assert.equal((await switchOn(base, "no-such-project", true)).status, 404);
    const bad = await fetch(`${base}/api/projects/source-feed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ on: "yes" }),
    });
    assert.equal(bad.status, 400);
  });
});

test("another website cannot flip a switch: a form post or a foreign origin is refused", async () => {
  await withServer(async (base, { port }) => {
    const form = await fetch(`${base}/api/projects/source-feed`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "on=true",
    });
    assert.equal(form.status, 415);

    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/api/projects/source-feed",
          headers: { "content-type": "application/json", origin: "https://evil.example.com" },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ on: true }));
    });
    assert.equal(status, 403);

    const projects = (await (await fetch(`${base}/api/projects`)).json()).projects;
    assert.equal(projects[1].on, false);
  });
});

const setSize = (base: string, id: string, editionSize: unknown) =>
  fetch(`${base}/api/projects/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ editionSize }),
  });

test("items per day set on the page is kept in config.json and used by the next run", async () => {
  await withServer(async (base, { dataDir }) => {
    await switchOn(base, "source-feed", true);
    const res = await setSize(base, "source-feed", 3);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).editionSize, 3);

    // The other settings in config.json are untouched.
    const config = JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8"));
    assert.deepEqual(config.profiles, { "source-feed": { editionSize: 3 } });
    assert.equal(config.timeZone, "Europe/London");

    await run(dataDir);

    const today = await (await fetch(`${base}/api/today`)).json();
    const sizes = Object.fromEntries(today.editions.map((e: { profile: { id: string }; entries: unknown[] }) => [e.profile.id, e.entries.length]));
    assert.deepEqual(sizes, { "kb-llm-web": 5, "source-feed": 3 });
    const projects = (await (await fetch(`${base}/api/projects`)).json()).projects;
    assert.deepEqual(projects.map((p: { editionSize: number }) => p.editionSize), [5, 3]);
  });
});

test("items per day outside 1 to 50, or for a project not in the folder, is refused", async () => {
  await withServer(async (base) => {
    for (const bad of [0, 51, 2.5, "8", null]) assert.equal((await setSize(base, "source-feed", bad)).status, 400);
    assert.equal((await setSize(base, "no-such-project", 8)).status, 404);
  });
});

test("after three consecutive failed days writing a profile, GET /api/projects reports profileWriteStopped as true", async () => {
  await withServer(async (base, { dataDir }) => {
    await switchOn(base, "source-feed", true);
    const cmds = recordedCommands({ [GIT_LOG]: "commands/source-feed-git-log.txt", [GH_ISSUES]: "commands/source-feed-gh-issues.json" });
    for (const day of ["2026-11-29", "2026-11-30", "2026-12-01"]) {
      await runDay({
        dataDir,
        clock: fixedClock(`${day}T08:00:00Z`),
        fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }),
        embedder: brokenEmbedder(),
        commands: cmds,
        model: recordedModel(["profile-prose-derived"]),
      });
    }

    const projects = (await (await fetch(`${base}/api/projects`)).json()).projects;
    const kb = projects.find((p: { id: string }) => p.id === "kb-llm-web");
    const sf = projects.find((p: { id: string }) => p.id === "source-feed");
    assert.equal(kb.profileWriteStopped, false);
    assert.equal(sf.profileWriteStopped, true);
  });
});

test("saving a profile edit resets profileWriteStopped after three failed rewrite days", async () => {
  const { dataDir, projectsDir } = tempSetup([{ url: SIMON }], undefined, { paid: { profiles: true } });
  const dir = join(projectsDir, "source-feed");
  cpSync(join(FIXTURES, "projects", "source-feed-v1"), dir, { recursive: true });
  mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, PROFILE_FILE), readFileSync(join(FIXTURES, "profiles", "source-feed-v1.md"), "utf8"));
  approveProfile(dataDir, dir, "source-feed");

  const v1Commands = recordedCommands({
    [GIT_LOG]: "commands/source-feed-v1-git-log.txt",
    [GH_ISSUES]: "commands/source-feed-v1-gh-issues-superseded.json",
  });
  const rebuiltCommands = recordedCommands({
    [GIT_LOG]: "commands/source-feed-git-log.txt",
    [GH_ISSUES]: "commands/source-feed-gh-issues.json",
  });

  const server = await startServer({ dataDir, clock, port: 0 });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await switchOn(base, "source-feed", true);
    await switchOn(base, "kb-llm-web", false);

    // Day 1 records the v1 project material as the base.
    await runDay({
      dataDir,
      clock: fixedClock("2026-11-29T08:00:00Z"),
      fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }),
      embedder: brokenEmbedder(),
      commands: v1Commands,
      model: recordedModel([]),
    });

    // Replace the project files so the next runs try to rewrite the profile and fail three days in a row.
    for (const f of ["README.md", "AGENTS.md", "package.json"]) rmSync(join(dir, f));
    cpSync(join(FIXTURES, "projects", "source-feed"), dir, { recursive: true });
    for (const day of ["2026-11-30", "2026-12-01", "2026-12-02"]) {
      await runDay({
        dataDir,
        clock: fixedClock(`${day}T08:00:00Z`),
        fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }),
        embedder: brokenEmbedder(),
        commands: rebuiltCommands,
        model: recordedModel(["profile-prose-derived"]),
      });
    }

    const beforeProjects = (await (await fetch(`${base}/api/projects`)).json()).projects;
    const beforeSf = beforeProjects.find((p: { id: string }) => p.id === "source-feed");
    assert.equal(beforeSf.hasProfile, true);
    assert.equal(beforeSf.profileWriteStopped, true);

    // Editing the profile through the page API clears the stopped state.
    const loaded = await (await fetch(`${base}/api/profiles/source-feed`)).json();
    const originalQuestions = loaded.parts.questions as string[];
    const editedRes = await fetch(`${base}/api/profiles/source-feed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: loaded.version,
        parts: { questions: [...originalQuestions, "How do other feed readers avoid duplicate alerts?"] },
      }),
    });
    assert.equal(editedRes.status, 200);
    const edited = await editedRes.json();

    const afterProjects = (await (await fetch(`${base}/api/projects`)).json()).projects;
    assert.equal(afterProjects.find((p: { id: string }) => p.id === "source-feed").profileWriteStopped, false);

    // Reverting to the original questions still stays unstopped because failed attempts were cleared.
    const revertedRes = await fetch(`${base}/api/profiles/source-feed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ version: edited.version, parts: { questions: originalQuestions } }),
    });
    assert.equal(revertedRes.status, 200);
    const afterRevert = (await (await fetch(`${base}/api/projects`)).json()).projects;
    assert.equal(afterRevert.find((p: { id: string }) => p.id === "source-feed").profileWriteStopped, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("an existing profile file with only Private description reports hasProfile true and profileEmpty true until filled in", async () => {
  await withServer(async (base, { projectsDir }) => {
    const file = join(projectsDir, "source-feed", PROFILE_FILE);
    writeFileSync(file, "# source-feed\n\n## Private description\n\nOld local draft only.\n");

    const before = (await (await fetch(`${base}/api/projects`)).json()).projects.find((p: { id: string }) => p.id === "source-feed");
    assert.equal(before.hasProfile, true);
    assert.equal(before.profileEmpty, true);

    // Filling in the summary through the profile editor makes profileEmpty false.
    const loaded = await (await fetch(`${base}/api/profiles/source-feed`)).json();
    const saved = await fetch(`${base}/api/profiles/source-feed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        version: loaded.version,
        parts: { approvedSummary: "A personal daily feed for software projects." },
      }),
    });
    assert.equal(saved.status, 200);

    const after = (await (await fetch(`${base}/api/projects`)).json()).projects.find((p: { id: string }) => p.id === "source-feed");
    assert.equal(after.hasProfile, true);
    assert.equal(after.profileEmpty, false);
  }, {});
});
