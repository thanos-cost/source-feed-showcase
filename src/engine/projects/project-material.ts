// Gathers what a project says about itself, with no AI service: excerpts of the
// README and context documents, dependency names, recent commit titles and
// open issue titles. It is what the profile-writing model reads, and its text
// form is what the daily "has the project changed a lot" check compares.
// Reads the project; writes nothing.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectConfig } from "../config.ts";
import type { CommandRunner } from "./command-runner.ts";

const CONTEXT_DOCUMENTS = ["CONTEXT.md", "AGENTS.md", "CLAUDE.md", "PRODUCT.md", "docs/CONTEXT.md"];
const README_CHARS = 1200;
const CONTEXT_CHARS = 800;
const MAX_TITLES = 15;
export const GIT_LOG_ARGS = ["--no-optional-locks", "log", "--no-merges", "--format=%s", "-n", String(MAX_TITLES)];
export const GH_ISSUES_ARGS = ["issue", "list", "--state", "open", "--limit", String(MAX_TITLES), "--json", "title"];

/** What the profile-writing model reads about a project. */
export type ProjectMaterial = {
  /** The README's opening prose, or "" when there is none. */
  readme: string;
  contextDocuments: { name: string; text: string }[];
  dependencies: string[];
  recentCommits: string[];
  openIssues: string[];
};

/**
 * toolsFailed: git or gh could not be asked (missing, offline, not signed in,
 * no GitHub remote). Their titles are then empty in the material, which says
 * nothing about the project, so such material is never compared or kept as a base.
 */
export type Gathered = { material: ProjectMaterial; toolsFailed: ("git" | "gh")[] };

export async function gatherMaterial(project: ProjectConfig, commands: CommandRunner): Promise<Gathered> {
  const readme = findReadme(project.path);
  const contextDocuments = CONTEXT_DOCUMENTS.flatMap((name) => {
    const text = readText(join(project.path, name));
    const excerpted = text === undefined ? "" : excerpt(text, CONTEXT_CHARS);
    return excerpted ? [{ name, text: excerpted }] : [];
  });
  const commits = await commitTitles(project.path, commands);
  const issues = await openIssueTitles(project.path, commands);
  return {
    material: {
      readme: (readme && excerpt(readme, README_CHARS)) || "",
      contextDocuments,
      dependencies: dependencyNames(project.path),
      recentCommits: commits ?? [],
      openIssues: issues ?? [],
    },
    toolsFailed: [...(commits === undefined ? (["git"] as const) : []), ...(issues === undefined ? (["gh"] as const) : [])],
  };
}

/**
 * Only the project's own files (README, context documents and dependencies),
 * without git commits or GitHub issues, so transient git or gh outages never
 * look like a file change.
 */
export function projectFilesText(material: ProjectMaterial): string {
  const contexts = material.contextDocuments.map((d) => `#### ${d.name}\n\n${d.text}`);
  return [
    `### README\n\n${material.readme || "No README found."}`,
    `### Context documents\n\n${contexts.join("\n\n") || "None found."}`,
    `### Dependencies\n\n${material.dependencies.join(", ") || "None found."}`,
  ].join("\n\n");
}

/**
 * The material as one text, a line per fact. Kept in profile_drafts when a
 * profile is written, and compared line by line with a later day's material to
 * tell whether the project has changed a lot (profile-upkeep.ts).
 */
