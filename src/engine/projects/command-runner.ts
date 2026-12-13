// The engine's way to run local read-only tools (git, gh) in a project folder.
// Passed in like the Fetcher; only src/cli.ts builds the real one.
import { execFile } from "node:child_process";

export type CommandRunner = { run(command: string, args: string[], cwd: string): Promise<string> };

/** Runs nothing: every command fails, as if the tool were not installed. The default when none is passed. */
export const noCommands: CommandRunner = {
  run: async (command) => {
    throw new Error(`${command} is not available`);
  },
};

export const systemCommandRunner: CommandRunner = {
  run: (command, args, cwd) =>
    new Promise((resolve, reject) => {
      execFile(command, args, { cwd, timeout: 15_000, maxBuffer: 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    }),
};
