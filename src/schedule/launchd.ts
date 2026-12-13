// Two macOS launchd agents in ~/Library/LaunchAgents, each off until the owner switches it on:
// - the daily schedule runs the run command once a day (`node src/cli.ts schedule on`);
// - the page server starts at login and is restarted if it stops (`node src/cli.ts serve-at-login on`).
// The LaunchAgents folder and launchctl are passed in so tests never touch the real ones.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const SCHEDULE_LABEL = "local.source-feed.daily";
export const SERVER_LABEL = "local.source-feed.server";

export type ScheduleDeps = {
  agentsDir: string;
  uid: number;
  /** Runs `launchctl <args>`; throws if it fails. */
  launchctl: (args: string[]) => void;
};
/**
 * `path` is the owner's PATH: launchd's own PATH lacks Homebrew, where git and gh live.
 * `secretsFile` is passed on as --secrets when the owner uses a non-default one.
 */
export type ScheduledJob = { nodePath: string; cliPath: string; dataDir: string; path: string; secretsFile?: string };
export type ScheduleTime = { hour: number; minute: number };
export type ScheduleStatus = { on: false } | ({ on: true } & ScheduleTime);
export type ServeAtLoginStatus = { on: false } | { on: true; port: number };

const agentPath = (deps: ScheduleDeps, label: string) => join(deps.agentsDir, `${label}.plist`);

export function scheduleStatus(deps: ScheduleDeps): ScheduleStatus {
  const path = agentPath(deps, SCHEDULE_LABEL);
  if (!existsSync(path)) return { on: false };
  const plist = readFileSync(path, "utf8");
  const hour = Number(/<key>Hour<\/key>\s*<integer>(\d+)<\/integer>/.exec(plist)?.[1]);
  const minute = Number(/<key>Minute<\/key>\s*<integer>(\d+)<\/integer>/.exec(plist)?.[1]);
  return { on: true, hour, minute };
}

export function scheduleOn(deps: ScheduleDeps, job: ScheduledJob, time: ScheduleTime): void {
  const { hour, minute } = time;
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error(`Not a valid time of day: ${hour}:${minute}`);
  }
  const when = `  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>${hour}</integer>
    <key>Minute</key>
    <integer>${minute}</integer>
  </dict>`;
  install(deps, SCHEDULE_LABEL, launchAgentPlist(SCHEDULE_LABEL, job, ["run", "--data", job.dataDir], "schedule-output.log", when));
}

export function scheduleOff(deps: ScheduleDeps): void {
  uninstall(deps, SCHEDULE_LABEL);
}

export function serveAtLoginStatus(deps: ScheduleDeps): ServeAtLoginStatus {
  const path = agentPath(deps, SERVER_LABEL);
  if (!existsSync(path)) return { on: false };
  const port = Number(/<string>--port<\/string>\s*<string>(\d+)<\/string>/.exec(readFileSync(path, "utf8"))?.[1]);
  return { on: true, port };
}

/** Serves the page at login on the given port; launchd restarts the server if it exits. */
export function serveAtLoginOn(deps: ScheduleDeps, job: ScheduledJob, port: number): void {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Not a valid port: ${port}`);
  const keepRunning = `  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>`;
  install(deps, SERVER_LABEL, launchAgentPlist(SERVER_LABEL, job, ["serve", "--data", job.dataDir, "--port", String(port)], "server-output.log", keepRunning));
}

export function serveAtLoginOff(deps: ScheduleDeps): void {
  uninstall(deps, SERVER_LABEL);
}

/** Replaces any agent with this label, then loads the new one. */
function install(deps: ScheduleDeps, label: string, plist: string): void {
  if (existsSync(agentPath(deps, label))) uninstall(deps, label);
  mkdirSync(deps.agentsDir, { recursive: true });
  writeFileSync(agentPath(deps, label), plist);
  deps.launchctl(["bootstrap", `gui/${deps.uid}`, agentPath(deps, label)]);
}

function uninstall(deps: ScheduleDeps, label: string): void {
  try {
    deps.launchctl(["bootout", `gui/${deps.uid}/${label}`]);
  } catch {
    // Not loaded: nothing to stop.
  }
  rmSync(agentPath(deps, label), { force: true });
}

/** `when` is the plist keys that say when launchd starts the job. */
function launchAgentPlist(label: string, job: ScheduledJob, command: string[], logName: string, when: string): string {
  const secrets = job.secretsFile ? ["--secrets", job.secretsFile] : [];
  const args = [job.nodePath, "--disable-warning=ExperimentalWarning", job.cliPath, ...command, ...secrets];
  const logFile = join(job.dataDir, "logs", logName);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${xml(a)}</string>`).join("\n")}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(job.path)}</string>
  </dict>
${when}
  <key>StandardOutPath</key>
  <string>${xml(logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(logFile)}</string>
</dict>
</plist>
`;
}

function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
