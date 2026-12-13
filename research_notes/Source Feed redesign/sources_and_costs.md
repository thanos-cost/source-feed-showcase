# Source Feed redesign: source catalogue and cost model

Researched 2026-11-27. Prices in USD.

## How to read this

Every fact carries a confidence tag:

- **[L]** live probe: I called the endpoint from this Mac on 2026-11-26/27 and saw the response or header.
- **[D]** official doc or pricing page fetched this session.
- **[S]** secondary source only (news article, third-party guide). Treat as a lead.
- **[U]** not verified this session (from memory or not found). Check before relying on it.

The one-paragraph picture: almost everything the feed needs is available free as feeds or keyless/free-key APIs. The whole pipeline (ingest, embed, rank) can run at $0, and the only unavoidable spend in a hosted setup is the LLM "why this matters" text, which is cents per user per month. Paid search is a rounding error at 5 queries/day and is covered by free monthly credits at several vendors.

Three findings that change the design:

1. **Reddit is effectively gone as a free source.** RSS ended 2026-11-13 and the public Data API ends March 2027.
2. **YouTube search is capped at 100 calls/day per project** (changed June 2026). Topic search on YouTube does not scale across users; channel RSS does.
3. **OpenAlex is now metered in dollars**, but the free key ($1/day) is ample for this workload.

---

## 1. Source catalogue by content type

"Targeted" means you can ask for a topic (search). "Followed" means subscription-style: you pull a fixed feed and filter locally.

### 1.1 Papers

| Source | Endpoint / format | Auth | Limits and terms | What you get | Targeted or followed |
|---|---|---|---|---|---|
| **arXiv RSS/Atom** | `https://rss.arxiv.org/rss/{cat}` or `/atom/{cat}`; combine with `+` (`cs.AI+cs.IR`) [D][L] | None | 1 request per 3 s, single connection, across all your machines [D]. Updated daily at midnight US Eastern; skips Sat/Sun [D][L]. Max 2000 items [D]. Sends `ETag` [L]. Metadata is CC0 [D]. | Title, full abstract, authors, announce type (new/cross/replace), arXiv id [L] | Followed (by category). Best bulk source. |
| **arXiv API** | `https://export.arxiv.org/api/query?search_query=...` Atom [L] | None | Same 3 s rule [D]. Users report 429s even under the limit in 2026 [S]. May store PDFs for personal/research use; may not re-serve them from your servers unless licence allows [D]. | Title, abstract, authors, categories, dates, PDF link | Targeted (keyword/field search, sort by date) |
| **OpenAlex** | `https://api.openalex.org/works?...` JSON [L] | Free key (effectively required) | **2026 change: usage-based pricing.** No key: $0.10/day shared with everyone on your IP [L]. Free key: $1/day, no card [D]. Prices: single entity lookup free; list+filter $0.10 per 1,000; search $1 per 1,000; semantic search $1 per 1,000; PDF/content download $10 per 1,000 [D]. So $1/day = 1,000 searches or 10,000 filter calls. Response headers report cost per call (`x-ratelimit-cost-usd: 0.001` for a search) [L]. Prepaid top-ups in $1 steps; Member plan $5,000/yr for $20/day [D]. Per-second limit not stated [U]. | Title, abstract (inverted index), authors, institutions, topics, citations, OA status, related works | Targeted (search, filter by topic/date/concept). Broadest coverage across fields. |
| **Semantic Scholar** | Graph API `/graph/v1/paper/search`, `/paper/search/bulk`; Recommendations `/recommendations/v1/papers` [D][L] | Free key (request by form) | With key: 1 request/s across all endpoints [D]. Without key: shared pool; my first unauthenticated call returned 429 [L], so treat keyless as unusable. Licence terms not read [U]. | Title, abstract, authors, venue, citation count, `openAccessPdf`; tldr and embeddings fields [U] | Targeted. **Recommendations endpoint is the standout**: POST `positivePaperIds` + `negativePaperIds`, up to 500 results; single-seed variant has `from=recent` or `all-cs` pool [L swagger]. Maps directly onto keep/skip feedback. Bulk search sorts by `publicationDate` [D]. |
| **Crossref** | `https://api.crossref.org/works?query=...` JSON [L] | None; add `mailto` for polite pool | Public: 1 query/s, 1 concurrent. Polite (mailto): 3 queries/s, 3 concurrent. DOI lookups 5/s and 10/s [D]. Header confirmed `x-rate-limit-limit: 1 / 1s` [L]. | Title, authors, journal, dates, references; abstracts often missing | Targeted. Use for DOI resolution and journal articles, not discovery. |
| **bioRxiv / medRxiv** | `https://api.biorxiv.org/details/{server}/{from}/{to}/{cursor}/json` [D][L] | None | Rate limit not documented [U]. 30 items per page (cursor paging) [D]. medRxiv returned 141 items for one day [L]. | Title, full abstract, authors, category, licence, version, JATS XML path [D] | Followed only (date range + category). **No keyword search** [D]; filter locally. |
| **Unpaywall** | `https://api.unpaywall.org/v2/{doi}?email=...` | Real email required (placeholder rejected) [L] | 100,000 calls/day [U]. | Best open-access PDF location for a DOI | Lookup only. Use on top-k items to find readable full text. |
| **Hugging Face Papers** (Papers-with-Code successor) | `https://huggingface.co/api/daily_papers?limit=N`; `https://huggingface.co/api/papers/search?q=...` JSON [L] | None | 500 requests per 5 min (`ratelimit-policy` header) [L]. Sends ETag [L]. Endpoint is not formally documented [U]. | Title, abstract (`summary`), authors, upvotes, comment count, AI summary and keywords, linked GitHub repo, submission date [L] | Both: daily curated list (followed) and search (targeted). ML only. |
| Papers with Code | Shut down July 2025; site redirects to Hugging Face Trending Papers; old API dead, no drop-in successor [S] | | | | |

