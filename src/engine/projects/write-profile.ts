// Profile writing: a small model reads a project's own material and writes
// the profile's four parts. It writes the first profile of a switched-on
// project that has none, and writes a profile again when the project has
// changed a lot, keeping the text it replaces in the database.
// The summary and search terms it writes start approved (owner decision,
// 2026-11-30); an edit by the owner afterwards needs the owner's approval.
// Paid, so it runs only when switched on, with a key, under the monthly cap.
// When it cannot be done, nothing is written: a project without a profile has
// none for this run, and an existing profile stays as it is.
import type { Db } from "../db.ts";
import type { PaidConfig, ProjectConfig } from "../config.ts";
import type { ModelClient, ModelRequest } from "../model/model-client.ts";
import { formatProfile, formatRewrittenProfile, otherText, parseProfile, readProjectProfile, writeNewProfile, writeProfile, type Profile } from "../profile.ts";
import { buildProfileRequest, buildRewriteRequest, readProfileReply } from "../profile-prompt.ts";
import { costOfReply, maxCostOfRequest } from "../paid/prices.ts";
import { fitsUnderCap, recordPaidRequest } from "../paid/ledger.ts";
import type { CommandRunner } from "./command-runner.ts";
import { gatherMaterial, materialText, type ProjectMaterial } from "./project-material.ts";
import {
  APPROVABLE_PARTS,
  MAX_FAILED_DAYS,
  approve,
  checkWriteAttempts,
  clearFailedAttempts,
  keepReplacedText,
  profileVersion,
  projectFilesHash,
  recordBaseMaterial,
  recordFailedAttempt,
  storeProfile,
} from "./profile-upkeep.ts";

/**
 * off: the paid switch is off. no-key: no model key. cap: the monthly cap.
 * tried-today: today's request already failed. stopped: failed three days in a
 * row and stopped until the profile or project files change. failed: the
 * request failed. refused, malformed: the reply could not be used. edited: the
 * owner changed the profile file while the model was writing.
 */
export type NotWritten = "off" | "no-key" | "cap" | "tried-today" | "stopped" | "failed" | "refused" | "malformed" | "edited";

export type ProfileWriteResult =
  | { status: "written"; text: string; model: string; costUsd: number | null }
  /** reason: why, as the end of a plain sentence for the run log. stoppedNow: true on the failure that reached MAX_FAILED_DAYS. */
  | { status: NotWritten; reason: string; stoppedNow?: boolean };

export type ProfileWriting = {
  paid: PaidConfig;
  /** Absent when the owner has no model key. */
  model: ModelClient | undefined;
  commands: CommandRunner;
  date: string;
  month: string;
  now: Date;
};

export const STOPPED_REASON = "profile writing stopped after three failed days in a row; edit the profile or change the project's files to try again";
const TRIED_TODAY_REASON = "today's request already failed, and it is made once a day";

/**
 * True when a rewrite that was not written should count today's check as done.
 * Switch-off, missing key and monthly cap send no request, so turning them on
 * later the same day can rewrite right away.
 */
export function shouldMarkChecked(status: NotWritten): boolean {
  return status !== "off" && status !== "no-key" && status !== "cap";
}

/**
 * Writes the profile file of a project that has none (or only an empty file).
 * A request that was sent and gave nothing usable is not repeated until the
 * next day, and stops after three failed days in a row until the profile or
 * project files change.
 */
export async function writeFirstProfile(db: Db, project: ProjectConfig, deps: ProfileWriting, existingText?: string): Promise<ProfileWriteResult> {
  const asked = await requestProfile(db, project.id, deps, async () => {
    // git or gh failing does not stop a first profile: it is written from what could be read.
    const { material, toolsFailed } = await gatherMaterial(project, deps.commands);
    return {
      material,
      currentText: existingText ?? "",
      request: buildProfileRequest(project.name, material),
      // Material gathered without git or gh is not kept as the base: the daily check sets one on the first day both work.
      baseMaterial: toolsFailed.length ? undefined : material,
    };
  });
  if (asked.status !== "written") return asked;
  if (existingText !== undefined) {
    const existing = parseProfile(existingText);
    const mergedParts: Profile = {
      ...asked.parts,
      questions: mergeUnique(existing.questions, asked.parts.questions),
      avoid: mergeUnique(existing.avoid, asked.parts.avoid),
    };
    return replaceExistingProfile(db, project, existingText, formatProfile(project.name, mergedParts), asked, deps);
  }
  const text = formatProfile(project.name, asked.parts);
  return inOneStep(db, () => {
    recordWritten(db, project, text, asked.baseMaterial, deps);
    if (!writeNewProfile(project, text)) return { status: "failed", reason: "a profile file appeared while the profile was being written" };
    return { status: "written", text, model: asked.model, costUsd: asked.costUsd };
  });
}

