// Hacker News through its Algolia search API (https://hn.algolia.com/api):
// /api/v1/search and /api/v1/search_by_date return {hits: [...]}. Each story
// becomes a discussion item linking to what it discusses, or to the Hacker
// News page when it links nowhere (Ask HN). Hits without a title are skipped.
import type { ParsedEntry, ParsedFeed } from "./parse-feed.ts";
import { list, obj, str } from "./json-fields.ts";

export function parseHnAlgolia(body: string, sourceUrl: string): ParsedFeed {
  const hits = obj(JSON.parse(body) as unknown)?.["hits"];
  if (!Array.isArray(hits)) throw new Error("Not a Hacker News search response");
  const entries: ParsedEntry[] = [];
  for (const raw of list(hits)) {
    const hit = obj(raw);
    const title = str(hit?.["title"]);
    const id = str(hit?.["objectID"]);
    if (!title || !id || !/^\d+$/.test(id)) continue;
    const entry: ParsedEntry = { title, url: str(hit?.["url"]) ?? `https://news.ycombinator.com/item?id=${id}`, type: "discussion" };
    const created = str(hit?.["created_at"]);
    const published = created ? new Date(created) : undefined;
    if (published && !Number.isNaN(published.getTime())) entry.publishedAt = published;
    const text = str(hit?.["story_text"]);
    if (text) entry.summary = text;
    entries.push(entry);
  }
  return { title: hnTitle(new URL(sourceUrl)), entries };
}

function hnTitle(url: URL): string {
  const query = url.searchParams.get("query");
  if (query) return `Hacker News search: ${query}`;
  if (url.searchParams.get("tags")?.split(",").includes("front_page")) return "Hacker News front page";
  return "Hacker News";
}
