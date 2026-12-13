# Open-source data models, module boundaries and test approaches to borrow for the Source Feed redesign

Method: on 2026-11-27 I shallow-cloned the repositories below into a scratch directory and read the source. File paths are relative to each repository root. "Last commit" is `git log -1` on the clone. The two papers were read from arXiv (Scholar Inbox HTML v2; FeedLens PDF).

This note deliberately does not repeat the earlier notes in `research_notes/Open source research feed architectures/` (Miniflux scheduling order of operations, entry-hash rules, NewsBlur classifier precedence, zotero-arxiv-daily scoring formula, Twitter diversity discounts, Gorse feedback typing). It adds the things those notes are thin on: exact table shapes, interface boundaries, job models, and how each project tests itself.

How to read it: sections 1–10 are what the code says. Section 11 (A–E) is **my synthesis** and is labelled as such. Numbers in the synthesis carry a provenance tag; where a number is my own untested default it says so.

| Project | Lang | Last commit | Read for |
|---|---|---|---|
| miniflux/v2 | Go | 2026-11-26 | Ingestion schema, processing order, media handling, tests |
| karakeep-app/karakeep | TS | 2026-11-25 | Content-type modelling, async enrichment, plugin boundaries |
| karakeep-app/liteque | TS | 2026-10-10 | SQLite job queue |
| RSSNext/Folo | TS | 2026-11-19 | Multi-content-type entries (client DB only; server is closed) |
| DIYgod/RSSHub (`lib/types.ts` only) | TS | fetched 2026-11-27 | Source-adapter item type |
| FreshRSS/FreshRSS | PHP | 2026-11-26 | Feed kinds, catch-all attributes |
| TideDra/zotero-arxiv-daily | Python | 2026-11-01 | Retriever/Reranker abstractions, tests |
| joinserve/newscope | Go | 2026-06-30 | Narrow interfaces, SQLite schema, golden-set test |
| samuelclay/NewsBlur | Python | 2026-11-26 | Story clustering thresholds |
| gorse-io/gorse | Go | 2026-11-26 | Feedback key, exclude set, sequential fallback |
| asreview/asreview | Python | 2026-08-31 | Active-learning cycle, presets, replay simulation |
| bluesky-social/feed-generator | TS | 2026-09-25 | Smallest "feed algorithm as a function" shape |
| Scholar Inbox (arXiv 2504.08385v2) | paper | — | Learned ranker details |
| Semantic Scholar FeedLens (arXiv 2208.07531) | paper | — | Confirmed earlier notes; nothing new |

---

## 1. Miniflux — ingestion robustness

### Core tables and types
- **Feed** (`internal/model/feed.go`). The fetch-health fields live on the feed row itself: `feed_url`, `site_url`, `checked_at`, `next_check_at`, `etag_header`, `last_modified_header`, `parsing_error_msg`, `parsing_error_count`, `disabled`, `ignore_http_cache`, `crawler` (fetch the full page or not), `ignore_entry_updates`. Per-feed behaviour is stored as rule strings: `scraper_rules`, `rewrite_rules`, `urlrewrite_rules`, `block_filter_entry_rules`, `keep_filter_entry_rules`. Unique key: `unique (user_id, feed_url)` (`internal/database/migrations.go` L69). Feeds are **per user**; two users subscribing to one URL get two feed rows and two copies of every entry.
- **Entry** (`internal/model/entry.go`): `id, user_id, feed_id, status (unread|read), hash, title, url, comments_url, language, published_at, created_at, changed_at, content, author, share_code, starred, reading_time, tags[]`. Unique key: `unique (feed_id, hash)` (migrations L88).
- **Enclosure** (`internal/model/enclosure.go`): `id, user_id, entry_id, url, mime_type, size, media_progression`. Unique index on `(user_id, entry_id, sha256(url))` (migrations L1548). Content type is never stored on the entry: `IsAudio()`/`IsVideo()`/`IsImage()` are derived from the MIME prefix (with a file-extension fallback for images).
- **Tombstones** (migrations L1472): `entry_tombstones(feed_id, hash, deleted_at)`, primary key `(feed_id, hash)`. When old entries are archived (deleted), their hashes stay behind so a feed that still lists them cannot re-ingest them. `createEntry` returns `ErrEntryTombstoned`, which `RefreshFeedEntries` treats as "not new, not an error" (`internal/storage/entry.go` L323–366).
- **Job** (`internal/model/job.go`): just `{UserID, FeedID, FeedURL}`. There is no jobs table. A "job" is a feed row that is due.

### Stage boundaries
One package per stage under `internal/reader/`: `fetcher` (HTTP request builder and response handler), `parser` (format detection then `rss`/`atom`/`json`/`rdf` adapters that all produce the same `model.Feed`), `processor` (per-entry pipeline), `filter`, `rewrite`, `urlcleaner`, `scraper`, `readability`, `sanitizer`, `readingtime`, `handler` (orchestration). Storage is a separate package (`internal/storage`).

The per-entry order in `ProcessFeedEntries` (`internal/reader/processor/processor.go` L25–175) is worth copying exactly:
1. Block/keep filter on feed-supplied fields (cheap, before any network).
2. Remove tracking parameters from the URL (`urlcleaner.RemoveTrackingParameters`; list includes `utm_*`, `fbclid`, …), then apply the feed's URL rewrite rule.
3. `store.IsNewEntry(feed.ID, entry.Hash)` — only new entries pay for a page fetch.
4. If the feed has `crawler` on and the entry is new: scrape the page. On a scrape error, log and **keep the feed-supplied content**. Content is replaced only on success.
5. Apply content rewrite rules.
6. Re-run the filter only if content was replaced.
7. Sanitize HTML last ("should always run at the end").
8. Compute reading time.
Entries are processed oldest first "so their creation timestamp is lower than newer entries".

### Videos and podcasts
- Enclosures come from four places in an RSS item, merged into one list: `media:thumbnail`, `<enclosure>`, `media:content`, `media:peerLink` (`internal/reader/rss/adapter.go` `findEntryEnclosures`, L314+). If an item has no link, the first enclosure URL becomes the entry URL (L105).
- Duration is stored in the same `reading_time` column (minutes) whether the item is text or video. `updateEntryReadingTime` (`internal/reader/processor/reading_time.go`) walks a table of `{shouldFetch, fetchFunc, platform}` for YouTube, Nebula, Odysee, Bilibili. Watch time is fetched only for new entries; for known entries it is read back from the DB (`store.GetReadTime(feed.ID, entry.Hash)`). A fetch failure is a warning; the text-based estimate is the fallback.
- YouTube has two paths (`processor/youtube.go`): scrape `meta[itemprop="duration"]` (ISO-8601) per video, or one bulk call to the YouTube Data API `videos?part=contentDetails` when an API key is configured.
- Text reading time (`internal/reader/readingtime/readingtime.go`): strip tags, then words ÷ reading speed, rounded up; if more than half of the first 100 letters are CJK, use characters ÷ CJK speed instead.
- Per-domain predefined rewrite rules exist (`internal/reader/rewrite/`), e.g. `"youtube.com": "add_youtube_video"` embeds a player.

### Idempotency and failure isolation
- Idempotency key is `(feed_id, hash)`; one DB transaction **per entry** in `RefreshFeedEntries`, so one bad entry cannot roll back the others.
- A scrape failure never drops an entry. A watch-time failure never drops an entry. A feed failure only touches that feed's counter.
- Not injected: `ScheduleNextCheck` and `CheckedNow` call `time.Now()` and read global `config.Opts` directly (`internal/model/feed.go`). Tests work around this by setting config; there is no fake clock.

