// The starter set: free feeds followed when config.json lists no feeds, so the
// first day produces an edition. The owner can remove any of them on the
// Sources page. Any source type can be followed there by its address (see
// feeds/source-kinds.ts); the starter set adds two free paper sources.
import type { FeedConfig } from "./config.ts";

export const STARTER_SOURCES: FeedConfig[] = [
  { url: "https://simonwillison.net/atom/everything/", name: "Simon Willison's Weblog" },
  { url: "https://news.ycombinator.com/rss", name: "Hacker News" },
  { url: "https://lobste.rs/rss", name: "Lobsters" },
  { url: "https://huggingface.co/blog/feed.xml", name: "Hugging Face Blog" },
  { url: "https://huggingface.co/api/daily_papers", name: "Hugging Face daily papers" },
  { url: "https://rss.arxiv.org/rss/cs.IR", name: "arXiv cs.IR (information retrieval)" },
];
