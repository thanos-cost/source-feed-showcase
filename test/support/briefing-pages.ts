// Recorded pages for briefings (test/fixtures/pages, fetched 2026-11-29): the
// item pages, the free Hacker News search and item API, and the GitHub API.
// Shared by the tests and scripts/record-briefing-replies.ts.

/** A Show HN repository from the recorded HN feed: it has a discussion and repository facts. */
export const PEAT = {
  title: "Show HN: Peat, a fork of Neon's serverless Postgres, on Postgres 18 and 19",
  type: "discussion",
  source: "Hacker News",
  url: "https://github.com/Zabaca/peat",
  summary: null,
};

/** A short release note from the recorded Simon Willison feed: no discussion was found. */
export const DATASETTE_MCP = {
  title: "datasette-mcp 0.4",
  type: "article",
  source: "Simon Willison's Weblog",
  url: "https://simonwillison.net/2026/Nov/27/datasette-mcp/",
  summary: "Release: datasette-mcp 0.4 Fixed for compatibility with Datasette 1.0a44. Tags: model-context-protocol, datasette",
};

const hnSearch = (url: string) => `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(url)}&restrictSearchableAttributes=url&hitsPerPage=5`;

export const BRIEFING_PAGES: Record<string, string> = {
  [PEAT.url]: "pages/peat-github.html",
  [hnSearch(PEAT.url)]: "pages/hn-search-peat.json",
  "https://hn.algolia.com/api/v1/items/50682897": "pages/hn-item-50682897.json",
  "https://api.github.com/repos/Zabaca/peat": "pages/github-repo-peat.json",
  "https://api.github.com/repos/Zabaca/peat/issues?state=open&per_page=5": "pages/github-issues-peat.json",
  [DATASETTE_MCP.url]: "pages/simonwillison-datasette-mcp.html",
  [hnSearch(DATASETTE_MCP.url)]: "pages/hn-search-datasette-mcp.json",
};
