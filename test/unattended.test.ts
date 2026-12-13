// Running unattended (#72): the run log, resuming an interrupted run, backup
// and restore. All at the run-command seam.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { runDay } from "../src/engine/run.ts";
import { readEdition } from "../src/engine/editions.ts";
import { backup, restore } from "../src/engine/backup.ts";
import { PROFILE_FILE } from "../src/engine/profile.ts";
import { addFixtureProject, approveProfile, brokenEmbedder, FIXTURES, fixedClock, recordedCommands, recordedEmbedder, recordedFetcher, recordedModel, switchProject, tempSetup } from "./support/world.ts";

const SIMON = "https://simonwillison.net/atom/everything/";
const HN = "https://news.ycombinator.com/rss";
const BROKEN = "https://example.org/feed.xml";

test("a readable run log shows what happened on a given day", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: BROKEN }]);
  const fetcher = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml", [BROKEN]: "feeds/hn-rss-truncated.xml" });

  await runDay({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), fetcher, embedder: recordedEmbedder() });
  await runDay({ dataDir, clock: fixedClock("2026-11-29T15:30:00Z"), fetcher, embedder: recordedEmbedder() });

  const log = readFileSync(join(dataDir, "logs", "2026-11-29.log"), "utf8");
  const lines = log.trimEnd().split("\n");
  assert.equal(lines[0], "08:00:00 Run started");
  assert.equal(lines[1], `08:00:00 Collected ${SIMON}: 30 new items`);
  assert.match(lines[2]!, new RegExp(`^08:00:00 Skipped ${BROKEN}: .+`));
  assert.equal(lines[3], "08:00:00 Made the edition for kb-llm-web: 5 items");
  assert.equal(lines[4], "08:00:00 Run finished");
  assert.equal(lines[5], "15:30:00 Run started");
  assert.equal(lines[6], `15:30:00 Collected ${SIMON}: 0 new items`);
  assert.ok(lines.includes("15:30:00 The edition for kb-llm-web was already made today"));
  assert.equal(lines.at(-1), "15:30:00 Run finished");
});

const SECOND = "https://example.org/second.xml";

