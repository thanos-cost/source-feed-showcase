// The free search endpoints focused search runs every query on, beside
// Parallel: arXiv's API, GitHub repository search and Hacker News (Algolia).
// They are plain GET requests through the injected Fetcher, cost nothing and
// are paced to each service's published limit. Responses are read leniently.
import type { ItemType } from "../feeds/parse-feed.ts";
import { parseFeed } from "../feeds/parse-feed.ts";
import { parseHnAlgolia } from "../feeds/hn-algolia.ts";
import { list, obj, str } from "../feeds/json-fields.ts";
import type { Service } from "../feeds/source-kinds.ts";
import { markdownToText } from "../focused-search-prompt.ts";

export const FREE_SERVICES = ["arxiv", "github", "hn"] as const;
export type FreeService = (typeof FREE_SERVICES)[number];

/** The pacing service (MIN_INTERVAL_MS) each free endpoint belongs to. */
export const PACED_AS: Record<FreeService, Service> = { arxiv: "arxiv", github: "github-search", hn: "hn-algolia" };

export type FreeResult = { url: string; title: string; publishedAt: string | null; excerpt: string | null; type: ItemType };

/**
 * The request URL for one query. `since` asks only for results newer than that
 * moment (broad standing queries pass their last run); null asks for any date.
 */
export function freeSearchUrl(service: FreeService, query: string, opts: { results: number; since: Date | null }): string {
  // Each service would otherwise require every word, which found nothing for
  // typical 5-word queries (checked 2026-11-29). So any word may match, and the
  // service's relevance order puts results matching more of them first.
  const { results, since } = opts;
  const words = query.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}.-]/gu, "")).filter(Boolean);
  if (service === "arxiv") {
    const terms = [`(${words.map((w) => `all:${w}`).join(" OR ")})`];
    if (since) terms.push(`submittedDate:[${arxivStamp(since)} TO 999912312359]`);
    return `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(terms.join(" AND "))}&sortBy=relevance&max_results=${results}`;
  }
  if (service === "github") {
    // GitHub allows at most five OR operators, so six words.
    const any = words.slice(0, 6).join(" OR ");
    const q = since ? `${any} created:>=${since.toISOString().slice(0, 10)}` : any;
    return `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=${results}`;
  }
  const filter = since ? `&numericFilters=${encodeURIComponent(`created_at_i>${Math.floor(since.getTime() / 1000)}`)}` : "";
  const q = encodeURIComponent(query);
  return `https://hn.algolia.com/api/v1/search?query=${q}&tags=story&hitsPerPage=${results}&optionalWords=${q}${filter}`;
}

function arxivStamp(d: Date): string {
  return d.toISOString().slice(0, 16).replace(/[-T:]/g, "");
}

/** Read a free endpoint's response. Throws when it is not the expected shape; skips results without an http(s) link. */
export function readFreeResults(service: FreeService, body: string, url: string): FreeResult[] {
  if (service === "github") return readGithub(body);
  const feed = service === "arxiv" ? parseFeed(body) : parseHnAlgolia(body, url);
  const type: ItemType = service === "arxiv" ? "paper" : "discussion";
  return feed.entries.flatMap((e) =>
    httpUrl(e.url)
      ? [{ url: e.url, title: e.title, publishedAt: e.publishedAt?.toISOString() ?? null, excerpt: e.summary ? plain(e.summary) : null, type }]
      : [],
  );
}

/** Read a GitHub repository search response. Also used by Collect for repository search sources. */
export function readGithub(body: string): FreeResult[] {
  const items = obj(JSON.parse(body) as unknown)?.["items"];
  if (!Array.isArray(items)) throw new Error("Not a GitHub repository search response");
  const out: FreeResult[] = [];
  for (const raw of list(items)) {
    const repo = obj(raw);
    const link = str(repo?.["html_url"]);
    const name = str(repo?.["full_name"]);
    if (!link || !name || !httpUrl(link)) continue;
    const created = str(repo?.["created_at"]);
    const date = created ? new Date(created) : null;
    const description = str(repo?.["description"]);
    out.push({
      url: link,
      title: name,
      publishedAt: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
      excerpt: description ? plain(description) : null,
      type: "repository",
    });
  }
  return out;
}

function httpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function plain(text: string): string {
  return markdownToText(text.replace(/<[^>]*>/g, " ")).slice(0, 2000);
}
