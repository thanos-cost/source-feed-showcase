// Command line entry point. This is the only place that reads the real clock,
// the real network, local tools (git, gh) and the environment; it hands them to the engine.
//   node src/cli.ts run    [--data DIR] [--secrets FILE]   do all due work for today
//   node src/cli.ts serve  [--data DIR] [--port N] [--secrets FILE]   serve the local page
//   node src/cli.ts install-model [--data DIR]   download the free local embedding model once
//   node src/cli.ts schedule status|off|on [--at HH:MM]   the daily schedule (off until switched on)
//   node src/cli.ts serve-at-login status|off|on [--port N]   start the page server at login (off until switched on)
//   node src/cli.ts backup  --to FOLDER [--data DIR]     back up the data folder
//   node src/cli.ts restore --from FOLDER --data NEWDIR  restore a backup into a new folder
//   node src/cli.ts replay  [--data DIR]   replay the stored reactions through the ranking and print its quality
// The run log for each day is <data>/logs/YYYY-MM-DD.log.
// Keys come from the owner's private secrets file (default under
// ~/Library/Application Support/Source Feed/config/secrets.env); values are never printed.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { systemClock } from "./engine/clock.ts";
import { createGuardedFetcher } from "./engine/net/guarded-fetcher.ts";
import { systemCommandRunner } from "./engine/projects/command-runner.ts";
import { runDay } from "./engine/run.ts";
import { createLocalEmbedder, installLocalModel, LOCAL_MODEL } from "./engine/embed/local-embedder.ts";
import { startServer } from "./server/server.ts";
import { backup, restore } from "./engine/backup.ts";
import { replay } from "./engine/replay.ts";
import { scheduleOff, scheduleOn, scheduleStatus, serveAtLoginOff, serveAtLoginOn, serveAtLoginStatus } from "./schedule/launchd.ts";
import { DEFAULT_SECRETS_FILE, readSecrets } from "./engine/secrets.ts";
import { createAnthropicClient } from "./engine/model/anthropic-client.ts";
import { createParallelClient } from "./engine/search/parallel-client.ts";
import { createJevClient } from "./engine/score/jev-client.ts";
import { createJevScorer } from "./engine/score/jev-scorer.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: "string" },
    port: { type: "string", default: "4321" },
    at: { type: "string", default: "07:00" },
    to: { type: "string" },
    from: { type: "string" },
    secrets: { type: "string" },
  },
});
const secretsFile = values.secrets ?? process.env["SOURCE_FEED_SECRETS"] ?? DEFAULT_SECRETS_FILE;
const dataDir = resolve(values.data ?? process.env["SOURCE_FEED_DATA"] ?? join(homedir(), "Library", "Application Support", "source-feed"));
const modelDir = join(dataDir, "models");

/** The owner's real LaunchAgents folder and launchctl, and the job both agents run. */
function launchd() {
  // launchd does not create the folder for an agent's log file.
  mkdirSync(join(dataDir, "logs"), { recursive: true });
  const deps = {
    agentsDir: join(homedir(), "Library", "LaunchAgents"),
    uid: process.getuid?.() ?? 0,
    launchctl: (args: string[]) => void execFileSync("launchctl", args, { stdio: "inherit" }),
  };
  const secrets = values.secrets ?? process.env["SOURCE_FEED_SECRETS"];
  const job = {
    nodePath: process.execPath,
    cliPath: fileURLToPath(import.meta.url),
    dataDir,
    path: process.env["PATH"] ?? "/usr/bin:/bin",
    ...(secrets ? { secretsFile: resolve(secrets) } : {}),
  };
  return { deps, job };
}

/** The model client, or undefined when the secrets file has no Anthropic key (paid model work is then skipped). */
function modelFromSecrets() {
  const key = readSecrets(secretsFile).get("ANTHROPIC_API_KEY");
  return key ? createAnthropicClient(key) : undefined;
}

/** The web search client for focused search, or undefined when the secrets file has no Parallel key. */
function searchFromSecrets() {
  const key = readSecrets(secretsFile).get("PARALLEL_API_KEY");
  return key ? createParallelClient(key) : undefined;
}

/** The second-stage scorer (Jev), or undefined when the secrets file has no TypeSafe key (editions then use local scores alone). */
function scorerFromSecrets() {
  const key = readSecrets(secretsFile).get("TYPESAFE_API_KEY");
  return key ? createJevScorer(createJevClient(key)) : undefined;
}

