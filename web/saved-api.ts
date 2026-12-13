// The page's calls for Save. A save is a bookmark per project and item.
export function savedUrl(profileId: string, itemId: number): string {
  return `/api/saved/${encodeURIComponent(profileId)}/${itemId}`;
}

/** Save or remove an entry. Rejects if the server refuses. */
export async function setSaved(profileId: string, itemId: number, saved: boolean): Promise<void> {
  const res = await fetch(savedUrl(profileId, itemId), { method: saved ? "PUT" : "DELETE" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export function shortDate(date: Date): string {
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** A local calendar date such as "2026-11-29", shown as "29 Nov". */
export function shortDay(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
