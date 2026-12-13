// The daily schedule is a macOS launchd agent. It is off until the owner runs
// `schedule on`. Tests use a temporary LaunchAgents folder and record the
// launchctl commands instead of running them, so no test touches this Mac's schedule.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scheduleOff, scheduleOn, scheduleStatus, SCHEDULE_LABEL } from "../src/schedule/launchd.ts";

function world() {
  const agentsDir = join(mkdtempSync(join(tmpdir(), "source-feed-agents-")), "LaunchAgents");
  const commands: string[][] = [];
  return {
    agentsDir,
    commands,
    deps: {
      agentsDir,
      uid: 501,
      launchctl: (args: string[]) => void commands.push(args),
    },
    job: { nodePath: "/opt/node/bin/node", cliPath: "/code/source feed/src/cli.ts", dataDir: "/data/<feed>&co", path: "/opt/homebrew/bin:/usr/bin:/bin" },
  };
}

test("the daily schedule is off until the owner switches it on", () => {
  const w = world();
  assert.deepEqual(scheduleStatus(w.deps), { on: false });
  assert.deepEqual(w.commands, []);
});

test("switching the schedule on installs a daily run at the chosen time; switching it off removes it", () => {
  const w = world();
  scheduleOn(w.deps, w.job, { hour: 7, minute: 30 });

  assert.deepEqual(scheduleStatus(w.deps), { on: true, hour: 7, minute: 30 });
  const plistPath = join(w.agentsDir, `${SCHEDULE_LABEL}.plist`);
  const plist = readFileSync(plistPath, "utf8");
  assert.match(plist, /<key>Hour<\/key>\s*<integer>7<\/integer>/);
  assert.match(plist, /<key>Minute<\/key>\s*<integer>30<\/integer>/);
  assert.match(plist, /<string>\/opt\/node\/bin\/node<\/string>\s*<string>--disable-warning=ExperimentalWarning<\/string>\s*<string>\/code\/source feed\/src\/cli.ts<\/string>\s*<string>run<\/string>\s*<string>--data<\/string>\s*<string>\/data\/&lt;feed&gt;&amp;co<\/string>/);
  assert.deepEqual(w.commands, [["bootstrap", "gui/501", plistPath]]);

  scheduleOff(w.deps);
  assert.deepEqual(scheduleStatus(w.deps), { on: false });
  assert.deepEqual(readdirSync(w.agentsDir), []);
  assert.deepEqual(w.commands.at(-1), ["bootout", `gui/501/${SCHEDULE_LABEL}`]);
});

test("switching on again replaces the old time instead of adding a second schedule", () => {
  const w = world();
  scheduleOn(w.deps, w.job, { hour: 7, minute: 0 });
  scheduleOn(w.deps, w.job, { hour: 6, minute: 15 });
  assert.deepEqual(scheduleStatus(w.deps), { on: true, hour: 6, minute: 15 });
  assert.deepEqual(readdirSync(w.agentsDir), [`${SCHEDULE_LABEL}.plist`]);
});

test("an impossible time is refused", () => {
  const w = world();
  assert.throws(() => scheduleOn(w.deps, w.job, { hour: 24, minute: 0 }), /time/);
  assert.deepEqual(scheduleStatus(w.deps), { on: false });
});

test("the scheduled run gets the owner's PATH, so git and gh from Homebrew are found", () => {
  const w = world();
  scheduleOn(w.deps, w.job, { hour: 7, minute: 0 });
  const plist = readFileSync(join(w.agentsDir, `${SCHEDULE_LABEL}.plist`), "utf8");
  assert.match(plist, /<key>EnvironmentVariables<\/key>\s*<dict>\s*<key>PATH<\/key>\s*<string>\/opt\/homebrew\/bin:\/usr\/bin:\/bin<\/string>\s*<\/dict>/);
});