### Tests
- 129 `_test.go` files. Almost all are plain unit tests of pure functions with inline or `testdata/` inputs: `internal/reader/parser/testdata/*.xml` (encodings, large feeds), and **golden pairs** in `internal/reader/scraper/testdata/` and `sanitizer/testdata/` named `x.html` → `x.html-result`.
- Scheduling is tested as a pure method on the model: 12 `TestFeedScheduleNextCheck*` cases in `internal/model/feed_test.go` (min/max interval, refresh delay above/below bounds, zero weekly count).
- Integration tests (`internal/api/*_integration_test.go`) are skipped unless `TEST_DATABASE_URL` is set. `TestMain` starts a real server against a real Postgres. Feeds are not fetched from the internet: `internal/http/server/servertest/fixture.go` `NewFeedFixture` starts a local `httptest` website serving a home page with a feed link, `/feed.xml` with 3 entries, `/icon.png` and `/entries/{id}` article pages. The fixture plants markers on purpose: a search term that appears only in entry 2, and article text that appears only on the page and not in the feed — so a test can prove that crawling actually happened.

---

## 2. Karakeep — content types, async enrichment, plugin boundaries (TypeScript, SQLite)

### Core tables (`packages/db/schema.ts`, Drizzle ORM)
Karakeep unifies three content kinds with a **base table plus one detail table per kind, sharing the primary key**:
- `bookmarks`: `id, userId, title, type (link|text|asset), source (api|web|extension|cli|mobile|singlefile|rss|import), archived, favourited, note, summary, createdAt→lastSavedAt, dbCreatedAt, modifiedAt` and three independent status columns: `taggingStatus`, `summarizationStatus`, `embeddingStatus`, each `pending|failure|success`.
- `bookmarkLinks` (id = bookmarks.id): `url, title, description, author, publisher, datePublished, dateModified, imageUrl, favicon, htmlContent, contentAssetId, crawledAt, crawlStatus (pending|failure|success), crawlStatusCode, readerViewStatus (readable|not_readable|uncertain|unavailable), readerViewScore, readerViewReasons, readerViewClassifierVersion, probeMetadataAt`.
- `bookmarkTexts` (id = bookmarks.id): `text, sourceUrl`.
- `bookmarkAssets` (id = bookmarks.id): `assetType (image|pdf), assetId, content, metadata, fileName, sourceUrl`.
- `assets`: binary side-files keyed by an `assetType` enum (`linkBannerImage, linkScreenshot, linkPdf, linkFullPageArchive, linkVideo, linkHtmlContent, …`), with `size, contentType, fileName, bookmarkId, userId`. Large extracted HTML is moved out of the row into an asset (`contentAssetId`).
- `tagsOnBookmarks`: primary key `(bookmarkId, tagId)`, plus `attachedBy (ai|human)` — provenance of every machine-made label is kept.
- `rssFeeds`: `id, name, url, enabled, importTags, lastFetchedAt, lastSuccessfulFetchAt, lastFetchedStatus, userId`.
- `rssFeedImports`: `entryId, rssFeedId, bookmarkId (nullable, set null on delete)`, `unique(rssFeedId, entryId)`. This is the dedup ledger: it remembers that an entry was imported even after the user deletes the bookmark, so it is not re-imported. Same idea as Miniflux tombstones, modelled as a join table.

### Module boundaries
- `packages/shared/plugins.ts`: a tiny `PluginManager` with five plugin types — `AssetStore`, `Search`, `Queue`, `RateLimit`, `VectorStore`. Each plugin is `{type, name, provider: {getClient(): Promise<T|null>}}`; "last registered wins". Implementations live in `packages/plugins/`: `queue-liteque` vs `queue-restate`, `assetstore-filesystem` vs `assetstore-s3`, `ratelimit-memory` vs `ratelimit-redis`, `search-meilisearch`, `vectorstore-meilisearch`. This is the clearest example I found of **one TypeScript core running in a single-box SQLite deployment and a cloud deployment by swapping adapters**.
- `packages/shared/queueing.ts` — the queue contract every host must satisfy:
  - `Queue<T>`: `enqueue(payload, {idempotencyKey?, priority?, delayMs?, groupId?})`, `stats() → {pending, pending_retry, running, failed}`.
  - `RunnerFuncs<T,R>`: `run(job)`, `onComplete?(job, result)`, `onError?(job)`; a `DequeuedJob` carries `{id, data, priority, runNumber, abortSignal}`.
  - `RunnerOptions`: `{pollIntervalMs?, timeoutSecs, concurrency, validator?: ZodType<T>}`.
  - `QueueRetryAfterError(message, delayMs)`: "retry after a delay **without counting against the retry attempts limit**" — used for rate limits (`apps/workers/workers/crawlerWorker.ts` L435–468).
- `packages/shared/inference.ts`: `EmbeddingClient { generateEmbeddingFromText(inputs: string[]): Promise<{embeddings: number[][], totalTokens, promptTokens}> }` and `InferenceClient extends EmbeddingClient { inferFromText(prompt, {schema: ZodSchema|null, abortSignal}), inferFromImage(...) }`, with OpenAI and Ollama implementations behind factories. The schema is passed per call, so structured output is the caller's choice.
- `packages/shared/vectorStore.ts`: `VectorStoreClient { addVectors([{id,userId,vector}]), deleteVectors(ids), search({vector, filter, limit, rankingScoreThreshold}), findSimilar({id, filter, limit}), clearIndex(), getHealth() }`. Vectors are not in the main SQLite DB.

### Job model (`packages/shared-server/src/queues.ts`)
- One named queue per concern, each with a Zod payload schema and its own retry count: `link_crawler_queue` (5 retries), `low_priority_crawler_queue` (5; separate so imports cannot starve interactive crawls), `openai_queue` (3), `embeddings_queue` (3), `feed_queue` (1), `video` (5), `webhook` (3), `ruleEngine` (1). All have `keepFailedJobs: false`.
- Payloads carry **IDs, not content** (`{bookmarkId, …}`), so a retried job re-reads current state.
- Idempotency keys are derived from the payload: `buildCrawlIdempotencyKey` parses the payload through its schema (to fill defaults), sorts keys, and serializes — so `{a}` and `{a, flag: default}` collapse to one job while materially different crawls do not. Search reindex uses `index:${bookmarkId}`.
- The embeddings queue is a discriminated union of three small steps — `embed` (compute vector, then dispatch tagging and an `index` job), `index` (persist the vector; "its retries … are isolated and never re-trigger tagging"), `delete`. Splitting a pipeline at the points where retry behaviour differs is the design lesson.

### Feed polling (`apps/workers/workers/feedWorker.ts`)
- A cron tick at minute 0 of every hour enqueues one job per enabled feed with `idempotencyKey = ${feed.id}-${hourISO}`, `groupId = feed.userId` (fairness between users), and `delayMs` from `getFeedMinuteOffset(feed.id)` — a hash of the feed id modulo 60, so feeds spread evenly through the hour without any stored schedule.
- The run function returns `"success" | "failure"` instead of throwing for expected problems (network error, non-200, wrong content type, parse error): "Skipping until the next scheduled fetch." `onComplete` writes `lastFetchedStatus`.
- Dedup: select existing `rssFeedImports` for the fetched guids, keep the rest; items without `link` or `guid` are dropped.
- New items are created with `Promise.allSettled`, failures counted and the first three logged; one failed bookmark does not fail the feed.
- What it does not do: no ETag/Last-Modified, no error backoff, no per-feed interval. It is deliberately simpler than Miniflux.