Practical paper stack: arXiv category RSS (bulk, shared) + HF daily papers (popularity signal) + OpenAlex search per topic once a day (non-arXiv fields) + Semantic Scholar recommendations seeded by kept/skipped papers.

### 1.2 Articles and blogs

| Source | Endpoint / format | Auth | Limits and terms | What you get | Targeted or followed |
|---|---|---|---|---|---|
| **RSS/Atom (any site)** | Site feed | None | Use conditional GET (`If-None-Match`/`If-Modified-Since`); most feeds send ETag [L on several] | Title, date, author, summary or full text depending on site | Followed |
| **Sitemaps** | `/sitemap.xml` with `lastmod` | None | Respect robots.txt | URL + last-modified only; fetch page for text | Followed (fallback for sites with no feed) |
| **Hacker News, Algolia** | `https://hn.algolia.com/api/v1/search_by_date?query=...&tags=story&numericFilters=points>20` JSON [L] | None | No rate-limit headers returned [L]; published limit not confirmed (historically 10,000/hour per IP) [U] | Title, URL, points, comment count, author, timestamp [L] | **Targeted**, with popularity threshold. Best free discussion-ranked article finder. |
| **Hacker News, Firebase** | `https://hacker-news.firebaseio.com/v0/topstories.json`, `/item/{id}.json` [L] | None | No stated limit [U] | Story ids, then item detail | Followed (front page, new, best) |
| hnrss.org | RSS wrapper over HN search | None | Returned 502 when probed [L]. Do not depend on it; call Algolia directly. | | |
| **Lobsters** | `https://lobste.rs/t/{tag}.json` or `.rss`, `/hottest.json` [L] | None | No formal API or published limit [U]; sends ETag and Last-Modified [L]. Be gentle. | Title, URL, score, comment count, tags, description [L] | Followed by tag (tags are curated, high signal) |
| **dev.to (Forem)** | `https://dev.to/api/articles?tag=...&top=7` JSON [L] | None for reads | Limits not checked [U]; ETag [L] | Title, description, tags, reactions, comments, date [L] | Targeted by tag |
| **Substack** | `https://{pub}/feed` RSS [L] | None | Full text for free posts; paywalled posts truncated [U] | Title, full HTML, author, date | Followed per publication |
| **Medium** | `https://medium.com/feed/tag/{tag}`, `/feed/@user`, `/feed/{publication}` [L] | None | Snippets for member-only posts [U] | Title, snippet/HTML, author, date | Followed; tag feeds give weak topic targeting |
| **Newsletters as RSS** | kill-the-newsletter.com (site up [L]); open source, MIT, self-hostable [D] | None | Hosted limits/retention not documented [U]; some senders block the domain [U]. For deployment B, self-host or use your own inbound mail address. | Full email HTML as Atom entries | Followed |
| **Kagi Small Web** | Lists on GitHub: `smallweb.txt` (about 45,100 blog feeds [L]), `smallyt.txt`, `smallcomic.txt`; aggregated Atom feed `https://kagi.com/api/v1/smallweb/feed` [L]; OPML at `kagi.com/smallweb/opml` [D] | None | MIT licence [D]. Personal, non-commercial, human-written blogs only [D] | The list is a seed set of feeds; the Atom feed is recent posts | Followed. Good source of independent blogs; embed and filter locally. |
| **Reddit** | **Avoid.** RSS returned 404 and `.json` returned 403 [L]. Reddit ended RSS on 2026-11-13; new public API requests closed 2026-10-31; unregistered apps removed from 2027-01-12; public Data API ends March 2027; data access then needs the Developer Platform or a commercial deal [S, TechCrunch and others quoting Reddit]. Reported commercial tier about $12,000/yr minimum [S, unconfirmed]. I could not open Reddit's own announcement or policy pages (blocked) [U]. | | | | |
| Curated lists | awesome-* repos on GitHub (watch commits via Atom), OPML collections | None | | Links only | Followed |

### 1.3 Videos and podcasts