test("an interrupted run picks up where it stopped when run again", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }, { url: SECOND }, { url: HN }]);
  const child = spawnSync(
    process.execPath,
    [
      "--disable-warning=ExperimentalWarning",
      "--import",
      "./test/support/no-network.ts",
      "test/support/interrupted-run.ts",
      dataDir,
      SECOND,
      "2026-11-29T08:00:00Z",
      `${SIMON}=feeds/simonwillison-atom.xml`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(child.signal, "SIGKILL", child.stderr);
  assert.equal(readEdition({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z") }, "kb-llm-web", "2026-11-29"), undefined);

  const fetcher = recordedFetcher({ [SECOND]: "feeds/hn-rss.xml", [HN]: "feeds/hn-rss.xml", [SIMON]: "feeds/simonwillison-atom.xml" });
  const clock = fixedClock("2026-11-29T08:20:00Z");
  const report = await runDay({ dataDir, clock, fetcher, embedder: recordedEmbedder() });

  assert.equal(report.resumed, true);
  assert.deepEqual(fetcher.calls, [SECOND, HN]);
  assert.deepEqual(report.editionsMade, ["kb-llm-web"]);
  assert.equal(readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29")?.entries.length, 5);
  const log = readFileSync(join(dataDir, "logs", "2026-11-29.log"), "utf8").trimEnd().split("\n");
  assert.deepEqual(log.slice(0, 3), ["08:00:00 Run started", `08:00:00 Collected ${SIMON}: 30 new items`, "08:20:00 Run resumed: 1 of 3 sources already collected"]);
  assert.equal(log.at(-1), "08:20:00 Run finished");

  const again = await runDay({ dataDir, clock: fixedClock("2026-11-29T09:00:00Z"), fetcher, embedder: recordedEmbedder() });
  assert.equal(again.resumed, false);
  assert.deepEqual(fetcher.calls.slice(2), [SIMON, SECOND, HN]);
});

test("the engine's data can be backed up and restored to a new folder", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  const fetcher = recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" });
  const clock = fixedClock("2026-11-29T08:00:00Z");
  await runDay({ dataDir, clock, fetcher, embedder: recordedEmbedder() });
  const original = readEdition({ dataDir, clock }, "kb-llm-web", "2026-11-29");

  const root = mkdtempSync(join(tmpdir(), "source-feed-backup-"));
  const backupDir = join(root, "backup-2026-11-29");
  backup(dataDir, backupDir);
  const restored = join(root, "restored");
  restore(backupDir, restored);

  assert.deepEqual(readEdition({ dataDir: restored, clock }, "kb-llm-web", "2026-11-29"), original);
  assert.equal(readFileSync(join(restored, "config.json"), "utf8"), readFileSync(join(dataDir, "config.json"), "utf8"));
  assert.equal(readFileSync(join(restored, "logs", "2026-11-29.log"), "utf8"), readFileSync(join(dataDir, "logs", "2026-11-29.log"), "utf8"));
  const rerun = await runDay({ dataDir: restored, clock: fixedClock("2026-11-29T12:00:00Z"), fetcher, embedder: recordedEmbedder() });
  assert.equal(rerun.newItems, 0);
  assert.deepEqual(rerun.editionsMade, []);
});

test("restore refuses a folder that already holds data, so it can never overwrite the feed", async () => {
  const { dataDir } = tempSetup([{ url: SIMON }]);
  await runDay({ dataDir, clock: fixedClock("2026-11-29T08:00:00Z"), fetcher: recordedFetcher({ [SIMON]: "feeds/simonwillison-atom.xml" }), embedder: recordedEmbedder() });
  const root = mkdtempSync(join(tmpdir(), "source-feed-backup-"));
  backup(dataDir, join(root, "backup"));
  writeFileSync(join(root, "occupied.txt"), "");
  assert.throws(() => restore(join(root, "backup"), root), /not empty/);
  assert.throws(() => restore(join(root, "backup"), dataDir), /not empty/);
  assert.throws(() => backup(dataDir, join(root, "backup")), /already exists/);
});

const ARXIV_1 = "https://export.arxiv.org/api/query?search_query=cat:cs.IR&max_results=5";
const ARXIV_2 = "https://export.arxiv.org/api/query?search_query=cat:cs.CL&max_results=5";
const GIT_LOG = "git --no-optional-locks log --no-merges --format=%s -n 15";
const GH_ISSUES = "gh issue list --state open --limit 15 --json title";

test("resuming an interrupted run does not send a second paid profile-writing request", async () => {
  const { dataDir, projectsDir } = tempSetup([{ url: ARXIV_1 }, { url: ARXIV_2 }], undefined, { paid: { profiles: true } });
  const dir = addFixtureProject(projectsDir, "source-feed");
  switchProject(dataDir, "source-feed", true);
  switchProject(dataDir, "kb-llm-web", false);
  const routes = { [ARXIV_1]: "feeds/simonwillison-atom.xml", [ARXIV_2]: "feeds/simonwillison-atom.xml" };
  const cmds = () => recordedCommands({ [GIT_LOG]: "commands/source-feed-git-log.txt", [GH_ISSUES]: "commands/source-feed-gh-issues.json" });

  // Run 1: first profile attempt fails (1 paid request), then the run is interrupted mid-collection.
  const firstModel = recordedModel(["profile-prose-derived"]);
  await assert.rejects(
    runDay({
      dataDir,
      clock: fixedClock("2026-11-29T08:00:00Z"),
      fetcher: recordedFetcher(routes),
      embedder: brokenEmbedder(),
      commands: cmds(),
      model: firstModel,
      wait: async () => {
        throw new Error("interrupted mid-run");
      },
    }),
    /interrupted mid-run/,
  );
  assert.equal(firstModel.requests.length, 1);

  // Even if a project file changes before resume (which would reset profile_write_attempts),
  // resuming this interrupted run skips the already-recorded profile step and sends 0 paid requests.
  writeFileSync(join(dir, "README.md"), readFileSync(join(dir, "README.md"), "utf8") + "\nExtra note.\n");
  const resumeModel = recordedModel(["profile-written"]);
  const resumeCmds = cmds();
  const report = await runDay({
    dataDir,
    clock: fixedClock("2026-11-29T08:20:00Z"),
    fetcher: recordedFetcher(routes),
    embedder: brokenEmbedder(),
    commands: resumeCmds,
    model: resumeModel,
    wait: async () => {},
  });

  assert.equal(report.resumed, true);
  assert.equal(resumeModel.requests.length, 0);
  assert.deepEqual(resumeCmds.calls, []);
});

test("resuming an interrupted run after a profile rewrite does not run changedALot or rewrite again", async () => {
  const { dataDir, projectsDir } = tempSetup([{ url: ARXIV_1 }, { url: ARXIV_2 }], undefined, { paid: { profiles: true } });
  const dir = join(projectsDir, "source-feed");
  cpSync(join(FIXTURES, "projects", "source-feed-v1"), dir, { recursive: true });
  mkdirSync(join(dir, ".git"));
  const v1Profile = readFileSync(join(FIXTURES, "profiles", "source-feed-v1.md"), "utf8");
  writeFileSync(join(dir, PROFILE_FILE), v1Profile);
  switchProject(dataDir, "source-feed", true);
  approveProfile(dataDir, dir, "source-feed");
  switchProject(dataDir, "kb-llm-web", false);

  const routes = { [ARXIV_1]: "feeds/simonwillison-atom.xml", [ARXIV_2]: "feeds/simonwillison-atom.xml" };
  const v1Cmds = () =>
    recordedCommands({ [GIT_LOG]: "commands/source-feed-v1-git-log.txt", [GH_ISSUES]: "commands/source-feed-v1-gh-issues-superseded.json" });
  const rebuiltCmds = () =>
    recordedCommands({ [GIT_LOG]: "commands/source-feed-git-log.txt", [GH_ISSUES]: "commands/source-feed-gh-issues.json" });

  // Day 1: establish base material.
  await runDay({
    dataDir,
    clock: fixedClock("2026-11-29T08:00:00Z"),
    fetcher: recordedFetcher(routes),
    embedder: brokenEmbedder(),
    commands: v1Cmds(),
    wait: async () => {},
  });

  // Day 2: rebuild project so it triggers a rewrite; rewrite fails once and run is interrupted mid-collection.
  for (const f of ["README.md", "AGENTS.md", "package.json"]) rmSync(join(dir, f));
  cpSync(join(FIXTURES, "projects", "source-feed"), dir, { recursive: true });

  const firstModel = recordedModel(["profile-rewritten"]);
  await assert.rejects(
    runDay({
      dataDir,
      clock: fixedClock("2026-11-30T08:00:00Z"),
      fetcher: recordedFetcher(routes),
      embedder: brokenEmbedder(),
      commands: rebuiltCmds(),
      model: firstModel,
      wait: async () => {
        throw new Error("interrupted mid-run");
      },
    }),
    /interrupted mid-run/,
  );
  assert.equal(firstModel.requests.length, 1);

  // Resume day 2: skips profile step, sends 0 model requests, runs 0 commands, still makes the edition.
  const resumeModel = recordedModel(["profile-rewritten"]);
  const resumeCmds = rebuiltCmds();
  const report = await runDay({
    dataDir,
    clock: fixedClock("2026-11-30T08:20:00Z"),
    fetcher: recordedFetcher(routes),
    embedder: brokenEmbedder(),
    commands: resumeCmds,
    model: resumeModel,
    wait: async () => {},
  });

  assert.equal(report.resumed, true);
  assert.equal(resumeModel.requests.length, 0);
  assert.deepEqual(resumeCmds.calls, []);
  assert.deepEqual(report.editionsMade, ["source-feed"]);
});