### Embedding text (`apps/workers/workers/embeddingsWorker.ts` `buildEmbeddingText`)
One labelled text block for every content kind: `Title`, `Type`, `Tags`, `Summary`, `Note`, then kind-specific fields (`Domain`, `URL` with fragment stripped, `Page title` only if it differs from title, `Description`, `Author`, `Publisher`, `Published`; or `Source URL`, `File name`, `Asset type`, `Metadata`), then `Content excerpt` truncated to `max(500, min(cap, 40% of the embedding context length))`. Whole text is cut to the model's context length.

### Tests
- 113 `*.test.ts` files (vitest). tRPC routers are tested against a real in-memory SQLite with real migrations: `getInMemoryDB(true)` in `packages/db/drizzle.ts` is `new Database(":memory:")` + `migrate(...)`. `packages/trpc/testUtils.ts` replaces every queue's `enqueue` with a `vi.fn()` (hoisted), so router tests assert "a crawl job was enqueued" without running workers.
- Worker logic is tested where it is pure: `apps/workers/workers/utils/feedParser.test.ts`, `crawlerUtils.test.ts`, `metadataResolver.test.ts`, `readerViewAssessment.test.ts`.
- End-to-end tests are a separate package (`packages/e2e_tests`) run against docker-compose.

---

## 3. liteque — the SQLite job queue under Karakeep

- One table (`src/schema.ts`): `tasks(id autoincrement, queue, payload text, createdAt, availableAt ms, status pending|running|pending_retry|failed, expireAt, allocationId, numRunsLeft, maxNumRuns, idempotencyKey, priority)` with `unique(queue, idempotencyKey)` and a dequeue index on `(queue, priority, createdAt)`.
- Enqueue is `INSERT … ON CONFLICT (queue, idempotencyKey) DO NOTHING` and returns `undefined` when the job already exists (`src/queue.ts` L35–59).
- A job is eligible when `availableAt <= now` and status is `pending`, `pending_retry`, **or `running` with `expireAt < now`** (`eligibleJobs`, L87–103). That last clause is the whole crash-recovery story: a lease that expires is simply claimable again.
- Claiming runs in one write transaction and stamps a fresh `allocationId`, decrements `numRunsLeft` and sets `expireAt = now + timeoutSecs`. Every later update is guarded by `WHERE id = ? AND allocationId = ?`, so a worker that lost its lease cannot overwrite the new owner's result (a fencing token).
- Runner (`src/runner.ts`): per-job `AbortController` aborted at `timeoutSecs`; on `RetryAfterError` it finalizes as `pending_retry` at `now + delayMs` and refunds the attempt; on any other error it calls `onError` then finalizes as `failed` if no runs are left, else `pending_retry`. There is no built-in exponential backoff.
- Tests (`src/queue.test.ts`, `src/runner.test.ts`): every test builds `buildDBClient(":memory:", {runMigrations: true})`; concurrency is controlled with a hand-written barrier/baton helper rather than sleeps.

---

## 4. Folo, RSSHub, FreshRSS — unifying content types

### Folo client database (`packages/internal/database/src/schemas/index.ts`)
- One `entries` table for articles, videos, audio, pictures and social posts: `id, guid, title, url, content, source_content (readability), readability_updated_at, description, author, author_url, author_avatar, inserted_at, published_at, media JSON, categories JSON, attachments JSON, extra JSON, language, feed_id, inbox_handle, read, sources JSON, settings JSON`.
- The typed JSON columns (`schemas/types.ts`) carry everything type-specific:
  - `MediaModel { url, type: "photo"|"video", preview_image_url?, width?, height?, blurhash? }`
  - `AttachmentsModel { url, duration_in_seconds?, mime_type?, size_in_bytes?, title? }`
  - `ExtraModel { links?: {url, type, content_html?}[], title_keyword? }`