| Source | Endpoint / format | Auth | Limits and terms | What you get | Targeted or followed |
|---|---|---|---|---|---|
| **YouTube channel/playlist RSS** | `https://www.youtube.com/feeds/videos.xml?channel_id=UC...` or `?playlist_id=...` Atom [L] | None | No quota. Returns only the most recent uploads (about 15) [U] | Title, video id, publish date, description, thumbnail, views and rating in `media:community` | Followed. **Primary video source.** |
| **YouTube Data API v3** | `videos.list`, `channels.list`, `playlistItems.list`, `search.list` | API key | **Changed June 2026: granular quota buckets** [D]. Default: 10,000 units/day for most endpoints; `search.list` has its **own bucket of 100 calls/day** and now costs 1 unit per call (it was 100 units from the shared pool before) [D]. List reads cost 1 unit [D]. `captions.list` 50 units [D]. `captions.download` 200 units and needs OAuth plus edit permission on the video, so it is useless for other people's videos [D]. | Stats (views, likes), duration, tags, topic categories | Targeted via search, but only 100 searches/day per project. Use `videos.list` (1 unit, batch ids) to enrich RSS items with view counts. |
| **Transcripts, unofficial** | `youtube-transcript-api` (Python), `youtube-transcript` (npm), `yt-dlp --write-auto-subs --skip-download` | None | Uses an undocumented internal endpoint, no stability guarantee [D, library README]. YouTube blocks most cloud-provider IPs (`RequestBlocked`/`IpBlocked`) [D, README]. Subtitle requests now need a PO token for the `web` client [D, yt-dlp wiki]. Libraries broke for days to weeks in Dec 2025/Jan 2026 [S]. Scraping is against YouTube's Terms of Service [U, not re-read]. | Auto or manual captions with timestamps | Works acceptably from a home Mac (deployment A); **unreliable from a server (deployment B)** without residential proxies. Treat as best-effort enrichment for top-k only, never as a dependency. |
| **Conference talks** | Mostly conference YouTube channels (follow via RSS). Others: media.ccc.de feeds/API, InfoQ RSS, SlidesLive [U, none probed] | | | | Followed |
| **Vimeo** | Channel/user RSS e.g. `https://vimeo.com/channels/{name}/videos/rss` [L]; REST API needs OAuth token, free-tier limits not checked [U] | None for RSS | ETag and Last-Modified [L] | Title, description, date, thumbnail | Followed. Low priority. |
| **Podcast RSS** | Each show's feed | None | Conditional GET | Title, show notes, audio URL, duration, date; sometimes `<podcast:transcript>` link | Followed |
| **Podcast Index API** | `https://api.podcastindex.org/api/1.0/...`: `/search/byterm`, `/search/byperson`, `/episodes/byfeedid`, `/recent/episodes`, `/podcasts/trending`, `/podcasts/bytag` [D spec v1.12.1] | Free key + secret; signed headers (`X-Auth-Key`, `X-Auth-Date`, `Authorization` hash) [D] | Rate limit not stated in the spec [U]. Full feed database also downloadable (`podcastindex_feeds.db.tgz`) [D] | Feed and episode metadata, categories, `transcriptUrl` and `transcripts` fields when the publisher supplies them [D] | **Targeted** (search by term finds shows, not episode content) and followed |
| Transcript availability | A competitor claims under 1% of Podcast Index episodes carry a transcript [S, self-interested]. Assume you must transcribe. | | | | |

**Transcription cost (audio to text):**

| Option | Price | Notes |
|---|---|---|
| Local whisper.cpp / MLX on Apple Silicon | $0 | Not installed on this Mac, so not measured. Third-party figures: large-v3 about 2-3x real time on M1, 10-18x on M5 Pro; one SEO-style source, internally inconsistent [S, weak]. Benchmark on the real machine before planning around it. |
| OpenAI `gpt-4o-mini-transcribe` | $0.003/min = $0.18/hour [D] | |
| OpenAI `whisper-1` / `gpt-4o-transcribe` | $0.006/min = $0.36/hour [D] | |
| Groq `whisper-large-v3-turbo` | about $0.04/hour [S, pricing page did not render] | Cheapest hosted if confirmed |
| Gemini audio input | $0.30 per 1M tokens on 3.5 Flash-Lite [D]; tokens per second of audio not checked [U] | Can summarise audio directly |

Rule: rank podcasts and videos on title + description first; transcribe only what reaches the top few.

### 1.4 Code

| Source | Endpoint / format | Auth | Limits and terms | What you get | Targeted or followed |
|---|---|---|---|---|---|
| **GitHub Atom feeds** | `https://github.com/{owner}/{repo}/releases.atom`, `/commits.atom`, `/tags.atom` [L] | None | No API quota; ETag [L] | Release title, notes (HTML), date, author | Followed per repo. **Primary release source.** |
| **GitHub REST** | `api.github.com` | PAT recommended | Unauthenticated 60/hour; search 10/min [L]. Authenticated 5,000/hour; search 30/min; code search 10/min; max 1,000 results per search; query max 256 chars [D]. Secondary limit 900 points/min REST [D]. **A conditional request that returns 304 does not count against the limit, but only when authenticated** [D]. | Repos, stars, topics, releases, `GET /users/{u}/starred` (what people you follow starred), events | **Targeted**: `search/repositories?q=topic:rag+created:>DATE&sort=stars` works as a trending substitute [L] |
| **GitHub GraphQL** | `api.github.com/graphql` | Token required (unauthenticated limit is 0 [L]) | 2,000 points/min secondary limit [D]; hourly point budget not checked [U] | Batch many repos' latest release + star count in one call | Targeted/followed |
| **GitHub Trending** | No official API [S]. HTML page `github.com/trending/{lang}?since=daily` returns 200 [L] and can be parsed (fragile). **OSS Insight trending API is not usable**: it returns an empty result with `data_quality.status: "unavailable"` since 2026-03-01 because their event capture fell to about 0.3% of baseline [L]. | | | | Use the search-API substitute above. |
| **deps.dev** | `https://api.deps.dev/v3/systems/{npm|pypi|...}/packages/{name}` JSON [L] | None | Limits not checked [U] | Versions with publish dates, licences, advisories, dependency graph, linked repo | Lookup per package (followed) |
| **libraries.io** | `https://libraries.io/api/...` | Free key | 60 requests/min [D]. My probe timed out after 20 s [L], and ownership is changing (Tidelift being acquired by Sonar) [D]. Low reliability. | Package metadata, dependents | Targeted search. Prefer deps.dev + registries. |
| **PyPI** | `https://pypi.org/rss/project/{name}/releases.xml` [L]; `https://pypi.org/pypi/{name}/json` [L] | None | ETag [L] | Release versions and dates; description | Followed per package |
| **npm** | `https://registry.npmjs.org/{name}/latest` [L]; search `/-/v1/search?text=...` returns downloads and score [L] | None | Limits not checked [U] | Version, description, keywords, download counts | Both |

