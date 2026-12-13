// Profile upkeep: the approvals of what may be sent out, the daily check for a
// project that has changed a lot, and the profile texts a rewrite replaced.
// The profile file stays the source of the text; the database records the rest.
import { createHash } from "node:crypto";
import type { Db } from "../db.ts";
import type { ProjectConfig } from "../config.ts";
import { readProjectProfile, type Profile } from "../profile.ts";
import type { CommandRunner } from "./command-runner.ts";
import { gatherMaterial, materialText, projectFilesText, type ProjectMaterial } from "./project-material.ts";

export type ApprovablePart = "summary" | "searchTerms";
export const APPROVABLE_PARTS: readonly ApprovablePart[] = ["summary", "searchTerms"];

/** empty: nothing written. unapproved: written, never approved. changed: approved once, edited since. */
export type ApprovalStatus = "empty" | "unapproved" | "approved" | "changed";
export type Approval = { status: ApprovalStatus; approvedAt: string | null };

/** Share of distinct lines that differ between the kept project material and today's, at or above which the profile is rewritten. */
export const BIG_CHANGE = 0.5;

/** Stop repeating paid profile-writing requests after this many failed days in a row. */
export const MAX_FAILED_DAYS = 3;

/** Stores a project's profile row with the file's current text, so the row exists before anything refers to it. */
export function storeProfile(db: Db, project: ProjectConfig, text: string, now: Date): void {
  db.prepare(
    `INSERT INTO profiles (id, name, kind, location, text, updated_at) VALUES (?, ?, 'project', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, location = excluded.location,
       text = excluded.text, updated_at = CASE WHEN text = excluded.text THEN updated_at ELSE excluded.updated_at END`,
  ).run(project.id, project.name, project.path, text, now.toISOString());
}

