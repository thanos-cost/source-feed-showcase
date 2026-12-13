// Which items a profile may be shown. Items from followed sources are shared by
// every profile. An item that only focused search brought in (items.search_only)
// is a candidate only for the profiles whose own searches found it. Ranking,
// the second stage's candidates and selection all use this one rule.

/**
 * SQL condition: the item aliased `item` is a candidate for the profile bound at
 * `profile` (a placeholder such as "?" or "?1").
 */
export function isCandidate(item: string, profile: string): string {
  return `(${item}.search_only = 0 OR ${item}.id IN (
    SELECT sr.item_id FROM search_results sr JOIN searches se ON se.id = sr.search_id WHERE se.profile_id = ${profile}))`;
}
