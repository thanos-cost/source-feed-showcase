// A project's profile: a readable Markdown file inside the project folder with
// four parts. The run writes it when the project has none, and rewrites it only
// when the project has changed a lot (projects/write-profile.ts); the text it
// replaces is kept in the database.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectConfig } from "./config.ts";

export const PROFILE_FILE = "source-feed-profile.md";

export type Profile = {
  /** The approved summary; what explanations receive. */
  approvedSummary: string;
  /** Phrases approved for sending to public search services. */
  approvedSearchTerms: string[];
  /** The owner's questions and interests. They lift matching items. */
  questions: string[];
  /** Things that should push an item down. */
  avoid: string[];
};

/** The parts the owner edits, by their key in Profile. */
export type ProfilePart = keyof Profile;

const HEADINGS = {
  approvedSummary: "Approved summary",
  approvedSearchTerms: "Approved search terms",
  questions: "Questions and interests",
  avoid: "Things to avoid",
} as const satisfies Record<ProfilePart, string>;

const LIST_PARTS: ReadonlySet<ProfilePart> = new Set(["approvedSearchTerms", "questions", "avoid"]);

/**
 * A section older profile files have: a long description drafted without AI.
 * It is no longer written, shown or ranked on. A file that still has it keeps
 * it until the profile is rewritten.
 */
const RETIRED_HEADING = "Private description";

const SKIPPED_HEADINGS: ReadonlySet<string> = new Set([...Object.values(HEADINGS), RETIRED_HEADING].map((h) => h.toLowerCase()));

export function profilePath(project: ProjectConfig): string {
  return join(project.path, PROFILE_FILE);
}

