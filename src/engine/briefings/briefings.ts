// Explain, second level: a briefing written on demand when the owner expands an
// entry, then kept, so each is written once. Claude Haiku 5.5 writes it; the
// owner may ask once for a Claude Sonnet 5.5 rewrite, which reuses what was
// already read. Paid, so it runs only when briefings are switched on, a key is
// present and the request fits under the monthly cap. A failure changes
// nothing about the entry: it returns a plain message instead.
import type { Db } from "../db.ts";
import type { Fetcher } from "../net/fetcher.ts";
import type { ModelClient } from "../model/model-client.ts";
import type { PaidConfig } from "../config.ts";
import { approvedParts } from "../projects/profile-upkeep.ts";
import { parseProfile } from "../profile.ts";
import { wasShown } from "../reactions.ts";
import { costOfReply, formatUsd, maxCostOfRequest } from "../paid/prices.ts";
import { fitsUnderCap, recordPaidRequest } from "../paid/ledger.ts";
import { gatherReading, type Reading, type SourceLink } from "./gather.ts";
import { buildBriefingRequest, readBriefingReply, type BriefingSections } from "./briefing-prompt.ts";

export type Briefing = {
  model: string;
  /** True for the stronger model's rewrite. */
  rewrite: boolean;
  sections: BriefingSections;
  /** What the briefing relied on. */
  sources: SourceLink[];
  /** Whether any public discussion was found; when false the briefing says so. */
  foundDiscussion: boolean;
  costUsd: number | null;
  writtenAt: string;
};

export type BriefingDeps = {
  db: Db;
  fetcher: Fetcher;
  model: ModelClient | undefined;
  paid: PaidConfig;
  month: string;
  now: Date;
};

export type BriefingResult =
  | { ok: true; briefing: Briefing; requested: boolean }
  | { ok: false; status: 400 | 404 | 409 | 502; error: string };

type Row = { model: string; rewrite: number; sections: string; reading: string; cost_usd: number | null; written_at: string };

/** The briefing to show for an entry: the rewrite when there is one, else the first briefing, else null. */
export function currentBriefing(db: Db, profileId: string, itemId: number): Briefing | null {
  const row = db
    .prepare("SELECT * FROM briefings WHERE profile_id = ? AND item_id = ? ORDER BY rewrite DESC LIMIT 1")
    .get(profileId, itemId) as Row | undefined;
  return row ? toBriefing(row) : null;
}

/** Write (or return the kept) briefing for an entry shown to a profile. */
export async function requestBriefing(deps: BriefingDeps, profileId: string, itemId: number, rewrite: boolean): Promise<BriefingResult> {
  const { db } = deps;
  if (!wasShown(db, profileId, itemId)) return { ok: false, status: 404, error: "That item was not shown to that profile." };
  const kept = keptRow(db, profileId, itemId, rewrite);
  if (kept) return { ok: true, briefing: toBriefing(kept), requested: false };
  const first = rewrite ? keptRow(db, profileId, itemId, false) : undefined;
  if (rewrite && !first) return { ok: false, status: 409, error: "There is no briefing to rewrite yet." };

  if (!deps.paid.briefings) {
    return { ok: false, status: 409, error: 'Briefings are switched off. Switch them on in config.json ("paid": {"briefings": true}).' };
  }
  if (!deps.model) return { ok: false, status: 409, error: "There is no ANTHROPIC_API_KEY in the secrets file, so no briefing can be written." };
  const profile = db.prepare("SELECT text FROM profiles WHERE id = ?").get(profileId) as { text: string } | undefined;
  // Only a summary the owner approved in its current wording is sent (#73).
  const projectSummary = profile ? approvedParts(db, profileId, parseProfile(profile.text)).summary : null;
  if (!projectSummary) {
    return { ok: false, status: 409, error: "This project's profile has no approved summary, so nothing can be sent to write a briefing." };
  }
  const item = db
    .prepare("SELECT i.title, i.type, i.url, i.summary, COALESCE(s.name, s.url) AS source FROM items i JOIN sources s ON s.id = i.source_id WHERE i.id = ?")
    .get(itemId) as { title: string; type: string; url: string; summary: string | null; source: string };

  let reading: Reading;
  if (first) {
    reading = JSON.parse(first.reading) as Reading;
  } else {
    const read = await gatherReading(deps.fetcher, item);
    if ("error" in read) return { ok: false, status: 502, error: `The briefing could not be written: ${read.error}. Nothing was charged.` };
    reading = read.reading;
  }

  const request = buildBriefingRequest({
    projectSummary,
    item: { title: item.title, type: item.type, source: item.source, url: item.url, summary: item.summary },
    reading,
    ...(first ? { draft: JSON.parse(first.sections) as BriefingSections } : {}),
  });
  const maxCostUsd = maxCostOfRequest(request.model, request);
  if (!fitsUnderCap(db, deps.month, deps.paid.monthlyCapUsd, maxCostUsd)) {
    return {
      ok: false,
      status: 409,
      error: `The briefing was not written: it could take this month's spending over the ${formatUsd(deps.paid.monthlyCapUsd)} limit. Nothing was charged.`,
    };
  }

  let reply: unknown;
  let error: string | null = null;
  try {
    reply = await deps.model.send(request);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  const costUsd = error === null ? costOfReply(request.model, reply) : null;
  const outcome = error === null ? readBriefingReply(reply) : null;

  db.exec("BEGIN");
  try {
    const paidRequestId = recordPaidRequest(db, {
      at: deps.now,
      month: deps.month,
      service: "anthropic",
      feature: "briefings",
      model: request.model,
      request,
      reply,
      error,
      costUsd,
      maxCostUsd,
    });
    if (outcome?.status === "written") {
      db.prepare(
        `INSERT INTO briefings (profile_id, item_id, rewrite, model, sections, reading, cost_usd, paid_request_id, written_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(profileId, itemId, rewrite ? 1 : 0, request.model, JSON.stringify(outcome.sections), JSON.stringify(reading), costUsd, paidRequestId, deps.now.toISOString());
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  if (!outcome) return { ok: false, status: 502, error: "The briefing could not be written: the request to the model failed." };
  if (outcome.status !== "written") {
    const why = outcome.reason.startsWith("the reply stopped with max_tokens") ? "the model's reply was cut off" : outcome.reason;
    const charge = costUsd === null ? "" : ` That request cost ${formatUsd(costUsd)}.`;
    return { ok: false, status: 502, error: `The briefing could not be written: ${why}.${charge}` };
  }
  return { ok: true, briefing: toBriefing(keptRow(db, profileId, itemId, rewrite)!), requested: true };
}

function keptRow(db: Db, profileId: string, itemId: number, rewrite: boolean): Row | undefined {
  return db.prepare("SELECT * FROM briefings WHERE profile_id = ? AND item_id = ? AND rewrite = ?").get(profileId, itemId, rewrite ? 1 : 0) as
    | Row
    | undefined;
}

function toBriefing(row: Row): Briefing {
  const reading = JSON.parse(row.reading) as Reading;
  return {
    model: row.model,
    rewrite: row.rewrite === 1,
    sections: JSON.parse(row.sections) as BriefingSections,
    sources: reading.sources,
    foundDiscussion: reading.discussion !== null,
    costUsd: row.cost_usd,
    writtenAt: row.written_at,
  };
}
