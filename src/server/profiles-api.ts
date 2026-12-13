// The Profiles page's interface for one profile: read it, edit it, approve its
// summary or search terms. The profile file is
// read on every request, so edits made in the file and on the page stay in step.
import type { Db } from "../engine/db.ts";
import type { Clock } from "../engine/clock.ts";
import { readConfig, type ProjectConfig } from "../engine/config.ts";
import { parseProfile, profilePath, readProjectProfile, updateProfileText, writeProfile, type Profile } from "../engine/profile.ts";
import { discoverProjects } from "../engine/projects/discover.ts";
import {
  APPROVABLE_PARTS,
  approvalOf,
  approve,
  clearFailedAttempts,
  profileVersion,
  storeProfile,
  type ApprovablePart,
} from "../engine/projects/profile-upkeep.ts";
import type { ProfileView } from "../../web/api-types.ts";

type Result = { status: 200 | 400 | 404 | 409; body: unknown };

const TEXT_PARTS = ["approvedSummary"] as const;
const LIST_PARTS = ["approvedSearchTerms", "questions", "avoid"] as const;
const MAX_PART = 8000;

function findProject(dataDir: string, id: string): ProjectConfig | undefined {
  return discoverProjects(readConfig(dataDir).projectsFolder).find((p) => p.id === id);
}

function notFound(): Result {
  return { status: 404, body: { error: "No profile file for that project. Switch its feed on, and the next run writes one." } };
}

function view(db: Db, project: ProjectConfig, text: string): ProfileView {
  const profile = parseProfile(text);
  return {
    id: project.id,
    name: project.name,
    file: profilePath(project),
    version: profileVersion(text),
    parts: profile,
    approval: { summary: approvalOf(db, project.id, profile, "summary"), searchTerms: approvalOf(db, project.id, profile, "searchTerms") },
  };
}

export function profileView(db: Db, dataDir: string, id: string): Result {
  const project = findProject(dataDir, id);
  const text = project && readProjectProfile(project);
  if (!project || text === undefined) return notFound();
  return { status: 200, body: view(db, project, text) };
}

function conflict(db: Db, project: ProjectConfig, text: string): Result {
  return {
    status: 409,
    body: { error: "The profile file changed since the page loaded it. Nothing was saved.", profile: view(db, project, text) },
  };
}

/** The parts in an edit request, checked. Returns an error message for anything malformed. */
function readParts(input: unknown): Partial<Profile> | string {
  if (!input || typeof input !== "object") return "Expected parts to change.";
  const parts: Partial<Profile> = {};
  for (const [key, value] of Object.entries(input)) {
    if ((TEXT_PARTS as readonly string[]).includes(key)) {
      if (typeof value !== "string" || value.length > MAX_PART) return `${key} must be text.`;
      parts[key as (typeof TEXT_PARTS)[number]] = value;
    } else if ((LIST_PARTS as readonly string[]).includes(key)) {
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) return `${key} must be a list of text.`;
      const lines = (value as string[]).flatMap((v) => v.split("\n")).map((v) => v.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);
      if (lines.join("\n").length > MAX_PART) return `${key} is too long.`;
      parts[key as (typeof LIST_PARTS)[number]] = lines;
    } else {
      return `Unknown part: ${key}`;
    }
  }
  // A heading inside a part would split the file into new sections.
  for (const value of Object.values(parts)) {
    const lines = Array.isArray(value) ? value : value.split("\n");
    if (lines.some((l) => /^\s*##\s/.test(l))) return 'A part cannot contain a line starting with "## ".';
  }
  return parts;
}

/** POST /api/profiles/:id: writes the changed parts into the profile file, if the page's copy is current. */
export function editProfile(db: Db, dataDir: string, clock: Clock, id: string, input: unknown): Result {
  const project = findProject(dataDir, id);
  const text = project && readProjectProfile(project);
  if (!project || text === undefined) return notFound();
  const { version, parts } = (input ?? {}) as { version?: unknown; parts?: unknown };
  if (typeof version !== "string") return { status: 400, body: { error: "Expected the version of the profile being edited." } };
  const checked = readParts(parts);
  if (typeof checked === "string") return { status: 400, body: { error: checked } };
  if (version !== profileVersion(text)) return conflict(db, project, text);
  const updated = updateProfileText(text, checked);
  if (updated !== text) {
    writeProfile(project, updated);
    storeProfile(db, project, updated, clock.now());
    clearFailedAttempts(db, id);
  }
  return { status: 200, body: view(db, project, updated) };
}

/** POST /api/profiles/:id/approve: the owner approves the summary or search terms as they stand in the file. */
export function approveProfilePart(db: Db, dataDir: string, clock: Clock, id: string, input: unknown): Result {
  const project = findProject(dataDir, id);
  const text = project && readProjectProfile(project);
  if (!project || text === undefined) return notFound();
  const { version, part } = (input ?? {}) as { version?: unknown; part?: unknown };
  if (typeof version !== "string" || !APPROVABLE_PARTS.includes(part as ApprovablePart)) {
    return { status: 400, body: { error: 'Expected the version and a part of "summary" or "searchTerms".' } };
  }
  if (version !== profileVersion(text)) return conflict(db, project, text);
  storeProfile(db, project, text, clock.now());
  if (!approve(db, id, parseProfile(text), part as ApprovablePart, clock.now())) {
    return { status: 400, body: { error: "There is nothing written there to approve." } };
  }
  return { status: 200, body: view(db, project, text) };
}