- There is **no content-type column on the entry**. The type is a property of the *subscription*: `subscriptions.view: FeedViewType`, and `collections.view` (saved items) copies it. The enum (re-exported from the SDK; values confirmed in RSSHub's `lib/types.ts`) is `Articles=0, SocialMedia=1, Pictures=2, Videos=3, Audios=4, Notifications=5`.
- AI output is a separate table: `summaries(entry_id, summary, readability_summary, created_at, language)` with `unique(entry_id, language)`.
- Feed health on the client is two fields: `error_at`, `error_message`. The server (scheduler, ranking, AI) is not in this repository.

### RSSHub `DataItem` (`lib/types.ts`) — the de-facto source-adapter output type
`title` (the only required field), `description`, `pubDate`, `link`, `category`, `author` (string or `{name,url,avatar}[]`), `doi`, `guid`, `id`, `content {html, text}`, `summary`, `image`, `updated`, `language`, `enclosure_url/type/title/length`, `itunes_duration`, `media`, `upvotes`, `downvotes`, `comments`, `commentsUrl`, `attachments [{url, mime_type, title?, size_in_bytes?, duration_in_seconds?}]`, `links[]`, `_extra`. A route is `handler(ctx) => Data | null`, where `Data` has feed-level fields plus `item?: DataItem[]` and `allowEmpty?`. Two things to note: popularity counters (`upvotes`, `comments`) and `doi` are first-class optional fields, and each route declares a default `view` (the same enum as Folo).

### FreshRSS (`app/SQL/install.sql.sqlite.php`, `app/Models/Feed.php`)
- `feed.kind` selects the parser: `KIND_RSS=0, RSS_FORCED=2, HTML_XPATH=10, XML_XPATH=15, JSON_XPATH=20, JSONFEED=25, JSON_DOTNOTATION=30, HTML_XPATH_JSON_DOTNOTATION=35`. One feeds table, many source kinds.
- `feed.attributes` and `entry.attributes` are JSON text columns holding everything that is not universal. `entry` keeps `unique(id_feed, guid)`, plus `hash` (edit detection), `lastSeen`, `lastModified`, `lastUserModified`.
- New entries are first written to a staging table `entrytmp` with the same shape, then moved in one statement by `commitNewEntries()` (`app/Models/EntryDAO.php` L265), so ids are assigned in publication order across feeds.

---

## 5. zotero-arxiv-daily (current) — the smallest working pipeline

- `src/zotero_arxiv_daily/protocol.py`: `Paper { source, title, authors, abstract, url, pdf_url?, full_text?, tldr?, affiliations?, score? }` and `CorpusPaper { title, abstract, added_date, paths }`. The LLM-written fields (`tldr`, `affiliations`) sit on the same object as optional fields, filled in after ranking.
- `retriever/base.py`: `BaseRetriever` has two abstract methods — `_retrieve_raw_papers() -> list[Raw]` and `convert_to_paper(raw) -> Paper | None` — and a concrete `retrieve_papers()` that converts each raw item inside `try/except`, logs "Skipping paper …" and continues. Registration is a decorator, `@register_retriever("arxiv")`, into a dict; the executor instantiates by name from config. Implemented: arxiv, biorxiv, medrxiv, chemrxiv.
- `reranker/base.py`: `BaseReranker.rerank(candidates, corpus)` is concrete (the scoring recipe); the only abstract method is `get_similarity_score(s1: list[str], s2: list[str]) -> ndarray`. Two implementations: local sentence-transformer, OpenAI-compatible embeddings API. **The seam is "texts in, similarity matrix out"; everything above it is pure arithmetic.**
- `executor.py` `run()`: fetch corpus → filter corpus by glob → for each source `retrieve_papers()` → `rerank` → slice `[:max_paper_num]` → only then `generate_tldr` and `generate_affiliations` per kept paper → render → send.
- Weak spots: there is no database and no state between runs, so no dedup across days and no "already shown". The per-source loop is **not** wrapped in try/except, so one source raising aborts the run; isolation exists only per paper.
- Config (`config/base.yaml`, Hydra): `???` marks required values; sources, reranker and executor options are separate blocks; `executor.source` is a list of registered names.
- Tests (`tests/`, ~2,100 lines for ~1,300 lines of source): `tests/conftest.py` says "All mocking uses pytest monkeypatch + SimpleNamespace. No unittest.mock." `tests/canned_responses.py` holds stub factories (chat completion, embeddings, sample papers and corpus). `tests/reranker/test_base_reranker.py` defines a `StubReranker` whose `get_similarity_score` returns a hand-written matrix, then asserts ordering and time-decay behaviour — the ranking math is tested with no model at all. `tests/retriever/conftest.py` patches `feedparser.parse` to return a checked-in `arxiv_rss_example.xml`. There is also a tiny fake OpenAI HTTP server (`tests/utils/mock_openai/openai_server.py`).

---

## 6. newscope — narrow interfaces over one SQLite file

### Schema (`pkg/repository/schema.sql`)
- `feeds(id, url UNIQUE, title, description, last_fetched, next_fetch, fetch_interval DEFAULT 1800, error_count, last_error, enabled, …)`.
- `items(id, feed_id, guid, title, link, description, content, author, image_url, published, extracted_content, extracted_rich_content, extracted_at, extraction_error, relevance_score, explanation, topics JSON, summary, classified_at, user_feedback ('like'|'dislike'|'done'|'spam'|''), feedback_at, entities JSON, entities_extracted_at, processed_at, created_at, updated_at, UNIQUE(feed_id, guid))`. Each pipeline stage has its own `*_at` timestamp, and "pending" is simply `IS NULL`; partial indexes such as `idx_items_entities_pending … WHERE entities_extracted_at IS NULL` make "what is pending" a cheap query. Extraction errors are stored (`extraction_error`), not thrown away.
- `item_embeddings(item_id PRIMARY KEY, model TEXT, vector BLOB, created_at)`.
- `beats(id, canonical_title, canonical_summary, first_seen_at, last_viewed_at, feedback, feedback_at, canonical_merged_at)` and `beat_members(beat_id, item_id, added_at)` with a **unique index on `item_id`** — an item belongs to at most one near-duplicate cluster.
- Full-text search is an FTS5 virtual table kept in sync by triggers.
- Because it is single-user, score and feedback live on the item row. That does not survive multiple interest profiles.

### Interfaces (`pkg/scheduler/scheduler.go` L66–152)
Each is defined by the consumer and is a handful of methods: `Parser.Parse(ctx, url)`, `Extractor.Extract(ctx, url)`, `Embedder.Embed(ctx, text) → []float32`, `EmbedStore.PutEmbedding(ctx, itemID, model, v)`, `Classifier.ClassifyItems(ctx, req)` (+ preference-summary methods), `Merger.Merge(ctx, members)`, and storage split by role — `FeedManager` (5 methods), `ItemManager` (11), `BeatStore` (5), `ClassificationManager` (3), `SettingManager` (2). All are passed in through one `Params` struct; optional features are `nil`.

### Failure handling
- Feed error backoff is one SQL `CASE` on `error_count` in `pkg/repository/feed.go` L191–197, doubling up to a cap: …160 min at 4 errors, 320 at 5, 640 at 6, 1440 (24 h) at 7 or more; success resets to 0.
- `pkg/scheduler/feed_processor.go` L140–156 separates **transient** extraction errors (rate limit, 5xx, timeout — retried with backoff) from **permanent** ones (persisted in `extraction_error`, never retried).

### Tests
- Mocks for every interface are generated by `moq` (`//go:generate moq -out mocks/…`) into `pkg/scheduler/mocks/`.
- Repositories are tested against real SQLite (`pkg/repository/*_test.go`).
- LLM and embedding clients are tested against `httptest.NewServer` fakes (`pkg/llm/classifier_test.go`, `pkg/scheduler/embedder_test.go`). Extraction is tested against saved pages (`pkg/content/testdata/bbc_news_article.html`, `medium_article.html`, …).
- **Golden-set regression test** (`pkg/scheduler/beat_golden_test.go`): a hand-labelled file `docs/fixtures/beats-golden.json` of pairs `{a_id, b_id, should_merge, similarity}`. The test predicts "merge iff similarity ≥ 0.85" and requires precision ≥ 0.85 and recall ≥ 0.90 (observed 0.88 / 0.94). The comment is candid: "with only 16 positive samples the metric is noisy; locking in the observed values with a small margin catches regressions without over-constraining future tuning." Similarities are precomputed in the fixture, so the test needs no embedding model.

---

## 7. NewsBlur — clustering thresholds (new since the earlier notes)

- Story identity: `story_hash = "{feed_id}:{sha1(guid)[:6]}"`, unique index (`apps/rss_feeds/models.py` L4227–4240). Short enough to use as a Redis key.
- `apps/clustering/models.py` — two tiers of near-duplicate detection across feeds, lookback `CLUSTER_LOOKBACK_HOURS = 120`, `CLUSTER_MAX_SIZE = 10`, cluster ids expire after 14 days:
  - Tier 1 (title): normalize, stem, drop the feed's own name from the title; require `TITLE_MIN_LENGTH = 10`, `FUZZY_MIN_WORDS = 5`, `FUZZY_MIN_INTERSECTION = 3`, and overlap coefficient `|A∩B| / min(|A|,|B|) ≥ 0.6`.
  - Tier 2 (semantic, Elasticsearch `more_like_this`, `min_score=30`) with a title post-check: intersection ≥ 4 words **and** overlap coefficient ≥ 0.45. The comment explains the tightening: "jargon-heavy feeds (scientific papers, academic blogs) routinely share 3 domain words like 'single', 'cell', 'rna' without being true topical duplicates."
  - Members remember which tier matched them (score 1 = title, 2 = semantic), and the user can choose "title only" or "title + related".
- `apps/clustering/tests.py` pins these thresholds with named cases (`test_tier2_merge_rejects_tightened_threshold`, `test_semantic_thresholds_reflect_real_world`).

---

## 8. Gorse — feedback key, exclude set, sequential fallback

- `storage/data/database.go`: `Item { ItemId, IsHidden, Categories[], Timestamp, Labels(any JSON), Comment }`; `Feedback { FeedbackType, UserId, ItemId (these three are the key), Value float, Timestamp, Updated, Labels, Comment }`. One row per (type, user, item); re-sending overwrites or is ignored depending on the `overwrite` flag of `BatchInsertFeedback`.
- `logics/recommend.go`:
  - `NewRecommender` builds an `excludeSet` once from the user's feedback: "Negative feedback items should always be excluded (highest priority)"; other feedback items are excluded unless replacement is enabled.
  - `Recommend(ctx, limit)`: take the main list, skipping excluded ids and adding each taken id to the set; if it is shorter than `limit`, call `RecommendSequential(result, limit, fallback…)`.
  - `RecommendSequential` walks named recommenders in order, appends each one's items, adds them to the exclude set, and stops as soon as `len(result) >= limit`. Each recommender is just `func(ctx) ([]Score, digest, error)`, looked up by name (`latest`, `collaborative`, `non-personalized/<name>`, `item-to-item/<name>`, …).
  - `IsColdStart()` is a flag set when the user has no usable feedback.
- `config/config.toml`: fallback default `["item-to-item/neighbors", "latest"]`; `enable_replacement = false` by default, with `positive_replacement_decay = 0.8` and `read_replacement_decay = 0.6` if turned on. A "popular" list is a one-line expression: `score = "count(feedback, .FeedbackType == 'star')"`, `filter = "(now() - item.Timestamp).Hours() < 168"`.
- The 32-method `Database` interface is the cautionary example: it grew by accretion and every backend must implement all of it.

---

## 9. ASReview — the active-learning loop with almost no labels

- `asreview/learner.py`: `ActiveLearningCycle` = four swappable parts — `feature_extractor`, `classifier`, `balancer`, `querier` — plus an optional `stopper` and `n_query`. Three methods: `transform(X)`, `fit(X, y)`, `rank(X)`. Serializable to and from a plain metadata object (`ActiveLearningCycleData`), so a "model" is a named recipe.
- Cold start is expressed as **a list of cycles** (`asreview/webapp/_tasks.py` L104, `asreview/simulation/cli.py` L180): first a cycle with `querier=TopDown()` and `stopper=IsFittable()`, then the real model. `IsFittable` (`models/stoppers.py` L207) is `NLabeled(n=(1, 1))` — "Stop the review after both classes are found." No model is fitted until there is at least one positive and one negative label.
- Presets (`asreview/models/models.py`): the current default `elas_u5` is TF-IDF (1–2 grams, sublinear tf) + linear SVM (`loss="squared_hinge"`, `C=0.024`) + `Balanced(ratio=9.242)` + `querier="max"`. Embedding presets use the same classifier with `C≈0.04–0.1` and `ratio≈9.7` on normalized vectors. Hyperparameters were tuned once on a benchmark collection (SYNERGY+) and frozen; nothing is tuned per user.
- Balancer (`models/balancers.py`): positive samples get weight 1, negatives get `n_pos / (ratio · n_neg)` each, then all weights are rescaled to sum to n. So the positives' total weight is `ratio` (≈9–10) times the negatives' total — screening wants to find rare positives.
- Queriers (`models/queriers.py`): `max` (pure exploitation, the default), `uncertainty`, `random`, `top_down`, and two hybrids — `max_random` and `max_uncertainty` — that take each next item from the max ordering with probability 0.95 and from the other ordering with probability 0.05.
- Replay (`asreview/simulation/simulate.py` `Simulate`): given a feature matrix and the true labels, run the cycles as if a human were labelling, stop by rule, and record the order. `groups` lets duplicate records be labelled together. Metrics (`asreview/metrics.py`): `loss(labels)` (normalized area above the recall curve) and `ndcg(labels)`, both computed from just the 0/1 labels in the order they were shown. Randomness is always passed in as `random_state`.

---

## 10. Scholar Inbox paper (arXiv 2504.08385v2) — the learned ranker in detail

- Model: per-user logistic regression on paper embeddings (GTE-Large reduced to 256 dimensions by PCA). Retrained after each rating. Output linearly scaled to [−100, 100] for display.
- Training set: the user's explicit upvotes (average 78 per user), explicit downvotes, and **5,000 randomly sampled papers the user has not interacted with** as extra negatives "to better regularize the decision boundary" (corpus ≈ 3 M papers).
- Loss: weighted binary cross-entropy with three weights. Intermediate weights: `w̃_P = 1/n_P`, `w̃_N = S·V / (V·n_N + (1−V)·n_R)`, `w̃_R = S·(1−V) / (V·n_N + (1−V)·n_R)`; all three are then multiplied by `n_T = n_P + n_N + n_R` so that the regularization strength means the same thing for users with different amounts of data. Reading the formulas: positives total weight 1, negatives total weight `S`, and `V` splits the negative weight between explicit downvotes and random negatives — "as users provide more explicit negative votes, the influence of randomly selected negatives … diminishes." (Equation 1 as printed, `n_P·w_P = S·(n_N·w_N + n_R·w_R)`, reads the other way round from the weights and the stated mean loss `(S+1)/n_T`; I follow the weights.)
- Standard configuration: `C = 0.1`, `V = 0.8`, `S = 5.0` at 256 dimensions; "similar performance under stronger regularization (e.g. C=0.05 for 1024-dimensional GTE-Large)".
- Ablation findings that matter for a top-k feed:
  - nDCG (ranking quality against random negatives) peaks around `C = 10^-1.5 ≈ 0.03`; balanced accuracy on explicit negatives peaks around `C = 10^-0.5 ≈ 0.3`. More regularization favours ranking, less favours respecting downvotes.
  - Raising `V` from 0 to 0.9 lifts specificity on explicit negatives from 68% to 78% but monotonically lowers F1 and nDCG. They chose 0.8 "as it makes the model more receptive to downvotes".
  - `S = 1` gives recall 94% but specificity 55%. nDCG "remains stable up to much higher values (S = 10³)": **the ordering barely depends on S**; only where the 0.5 threshold falls does.
  - Transformer embeddings stay "relatively stable" when reduced by PCA to 256 dimensions.
- Cold start: onboarding by picking authors or papers; then active learning by "stratified sampling, prioritizing papers near and above the recommender's decision boundary", retraining after each rating.
- Digest: a ranked list per day or week; a catch-up digest of "the most relevant papers during their time of absence" after a gap. No threshold and no diversity step is described.
- FeedLens §5.4 was re-read and adds nothing to the earlier notes (two linear SVMs averaged; random pseudo-negatives; retrain on every rating change; per-user threshold by 3-fold cross-validation).

---

## 11. Synthesis (mine)

Everything in this section is my recommendation built from the findings above. Provenance tags: **[Miniflux]**, **[Karakeep]**, **[liteque]**, **[Folo]**, **[RSSHub]**, **[FreshRSS]**, **[zotero]**, **[newscope]**, **[NewsBlur]**, **[Gorse]**, **[ASReview]**, **[ScholarInbox]**, **[S2]** (Semantic Scholar FeedLens), **[earlier notes]** (the previous research folder), **[mine]** (my own default, not taken from any project and not tested).

### A. Minimal unified data model

Design rules used:
- Items and sources are a **shared catalog** (no user id), everything personal hangs off `profile_id`. Miniflux duplicates entries per user; newscope puts score and feedback on the item row; neither survives "two hosts, many profiles" **[mine]**.
- One `items` table for all content types with typed JSON for the type-specific parts **[Folo, RSSHub]**; large text in a side table **[Karakeep]**.
- Every stage's output has its own row or status so a failed stage is a visible state, not a lost item **[Karakeep status columns, newscope `*_at`]**.
- All identifiers are text (ULID or similar) and all times are integer epoch milliseconds, so the same schema runs on SQLite and Postgres **[Karakeep, Folo]**.

| Table | Key fields | Unique key | Idea from |
|---|---|---|---|
| `sources` | `id, kind (rss, arxiv, github_releases, youtube, podcast, hn, …), locator, config_json, default_content_type, enabled` | `(kind, locator)` | FreshRSS `feed.kind` + `attributes`; newscope `feeds.url UNIQUE` |
| `source_state` (1:1 with source) | `next_check_at, checked_at, etag, last_modified, cursor_json, error_count, last_error, weekly_item_count` | `source_id` | Miniflux feed health fields; `cursor_json` for API sources is [mine] |
| `subscriptions` | `profile_id, source_id, weight` | `(profile_id, source_id)` | Folo `subscriptions`; Karakeep `groupId = userId` fairness |
| `items` | `id, source_id, external_key, canonical_key, content_type (paper, article, video, podcast, repo, release, discussion), title, url, authors_json, published_at, first_seen_at, summary, language, duration_seconds, attachments_json [{url, mime_type, duration_in_seconds, size_in_bytes}], metrics_json {upvotes, comments, stars}, extra_json, content_hash, duplicate_of` | `(source_id, external_key)`; index on `canonical_key` | `(feed_id, hash)` Miniflux; attachments Folo/RSSHub; metrics RSSHub; `content_hash` FreshRSS; `duplicate_of` newscope `beat_members` (one cluster per item) |
| `item_content` | `item_id, text, extractor, extractor_version, status (pending, ok, failed_transient, failed_permanent), error, extracted_at, word_count` | `item_id` | Karakeep `bookmarkLinks.crawlStatus` + content moved out of row; newscope `extraction_error` and transient/permanent split |
| `item_embeddings` | `item_id, model, dim, vector BLOB, text_hash, created_at` | `(item_id, model)` | newscope `item_embeddings`; `text_hash` so re-embedding happens only when the embedded text changed [mine] |
| `profiles` | `id, owner_id, kind (project, topic), name, description, version, embedding_model, embedding BLOB, active` | `(owner_id, name)` | arxiv-sanity tags, S2 multiple feeds per user, paper_agent project vectors [earlier notes] |
| `profile_seeds` | `profile_id, item_id or text, added_at` | `(profile_id, item_id)` | zotero corpus with `added_date` |
| `profile_models` | `profile_id, version, kind, weights BLOB, bias, n_pos, n_neg, n_random, params_json, metrics_json, trained_at` | `(profile_id, version)` | ScholarInbox/S2 retrain on every rating; ASReview `ActiveLearningCycleData` as a serializable recipe |
| `scores` | `profile_id, item_id, scorer_version, score, components_json {sim, model_p, recency, popularity}, computed_at` | `(profile_id, item_id, scorer_version)` | Gorse `cache.Score`; yang3kc full score record [earlier notes] |
| `editions` | `id, profile_id, day_key (local date), status (building, published, failed), config_hash, built_at` | `(profile_id, day_key)` | Karakeep `idempotencyKey = feed-hour`; Kagi immutable daily batch [earlier notes] |
| `edition_items` | `edition_id, profile_id, item_id, rank, tier (fresh, backlog, explore, fallback), score, reason_json, explanation, explanation_status (pending, ok, failed), explanation_model` | `(edition_id, item_id)` and `(profile_id, item_id)` | Gorse exclude set made durable; Karakeep `summarizationStatus`; Folo `summaries` |
| `feedback` | `id, profile_id, item_id, kind (keep, skip, open, mute_source), value, edition_id, created_at` | `(profile_id, item_id, kind)` | Gorse `FeedbackKey (type, user, item)` + value + timestamp |
| `jobs` | `id, queue, payload, status (pending, running, pending_retry, failed), available_at, expire_at, allocation_id, runs_left, max_runs, idempotency_key, priority, group_id` | `(queue, idempotency_key)` | liteque `tasks` verbatim; `group_id` from Karakeep enqueue options |
| `tombstones` | `source_id, external_key, deleted_at` | `(source_id, external_key)` | Miniflux `entry_tombstones`; Karakeep `rssFeedImports` |

Key choices explained:
- `external_key` = sha256 of the first available of: source-native id (arXiv id, release tag, video id, guid), else cleaned URL, else title + date **[Miniflux hash cascade, earlier notes]**. It makes re-fetching harmless.
- `canonical_key` = DOI or arXiv id when present, otherwise the URL after tracking-parameter removal and normalization **[Miniflux `urlcleaner`; RSSHub `doi` field]**. It catches the same thing arriving from two sources. Soft near-duplicates are recorded in `duplicate_of`, never deleted.
- The unique `(profile_id, item_id)` on `edition_items` is the "never show twice" guarantee enforced by the database, not by code **[mine, hardening Gorse's in-memory exclude set]**.
- `content_type` is stored on the item, unlike Miniflux (derived from MIME) and Folo (on the subscription), because diversity quotas and per-type recency need it at ranking time; the adapter sets it and `default_content_type` on the source is the fallback **[mine]**.
- No separate `runs` table. Health is `source_state` + `jobs` + `editions.status` **[Miniflux has no run concept]**.

### B. Narrow TypeScript interfaces

Seven seams. Everything between them (dedup, scoring arithmetic, selection, tiering) is pure functions over plain data.

```ts
// 1. One per source kind. Pure w.r.t. storage: gets state in, returns state out.  [zotero BaseRetriever, RSSHub Route, Miniflux reschedule fields]
interface SourceAdapter<Cfg = unknown> {
  readonly kind: string;
  fetch(
    source: { id: string; locator: string; config: Cfg },
    state: { etag?: string; lastModified?: string; cursor?: unknown },
    ctx: { http: HttpClient; now: Date; signal: AbortSignal },
  ): Promise<FetchResult>;
}
type FetchResult = {
  status: "ok" | "not_modified";
  items: RawItem[];                       // RSSHub DataItem-shaped, plus contentType
  nextState: { etag?: string; lastModified?: string; cursor?: unknown };
  partialError?: string;                  // some items fetched, something failed  [Glance, earlier notes]
  retryAfterMs?: number;                  // server asked us to wait              [Miniflux, Karakeep QueueRetryAfterError]
  suggestedIntervalMs?: number;           // RSS ttl / Cache-Control              [Miniflux]
};

// 2. Full text for an item. Failure is a value, not an exception.               [newscope Extractor, Karakeep crawlStatus]
interface Extractor {
  readonly name: string; readonly version: string;
  extract(item: { url: string; contentType: ContentType }, ctx: { http: HttpClient; signal: AbortSignal }):
    Promise<{ ok: true; text: string; meta?: Record<string, unknown> }
          | { ok: false; transient: boolean; error: string }>;
}

// 3. Texts in, vectors out. Nothing else.                                        [Karakeep EmbeddingClient, zotero get_similarity_score, newscope Embedder]
interface Embedder {
  readonly model: string; readonly dim: number;
  embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>;
}

// 4. Pure and synchronous: no I/O, no clock of its own.                          [zotero BaseReranker.rerank, ASReview cycle.fit/rank]
interface Ranker {
  readonly version: string;
  train(examples: LabeledVector[], params: TrainParams, rng: Rng): ProfileModel;
  score(profile: ProfileSnapshot, candidates: CandidateFeatures[], now: Date): ScoredCandidate[];
}

// 5. The only LLM seam. Called after selection, never before.                    [zotero generate_tldr with fallback, Karakeep InferenceClient with per-call schema]
interface Explainer {
  readonly model: string;
  explain(input: { profile: { name: string; description: string }; item: { title: string; excerpt: string; contentType: ContentType } },
          signal?: AbortSignal): Promise<{ ok: true; text: string } | { ok: false; error: string }>;
}

// 6. Storage split by role so each stage depends on a few methods.                [newscope FeedManager/ItemManager/BeatStore; not Gorse's 32-method Database]
interface Store {
  sources: { due(now: Date, limit: number): Promise<SourceRow[]>; saveState(id: string, s: SourceState): Promise<void> };
  items:   { upsertMany(items: NewItem[]): Promise<{ inserted: string[] }>;       // ON CONFLICT DO NOTHING
             pool(profileId: string, since: Date): Promise<PoolItem[]>;            // unshown, with embeddings
             pendingContent(limit: number): Promise<ItemRef[]>; pendingEmbedding(model: string, limit: number): Promise<ItemRef[]> };
  profiles:{ get(id: string): Promise<ProfileSnapshot>; saveModel(id: string, m: ProfileModel): Promise<void> };
  editions:{ begin(profileId: string, dayKey: string): Promise<{ id: string; created: boolean }>;  // unique (profile, day)
             publish(id: string, rows: EditionItem[]): Promise<void>;
             setExplanation(editionId: string, itemId: string, r: ExplainResult): Promise<void> };
  feedback:{ record(f: Feedback): Promise<void>; forProfile(profileId: string): Promise<Feedback[]> };
  tx<T>(fn: (s: Store) => Promise<T>): Promise<T>;
}

// 7. Time and background work are supplied by the host.                           [liteque / Karakeep QueueClient; Miniflux's un-injected time.Now() is the counter-example]
interface Clock { now(): Date; dayKey(tz: string): string }
interface JobQueue {
  enqueue(queue: string, payload: unknown,
          opts?: { idempotencyKey?: string; delayMs?: number; priority?: number; groupId?: string }): Promise<void>;
  // the host runs workers; the core exports handlers: (payload, ctx) => Promise<void>
}
```

Notes:
- The local app wires `Store` to SQLite and `JobQueue` to a liteque-style table in the same file; the web app wires `Store` to Postgres and `JobQueue` to whatever it already has. Karakeep proves this exact split works in TypeScript (`queue-liteque` vs `queue-restate`).
- Selection (`selectEdition(scored, history, config, rng) → EditionItem[]`) is deliberately **not** an interface. It is one pure function, like `whats-alf.ts` in the Bluesky feed generator is one function per algorithm.
- A registry by `kind` (`Record<string, SourceAdapter>`) replaces zotero's decorator and RSSHub's route table.

### C. Ranking recipe for tiny data

**0. What gets embedded.** One labelled text block per item regardless of type: `Title`, `Type`, `Source`, `Authors`, `Summary/abstract`, then a content excerpt capped at about 40% of the embedder's context **[Karakeep `buildEmbeddingText`]**. Re-embed only when the hash of that text changes **[mine]**.

**1. Hard filters (the only removals).** Already shown to this profile; exact duplicate by `canonical_key`; muted source; tombstoned **[Gorse exclude set, Miniflux tombstones]**.

**2. Near-duplicate collapse (before scoring, so duplicates do not eat slots).**
- Cheap pass: title overlap coefficient `|A∩B|/min(|A|,|B|) ≥ 0.6` with at least 3 shared significant words and at least 5 words per title **[NewsBlur tier 1; same 0.6 in ai_digest per earlier notes]**.
- Embedding pass: cosine ≥ **0.85** to an item first seen within **48 h**, attach to that cluster, else start a new one **[newscope `sim_threshold`, `window`; measured 0.88 precision / 0.94 recall on their 16-positive golden set]**. For papers and other jargon-heavy sources add NewsBlur's guard: also require ≥ 4 shared title words and overlap ≥ 0.45 **[NewsBlur tier 2]**.
- Keep the member with the best score; record the others in `duplicate_of`. Cluster size is a free popularity signal **[earlier notes, inferred from Kagi's data model]**.

**3. Cold-start score.** `sim = cosine(item, profile_vector)`, where `profile_vector` = normalized mean of the description embedding and the seed-item embeddings **[paper_agent, earlier notes]**. If the profile has many seeds, use zotero's weighting instead: similarity to each seed weighted by `1/(1+log10(rank+1))` with seeds ordered newest first **[zotero]**.

**4. Learned score.**
- Gate: fit nothing until the profile has at least one keep and one skip **[ASReview `IsFittable`]**. Use the model in ranking from **5 keeps and 3 skips** **[S2 FAQ's suggested starting ratings, earlier notes]**.
- Model: L2-regularized logistic regression on L2-normalized embeddings **[ScholarInbox]**. `C = 0.1` for ≈256-d, `0.05` for ≈1024-d **[ScholarInbox]**. If skips are being ignored, raise C toward 0.3; if the ordering looks noisy, lower toward 0.03 **[ScholarInbox ablation]**.
- Negatives: explicit skips plus random unshown pool items. Scholar Inbox samples 5,000 from 3 M; with a pool of hundreds, sample `min(pool, max(50, 10 × n_keep))` **[mine; the idea is ScholarInbox/S2]**. Fixed seed per training run.
- Weights: `w_keep = 1/n_keep`; `w_skip = S·V/(V·n_skip + (1−V)·n_rand)`; `w_rand = S·(1−V)/(V·n_skip + (1−V)·n_rand)`; multiply all by n_total. `V = 0.8`, `S = 5` **[ScholarInbox]**. Do not agonize over S: their ablation shows the ordering is stable across S from 1 to 1000, and a top-k feed only uses the ordering. (ASReview weights the other way, positives ≈ 9× negatives in total, for a different goal — finding every rare positive.)
- Retrain on every feedback event; at this size it takes milliseconds **[ScholarInbox, S2, arxiv-sanity]**. Seeds count as keeps with a lower weight (0.5) **[mine]**.
- Blend: `relevance = (1−α)·z(sim) + α·z(model_logit)` with `α = min(1, n_labels / 30)`, where `z` standardizes within today's pool **[mine — no project documents a blend; 30 is a guess to be checked by replay, see D]**.

**5. Priors (multiply; never zero).**
- Recency: `0.5^(age_days / half_life)` with a floor of 0.25. Half-lives by type: discussion 3 d, article/release 7 d, video/podcast 14 d, paper/repo 30 d **[mine; the floor shape is Twitter's discount-with-floor from earlier notes; arxiv-sanity's only recency rule is a 3-day candidate window]**.
- Popularity: `1 + 0.1·min(log10(1 + points), 3)` where points = upvotes/stars/comments or cluster size **[log scaling from Lobsters, earlier notes; coefficient mine]**. Small on purpose: Scholar Inbox ranks on content alone and says so.
- Source weight from feedback: optional, off until there are ≥ 20 labels per source **[mine]**.

**6. Selection (pure function).**
- Multi-profile merge, if one edition covers several profiles: take each item's **max** score across profiles **[arxiv-sanity, earlier notes]**.
- Greedy pick with diversity: for the k-th pick from the same source apply `0.75·0.5^k + 0.25`; apply the same discount per content type with a gentler decay 0.7 **[Twitter formula, earlier notes; per-type decay mine]**. Hard cap of ⌈k/3⌉ items per source **[ai_digest uses 4 of 15, earlier notes]**.
- MMR on top: score = `λ·relevance − (1−λ)·max cosine to already-picked`, `λ = 0.7` **[classic MMR; the value is the earlier notes' inference, no OSS provenance]**.
- Exploration: when k ≥ 5, reserve one slot. Fill it from the candidates nearest the model's decision boundary (logit closest to 0) that pass a low similarity floor, tagged `tier = explore` **[ScholarInbox "near and above the decision boundary"; ASReview's hybrid queriers mix 5% non-greedy picks — at k ≤ 10 that rounds to one slot, mine]**. Before a model exists, the slot goes to the least-shown source **[mine]**.

**7. Tiered backfill.** Walk tiers in order, stop when the edition is full, add every pick to the exclude set as you go **[Gorse `RecommendSequential`]**:
1. `fresh` — first seen within 3 days.
2. `backlog` — best unshown items in the pool window (14 days) **[window mine]**.
3. `fallback` — nearest neighbours of past keeps, then newest **[Gorse default `["item-to-item/neighbors","latest"]`]**.
Never re-show an item by default **[Gorse `enable_replacement = false`]**. If the tiers run dry, publish a short edition and say so **[earlier notes: "stop honestly"]**.

**8. Explanation.** After selection only. On failure keep the item and show its own summary **[zotero falls back to the abstract]**; store `explanation_status = failed` and retry later; never record a failure as a result **[NewsBlur, earlier notes]**.

**9. Display.** Show a tier label and, if a number is wanted, a monotone rescale of the logit **[ScholarInbox scales to ±100; S2 maps through a per-user threshold]**.

### D. Testing strategy these projects demonstrate

| Technique | What it buys | Seen in |
|---|---|---|
| Scoring and selection as pure functions; the model/embedding call behind one seam that a stub replaces with a hand-written matrix | Ranking math tested in microseconds with no model | zotero `StubReranker`; Miniflux `ScheduleNextCheck` cases; ASReview `fit/rank` |
| Checked-in source fixtures (RSS, Atom, API JSON), including odd encodings and oversized files | Adapter parsing is deterministic | Miniflux `parser/testdata`, zotero `arxiv_rss_example.xml`, NewsBlur `apps/rss_feeds/fixtures` |
| Golden pairs `input → expected` on disk | Extraction and sanitizing regressions are a diff | Miniflux `x.html` / `x.html-result`; newscope `pkg/content/testdata/*.html` |
| A local fixture website with planted markers (text only on the article page; a term only in entry 2) | Proves crawl-then-store end to end without the internet | Miniflux `servertest/fixture.go` |
| Fake HTTP server for the LLM and embedding APIs; canned responses | Explainer and Embedder adapters tested without keys | newscope `httptest`, zotero `mock_openai`, `canned_responses.py` |
| Real database in memory with real migrations for every storage test | The SQL is tested, not a mock of it | Karakeep `getInMemoryDB(true)`, liteque `:memory:`, newscope repository tests |
| Queue `enqueue` replaced by a spy in request-level tests; handlers tested separately | "The right job was requested" and "the job does the right thing" are separate, fast tests | Karakeep `testUtils.ts` |
| Barrier/baton helper instead of sleeps for concurrency | No flaky timing tests | liteque `runner.test.ts` |
| Hand-labelled golden set with precomputed similarities and a precision/recall floor | A threshold change that hurts quality fails CI; needs no model at test time | newscope `beat_golden_test.go` |
| Replay simulation over recorded labels with ranking metrics | Compare ranker recipes offline before shipping | ASReview `Simulate`, `metrics.loss`, `metrics.ndcg` |
| Integration tests gated on an env var | Unit suite stays fast; the slow suite runs in CI | Miniflux `TEST_DATABASE_URL` |

What I would add, because none of them has it **[mine]**:
- **Injected clock and seeded random source everywhere.** Miniflux calls `time.Now()` inside its model; ASReview passes `random_state` everywhere. Copy ASReview.
- **Golden editions.** A fixture pool of ~200 items with stored embeddings + a profile + a fixed date and seed → the exact ordered list of selected ids and tiers, checked in as JSON. Any change to scoring or selection shows up as a reviewable diff.
- **Replayable eval set from feedback.** Because `feedback` is an append-only log with `edition_id`, export `(profile, item embedding, label, shown_at)` and replay ASReview-style: train on labels before day D, rank day D's pool, measure where the kept items land (nDCG, keep-rate in top-k). Use it to check the two numbers above that are guesses — the blend ramp (30) and the half-lives.
- **Idempotency tests as properties.** Run fetch-and-store twice on the same fixture → zero new rows. Build the same `(profile, day)` edition twice → one edition. Kill a job mid-run → its lease expires and it runs once more.
- **Contract tests for `Store`.** One test suite run against both the SQLite and Postgres implementations.

### E. What these mature projects deliberately do not do

- **No LLM in ranking or filtering.** zotero-arxiv-daily, arxiv-sanity, Scholar Inbox, Semantic Scholar, Miniflux, Gorse (by default). The LLM writes text for items that were already chosen.
- **No relevance threshold.** Sort and slice (zotero, Scholar Inbox, arxiv-sanity). ASReview's default querier is plain "max".
- **No per-user hyperparameter tuning.** ASReview and Scholar Inbox tune once on a benchmark and freeze.
- **No deep or collaborative model.** One linear model per user/profile on fixed embeddings. Scholar Inbox states its recommendations are content-only.
- **No model persistence to speak of.** arxiv-sanity and Semantic Scholar retrain on request or on every rating; the labels are the durable thing.
- **No workflow engine.** Miniflux has no jobs table at all (a due feed *is* the job). Karakeep uses one small table and status columns. liteque has no backoff policy, no DAGs, and Karakeep does not even keep failed jobs.
- **No "run" object and no all-or-nothing batch.** Per-feed and per-entry transactions; a failed scrape or duration lookup keeps the item with what it already has.
- **No cross-source dedup in the reader core** (Miniflux: identity is per feed). NewsBlur and newscope add it as a separate, optional clustering layer that groups rather than deletes.
- **No typed table per content type in feed readers.** Folo and Miniflux use one entries table with attachments/enclosures; Karakeep, which stores user-created content, is the one that uses detail tables — and only three.
- **No conditional GET or adaptive scheduling when the scale does not need it.** Karakeep polls every feed hourly with a hash-spread offset and one retry.
- **No re-showing of seen items by default** (Gorse `enable_replacement = false`).
- **No minimum-count guarantee and no bandit code.** Tiered backfill and the exploration slot above are things Source Feed must design itself; Gorse's sequential fallback is the nearest building block.
- **No state at all, in the simplest case.** zotero-arxiv-daily has no database, which is why it cannot dedupe across days or learn from skips — the one place where "simpler" stops being enough for Source Feed.

---

## Gaps and caveats

- Folo's server (scheduling, AI, ranking) is closed; only the client schema was read. Scholar Inbox's code is closed; details are from the paper.
- I did not find an open-source TypeScript library that is specifically an embeddable feed-ranking core shared by multiple hosts. The nearest real examples are Karakeep's plugin split (same core, different queue/storage/vector adapters) and the Bluesky feed-generator starter (algorithm = one function over a Kysely SQLite DB with two tables, `post` and `sub_state`).
- Numbers tagged **[mine]** (blend ramp, half-lives, popularity coefficient, random-negative count, pool window, per-type diversity decay) have no external validation. Section D's replay set is how to check them.
- newscope's 0.85 threshold was validated on news articles with 16 positive pairs; NewsBlur found academic titles need stricter rules. Expect to re-tune for a papers-heavy pool.
- FeedLens and Scholar Inbox both evaluate on research papers only; nothing here measures a mixed pool of papers, videos, podcasts, repositories and discussions.
