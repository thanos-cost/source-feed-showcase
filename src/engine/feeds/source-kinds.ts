// What kind of source a followed address is, decided from the address alone,
// so the owner follows any source type by pasting its URL. Each kind says how
// to read the response, what type its items are, and which service's
// published rate limit applies.
import { parseFeed, type ItemType, type ParsedFeed } from "./parse-feed.ts";
import { parseHfDailyPapers } from "./hf-daily-papers.ts";
import { parseHnAlgolia } from "./hn-algolia.ts";
import { readGithub } from "../search/free-search.ts";
import { isRepositorySearch, repositorySearchRequest } from "../repository-search.ts";

export type Service = keyof typeof MIN_INTERVAL_MS;

/**
 * Published rate limits, as the shortest gap between two requests to one service.
 * arXiv: one request every 3 s (https://info.arxiv.org/help/api/tou.html).
 * Hugging Face Hub, anonymous: 500 requests per 5 min (https://huggingface.co/docs/hub/rate-limits).
 * Hacker News Algolia search: 10,000 requests per hour (https://hn.algolia.com/api).
 * GitHub search API, unauthenticated: 10 requests per minute (https://docs.github.com/en/rest/search/search#rate-limit).
 * Plain feeds (GitHub releases.atom, YouTube channel feeds, podcasts, blogs) publish no limit;
 * each is fetched once per run.
 */
export const MIN_INTERVAL_MS = { arxiv: 3000, huggingface: 600, "hn-algolia": 360, "github-search": 6000 } as const;

export type SourceKind = {
  /** The item type every entry gets; undefined means the entry decides (a podcast episode), else "article". */
  type?: ItemType;
  service?: Service;
  parse(body: string, sourceUrl: string): ParsedFeed;
  /** The address to fetch, when it is not the followed address itself (a search bounded by date). */
  request?(sourceUrl: string, lastSuccessAt: string | null, now: Date): string;
};

const FEED: SourceKind = { parse: (body) => parseFeed(body) };

export function sourceKind(sourceUrl: string): SourceKind {
  const url = new URL(sourceUrl);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname;
  if (host === "arxiv.org" || host.endsWith(".arxiv.org")) {
    return { type: "paper", service: "arxiv", parse: (body) => arxivFeed(body, url) };
  }
  if (host === "huggingface.co" && path.startsWith("/api/daily_papers")) {
    return { type: "paper", service: "huggingface", parse: (body) => parseHfDailyPapers(body) };
  }
  if (host === "hn.algolia.com" && path.startsWith("/api/v1/search")) {
    return { type: "discussion", service: "hn-algolia", parse: parseHnAlgolia };
  }
  if (isRepositorySearch(sourceUrl)) {
    return { type: "repository", service: "github-search", parse: githubRepositories, request: repositorySearchRequest };
  }
  if (host === "news.ycombinator.com") return { ...FEED, type: "discussion" };
  const repo = /^\/([\w.-]+\/[\w.-]+)\/releases\.atom$/.exec(path);
  if (host === "github.com" && repo) return { type: "release", parse: (body) => releasesFeed(body, repo[1]!) };
  if (host === "youtube.com" && path === "/feeds/videos.xml") return { ...FEED, type: "video" };
  return FEED;
}

/** A GitHub repository search response as feed entries: one per repository, named owner/name. */
function githubRepositories(body: string): ParsedFeed {
  return {
    entries: readGithub(body).map((r) => ({
      title: r.title,
      url: r.url,
      ...(r.publishedAt ? { publishedAt: new Date(r.publishedAt) } : {}),
      ...(r.excerpt ? { summary: r.excerpt } : {}),
    })),
  };
}

/** The arXiv API names its feed after the raw query; name it after what is searched instead. */
function arxivFeed(body: string, url: URL): ParsedFeed {
  const feed = parseFeed(body);
  const query = url.searchParams.get("search_query") || url.searchParams.get("id_list");
  return url.pathname.startsWith("/api/query") && query ? { ...feed, title: `arXiv: ${query}` } : feed;
}

/** A release title is often just a version ("4.3.2"); prefix the repository so it says what was released. */
function releasesFeed(body: string, repo: string): ParsedFeed {
  const feed = parseFeed(body);
  return { ...feed, entries: feed.entries.map((e) => ({ ...e, title: `${repo} ${e.title}` })) };
}