/** The profile file's text, or undefined when the project has none. */
export function readProjectProfile(project: ProjectConfig): string | undefined {
  try {
    return readFileSync(profilePath(project), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

export function hasProfile(project: ProjectConfig): boolean {
  return existsSync(profilePath(project));
}

/** True when a project has no profile yet: missing file, or a file with no summary, no search terms and no other text. */
export function needsProfile(text: string | undefined): boolean {
  if (text === undefined) return true;
  const p = parseProfile(text);
  return !p.approvedSummary && p.approvedSearchTerms.length === 0 && !otherText(text);
}

/** Writes a new profile file. Returns false, leaving the file alone, if one already exists. */
export function writeNewProfile(project: ProjectConfig, text: string): boolean {
  try {
    writeFileSync(profilePath(project), text, { flag: "wx" });
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw err;
  }
}

/** Replaces the profile file's text: an edit the owner made on the page, or a rewrite after the project changed a lot. */
export function writeProfile(project: ProjectConfig, text: string): void {
  writeFileSync(profilePath(project), text);
}

/** The text of a profile file the run writes: the title and the four parts, each under its guidance comment. */
export function formatProfile(name: string, parts: Profile): string {
  const list = (items: string[]) => (items.length ? `\n${items.map((i) => `- ${i}`).join("\n")}\n` : "");
  return `# ${name}

<!-- Source Feed profile, written by an AI model from this project's README, context documents,
     dependency names, commit titles and issue titles. Edit it in plain language.
     Source Feed rewrites it only when the project has changed a lot, and keeps the text it replaces.
     Lines inside these comment marks are guidance and are ignored. -->

## ${HEADINGS.approvedSummary}

<!-- A few sentences on what this project is and needs. Explanations receive this text. -->

${parts.approvedSummary.trim()}

## ${HEADINGS.approvedSearchTerms}

<!-- One term per line, starting with "- ". Only these words are sent to public search services. -->
${list(parts.approvedSearchTerms)}
## ${HEADINGS.questions}

<!-- One per line, starting with "- ". Items that answer these are lifted. -->
${list(parts.questions)}
## ${HEADINGS.avoid}

<!-- One per line, starting with "- ". Items about these are pushed down. -->
${list(parts.avoid)}`.trimEnd() + "\n";
}

/**
 * Formats a rewritten profile: starts from formatProfile (preserving a custom
 * "# Title" line if the file had one), keeps any free text before the first
 * "## " heading (right after the header guidance comment) and any custom
 * sections verbatim at the end, and drops the retired "Private description" section.
 */
export function formatRewrittenProfile(name: string, parts: Profile, currentText: string): string {
  const { title, free } = outsideTheParts(currentText);
  const customSections = splitSections(currentText)
    .filter((s) => s.heading !== undefined && !SKIPPED_HEADINGS.has(s.heading.toLowerCase()))
    .map((s) => s.lines.join("\n").trim())
    .filter(Boolean);
  let out = formatProfile(title ? title.replace(/^#\s+/, "") : name, parts);
  if (free) {
    const marker = `\n\n## ${HEADINGS.approvedSummary}`;
    const idx = out.indexOf(marker);
    if (idx !== -1) out = `${out.slice(0, idx)}\n\n${free}${out.slice(idx)}`;
  }
  if (customSections.length) {
    out = `${out.trimEnd()}\n\n${customSections.join("\n\n")}\n`;
  }
  return out;
}

/** Reads the four parts from a profile file. Missing parts are empty; other sections are ignored. */
export function parseProfile(text: string): Profile {
  const sections = new Map<string, string>();
  let current: string | undefined;
  for (const line of text.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) {
      current = heading[1]!.toLowerCase();
      sections.set(current, "");
    } else if (current !== undefined) {
      sections.set(current, sections.get(current) + line + "\n");
    }
  }
  const part = (heading: string) => (sections.get(heading.toLowerCase()) ?? "").trim();
  const list = (heading: string) =>
    part(heading)
      .split("\n")
      .map((l) => l.replace(/^\s*[-*]\s+/, "").trim())
      .filter(Boolean);
  return {
    approvedSummary: part(HEADINGS.approvedSummary),
    approvedSearchTerms: list(HEADINGS.approvedSearchTerms),
    questions: list(HEADINGS.questions),
    avoid: list(HEADINGS.avoid),
  };
}

/**
 * The profile text the local model compares items with: the title, approved
 * summary, approved search terms, then any free text and sections the owner
 * added. The model reads only its first 512 tokens, so the short parts go
 * first. Questions and things to avoid are scored on their own (rank.ts). The
 * retired private description is left out.
 * It reads the file's current text, approved or not: local ranking never leaves the Mac.
 */
export function rankingText(text: string): string {
  const profile = parseProfile(text);
  const { title, free, others } = outsideTheParts(text);
  const parts: string[] = [];
  if (title) parts.push(title);
  if (profile.approvedSummary) parts.push(`## ${HEADINGS.approvedSummary}\n\n${profile.approvedSummary}`);
  if (profile.approvedSearchTerms.length) {
    parts.push(`## ${HEADINGS.approvedSearchTerms}\n\n${profile.approvedSearchTerms.map((t) => `- ${t}`).join("\n")}`);
  }
  parts.push(free, ...others);
  return parts.filter(Boolean).join("\n\n");
}

/**
 * What a profile holds outside the four parts: free text and sections the
 * owner added, without the title or the retired private description. A rewrite
 * gives it to the model so the owner's wording can be kept.
 */
export function otherText(text: string): string {
  const { free, others } = outsideTheParts(text);
  return [free, ...others].filter(Boolean).join("\n\n");
}

/** The title, the free text before the first "## " heading, and each section that is neither one of the four parts nor the retired one. Comments are left out. */
function outsideTheParts(text: string): { title: string | undefined; free: string; others: string[] } {
  const plain = (lines: string[]) => lines.join("\n").replace(/<!--[\s\S]*?-->/g, "").trim();
  const sections = splitSections(text);
  // Before the first "## " heading: the "# " title, and any free text (older profiles are free text only).
  const preamble = sections[0]?.heading === undefined ? plain(sections[0]!.lines) : "";
  const title = /^#\s+.+$/m.exec(preamble)?.[0];
  const free = title ? preamble.replace(title, "").trim() : preamble;
  const others = sections.filter((s) => s.heading !== undefined && !SKIPPED_HEADINGS.has(s.heading.toLowerCase())).map((s) => plain(s.lines));
  return { title: title?.trim(), free, others };
}

/**
 * Replaces the given parts in a profile file's text and leaves everything else
 * as the owner wrote it: the title, other sections, unknown sections and each
 * section's guidance comment. A part with no section yet gets one at the end.
 */
export function updateProfileText(text: string, updates: Partial<Profile>): string {
  const sections = splitSections(text);
  for (const [key, value] of Object.entries(updates) as [ProfilePart, string | string[]][]) {
    if (value === undefined) continue;
    const body = LIST_PARTS.has(key) ? (value as string[]).map((v) => `- ${v.trim()}`).join("\n") : (value as string).trim();
    const heading = HEADINGS[key];
    const section = sections.find((s) => s.heading?.toLowerCase() === heading.toLowerCase());
    if (section) {
      section.lines = [section.lines[0]!, ...guidance(section.lines.slice(1)), ...(body ? [body, ""] : [])];
    } else {
      const last = sections[sections.length - 1]!;
      while (last.lines.length > 1 && last.lines[last.lines.length - 1]!.trim() === "") last.lines.pop();
      last.lines.push("");
      sections.push({ heading, lines: [`## ${heading}`, "", ...(body ? [body, ""] : [])] });
    }
  }
  return sections.map((s) => s.lines.join("\n")).join("\n").trimEnd() + "\n";
}

type Section = { heading: string | undefined; lines: string[] };

/** The file cut at its "## " headings (outside comments). The first section is whatever comes before the first heading. */
function splitSections(text: string): Section[] {
  const sections: Section[] = [{ heading: undefined, lines: [] }];
  let inComment = false;
  for (const line of text.split("\n")) {
    const heading = inComment ? null : /^##\s+(.+?)\s*$/.exec(line);
    if (heading) sections.push({ heading: heading[1]!, lines: [line] });
    else sections[sections.length - 1]!.lines.push(line);
    const open = line.lastIndexOf("<!--");
    const close = line.lastIndexOf("-->");
    if (open > close) inComment = true;
    else if (close > open) inComment = false;
  }
  if (sections[0]!.lines.length === 0) sections.shift();
  return sections;
}

/** A section body's leading guidance comments, kept when its text is replaced: a blank line, the comments, a blank line. */
function guidance(body: string[]): string[] {
  const comments: string[] = [];
  let inComment = false;
  for (const line of body) {
    const t = line.trim();
    if (!inComment && t === "") continue;
    if (!inComment && !t.startsWith("<!--")) break;
    comments.push(line);
    if (t.includes("<!--")) inComment = true;
    if (t.includes("-->")) inComment = false;
  }
  return comments.length ? ["", ...comments, ""] : [""];
}