function mergeUnique(existing: string[], added: string[]): string[] {
  const seen = new Set(existing.map((s) => s.toLowerCase()));
  const merged = [...existing];
  for (const item of added) {
    if (!seen.has(item.toLowerCase())) {
      seen.add(item.toLowerCase());
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Writes a project's profile again from its changed material. The model also
 * reads the current profile, to keep the owner's wording where it still fits.
 * The whole file is replaced; the text it held is kept in profile_history.
 * The page can save an edit while the model is writing, so the file is read
 * again first: if it is no longer the text the request was built from, nothing
 * is written and a later day's check tries again from the edited file.
 * The old text is committed to profile_history before the file is touched, so
 * stopping at any point after that cannot lose it.
 */
export async function rewriteProfile(db: Db, project: ProjectConfig, currentText: string, material: ProjectMaterial, deps: ProfileWriting): Promise<ProfileWriteResult> {
  const asked = await requestProfile(db, project.id, deps, () => ({
    material,
    currentText,
    request: buildRewriteRequest(project.name, material, parseProfile(currentText), otherText(currentText)),
    baseMaterial: material,
  }));
  if (asked.status !== "written") return asked;
  return replaceExistingProfile(db, project, currentText, formatRewrittenProfile(project.name, asked.parts, currentText), asked, deps);
}

type PreparedRequest = {
  material: ProjectMaterial;
  currentText: string;
  request: ModelRequest;
  baseMaterial: ProjectMaterial | undefined;
};

type WrittenReply = {
  status: "written";
  parts: Profile;
  model: string;
  costUsd: number | null;
  paidRequestId: number;
  baseMaterial: ProjectMaterial | undefined;
};

/** Checks switches, key and daily failure limits, sends the request, and records a failed attempt if the reply cannot be used. */
async function requestProfile(
  db: Db,
  projectId: string,
  deps: ProfileWriting,
  prepare: () => PreparedRequest | Promise<PreparedRequest>,
): Promise<WrittenReply | { status: NotWritten; reason: string; stoppedNow?: boolean }> {
  const blocked = cannotWrite(deps);
  if (blocked) return blocked;
  const { material, currentText, request, baseMaterial } = await prepare();
  const mHash = projectFilesHash(material);
  const pHash = profileVersion(currentText);
  const gate = checkWriteAttempts(db, projectId, deps.date, mHash, pHash);
  if (gate === "stopped") return { status: "stopped", reason: STOPPED_REASON };
  if (gate === "tried-today") return { status: "tried-today", reason: TRIED_TODAY_REASON };
  const asked = await ask(db, request, deps);
  if (asked.status === "failed" || asked.status === "refused" || asked.status === "malformed") {
    const failures = recordFailedAttempt(db, projectId, deps.date, mHash, pHash);
    return failures >= MAX_FAILED_DAYS ? { ...asked, stoppedNow: true } : asked;
  }
  if (asked.status !== "written") return asked;
  return { ...asked, baseMaterial };
}

/** Replaces an existing profile file only if untouched since the request was built, keeping the old text before touching disk. */
function replaceExistingProfile(
  db: Db,
  project: ProjectConfig,
  existingText: string,
  text: string,
  asked: WrittenReply,
  deps: ProfileWriting,
): ProfileWriteResult {
  if (readProjectProfile(project) !== existingText) return { status: "edited", reason: "the profile file was edited while the model was writing" };
  // Commit the profile row and replaced text before touching the file so stopping after this cannot lose the old text.
  storeProfile(db, project, existingText, deps.now);
  keepReplacedText(db, project.id, existingText, deps.now, asked.paidRequestId);
  writeProfile(project, text);
  return inOneStep(db, () => {
    recordWritten(db, project, text, asked.baseMaterial, deps);
    return { status: "written", text, model: asked.model, costUsd: asked.costUsd };
  });
}

function cannotWrite(deps: ProfileWriting): { status: NotWritten; reason: string } | undefined {
  if (!deps.paid.profiles) return { status: "off", reason: "profile writing is switched off (paid.profiles in config.json)" };
  if (!deps.model) return { status: "no-key", reason: "there is no ANTHROPIC_API_KEY in the secrets file" };
  return undefined;
}

type Asked =
  | { status: "written"; parts: Profile; model: string; costUsd: number | null; paidRequestId: number }
  | { status: NotWritten; reason: string };

/** Sends one paid request under the cap, records it in the ledger whatever comes back, and reads the reply. */
async function ask(db: Db, request: ModelRequest, deps: ProfileWriting): Promise<Asked> {
  const maxCostUsd = maxCostOfRequest(request.model, request);
  if (!fitsUnderCap(db, deps.month, deps.paid.monthlyCapUsd, maxCostUsd)) return { status: "cap", reason: "the monthly cap is reached" };
  let reply: unknown;
  let error: string | null = null;
  try {
    reply = await deps.model!.send(request);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const costUsd = error === null ? costOfReply(request.model, reply) : null;
  const paidRequestId = recordPaidRequest(db, {
    at: deps.now,
    month: deps.month,
    service: "anthropic",
    feature: "profiles",
    model: request.model,
    request,
    reply,
    error,
    costUsd,
    maxCostUsd,
  });
  if (error !== null) return { status: "failed", reason: `the request failed (${error})` };
  const outcome = readProfileReply(reply);
  if (outcome.status !== "written") return { status: outcome.status, reason: `the reply could not be used (${outcome.reason})` };
  return { status: "written", parts: outcome.parts, model: request.model, costUsd, paidRequestId };
}

/** The database's record of a profile just written: its text, both parts approved as written, and the material it came from (when that material can serve as a base). */
function recordWritten(db: Db, project: ProjectConfig, text: string, material: ProjectMaterial | undefined, deps: ProfileWriting): void {
  storeProfile(db, project, text, deps.now);
  const written = parseProfile(text);
  for (const part of APPROVABLE_PARTS) approve(db, project.id, written, part, deps.now);
  if (material) recordBaseMaterial(db, project.id, materialText(material), deps.date, deps.now);
  clearFailedAttempts(db, project.id);
}

/** Runs a profile's database records together, and for a first profile the file write with them: if any of it fails, the database keeps none of it. */
function inOneStep(db: Db, work: () => ProfileWriteResult): ProfileWriteResult {
  db.exec("BEGIN");
  try {
    const result = work();
    db.exec(result.status === "written" ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
