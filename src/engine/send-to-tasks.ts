// Send to Desk: post one shown item to Desk's Add from Source Feed API. The text
// comes from the database, never from the page, so the page cannot send Desk
// anything the engine did not write or collect.
import type { Db } from "./db.ts";
import { wasShown } from "./reactions.ts";
import { plainText } from "./plain-text.ts";
import { currentBriefing } from "./briefings/briefings.ts";

/** What Desk's API takes. note, summary and briefing are left out when the item has none. */
export type DeskItem = {
  headline: string;
  link: string;
  note?: string;
  summary?: string;
  briefing?: string;
  /** The profile's name and its location folder. Left out when the profile has no folder. */
  project?: { name: string; folder: string };
};

/** sent: a new task. already: Desk had this link. down: Desk did not answer. refused: Desk answered with an error. */
export type SendResult = { result: "sent" } | { result: "already" } | { result: "down" } | { result: "refused"; error: string };

const SECTIONS = [
  ["Solves", "solves"],
  ["Try", "try"],
  ["Community", "community"],
  ["Evidence", "evidence"],
  ["Risks", "risks"],
] as const;

/** The item as Desk takes it, or undefined when the item was not shown to that profile. */
export function deskItem(db: Db, profileId: string, itemId: number, project?: { name: string; path: string }): DeskItem | undefined {
  if (!wasShown(db, profileId, itemId)) return undefined;
  const row = db
    .prepare(
      `SELECT i.title, i.url, i.summary,
              (SELECT n.text FROM notes n
                 JOIN edition_entries e ON e.edition_id = n.edition_id AND e.position = n.position
                 JOIN editions ed ON ed.id = e.edition_id
                WHERE ed.profile_id = ? AND e.item_id = i.id AND n.status = 'written'
                ORDER BY ed.date DESC LIMIT 1) AS note
       FROM items i WHERE i.id = ?`,
    )
    .get(profileId, itemId) as { title: string; url: string; summary: string | null; note: string | null } | undefined;
  if (!row) return undefined;
  const summary = plainText(row.summary);
  const briefing = currentBriefing(db, profileId, itemId);
  return {
    headline: row.title,
    link: row.url,
    ...(row.note ? { note: row.note } : {}),
    ...(summary ? { summary } : {}),
    ...(project?.name && project.path ? { project: { name: project.name, folder: project.path } } : {}),
    ...(briefing ? { briefing: SECTIONS.map(([label, key]) => `${label}:\n${briefing.sections[key]}`).join("\n\n") } : {}),
  };
}

/** Post the item to Desk and say what came of it. Never throws. */
export async function sendToDesk(deskUrl: string, item: DeskItem): Promise<SendResult> {
  let res: Response;
  try {
    res = await fetch(`${deskUrl}/api/source-feed/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(item),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return { result: "down" };
  }
  const body = (await res.json().catch(() => null)) as { created?: unknown; error?: unknown } | null;
  if (res.status === 201 || (res.status === 200 && body?.created === true)) return { result: "sent" };
  if (res.status === 200) return { result: "already" };
  if (res.status >= 500) return { result: "down" };
  return { result: "refused", error: typeof body?.error === "string" ? body.error : `Desk answered with HTTP ${res.status}.` };
}
