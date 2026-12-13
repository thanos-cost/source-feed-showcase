// New GitHub repositories for each switched-on profile's approved search terms
// (user story 20). Each term is a followed source whose address is a GitHub
// repository search, so Collect reads it with the guarded fetcher and it has
// health, retry delays and pacing like any other source. Its items are
// repositories in the shared pool. Terms are read only through approvedParts()
// (#73): a term the owner has not approved in its current wording never
// leaves the Mac, even when its source is still followed.
import type { Db } from "./db.ts";
import type { FeedConfig } from "./config.ts";
import { parseProfile } from "./profile.ts";
import { approvedParts } from "./projects/profile-upkeep.ts";

const SEARCH = "https://api.github.com/search/repositories";
/** How far back the first search of a term looks. */
export const FIRST_SEARCH_DAYS = 7;

/** The followed address of one term's search: stable, without a date. */
export function repositorySearchAddress(term: string): string {
  return `${SEARCH}?q=${encodeURIComponent(term)}`;
}

export function isRepositorySearch(url: string): boolean {
  return url.startsWith(`${SEARCH}?`);
}

/**
 * The address actually fetched: the term, limited to repositories created on
 * or after the day of the last successful search, or FIRST_SEARCH_DAYS back.
 */
export function repositorySearchRequest(address: string, lastSuccessAt: string | null, now: Date): string {
  const term = new URL(address).searchParams.get("q") ?? "";
  const since = lastSuccessAt ? new Date(lastSuccessAt) : new Date(now.getTime() - FIRST_SEARCH_DAYS * 24 * 60 * 60 * 1000);
  return `${SEARCH}?q=${encodeURIComponent(`${term} created:>=${since.toISOString().slice(0, 10)}`)}`;
}

/** The searches the switched-on profiles' approved terms call for today, as sources to follow. */
export function repositorySearches(db: Db, profiles: { id: string; text: string }[]): FeedConfig[] {
  const terms = new Set(profiles.flatMap((p) => approvedParts(db, p.id, parseProfile(p.text)).searchTerms.map((t) => t.trim()).filter(Boolean)));
  return [...terms].map((term) => ({ url: repositorySearchAddress(term), name: `GitHub repositories: ${term}` }));
}