function fingerprint(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** A short fingerprint of a profile file's text, so a page edit made from an old copy is refused. */
export function profileVersion(text: string): string {
  return fingerprint(text);
}

/** A short fingerprint of the project's own files (README, context documents, dependencies), ignoring git and gh output. */
export function projectFilesHash(material: ProjectMaterial): string {
  return fingerprint(projectFilesText(material));
}

function partText(profile: Profile, part: ApprovablePart): string {
  return part === "summary" ? profile.approvedSummary.trim() : profile.approvedSearchTerms.join("\n");
}

function lastApproval(db: Db, profileId: string, part: ApprovablePart) {
  return db
    .prepare("SELECT text, approved_at FROM profile_approvals WHERE profile_id = ? AND part = ? ORDER BY id DESC LIMIT 1")
    .get(profileId, part) as { text: string; approved_at: string } | undefined;
}

/** Whether the summary or search terms now in the file are the exact text that was approved. */
export function approvalOf(db: Db, profileId: string, profile: Profile, part: ApprovablePart): Approval {
  const text = partText(profile, part);
  const last = lastApproval(db, profileId, part);
  if (!text) return { status: "empty", approvedAt: null };
  if (!last) return { status: "unapproved", approvedAt: null };
  return last.text === text ? { status: "approved", approvedAt: last.approved_at } : { status: "changed", approvedAt: last.approved_at };
}

/**
 * Approval of a part as it now stands in the file. Called from the page's
 * approve action, and by profile writing for text the model has just written
 * (write-profile.ts): the owner decided that text starts approved. Nothing
 * else approves, so an edit always needs the owner. Returns false when the part is empty.
 */
export function approve(db: Db, profileId: string, profile: Profile, part: ApprovablePart, now: Date): boolean {
  const text = partText(profile, part);
  if (!text) return false;
  db.prepare("INSERT INTO profile_approvals (profile_id, part, text, approved_at) VALUES (?, ?, ?, ?)").run(
    profileId,
    part,
    text,
    now.toISOString(),
  );
  return true;
}

/**
 * What may leave the Mac for this profile: the summary and search terms only
 * while they match what was approved. Anything else is withheld.
 */
export function approvedParts(db: Db, profileId: string, profile: Profile): { summary: string | null; searchTerms: string[] } {
  return {
    summary: approvalOf(db, profileId, profile, "summary").status === "approved" ? profile.approvedSummary.trim() : null,
    searchTerms: approvalOf(db, profileId, profile, "searchTerms").status === "approved" ? profile.approvedSearchTerms : [],
  };
}

/**
 * Keeps the project material a profile was just written from, as the base a
 * later day's material is compared with, and counts today's check as done.
 * A redraft offer from before profiles were rewritten is closed.
 */
export function recordBaseMaterial(db: Db, profileId: string, material: string, date: string, now: Date): void {
  db.prepare("UPDATE profile_drafts SET status = 'superseded' WHERE profile_id = ? AND status = 'offered'").run(profileId);
  db.prepare("INSERT INTO profile_drafts (profile_id, description, drafted_at, status) VALUES (?, ?, ?, 'base')").run(
    profileId,
    material.trim(),
    now.toISOString(),
  );
  markChecked(db, profileId, date);
}

export function markChecked(db: Db, profileId: string, date: string): void {
  db.prepare(
    `INSERT INTO profile_draft_checks (profile_id, checked_on) VALUES (?, ?)
     ON CONFLICT(profile_id) DO UPDATE SET checked_on = excluded.checked_on`,
  ).run(profileId, date);
}

/**
 * The material today's is compared with: what the profile was last written
 * from (base), or, from before profiles were rewritten, a redraft the owner
 * accepted or turned down (a turned-down change is not acted on again).
 */
function baseMaterial(db: Db, profileId: string) {
  return db
    .prepare("SELECT description AS material FROM profile_drafts WHERE profile_id = ? AND status IN ('base', 'accepted', 'dismissed') ORDER BY id DESC LIMIT 1")
    .get(profileId) as { material: string } | undefined;
}

/**
 * Once a day per profile, gathers the project's material again and compares it
 * with the base. Returns the fresh material when the project has changed a
 * lot, so the caller can rewrite the profile; nothing is written here but the
 * day's check. A rewrite that cannot be made leaves the base as it is, so the
 * next day's check finds the same change and tries again. On a day git or gh
 * cannot be asked, nothing is compared and the base is left alone.
 */
export async function changedALot(db: Db, project: ProjectConfig, commands: CommandRunner, date: string, now: Date): Promise<ProjectMaterial | undefined> {
  const checked = db.prepare("SELECT checked_on FROM profile_draft_checks WHERE profile_id = ?").get(project.id) as
    | { checked_on: string }
    | undefined;
  if (checked?.checked_on === date) return undefined;
  const { material, toolsFailed } = await gatherMaterial(project, commands);
  // Without git or gh the titles are missing, not gone: comparing would read an outage as a big change,
  // and keeping the material as the base would read the tools' return as another. Tomorrow checks again.
  if (toolsFailed.length) {
    markChecked(db, project.id, date);
    return undefined;
  }
  const fresh = materialText(material).trim();
  const base = baseMaterial(db, project.id);
  if (!base) {
    // A profile the owner wrote by hand, or one from before material was kept: today's material becomes the base.
    db.prepare("INSERT INTO profile_drafts (profile_id, description, drafted_at, status) VALUES (?, ?, ?, 'base')").run(
      project.id,
      fresh,
      now.toISOString(),
    );
    markChecked(db, project.id, date);
    return undefined;
  }
  const change = materialChange(base.material, fresh);
  if (change < BIG_CHANGE) {
    markChecked(db, project.id, date);
    return undefined;
  }
  return material;
}

/** Share of distinct non-blank lines found in only one of the two texts. 0 = same lines, 1 = nothing in common. */
export function materialChange(before: string, after: string): number {
  const lines = (t: string) => new Set(t.split("\n").map((l) => l.trim()).filter(Boolean));
  const a = lines(before);
  const b = lines(after);
  const union = new Set([...a, ...b]);
  if (union.size === 0) return 0;
  let shared = 0;
  for (const l of a) if (b.has(l)) shared++;
  return Math.round(((union.size - shared) / union.size) * 100) / 100;
}

/** Keeps the full text of a profile file a rewrite is about to replace, so it is never lost. Called, and committed, before the file is written. */
export function keepReplacedText(db: Db, profileId: string, text: string, now: Date, paidRequestId: number): void {
  db.prepare("INSERT INTO profile_history (profile_id, text, replaced_at, paid_request_id) VALUES (?, ?, ?, ?)").run(
    profileId,
    text,
    now.toISOString(),
    paidRequestId,
  );
}

/** Clears recorded failed profile-writing attempts for a project (after a successful write, or when its inputs changed). */
export function clearFailedAttempts(db: Db, profileId: string): void {
  db.prepare("DELETE FROM profile_write_attempts WHERE profile_id = ?").run(profileId);
}

type WriteAttemptRow = {
  attemptedOn: string;
  consecutiveFailures: number;
  materialHash: string | null;
  profileHash: string | null;
};

function readWriteAttempt(db: Db, profileId: string): WriteAttemptRow | undefined {
  return db
    .prepare(
      "SELECT attempted_on AS attemptedOn, consecutive_failures AS consecutiveFailures, material_hash AS materialHash, profile_hash AS profileHash FROM profile_write_attempts WHERE profile_id = ?",
    )
    .get(profileId) as WriteAttemptRow | undefined;
}

/**
 * True when profile writing has stopped for this project after MAX_FAILED_DAYS
 * consecutive failed days, and the owner has not edited the profile file on disk since.
 */
export function isProfileWriteStopped(db: Db, project: ProjectConfig): boolean {
  const row = readWriteAttempt(db, project.id);
  if (!row || row.consecutiveFailures < MAX_FAILED_DAYS) return false;
  if (row.profileHash !== null && row.profileHash !== profileVersion(readProjectProfile(project) ?? "")) return false;
  return true;
}

/**
 * Checks whether today's profile-writing request may be sent. If the project's
 * material or the profile file changed since the last failure, clears the
 * failure count and allows trying again.
 */
export function checkWriteAttempts(
  db: Db,
  profileId: string,
  date: string,
  currentMaterialHash: string,
  currentProfileHash: string,
): "ok" | "tried-today" | "stopped" {
  const row = readWriteAttempt(db, profileId);
  if (!row) return "ok";
  if ((row.materialHash !== null && row.materialHash !== currentMaterialHash) || (row.profileHash !== null && row.profileHash !== currentProfileHash)) {
    clearFailedAttempts(db, profileId);
    return "ok";
  }
  if (row.consecutiveFailures >= MAX_FAILED_DAYS) return "stopped";
  if (row.attemptedOn === date) return "tried-today";
  return "ok";
}

/** Records that today's profile-writing request was sent and gave nothing usable; returns the new consecutive failed-day count. */
export function recordFailedAttempt(db: Db, profileId: string, date: string, mHash: string, pHash: string): number {
  const row = readWriteAttempt(db, profileId);
  const sameInputs =
    row !== undefined &&
    (row.materialHash === null || row.materialHash === mHash) &&
    (row.profileHash === null || row.profileHash === pHash);
  const nextCount = sameInputs ? (row.attemptedOn === date ? row.consecutiveFailures : row.consecutiveFailures + 1) : 1;
  db.prepare(
    `INSERT INTO profile_write_attempts (profile_id, attempted_on, consecutive_failures, material_hash, profile_hash)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(profile_id) DO UPDATE SET
       attempted_on = excluded.attempted_on,
       consecutive_failures = excluded.consecutive_failures,
       material_hash = excluded.material_hash,
       profile_hash = excluded.profile_hash`,
  ).run(profileId, date, nextCount, mHash, pHash);
  return nextCount;
}