### 1.5 Discussions and social

| Source | Endpoint / format | Auth | Limits and terms | What you get | Practical? |
|---|---|---|---|---|---|
| **Bluesky search** | `https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=...&sort=top&since=...` [L] | Worked without auth on `api.bsky.app` [L]; `public.api.bsky.app` returned 403 [L]; the docs say searchPosts requires auth [D, fragment]. Plan to authenticate with a free app password. | Numeric limits not retrieved [U] | Post text, author, like/repost/reply counts, embedded links | Yes, as a "what links are people sharing about topic X" signal. Extract URLs, score by engagement. |
| **Bluesky Jetstream** | `wss://jetstream.us-east.bsky.network/xrpc/network.bsky.jetstream.subscribeEvents?collections=app.bsky.feed.post` (v2; also us-west) [D] | None for live tail [D] | Full network as JSON; filter by collection or account; reconnect with `cursor` inside a bounded lookback window; at-least-once delivery [D] | Every post in real time | Only worth it for deployment B as one shared long-running consumer that filters to followed accounts and posts with links. Overkill for A. |
| **Mastodon** | `https://{instance}/api/v1/timelines/tag/{tag}` JSON [L]; `https://{instance}/tags/{tag}.rss` [L]; `/api/v1/trends/links` [L] | None for public tag timelines | 300 requests per 5 min per IP (headers) [L]. Full-text search needs auth and is per instance [U] | Post HTML, links, counts, language | Yes, cheap: hashtag RSS per topic plus trending links. Low volume, decent quality for tech and science. |
| **Hacker News** | See 1.2 | | | Comments via Algolia `tags=comment` | Yes. Best single discussion source. |
| **Lobsters** | See 1.2 | | | | Yes |
| Reddit | See 1.2 | | | | No |

---

## 2. Paid search and extract (optional fallback)

All figures are pay-as-you-go list prices. "Per 1,000" means per 1,000 search queries unless stated.

| Service | Cost per 1,000 queries | Free tier | Other prices and notes |
|---|---|---|---|
| **Brave Search API** | $5.00 [D] | $5 credit every month (about 1,000 queries); card requested [D] | 50 queries/s. Answers plan $4 per 1,000 plus $5 per 1M tokens. Storage rights only on custom plans [D], so check before caching results long term. |
| **Exa** | Lite $4; Auto/Fast $7; Deep $12 (includes 10 results with text) [D] | $10 credit, resets monthly, no card (about 2,500 Lite searches) [D] | Contents $1 per 1,000 pages. **Monitors $2 per 1,000 runs** [D]. Websets $0.10 per compute unit plus $5 per 1,000 searches [D]. Embedding-based search is good for "find things like this". |
| **Parallel** | Turbo/Fast $1; Basic/Advanced $5 (10 results) [D] | $5 free monthly with a card on file, plus signup credit [D] | **Extract $1 per 1,000 URLs. Monitor $3 (lite) or $10 (base) per 1,000 checks** [D]. 600 requests/min [D]. Cheapest list price here. |
| **Tavily** | $8 PAYG (basic, 1 credit); advanced 2 credits = $16 [D] | 1,000 credits every month, no card [D] | Plans from $30/month for 4,000 credits. Extract 1 credit per 5 URLs [D]. |
| **Serper** (Google results) | about $1.00 ($50 for 50,000); down to $0.30 at volume [S] | 2,500 queries once, no card [D] | Credits reportedly expire after 6 months [S]. Pricing page needs signup [S]. |
| **Firecrawl** | Search 2 credits per 10 results; Hobby $19/month for 5,000 credits, so about $7.60 per 1,000 searches [D, arithmetic mine] | 1,000 credits every month, no card [D] | Scrape 1 credit per page. Standard $99/month for 100,000 credits [D]. Better for extraction than search. |
| **Jina Reader** | `r.jina.ai/{url}`: free without a key at 20 requests/min [D]. `s.jina.ai` search needs a key and costs a flat 10,000+ tokens per request [D] | 10M tokens on a new key (one-off) [D] | Price per token not found (pricing page 404) [U]. Reader models are CC-BY-NC; commercial licence now sold through Elastic [D]. Fine for deployment A; check licence for B. |
| **Claude web search tool** | $10.00 plus tokens [D] | None | Only sensible if an LLM is already driving the search. |
| **Self-hosted SearXNG** | $0 software | n/a | JSON output is off by default and must be enabled in settings [D]. It scrapes Google/Bing/etc., which is against those engines' terms, and instances get CAPTCHA-blocked, worse from server IPs [U, well known but not re-verified]. Acceptable as a personal fallback on the Mac (A); **not suitable as a dependency for the web app (B)**. |

