// Before a briefing is written, the engine reads the item and its public
// discussion itself, through the Fetcher, at no cost: the item's page, its
// Hacker News thread (found through the free HN search API) and, for a GitHub
// repository, its stars and open issues (the free GitHub API). Only the page
// is required; a missing thread or repository is simply recorded as not found.
import type { Fetcher } from "../net/fetcher.ts";
import { plainText } from "../plain-text.ts";

export type SourceLink = { label: string; url: string };

export type Discussion = {
  url: string;
  title: string;
  points: number | null;
  comments: number | null;
  /** The first top-level comments, as plain text. */
  excerpts: string[];
};

export type RepositoryFacts = {
  url: string;
  description: string | null;
  stars: number | null;
  forks: number | null;
  openIssues: number | null;
  license: string | null;
  lastPushAt: string | null;
  /** Titles of recent open issues (pull requests left out). */
  recentIssues: string[];
};

/** What the engine read about one item. Stored with the briefing so a rewrite reuses it. */
export type Reading = {
  pageText: string;
  discussion: Discussion | null;
  repository: RepositoryFacts | null;
  /** What the briefing relied on, in the order read. */
  sources: SourceLink[];
};

export const PAGE_CHARS = 12_000;
const COMMENT_CHARS = 500;
const MAX_COMMENTS = 10;

export async function gatherReading(fetcher: Fetcher, item: { url: string }): Promise<{ reading: Reading } | { error: string }> {
  let html: string;
  try {
    html = await fetcher.fetchText(item.url);
  } catch {
    return { error: "the item's page did not load" };
  }
  const pageText = articleText(html, PAGE_CHARS);
  if (!pageText) return { error: "the item's page had no readable text" };
  const sources: SourceLink[] = [{ label: "The item's page", url: item.url }];

  const [discussion, repository] = await Promise.all([hackerNewsDiscussion(fetcher, item.url), gitHubFacts(fetcher, item.url)]);
  if (discussion) sources.push({ label: "Hacker News discussion", url: discussion.url });
  if (repository) sources.push({ label: "GitHub repository facts", url: repository.url });
  return { reading: { pageText, discussion, repository, sources } };
}

/** The readable text of a page: the article or main element when there is one, without scripts, menus and footers. */
export function articleText(html: string, maxChars: number): string | null {
  if (!/<[a-z!]/i.test(html)) return plainText(html, maxChars);
  let body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, " ");
  const part = (tag: string) => {
    const start = body.search(new RegExp(`<${tag}\\b`, "i"));
    const end = body.toLowerCase().lastIndexOf(`</${tag}>`);
    return start >= 0 && end > start ? body.slice(start, end) : null;
  };
  body = part("article") ?? part("main") ?? part("body") ?? body;
  return plainText(body, maxChars);
}

const HN_SEARCH = "https://hn.algolia.com/api/v1/search";
const HN_ITEM = "https://hn.algolia.com/api/v1/items/";

async function hackerNewsDiscussion(fetcher: Fetcher, url: string): Promise<Discussion | null> {
  try {
    let id = /^https:\/\/news\.ycombinator\.com\/item\?id=(\d+)/.exec(url)?.[1];
    if (!id) {
      const search = JSON.parse(
        await fetcher.fetchText(`${HN_SEARCH}?query=${encodeURIComponent(url)}&restrictSearchableAttributes=url&hitsPerPage=5`),
      ) as { hits?: { objectID?: unknown; url?: unknown; num_comments?: unknown }[] };
      const same = (search.hits ?? []).filter((h) => typeof h.url === "string" && sameUrl(h.url, url) && typeof h.objectID === "string");
      same.sort((a, b) => num(b.num_comments) - num(a.num_comments));
      id = same[0]?.objectID as string | undefined;
    }
    if (!id || !/^\d+$/.test(id)) return null;
    const story = JSON.parse(await fetcher.fetchText(`${HN_ITEM}${id}`)) as {
      title?: unknown;
      points?: unknown;
      children?: { text?: unknown; type?: unknown }[];
    };
    const excerpts = (story.children ?? [])
      .filter((c) => c && c.type === "comment" && typeof c.text === "string")
      .slice(0, MAX_COMMENTS)
      .map((c) => plainText(c.text as string, COMMENT_CHARS))
      .filter((t): t is string => !!t);
    return {
      url: `https://news.ycombinator.com/item?id=${id}`,
      title: typeof story.title === "string" ? story.title : "",
      points: typeof story.points === "number" ? story.points : null,
      comments: countComments(story.children),
      excerpts,
    };
  } catch {
    return null;
  }
}

function countComments(children: unknown): number | null {
  if (!Array.isArray(children)) return null;
  return children.reduce((n: number, c: { children?: unknown }) => n + 1 + (countComments(c?.children) ?? 0), 0);
}

const NOT_REPOS = new Set(["orgs", "topics", "collections", "sponsors", "features", "marketplace", "settings", "explore", "about", "login"]);

async function gitHubFacts(fetcher: Fetcher, url: string): Promise<RepositoryFacts | null> {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:[/?#]|$)/.exec(url);
  if (!m || NOT_REPOS.has(m[1]!.toLowerCase())) return null;
  const api = `https://api.github.com/repos/${m[1]}/${m[2]}`;
  try {
    const repo = JSON.parse(await fetcher.fetchText(api)) as Record<string, unknown>;
    let recentIssues: string[] = [];
    try {
      const issues = JSON.parse(await fetcher.fetchText(`${api}/issues?state=open&per_page=5`)) as Record<string, unknown>[];
      recentIssues = issues.filter((i) => !i["pull_request"] && typeof i["title"] === "string").map((i) => i["title"] as string);
    } catch {
      // The repository facts are still useful without the issue titles.
    }
    const license = repo["license"] as { spdx_id?: unknown } | null | undefined;
    return {
      url: typeof repo["html_url"] === "string" ? (repo["html_url"] as string) : `https://github.com/${m[1]}/${m[2]}`,
      description: typeof repo["description"] === "string" ? (repo["description"] as string) : null,
      stars: numOrNull(repo["stargazers_count"]),
      forks: numOrNull(repo["forks_count"]),
      openIssues: numOrNull(repo["open_issues_count"]),
      license: typeof license?.spdx_id === "string" ? license.spdx_id : null,
      lastPushAt: typeof repo["pushed_at"] === "string" ? (repo["pushed_at"] as string) : null,
      recentIssues,
    };
  } catch {
    return null;
  }
}

function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) => u.replace(/^http:/, "https:").replace(/\/+$/, "").replace(/#.*$/, "");
  return norm(a) === norm(b);
}

const num = (v: unknown) => (typeof v === "number" ? v : 0);
const numOrNull = (v: unknown) => (typeof v === "number" ? v : null);