export function materialText(material: ProjectMaterial): string {
  const listOrNone = (items: string[]) => (items.length ? items.map((t) => `- ${t}`).join("\n") : "None found.");
  return [
    projectFilesText(material),
    `### Recent commits\n\n${listOrNone(material.recentCommits)}`,
    `### Open issues\n\n${listOrNone(material.openIssues)}`,
  ].join("\n\n");
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function findReadme(dir: string): string | undefined {
  const name = readdirSync(dir).find((n) => /^readme(\.(md|markdown|txt|rst))?$/i.test(n));
  return name ? readText(join(dir, name)) : undefined;
}

/**
 * The opening prose of a document, up to a length, cut at a paragraph. Code
 * blocks, comments, images and the title are left out, and subheadings become
 * bold lines, so an excerpt holds no headings of its own.
 */
export function excerpt(text: string, maxChars: number): string {
  const prose = text
    .replace(/^---\n[\s\S]*?\n---\n/, "") // front matter
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, "")
    .split("\n")
    .filter((line) => !/^\s*(#\s|!\[|\[!\[|<)/.test(line)) // title, images, badges, HTML
    .map((line) => line.replace(/^\s*#{2,6}\s+(.+?)\s*#*\s*$/, "**$1**")) // subheadings become bold lines
    .join("\n");
  const paragraphs = prose.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  let out = "";
  for (const p of paragraphs) {
    if (!out) out = p.length > maxChars ? `${p.slice(0, maxChars).trimEnd()}…` : p;
    else if (out.length + p.length + 2 <= maxChars) out += `\n\n${p}`;
    else break;
  }
  return out;
}

/** Dependency names from the manifests found at the project's top level. */
export function dependencyNames(dir: string): string[] {
  const names: string[] = [];
  const pkg = readText(join(dir, "package.json"));
  if (pkg) {
    try {
      const json = JSON.parse(pkg) as Record<string, unknown>;
      for (const key of ["dependencies", "devDependencies"]) {
        const deps = json[key];
        if (deps && typeof deps === "object") names.push(...Object.keys(deps));
      }
    } catch {
      // not valid JSON: skip it
    }
  }
  const swift = readText(join(dir, "Package.swift"));
  if (swift) {
    for (const m of swift.matchAll(/\.package\s*\([^)]*?url:\s*"([^"]+)"/g)) {
      names.push(m[1]!.replace(/\/+$/, "").split("/").pop()!.replace(/\.git$/, ""));
    }
  }
  const requirements = readText(join(dir, "requirements.txt"));
  if (requirements) {
    for (const line of requirements.split("\n")) names.push(...pythonName(line));
  }
  const pyproject = readText(join(dir, "pyproject.toml"));
  const pyDeps = pyproject && /^dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(pyproject);
  if (pyDeps) {
    for (const m of pyDeps[1]!.matchAll(/["']([^"']+)["']/g)) names.push(...pythonName(m[1]!));
  }
  const cargo = readText(join(dir, "Cargo.toml"));
  if (cargo) {
    let inDeps = false;
    for (const line of cargo.split("\n")) {
      const section = /^\s*\[([^\]]+)\]/.exec(line);
      if (section) inDeps = /^(dev-|build-)?dependencies$/.test(section[1]!.trim());
      else if (inDeps) {
        const key = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line);
        if (key) names.push(key[1]!);
      }
    }
  }
  const gomod = readText(join(dir, "go.mod"));
  if (gomod) {
    const block = /^require\s*\(([\s\S]*?)^\)/m.exec(gomod);
    const lines = [...(block ? block[1]!.split("\n") : []), ...[...gomod.matchAll(/^require\s+(\S+\s+\S+)/gm)].map((m) => m[1]!)];
    for (const line of lines) {
      const mod = /^\s*([^\s/]+\/\S+)\s+v/.exec(line);
      if (mod) names.push(mod[1]!);
    }
  }
  return [...new Set(names)];
}

function pythonName(spec: string): string[] {
  const line = spec.trim();
  if (!line || line.startsWith("#") || line.startsWith("-")) return [];
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(line);
  return m ? [m[1]!] : [];
}

/** Recent commit titles, or undefined when git could not be asked: that is not the same as a project with no commits. */
export async function commitTitles(dir: string, commands: CommandRunner): Promise<string[] | undefined> {
  try {
    const out = await commands.run("git", GIT_LOG_ARGS, dir);
    return out.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, MAX_TITLES);
  } catch {
    return undefined; // not a git repository, or git is missing
  }
}

/** Open issue titles, or undefined when gh could not be asked or answered with something else: that is not the same as no open issues. */
export async function openIssueTitles(dir: string, commands: CommandRunner): Promise<string[] | undefined> {
  try {
    const parsed = JSON.parse(await commands.run("gh", GH_ISSUES_ARGS, dir)) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    return parsed
      .map((i) => (i && typeof i === "object" ? (i as { title?: unknown }).title : undefined))
      .filter((t): t is string => typeof t === "string" && t.trim() !== "")
      .map((t) => t.replace(/\s+/g, " ").trim())
      .slice(0, MAX_TITLES);
  } catch {
    return undefined; // no GitHub remote, gh missing, offline or not signed in
  }
}
