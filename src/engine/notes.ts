// Explain, first level: a two-line note per selected item, written by a small
// model. Paid, so it runs only when the owner has switched notes on, a key is
// present and the request fits under the monthly cap. A note never removes an
// item: without one, the entry shows the source's own summary.
import type { Db } from "./db.ts";
import type { ModelClient } from "./model/model-client.ts";
import type { PaidConfig } from "./config.ts";
import { parseProfile } from "./profile.ts";
import { approvedParts } from "./projects/profile-upkeep.ts";
import { plainText } from "./plain-text.ts";
import { buildNoteRequest, readNoteReply } from "./notes-prompt.ts";
import { costOfReply, maxCostOfRequest } from "./paid/prices.ts";
import { fitsUnderCap, recordPaidRequest } from "./paid/ledger.ts";

export type NotesReport = {
  /** Paid requests sent this run. */
  requests: number;
  written: number;
  /** Why note writing stopped early, or null when every waiting entry was tried. */
  stopped: null | "off" | "no-key" | "cap";
};

type Waiting = { editionId: number; position: number; profileId: string; profileText: string; title: string; type: string; source: string; summary: string | null };

export async function writeNotes(
  db: Db,
  opts: { paid: PaidConfig; model: ModelClient | undefined; profileIds: string[]; date: string; month: string; now: Date },
): Promise<NotesReport> {
  const report: NotesReport = { requests: 0, written: 0, stopped: null };
  if (!opts.paid.notes) return { ...report, stopped: "off" };
  if (!opts.model) return { ...report, stopped: "no-key" };

  const waiting = db
    .prepare(
      `SELECT e.id AS editionId, ee.position, e.profile_id AS profileId, p.text AS profileText, i.title, i.type, COALESCE(s.name, s.url) AS source, i.summary
       FROM editions e
       JOIN profiles p ON p.id = e.profile_id
       JOIN edition_entries ee ON ee.edition_id = e.id
       JOIN items i ON i.id = ee.item_id
       JOIN sources s ON s.id = i.source_id
       LEFT JOIN notes n ON n.edition_id = e.id AND n.position = ee.position
       WHERE e.date = ? AND n.edition_id IS NULL AND e.profile_id IN (SELECT value FROM json_each(?))
       ORDER BY p.name, ee.position`,
    )
    .all(opts.date, JSON.stringify(opts.profileIds)) as Waiting[];

  const insertNote = db.prepare(
    "INSERT INTO notes (edition_id, position, status, text, reason, paid_request_id) VALUES (?, ?, ?, ?, ?, ?)",
  );
  for (const entry of waiting) {
    // Only a summary the owner approved in its current wording is sent (#73).
    const projectSummary = approvedParts(db, entry.profileId, parseProfile(entry.profileText)).summary;
    if (!projectSummary) continue; // nothing approved to send; the entry keeps its source summary
    const request = buildNoteRequest({
      projectSummary,
      title: entry.title,
      type: entry.type,
      source: entry.source,
      summary: plainText(entry.summary, 2000),
    });
    const maxCostUsd = maxCostOfRequest(request.model, request);
    if (!fitsUnderCap(db, opts.month, opts.paid.monthlyCapUsd, maxCostUsd)) {
      report.stopped = "cap";
      break;
    }

    let reply: unknown;
    let error: string | null = null;
    try {
      reply = await opts.model.send(request);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    report.requests++;
    const costUsd = error === null ? costOfReply(request.model, reply) : null;
    const outcome = error === null ? readNoteReply(reply) : { status: "failed" as const, text: null, reason: error };

    db.exec("BEGIN");
    try {
      const paidRequestId = recordPaidRequest(db, {
        at: opts.now,
        month: opts.month,
        service: "anthropic",
        feature: "notes",
        model: request.model,
        request,
        reply,
        error,
        costUsd,
        maxCostUsd,
      });
      insertNote.run(entry.editionId, entry.position, outcome.status, outcome.text, "reason" in outcome ? outcome.reason : null, paidRequestId);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    if (outcome.status === "written") report.written++;
  }
  return report;
}