switch (positionals[0]) {
  case "run": {
    const report = await runDay({
      dataDir,
      clock: systemClock,
      fetcher: createGuardedFetcher(),
      embedder: createLocalEmbedder({ modelDir }),
      commands: systemCommandRunner,
      model: modelFromSecrets(),
      search: searchFromSecrets(),
      scorer: scorerFromSecrets(),
    });
    console.log(`Projects found: ${report.projectsFound.join(", ") || "none"}`);
    for (const id of report.profilesWritten) console.log(`Wrote a profile for ${id}`);
    for (const id of report.profilesRewritten) console.log(`Rewrote the profile for ${id}: the project has changed a lot`);
    for (const p of report.profilesNotWritten) console.log(`${p.rewrite ? "Profile not rewritten" : "No profile written"} for ${p.id}: ${p.reason}`);
    console.log(`Run for ${report.date}: ${report.newItems} new items; editions made: ${report.editionsMade.join(", ") || "none (already made today)"}`);
    for (const f of report.failedSources) console.log(`Failed ${f.url}: ${f.error}`);
    for (const d of report.deferredSources) console.log(`Waiting to retry ${d.url} after ${d.nextAttemptAt}`);
    if (report.rankingError) console.log(`Not ranked by closeness (editions use newest first): ${report.rankingError}`);
    const scoringStopped = {
      off: "scoring is switched off",
      "no-key": "no TYPESAFE_API_KEY in the secrets file",
      cap: "the monthly cap is reached",
      "not-ranked": "the local model did not rank",
    };
    console.log(
      `Usefulness: ${report.scoring.rated} of ${report.scoring.sent} candidates rated from ${report.scoring.requests} paid requests${report.scoring.stopped ? ` (stopped: ${scoringStopped[report.scoring.stopped]})` : ""}`,
    );
    const stopped = { off: "notes are switched off", "no-key": "no ANTHROPIC_API_KEY in the secrets file", cap: "the monthly cap is reached" };
    console.log(
      `Notes: ${report.notes.written} written from ${report.notes.requests} paid requests${report.notes.stopped ? ` (stopped: ${stopped[report.notes.stopped]})` : ""}`,
    );
    const fs = report.focusedSearch;
    if (fs.stopped !== "off") {
      const why = { "no-key": "ANTHROPIC_API_KEY and PARALLEL_API_KEY are both needed", cap: "the monthly cap is reached" };
      console.log(
        `Focused search: ${fs.modelRequests} query-writing requests, ${fs.searches} searches, ${fs.newItems} new items${fs.stopped ? ` (stopped: ${why[fs.stopped]})` : ""}`,
      );
      for (const f of fs.failures) console.log(f);
    }
    console.log(`Run log: ${join(dataDir, "logs", `${report.date}.log`)}${report.resumed ? " (resumed an interrupted run)" : ""}`);
    break;
  }
  case "install-model": {
    await installLocalModel({ modelDir });
    console.log(`Installed ${LOCAL_MODEL} in ${modelDir}`);
    break;
  }
  case "serve": {
    const server = await startServer({
      dataDir,
      clock: systemClock,
      port: Number(values.port),
      secretsFile,
      fetcher: createGuardedFetcher(),
      model: modelFromSecrets(),
      refresh: () =>
        runDay({
          dataDir,
          clock: systemClock,
          fetcher: createGuardedFetcher(),
          embedder: createLocalEmbedder({ modelDir }),
          commands: systemCommandRunner,
          model: modelFromSecrets(),
          search: searchFromSecrets(),
          scorer: scorerFromSecrets(),
        }),
    });
    const { port } = server.address() as { port: number };
    console.log(`Source Feed page: http://127.0.0.1:${port}/  (data: ${dataDir})`);
    break;
  }
  case "schedule": {
    const { deps, job } = launchd();
    const action = positionals[1] ?? "status";
    if (action === "on") {
      const [hour, minute] = (values.at ?? "").split(":").map(Number);
      scheduleOn(deps, job, { hour: hour!, minute: minute ?? 0 });
    } else if (action === "off") {
      scheduleOff(deps);
    } else if (action !== "status") {
      console.error("Usage: node src/cli.ts schedule status|off|on [--at HH:MM]");
      process.exit(1);
    }
    const status = scheduleStatus(deps);
    console.log(status.on ? `Daily schedule is on: runs at ${String(status.hour).padStart(2, "0")}:${String(status.minute).padStart(2, "0")}` : "Daily schedule is off");
    break;
  }
  case "serve-at-login": {
    const { deps, job } = launchd();
    const action = positionals[1] ?? "status";
    if (action === "on") {
      serveAtLoginOn(deps, job, Number(values.port));
    } else if (action === "off") {
      serveAtLoginOff(deps);
    } else if (action !== "status") {
      console.error("Usage: node src/cli.ts serve-at-login status|off|on [--port N]");
      process.exit(1);
    }
    const status = serveAtLoginStatus(deps);
    console.log(status.on ? `The page server starts at login: http://127.0.0.1:${status.port}/` : "The page server does not start at login");
    break;
  }
  case "backup": {
    if (!values.to) throw new Error("Give the backup folder with --to FOLDER");
    backup(dataDir, resolve(values.to));
    console.log(`Backed up ${dataDir} to ${resolve(values.to)}`);
    break;
  }
  case "restore": {
    if (!values.from || !values.data) throw new Error("Give --from BACKUP and --data NEWFOLDER");
    restore(resolve(values.from), dataDir);
    console.log(`Restored ${resolve(values.from)} into ${dataDir}`);
    break;
  }
  case "replay": {
    const report = replay(dataDir);
    const n = (x: number | null) => (x === null ? "unknown" : x.toFixed(2));
    const days = (d: number) => `${d} ${d === 1 ? "day" : "days"}`;
    if (report.pairs === 0) {
      console.log("No reaction pairs yet: a day needs at least one thumbs up and one thumbs down for the same project.");
      break;
    }
    console.log(`Ranking quality: ${n(report.learned)} over ${report.pairs} reaction pairs on ${days(report.days)}; plain closeness alone: ${n(report.closeness)}`);
    console.log(`With the second stage (usefulness scoring): ${n(report.withScorer)}`);
    console.log("(The share of liked items that scored above a disliked item from the same day. 1.00 is perfect; 0.50 is chance.)");
    for (const p of report.profiles) {
      console.log(
        `  ${p.id}: ${n(p.learned)} over ${p.pairs} pairs on ${days(p.days)} (learning used on ${p.learnedDays}); plain closeness ${n(p.closeness)}; with the second stage ${n(p.withScorer)}`,
      );
    }
    break;
  }
  default:
    console.error("Usage: node src/cli.ts run|serve|install-model|schedule|backup|restore|replay [--data DIR] [--port N] [--secrets FILE] [--at HH:MM] [--to DIR] [--from DIR]");
    process.exit(1);
}
