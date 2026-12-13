// The page server can start at login (#78) through a second launchd agent beside
// the daily schedule. It is off until the owner runs `serve-at-login on`. Tests use
// a temporary LaunchAgents folder and record launchctl, as the schedule tests do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCHEDULE_LABEL, scheduleOn, scheduleStatus, SERVER_LABEL, serveAtLoginOff, serveAtLoginOn, serveAtLoginStatus } from "../src/schedule/launchd.ts";

function world() {
  const agentsDir = join(mkdtempSync(join(tmpdir(), "source-feed-agents-")), "LaunchAgents");
  const commands: string[][] = [];
  return {
    agentsDir,
    commands,
    deps: { agentsDir, uid: 501, launchctl: (args: string[]) => void commands.push(args) },
    job: { nodePath: "/opt/node/bin/node", cliPath: "/code/source feed/src/cli.ts", dataDir: "/data/<feed>&co", path: "/opt/homebrew/bin:/usr/bin:/bin" },
  };
}

test("the server does not start at login until the owner switches it on", () => {
  const w = world();
  assert.deepEqual(serveAtLoginStatus(w.deps), { on: false });
  assert.deepEqual(w.commands, []);
});

test("switching it on installs an agent that serves the page at login and keeps it running; off removes it", () => {
  const w = world();
  serveAtLoginOn(w.deps, w.job, 4321);

  assert.deepEqual(serveAtLoginStatus(w.deps), { on: true, port: 4321 });
  const plistPath = join(w.agentsDir, `${SERVER_LABEL}.plist`);
  const plist = readFileSync(plistPath, "utf8");
  assert.match(plist, /<string>\/opt\/node\/bin\/node<\/string>\s*<string>--disable-warning=ExperimentalWarning<\/string>\s*<string>\/code\/source feed\/src\/cli.ts<\/string>\s*<string>serve<\/string>\s*<string>--data<\/string>\s*<string>\/data\/&lt;feed&gt;&amp;co<\/string>\s*<string>--port<\/string>\s*<string>4321<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(plist, /<key>PATH<\/key>\s*<string>\/opt\/homebrew\/bin:\/usr\/bin:\/bin<\/string>/);
  assert.match(plist, /<key>StandardOutPath<\/key>\s*<string>\/data\/&lt;feed&gt;&amp;co\/logs\/server-output.log<\/string>/);
  assert.deepEqual(w.commands, [["bootstrap", "gui/501", plistPath]]);

  serveAtLoginOff(w.deps);
  assert.deepEqual(serveAtLoginStatus(w.deps), { on: false });
  assert.deepEqual(readdirSync(w.agentsDir), []);
  assert.deepEqual(w.commands.at(-1), ["bootout", `gui/501/${SERVER_LABEL}`]);
});

test("switching on again replaces the old port instead of adding a second agent", () => {
  const w = world();
  serveAtLoginOn(w.deps, w.job, 4321);
  serveAtLoginOn(w.deps, w.job, 5000);
  assert.deepEqual(serveAtLoginStatus(w.deps), { on: true, port: 5000 });
  assert.deepEqual(readdirSync(w.agentsDir), [`${SERVER_LABEL}.plist`]);
});

test("a non-default secrets file is passed to the server, so it keeps the owner's paid keys", () => {
  const w = world();
  serveAtLoginOn(w.deps, { ...w.job, secretsFile: "/private/keys.env" }, 4321);
  const plist = readFileSync(join(w.agentsDir, `${SERVER_LABEL}.plist`), "utf8");
  assert.match(plist, /<string>4321<\/string>\s*<string>--secrets<\/string>\s*<string>\/private\/keys.env<\/string>/);
});

test("an impossible port is refused", () => {
  const w = world();
  assert.throws(() => serveAtLoginOn(w.deps, w.job, 70000), /port/);
  assert.throws(() => serveAtLoginOn(w.deps, w.job, 0), /port/);
  assert.deepEqual(serveAtLoginStatus(w.deps), { on: false });
});

test("the server agent and the daily schedule are separate: switching one off leaves the other", () => {
  const w = world();
  scheduleOn(w.deps, w.job, { hour: 7, minute: 0 });
  serveAtLoginOn(w.deps, w.job, 4321);
  serveAtLoginOff(w.deps);
  assert.deepEqual(scheduleStatus(w.deps), { on: true, hour: 7, minute: 0 });
  assert.deepEqual(readdirSync(w.agentsDir), [`${SCHEDULE_LABEL}.plist`]);
});