Recommendation for the fallback slot: Parallel Turbo ($1 per 1,000) or Exa Lite ($4 per 1,000, $10 free monthly without a card). At 150 queries/month every option here is under $1.25 or free.

---

## 3. Embeddings and LLM costs

### 3.1 Embeddings, local in Node (transformers.js / ONNX)

Measured on this machine: **Apple M1, 16 GB, Node 22.20, `@huggingface/transformers` 4.3.2, CPU (default device), batch of 8, texts averaging about 170 tokens** (a title plus abstract). [L]

| Model (ONNX) | Quant | Dim | Docs/s | Tokens/s | Memory (RSS) | Quality (published) | Licence |
|---|---|---|---|---|---|---|---|
| all-MiniLM-L6-v2 | q8 | 384 | 57 | 10,100 | 0.31 GB | Older baseline [U] | Apache-2.0 |
| **bge-small-en-v1.5** | q8 | 384 | 56 | 9,900 | 0.32 GB | MTEB (v1, 56 tasks) 62.17; retrieval 51.68 [D] | MIT |
| bge-small-en-v1.5 | fp32 | 384 | 24 | 4,200 | 0.47 GB | same | MIT |
| snowflake-arctic-embed-s | q8 | 384 | 50 | 8,900 | 0.57 GB | not checked [U] | Apache-2.0 |
| nomic-embed-text-v1.5 | q8 | 768 | 14 | 2,500 | 0.91 GB | not checked [U] | Apache-2.0 |
| gte-modernbert-base | q8 | 768 | 14 | 2,300 | 0.94 GB | not checked [U] | Apache-2.0 |
| **EmbeddingGemma-300m** | q4 | 768 (truncatable to 512/256/128) | 11.5 | 1,800 | 1.8 GB | MTEB English v2 69.67 at 768d, 68.37 at 256d; Q4 69.31; multilingual v2 61.15 [D] | Gemma licence (accept terms) |
| EmbeddingGemma-300m | q8 | 768 | 6 | 960 | 2.0 GB | Q8 69.49 [D] | Gemma |

Caveats: this is one short run, not a rigorous benchmark. The two MTEB columns are different benchmark versions and are not comparable to each other. I did not measure quantisation quality loss for bge-small. EmbeddingGemma needs task prefixes (`task: search result | query: ...` and `title: ... | text: ...`) and does not support float16 [D].

What it means: 300 new items a day embeds in about 6 seconds with bge-small or about 30 seconds with EmbeddingGemma q4. Speed is a non-issue on the Mac. Pick on quality: start with bge-small-en-v1.5 (tiny, permissive licence), and trial EmbeddingGemma if ranking quality disappoints or you need multilingual.

**Ollama embeddings** (not installed here, so not measured): library lists `embeddinggemma` (300m), a newer `embeddinggemma-2` (270m to 740m), `nomic-embed-text`, `nomic-embed-text-v2-moe`, `qwen3-embedding` (0.6b/4b/8b), `bge-m3`, `mxbai-embed-large`, `all-minilm`, `snowflake-arctic-embed` [D]. Qwen3-Embedding-0.6B is reported at 70.7 on MTEB English v2 [S]. Ollama is a reasonable choice if it is already running for the LLM; otherwise transformers.js keeps everything inside the Node process with no extra service.

### 3.2 Embeddings, hosted

