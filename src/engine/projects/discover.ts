// Finds the projects in the owner's projects folder: every visible folder
// directly inside it that is a git repository (it holds a .git directory).
// Folders of notes or caches are not projects, and a linked git worktree has a
// .git file rather than a directory so it is ignored too. The folder name is
// the project's id and name.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ProjectConfig } from "../config.ts";

export function discoverProjects(folder: string | undefined): ProjectConfig[] {
  if (!folder) return [];
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return [];
  }
  return names
    .filter((name) => !name.startsWith(".") && isDirectory(join(folder, name)) && isDirectory(join(folder, name, ".git")))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ id: name, name, path: join(folder, name) }));
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