| Model | $ per 1M tokens | Batch | Free allowance |
|---|---|---|---|
| OpenAI text-embedding-3-small | $0.02 [D] | Batch rate for embeddings not listed on the page [U] | None |
| OpenAI text-embedding-3-large | $0.13 [D] | | None |
| Voyage voyage-4-lite | $0.02 [D] | 33% off [D] | 200M tokens free [D] |
| Voyage voyage-4 | $0.06 [D] | 33% off | 200M tokens free |
| Voyage voyage-4-large | $0.12 [D] | 33% off | 200M tokens free |
| Gemini gemini-embedding-001 | $0.15 [D] | $0.075 [D] | Free tier available (limits not checked [U]) |
| Gemini gemini-embedding-2 (multimodal) | $0.20 text [D] | $0.10 [D] | Free tier available |
| Cohere Embed 4 | about $0.12 [S; Cohere's own page no longer lists it] | | Trial key: 1,000 calls/month, non-commercial [D] |

Cheapest good hosted choice: Voyage voyage-4-lite or OpenAI 3-small at $0.02 per 1M. At this workload even the dearest option is under $1/month, so choose on quality and convenience, not price.

### 3.3 Small LLMs for the 2-3 sentence explanation

| Model | Input $/1M | Output $/1M | Cached input | Batch |
|---|---|---|---|---|
| **Claude Haiku 5.5** (prompts up to 100K tokens) | $0.10 | $0.50 | $0.01 read; write $0.125 (5 min) / $0.20 (1 h) | 50% off: $0.05 / $0.25 [D] |
| Claude Haiku 4.5 | $1.00 | $5.00 | $0.10 read | $0.50 / $2.50 [D] |
| **OpenAI gpt-5-nano** | $0.05 | $0.40 | $0.005 | $0.025 / $0.20 [D] |
| OpenAI gpt-5-mini | $0.25 | $2.00 | $0.025 | $0.125 / $1.00 [D] |
| OpenAI gpt-5.4-nano | $0.20 | $1.25 | $0.02 | $0.10 / $0.625 [D] |
| OpenAI gpt-5.4-mini | $0.75 | $4.50 | $0.075 | $0.375 / $2.25 [D] |
| OpenAI gpt-4o-mini | $0.15 | $0.60 | $0.075 | $0.075 / $0.30 [D] |
| Gemini 3.5 Flash-Lite | $0.30 | $2.50 | $0.03 + storage | $0.15 / $1.25 [D] |
| Gemini 3.1 Flash-Lite (previous gen) | $0.25 | $1.50 | $0.025 | $0.125 / $0.75 [D] |
| Gemini 3.8 Flash | $0.75 | $3.75 | $0.075 | half price [D]. **Doubles on 2027-01-01** to $1.50 / $7.50 [D] |
| Local via Ollama | $0 | $0 | | Model choice and speed on M1 not tested [U] |

Notes that affect the bill:

- **Reasoning tokens are billed as output.** Haiku 5.5 has thinking on by default at medium effort; set effort to `low` for this task. The same applies to the GPT-5 family and Gemini "output (incl. thinking)" [D].
- Haiku 5.5 uses the newer tokenizer (about 30% more tokens for the same text) [D]. The cost model below already uses padded token counts.
- Prompt caching barely matters here: the shared instruction prefix is short (Haiku 5.5 needs at least 512 tokens to cache), and per-item text is unique. **Batch (50% off) is the discount that fits**: the feed is generated on a schedule, so nothing is latency-sensitive.
- Gemini's free tier is $0 for Flash/Flash-Lite, but Google may use free-tier content to improve its products [D]; fine for a personal tool, not for other users' data. Free-tier rate limits not retrieved [U].

---

## 4. Worked monthly cost model

### Assumptions (change these and the arithmetic follows)

- Month = 30 days.
- Text embedded per candidate: 300 tokens (title + abstract/summary; measured average was about 170, padded).
- One explanation call: **1,500 input tokens** (instructions 300 + project/topic context 500 + item text 700) and **300 output tokens** (about 100 visible plus headroom for minimal reasoning).
- Free-source fetching costs nothing but must stay inside the limits in section 1.

### Deployment A: one person, 5 projects, local Mac

Volumes: 300 candidates/day = 9,000/month. Embedding tokens = 9,000 x 300 = **2.7M/month**. Explanations = 10/day = 300/month, so **0.45M input + 0.09M output tokens/month**.

| Line | All free / local | Cheap hosted | With paid search fallback (5 queries/day = 150/month) |
|---|---|---|---|
| Ingest | $0 | $0 | $0 |
| Embeddings | Local bge-small: 300 docs / 56 per s = about 6 s/day. $0 | OpenAI 3-small: 2.7M x $0.02 = **$0.05**. (Voyage-4-lite: $0 for about 74 months on the 200M free allowance.) | same as cheap hosted |
| Explanations | Local Ollama model, or Gemini free tier. $0 | Haiku 5.5: 0.45 x $0.10 + 0.09 x $0.50 = $0.045 + $0.045 = **$0.09** (batch: $0.045). gpt-5-nano: 0.45 x $0.05 + 0.09 x $0.40 = **$0.06**. Gemini 3.5 Flash-Lite: 0.135 + 0.225 = $0.36. Haiku 4.5: 0.45 + 0.45 = $0.90. | same |
| Search | none | none | Parallel Turbo: 150 x $0.001 = **$0.15**. Exa Lite: 150 x $0.004 = $0.60 (inside the $10 free monthly credit, so $0). Brave: 150 x $0.005 = $0.75 (inside the $5 monthly credit, so $0). Tavily: 150 credits (inside 1,000 free, so $0). |
| Optional: full-text extract of the 10 picks | Local Readability parse, $0 | Parallel Extract: 300 x $0.001 = $0.30; or Jina Reader keyless $0 | |
| **Total per month** | **$0** | **about $0.10 to $0.15** | **about $0.15 to $0.30**, or still about $0.10 if the search stays inside free credits |

Free-quota check for A (per day): OpenAlex 5 projects x 2 searches = 10 x $0.001 = $0.01 of the $1 free; YouTube search at most 5 to 15 of 100; GitHub search and Semantic Scholar far below limits.

Optional transcription for A: 30 hours of audio a month is $0 locally, or 30 x $0.18 = $5.40 with OpenAI mini-transcribe. That single line would be about 40 times everything else combined, which is why transcription should be local and top-k only.

### Deployment B: multi-user web app, per user (5 topics, top 5 per topic per day)

"Shared pool" means the server ingests and embeds each item once for everyone. That makes ingest and embedding a **fixed cost**, and the only **per-user (marginal) cost** is explanation text and any per-user search.

Fixed cost example, pool of 3,000 candidates/day (10x deployment A): 90,000 items x 300 tokens = **27M tokens/month**.

- Local embedding on the server CPU: $0 extra (an M1 does 3,000 docs in under a minute; a small VPS will be slower but this is a once-a-day batch).
- OpenAI 3-small or Voyage-4-lite: 27M x $0.02 = **$0.54/month for the whole app**. At 100 users that is $0.005 per user.

Per-user explanations: 5 topics x 5 = 25/day = 750/month, so **1.125M input + 0.225M output tokens**.

| Model | Arithmetic | Per user / month | With batch (50% off) |
|---|---|---|---|
| gpt-5-nano | 1.125 x $0.05 + 0.225 x $0.40 = $0.056 + $0.090 | **$0.15** | $0.07 |
| **Claude Haiku 5.5** | 1.125 x $0.10 + 0.225 x $0.50 = $0.1125 + $0.1125 | **$0.23** | **$0.11** |
| Gemini 3.1 Flash-Lite | 0.281 + 0.338 | $0.62 | $0.31 |
| gpt-5-mini | 0.281 + 0.450 | $0.73 | $0.37 |
| Gemini 3.5 Flash-Lite | 0.338 + 0.563 | $0.90 | $0.45 |
| Claude Haiku 4.5 | 1.125 + 1.125 | $2.25 | $1.13 |

Caching explanations by (item, topic) lowers this further whenever two users share a topic: at 30% reuse, Haiku 5.5 batch falls from $0.11 to about $0.08.

| Configuration | Per user / month | Notes |
|---|---|---|
| **All free / local** | **$0** marginal | Needs a self-hosted LLM on the server. Realistically this means a GPU or a slow CPU model; hosting that costs more than the API bill it replaces until there are many hundreds of users. The Gemini free tier is not appropriate for other people's data. |
| **Cheap hosted** | **about $0.08 to $0.23** | Haiku 5.5 or gpt-5-nano with batch, plus about $0.005 share of embeddings. |
| **With paid search, naive** (5 queries per user per day = 150/month) | add **$0.15** (Parallel Turbo), $0.60 (Exa Lite), $0.75 (Brave), $1.20 (Tavily PAYG) | Free monthly credits are per account, not per user, so they do not scale: Brave's $5 covers about 6 users. |
| **With paid search, shared** (cap the whole app at, say, 50 queries/day = 1,500/month, issued per topic and cached) | Parallel Turbo: 1,500 x $0.001 = **$1.50 for the whole app**; Exa Lite $6.00 (minus $10 credit = $0); Brave $7.50 (minus $5 = $2.50) | At 100 users this is $0.015 to $0.03 per user. This is the design to use. |

Quota ceilings that bind in B (they are fixed limits, not costs):

- **YouTube search: 100 calls/day for the whole project.** Cannot run per topic per day once there are more than about 100 distinct topics. Follow channels by RSS instead and spend the 100 searches on a rotation.
- **OpenAlex: $1/day free = 1,000 searches.** Roughly 500 distinct topics at 2 searches each. Beyond that, switch to filter queries ($0.10 per 1,000) or prepay: 5,000 searches/day would be about $4/day, so about $120/month.
- **Semantic Scholar: 1 request/s** = 86,400/day. Fine.
- **GitHub search: 30/min** with one token. Fine.
- **arXiv: 1 request per 3 s.** Never query per topic; pull category RSS once a day and filter by embedding.
- **YouTube transcripts** will fail from server IPs; do not plan on them in B.

---

## 5. Cost-minimising design rules

1. **Follow first, search second.** Pull whole feeds (arXiv categories, HF daily papers, channel RSS, release Atom feeds, Lobsters tags, Small Web) into the shared pool and let embeddings do the topic matching. Use targeted API searches only to fill gaps.
2. **Query each source for a topic at most once a day**, keyed by a normalised topic string, so two users with the same topic trigger one call. Use `since last run` date filters so each call returns only new items.
3. **Conditional GET everywhere**: store `ETag`/`Last-Modified` per feed and send `If-None-Match`. On GitHub this makes unchanged polls free against the rate limit (authenticated only).
4. **Dedupe before embedding**: canonicalise URLs (strip tracking parameters), then collapse by DOI, arXiv id, GitHub repo, YouTube video id. The same paper arrives via arXiv, HF, OpenAlex and HN.
5. **Embed once, share across users.** Store one vector per item. Per-user state is only an interest vector per topic plus the small keep/skip model.
6. **Embed cheap text only**: title + abstract/description, capped at a few hundred tokens. Do not fetch full text or transcripts for the whole pool.
7. **Enrich only the top-k**: full-text extraction, Unpaywall lookup, transcripts and popularity stats are fetched after ranking, for the handful about to be shown.
8. **Explain only the top-k, and cache by hash of (item id, topic text, prompt version, model).** Reuse across users who share a topic; never regenerate on re-render.
9. **Use the batch API** for explanations (50% off) since the feed is built on a schedule. Set reasoning effort low and cap output length.
10. **Keep popularity as a ranking feature, not a query.** HN points, HF upvotes, GitHub stars, Bluesky likes come free with the items already fetched.
11. **Paid search is a pool-level budget with a hard daily cap**, used only when a topic's free candidates are too few or too weak, and its results enter the shared pool like any other source.
12. **Put a quota meter on every source** (calls today vs. limit) and degrade gracefully: skip the source for the day; never fail the feed.
13. **Identify yourself**: a descriptive User-Agent, `mailto` for Crossref, free keys for OpenAlex, Semantic Scholar, GitHub and Podcast Index. Keys cost nothing and multiply the limits.
14. **One shared long-running consumer** for any firehose (Bluesky Jetstream), never one per user.
15. **Do not build on fragile sources**: Reddit, YouTube transcript scraping, GitHub Trending HTML, OSS Insight trends, hnrss.org, public SearXNG. Any of them may be a bonus, none a dependency.

---

## 6. Could not verify (check before relying on these)

- Reddit's own announcement and policy text (pages blocked); dates come from TechCrunch, Social Media Today and similar. The live 404/403 responses are consistent with them.
- Rate limits for: Hacker News Algolia and Firebase, Lobsters, dev.to, deps.dev, npm, bioRxiv, Podcast Index, Bluesky (numeric values), Vimeo API, GitHub GraphQL hourly budget, OpenAlex per-second limit, Gemini free tier.
- Whether Bluesky `searchPosts` will keep working without authentication (worked on one host, refused on another, docs say auth required).
- Semantic Scholar licence terms (commercial use, attribution) and availability of `tldr`/embedding fields.
- Unpaywall's 100,000/day limit; YouTube RSS returning 15 items; YouTube Terms of Service wording on transcripts.
- Serper prices and credit expiry; Cohere Embed price; Jina per-token price; Groq transcription price.
- All whisper.cpp / MLX speed figures on Apple Silicon (no local measurement; weak sources).
- MTEB scores for models other than bge-small-en-v1.5 and EmbeddingGemma; quality loss from q8 quantisation.
- Local LLM (Ollama) quality and speed for explanations on an M1.
- Conference-talk sources other than YouTube channels.
- OpenAI batch pricing for embeddings.
- Exa "Lite" search quality relative to Auto; Parallel "Turbo" relative to Basic.

## 7. Sources

Official docs and pricing pages fetched:

- arXiv: https://info.arxiv.org/help/api/tou.html , https://info.arxiv.org/help/rss.html
- OpenAlex: https://help.openalex.org/access/pricing/ , https://help.openalex.org/access/example-costs/ , https://help.openalex.org/api-reference/authentication
- Semantic Scholar: https://www.semanticscholar.org/product/api , https://www.semanticscholar.org/product/api/tutorial , https://api.semanticscholar.org/recommendations/v1/swagger.json
- Crossref: https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/
- bioRxiv: https://api.biorxiv.org/
- YouTube: https://developers.google.com/youtube/v3/determine_quota_cost , https://developers.google.com/youtube/v3/getting-started , https://developers.google.com/youtube/v3/revision_history , https://developers.google.com/youtube/v3/docs/captions/download
- Transcripts: https://github.com/jdepoix/youtube-transcript-api , https://github.com/yt-dlp/yt-dlp/wiki/PO-Token-Guide
- Podcast Index: https://podcastindex-org.github.io/docs-api/
- GitHub: https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api , https://docs.github.com/en/rest/search/search , https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
- libraries.io: https://libraries.io/api ; OSS Insight: https://ossinsight.io/docs/api/
- Bluesky Jetstream: https://bsky.network/docs/jetstream/
- Kagi Small Web: https://github.com/kagisearch/smallweb ; kill-the-newsletter: https://github.com/leafac/kill-the-newsletter
- Brave: https://brave.com/search/api/ ; Exa: https://exa.ai/docs/reference/pricing ; Parallel: https://docs.parallel.ai/getting-started/pricing , https://parallel.ai/pricing ; Tavily: https://docs.tavily.com/documentation/api-credits ; Firecrawl: https://www.firecrawl.dev/pricing ; Jina: https://jina.ai/reader/ ; Serper: https://serper.dev/ ; SearXNG: https://docs.searxng.org/admin/settings/settings_search.html
- OpenAI: https://developers.openai.com/api/docs/pricing ; Gemini: https://aistudio.google.com/docs/pricing ; Claude: https://platform.claude.com/docs/en/about-claude/pricing ; Voyage: https://docs.voyageai.com/docs/pricing ; Cohere: https://docs.cohere.com/docs/rate-limits , https://cohere.com/pricing
- Models: https://huggingface.co/google/embeddinggemma-300m , https://huggingface.co/BAAI/bge-small-en-v1.5 , https://ollama.com/search?c=embedding

Secondary sources:

- Reddit changes: https://techcrunch.com/2026/09/30/reddit-is-killing-rss-feeds-ending-public-api-access-because-of-ai-bots/ , https://www.socialmediatoday.com/news/reddit-ends-support-for-rss-feeds/831844/ , https://ppc.land/reddit-to-halt-public-data-api-access-in-march-2027-as-14-000-apps-register/
- Papers with Code shutdown: https://www.codesota.com/papers-with-code/shutdown
- Whisper on Apple Silicon: https://www.promptquorum.com/local-llms/apple-silicon-whisper-metal-benchmark
- Speech-to-text prices: https://www.developersdigest.tech/models/speech
- Serper pricing: https://apiserpent.com/blog/serper-pricing-credits-explained
- Podcast transcript coverage claim: https://taddy.org/blog/podcastindex-vs-taddy-podcast-api

Live probes were plain unauthenticated GETs with a generic User-Agent. The embedding benchmark script is throwaway and lives in the session scratchpad, not in the repo.
