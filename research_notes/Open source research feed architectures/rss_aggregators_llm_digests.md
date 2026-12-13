# RSS aggregators and LLM digest tools: ingestion and ranking architecture (lessons for Source Feed)

Method: shallow-cloned the repos below on 2026-11-26 and read the source directly. Code links use `blob/HEAD` with the file path. The "last commit" dates come from `git log -1` on each clone.

| Project | Lang | Last commit (clone) | Role |
|---|---|---|---|
| miniflux/v2 | Go | 2026-11-26 | Mature RSS reader: scheduler, HTTP caching, hash dedup, filter rules |
| FreshRSS/FreshRSS | PHP | 2026-11-26 | Mature reader: GUID+content-hash dedup, mute-on-error, filter actions |
| Athou/commafeed | Java | 2026-11-26 | Mature reader: empirical refresh interval, error backoff, content-hash dedup |
| samuelclay/NewsBlur | Python | 2026-11-26 | Intelligence trainer (classic and LLM "prompt classifier") |
| finaldie/auto-news | Python | 2025-07-18 (slowing) | LLM digest: embedding-similarity scoring against user ratings, top-k |
| yinan-c/RSS-GPT | Python | 2025-09-08 | Minimal per-feed LLM summarizer (GitHub Actions) |
| joinserve/newscope | Go | 2026-06-30 | LLM 0–10 scoring, feedback learning, embedding "beats" (clusters) |
| Pappet/ai_digest | Python | 2026-11-05 | Two-stage LLM (cheap filter, then smart summarizer), keyword fallback |
| kagisearch/kite-public | Svelte/TS | 2026-11-25 | Kagi News front end and feed lists. **Clustering backend is not public** |
| glanceapp/glance | Go | 2026-11-07 | Dashboard. Partial-content error model per widget |
| dgtlmoon/changedetection.io | Python | 2026-11-26 | Change monitoring. Consecutive-failure counters |
| RSSNext/Folo | TS | 2026-11-19 | Client only. AI summary/digest backend is **not in the repo** |
| DIYgod/RSSHub, huginn/huginn | JS/Ruby | 2026-11-27 | Cloned but not analysed in depth (see Gaps) |

---

## Q1. How are fetches scheduled, retried and kept idempotent? How is a failure in one source kept from breaking the run?

### Takeaway
Mature readers have no "run" that can fail as a whole. Each source is its own row with `next_check_at`, `error_count` and HTTP cache validators. A scheduler picks the sources that are due, workers refresh each one independently, an error only increments that source's counter and pushes its next check later, and sources over an error limit simply stop being selected. Writes are idempotent because every entry is upserted on a stable `(feed_id, hash)` key, and a cursor is never advanced on failure.

### Cited Findings
**Miniflux (the reference design)**
- Scheduler loop: `feedScheduler(store, pool, frequency, batchSize, errorLimit, limitPerHost)` runs every `POLLING_FREQUENCY` (default 60 min) and asks for a batch of due jobs. Defaults: `BATCH_SIZE=100`, `POLLING_PARSING_ERROR_LIMIT=3`, `WORKER_POOL_SIZE=16`, `POLLING_LIMIT_PER_HOST=0`, `POLLING_SCHEDULER=round_robin` — [internal/cli/scheduler.go](https://github.com/miniflux/v2/blob/HEAD/internal/cli/scheduler.go), [internal/config/options.go](https://github.com/miniflux/v2/blob/HEAD/internal/config/options.go)
- Job selection SQL: `SELECT id,user_id,feed_url FROM feeds WHERE parsing_error_count < $limit AND next_check_at < now() AND disabled IS false ORDER BY next_check_at ASC LIMIT $batch`. A per-host limit stops one host from being hammered. A feed over the error limit drops out of selection automatically, with no exception path — [internal/storage/batch.go](https://github.com/miniflux/v2/blob/HEAD/internal/storage/batch.go)
- Worker isolation: each worker calls `RefreshFeed(store, userID, feedID, false)` per job and records a success or error metric. An error is returned for that feed only and the pool keeps going — [internal/worker/worker.go](https://github.com/miniflux/v2/blob/HEAD/internal/worker/worker.go)
- `RefreshFeed` order of operations — [internal/reader/handler/handler.go](https://github.com/miniflux/v2/blob/HEAD/internal/reader/handler/handler.go):
  1. `CheckedNow()` and `ScheduleNextCheck(weeklyCount, 0)` run *before* the fetch, so a crash still leaves the feed rescheduled.
  2. Sends `If-None-Match`/`If-Modified-Since` from the stored `EtagHeader`/`LastModifiedHeader`, unless `IgnoreHTTPCache` or a forced refresh is set.
  3. On 429/rate limit, it parses `Retry-After` and pushes `next_check_at` out by at least that much.
  4. On a fetch or parse error, `getTranslatedLocalizedError` calls `WithTranslatedErrorMessage`, which does `ParsingErrorCount++` and saves the message, then returns.
  5. On 304 Not Modified it updates only `Last-Modified` (citing RFC 9111) and does no entry work.
  6. On success it computes `refreshDelay = max(RSS <ttl>, Cache-Control max-age, Expires)`, reschedules, runs `ProcessFeedEntries` (filters and rewrites), then `RefreshFeedEntries`, then stores the new ETag and Last-Modified, then `ResetErrorCounter()` and `UpdateFeed`.
- Adaptive interval (`SchedulerEntryFrequency` mode): `interval = 7d / (weeklyEntryCount * factor)`, clamped to `[min=5min, max=1440min]`. A feed with 0 entries/week gets the max interval. The result is then `max(interval, refreshDelay)` from TTL or Retry-After — [internal/model/feed.go `ScheduleNextCheck`](https://github.com/miniflux/v2/blob/HEAD/internal/model/feed.go)
- Idempotent storage: `RefreshFeedEntries` runs one transaction per entry. It checks `entryExists(feed_id, hash)`, then updates the entry (only if `updateExistingEntries`) or creates it, and only newly created entries are returned to integrations. Tombstones (`entry_tombstones(feed_id, hash)`) stop archived entries from being re-ingested. `IsNewEntry` checks both tables so expensive crawling is skipped for known items — [internal/storage/entry.go](https://github.com/miniflux/v2/blob/HEAD/internal/storage/entry.go)

**CommaFeed**
- `FeedRefreshIntervalCalculator`:
  - `onFetchError(errorCount)` keeps the normal interval for the first `retriesBeforeBackoff` errors (default 3). After that it waits `backoffInterval(default 1h) * (errorCount - 3 + 1)` (linear backoff), clamped to `[interval, maxInterval]`.
  - `onTooManyRequests` uses `max(Retry-After, backoff)`.
  - The empirical mode bases the interval on recency: no post in 30 days or more gives `maxInterval`, 14 days or more gives `max/2`, 7 days or more gives `max/4`. Otherwise it uses `averageEntryInterval/2`, clamped.
  - [FeedRefreshIntervalCalculator.java](https://github.com/Athou/commafeed/blob/HEAD/commafeed-server/src/main/java/com/commafeed/backend/feed/FeedRefreshIntervalCalculator.java), defaults in [CommaFeedConfiguration.java](https://github.com/Athou/commafeed/blob/HEAD/commafeed-server/src/main/java/com/commafeed/CommaFeedConfiguration.java)
- CommaFeed also hashes the whole fetched body and throws `NotModifiedException` when it equals `lastContentHash`. This catches servers with no ETag support — [FeedFetcher.java](https://github.com/Athou/commafeed/blob/HEAD/commafeed-server/src/main/java/com/commafeed/backend/feed/FeedFetcher.java)

**FreshRSS**
- Per-feed TTL. A feed is skipped while `time() <= lastUpdate + ttl`. On `FreshRSS_Feed_Exception` it records `updateLastError`, sets `_error(time())`, unlocks the feed and `continue`s to the next feed. HTTP 410 Gone auto-mutes the feed. On success it calls `_error(0)` — [app/Controllers/feedController.php](https://github.com/FreshRSS/FreshRSS/blob/HEAD/app/Controllers/feedController.php) (≈L531–611, L781). Mute is encoded as a negative TTL — [app/Models/Feed.php](https://github.com/FreshRSS/FreshRSS/blob/HEAD/app/Models/Feed.php)

**changedetection.io**
- Keeps a per-watch `consecutive_filter_failures` counter. It notifies only after `filter_failure_notification_threshold_attempts` and resets to 0 on success — [changedetectionio/worker.py](https://github.com/dgtlmoon/changedetection.io/blob/HEAD/changedetectionio/worker.py) (≈L316–454)

**Glance (a partial-results error model)**
- Widgets return `errNoContent`, which shows an error, or `errPartialContent`, which renders what was fetched plus a notice. For example, Hacker News returns `posts` along with "could not fetch some hacker news posts". Any error schedules an early retry of that widget — [internal/glance/widget.go `canContinueUpdateAfterHandlingErr`](https://github.com/glanceapp/glance/blob/HEAD/internal/glance/widget.go), [widget-hacker-news.go](https://github.com/glanceapp/glance/blob/HEAD/internal/glance/widget-hacker-news.go)

### Inferences
- Source Feed's "bounded packets + deferred items + per-source cursors" is close to Miniflux's design. The key differences are that Miniflux (a) has no run-level quota, so each source is refreshed on its own clock and the *read-time* query decides what to show, and (b) keeps intake (store everything new, cheaply) separate from selection. A shortfall to 2 items suggests intake is being throttled by the same budget as judging, or cursors advanced past items that were then deferred and never revisited. Lesson: advance a source cursor only after the entries are durably stored (Miniflux stores first and processes after). Make deferral a status on a stored row, not something held in memory.
- Adopt this per-source health row: `next_check_at`, `error_count`, `last_error`, `etag`, `last_modified`, `last_body_hash`, `disabled`. Use the selection query `error_count < N AND next_check_at < now()`, linear backoff after 3 errors, and honour `Retry-After`. Reschedule before fetching.
- Adopt Glance's partial-success contract: a source adapter returns `{items, partialError}` and the run always continues.

### Gaps
- I did not analyse Tiny Tiny RSS (its main repo moved off GitHub, and I did not clone it), RSSHub caching internals, or Huginn's agent scheduler beyond cloning them.

---

## Q2. How is dedup done (GUID, URL normalization, content hash, near-duplicate clustering)?

### Takeaway
There are three layers. (1) A per-feed identity hash, usually from GUID with fallbacks, makes re-fetches idempotent. (2) A content hash decides whether an existing item was "updated" or catches the same body arriving from another feed. (3) Near-duplicate or story clustering for cross-source duplicates: cheap tools use title-token overlap, better ones use embedding cosine about 0.85 inside a time window. Kagi's production clustering is not open source.

### Cited Findings
- **Miniflux entry hash** (RSS): if a GUID exists, use `SHA256(guid)`. A repeated GUID in the same feed gets `SHA256(guid|url)`, or `SHA256(guid|position)`. With no GUID, use `SHA256(url)`. Otherwise use `SHA256(title+content)`. Atom and JSON Feed use their id fields. Unique key `(feed_id, hash)` — [internal/reader/rss/adapter.go](https://github.com/miniflux/v2/blob/HEAD/internal/reader/rss/adapter.go) (≈L130–153), [atom_10_adapter.go](https://github.com/miniflux/v2/blob/HEAD/internal/reader/atom/atom_10_adapter.go)
- Miniflux rewrites the entry URL (`rewrite.RewriteEntryURL`) before the `IsNewEntry` check, which normalizes tracking redirects — [internal/reader/processor/processor.go](https://github.com/miniflux/v2/blob/HEAD/internal/reader/processor/processor.go) (≈L94–95)
- **FreshRSS**:
  - Identity is the GUID. A separate `hash = md5(link + title + authors + originalContent + tags + attributes)` detects edits. On refresh, `listHashForFeedGuids` loads the existing hashes. A changed hash marks the entry `isUpdated`, and it can be re-marked unread (`mark_updated_article_unread`) — [app/Models/Entry.php](https://github.com/FreshRSS/FreshRSS/blob/HEAD/app/Models/Entry.php) (L538–542), [feedController.php](https://github.com/FreshRSS/FreshRSS/blob/HEAD/app/Controllers/feedController.php) (≈L648–713)
  - Cross-feed duplicate suppression is done by marking items read: `applyFilterActions` auto-marks as read entries whose *title* already exists in the feed (`same_title_in_feed`) or whose *GUID* already exists in the category (`same_guid_in_category`) — [Entry.php `applyFilterActions`](https://github.com/FreshRSS/FreshRSS/blob/HEAD/app/Models/Entry.php) (≈L940–960)
- **CommaFeed**: per-feed `guidHash = sha1(guid)` with a batch `findExistingGuidHashes`. Content is stored once and shared across feeds: `FeedEntryContent` with `titleHash = sha1(title)` and `contentHash = sha1(content)`, so identical articles from two feeds point to one content row — [FeedEntryService.java](https://github.com/Athou/commafeed/blob/HEAD/commafeed-server/src/main/java/com/commafeed/backend/service/FeedEntryService.java), [FeedEntryContentService.java](https://github.com/Athou/commafeed/blob/HEAD/commafeed-server/src/main/java/com/commafeed/backend/service/FeedEntryContentService.java), [FeedEntryContentDAO.java](https://github.com/Athou/commafeed/blob/HEAD/commafeed-server/src/main/java/com/commafeed/backend/dao/FeedEntryContentDAO.java)
- **auto-news**: `article_id = md5(f"{list_name}_{title}_{YYYY-MM-DD}")`. The code comment says feedparser returns unstable sub-second timestamps that caused duplicates, so the date is truncated to the day. Seen IDs are kept in Redis — [src/ops_rss.py](https://github.com/finaldie/auto-news/blob/HEAD/src/ops_rss.py) (≈L60–76, `dedup` ≈L156)
- **ai_digest**: URL-based `is_known(url)` in SQLite before any LLM call. In the lineup step, near-duplicates are found by title-token *containment*: `|A∩B| / min(|A|,|B|) ≥ 0.6` after stopword removal. The higher-scored variant wins ("six re-worded posts about the same GGUF release are one story") — [src/ai_digest.py `select_digest_articles`, `_similar_titles`](https://github.com/Pappet/ai_digest/blob/HEAD/src/ai_digest.py) (≈L803–860)
- **newscope "beats"** (story clustering): each classified item is embedded. `AttachOrSeed` is idempotent (it returns the existing `beat_members` row if one exists). It ranks candidate beats inside `window` (config `48h`) by max member-cosine, attaches to the first beat at or above `sim_threshold` (config `0.85`) that is under `maxMembers`, and otherwise seeds a new beat. A `merge_worker` then calls an LLM `mergerSystemPrompt` to "synthesize groups of related news articles into a single canonical representation" — [pkg/repository/beat.go](https://github.com/joinserve/newscope/blob/HEAD/pkg/repository/beat.go), [config.yml.example](https://github.com/joinserve/newscope/blob/HEAD/config.yml.example), [pkg/llm/merger.go](https://github.com/joinserve/newscope/blob/HEAD/pkg/llm/merger.go)
- **rfrenoy/rss-reader** (per its README, not code-verified): skips articles with cosine similarity ≥ 85% to existing ones and sorts by a novelty score — [search summary of github.com/rfrenoy/rss-reader](https://github.com/rfrenoy/rss-reader)
- **Kagi News (Kite)**:
  - The public repo has only the front end and feed lists (`core_feeds.py`, `kite_feeds.json`, `contentFilters.json`, `media_data.json`). The story data model shows clusters: `Story { cluster_number, unique_domains, number_of_titles, articles[], domains[], perspectives, talking_points, ... }` and `CategoryData.clusters: Story[]` — [src/lib/types.ts](https://github.com/kagisearch/kite-public/blob/HEAD/src/lib/types.ts)
  - Data is published as a daily immutable batch at kite.kagi.com/kite.json under CC BY-NC — [README](https://github.com/kagisearch/kite-public/blob/HEAD/README.md)
  - It publishes one update a day, around noon UTC — [Nieman Lab](https://www.niemanlab.org/2025/10/kagi-news-is-an-ai-powered-app-for-keeping-up-with-the-world/)

### Inferences
- For Source Feed: identity key = `sha256(source_id + (guid || canonical_url || title+date))` with `UNIQUE` in SQLite and `INSERT ... ON CONFLICT DO NOTHING`. Add a separate `content_hash` for "updated" detection.
- Cross-source dedup should run *before* LLM judging, to save cost. A cheap first pass is URL canonicalization plus title-token containment ≥ 0.6. A second pass, if embeddings are available, is cosine ≥ 0.85 within 48h. Then treat a cluster as one candidate. Kite's `unique_domains` / `number_of_titles` indicate that cluster size works as a ranking signal for importance, though that is an inference since Kite's ranking code is closed.

### Gaps
- Kagi's actual clustering algorithm, models and thresholds are not public. The mintlify mirror page I tried returned 404, and I found no official write-up.

---

## Q3. How do LLM digest tools decide relevance? Prompts, models, cost control

### Takeaway
The dominant pattern is a funnel: deterministic filters and dedup, then a **batched** cheap-model score (0–10 or a tri-state) on title plus a short excerpt, then a threshold, then a diversity-aware top-N, then an expensive model writes summaries for the winners only. Costs stay low through batching, truncated inputs (200–500 chars), caching results by item hash, and never re-scoring known items.

### Cited Findings
- **NewsBlur AI prompt classifier** (production, paid feature):
  - The user writes a natural-language "focus" or "hidden" prompt per feed, folder or globally. Stories are sent in batches as `{id, title, excerpt: content[:500]}`.
  - The model is Anthropic `claude-haiku-5-5` ([utils/llm_models.py](https://github.com/samuelclay/NewsBlur/blob/HEAD/utils/llm_models.py)), called with *forced tool use* (`tool_choice={"type":"tool","name":"classify_stories"}`). The output schema is limited to `enum: [0, match_score]`, so a hidden classifier cannot even express +1.
  - The system prompt says "Most stories should be 0. Only return {match_score} when the story clearly matches."
  - `max_tokens = min(8192, 512 + 40*len(stories))`. The comment notes about 25 output tokens per classification, and that a fixed 1024 cap silently truncated large batches.
  - Per-call cost is recorded via `LLMCostTracker`, and a per-user spending limit skips classification.
  - [utils/ai_functions.py `classify_stories_with_ai`](https://github.com/samuelclay/NewsBlur/blob/HEAD/utils/ai_functions.py), [apps/analyzer/models.py `MClassifierPrompt.classify_stories`](https://github.com/samuelclay/NewsBlur/blob/HEAD/apps/analyzer/models.py)
- NewsBlur caching: scores are cached in a Redis hash `AIC:{user}:{prompt}:{feed}` keyed by `story_hash`, with a TTL of about 30 days. Only uncached stories go to the LLM. If the classifier fails outright, the stories are deliberately *left uncached* so the next fetch retries them. The comment explains: "Caching a neutral score here would stick for the full TTL, so one transient failure would permanently mark a batch of stories as 'not a match'" — [apps/analyzer/models.py `_run_classifier`](https://github.com/samuelclay/NewsBlur/blob/HEAD/apps/analyzer/models.py) (≈L1301–1355)
- **newscope**:
  - Batch classification via an OpenAI-compatible API. The system prompt asks for a `score` from 0–10 with bands (0–3 not relevant, 4–6 somewhat, 7–8 relevant, 9–10 highly), an `explanation` of at most 100 chars, 1–3 `topics` drawn from a supplied canonical topic list, and a 300–500 char `summary` that "starts directly with the facts, NO meta-language".
  - The request also carries recent feedback examples, a compressed preference summary, and preferred and avoided topics.
  - [pkg/llm/classifier.go](https://github.com/joinserve/newscope/blob/HEAD/pkg/llm/classifier.go) (`defaultSystemPrompt`, `ClassifyRequest`)
- **ai_digest** (two-stage):
  - Stage 1: a cheap `filter_model` scores batches of `{idx, title[:150], source, snippet[:200]}` against weighted topics and returns `[{idx, score, topics}]`. The score is multiplied by the topic weight, then filtered at `min_relevance` (default 4) and sorted.
  - If a batch fails to parse it logs and `continue`s, so the batch is left unscored rather than the run failing.
  - Stage 2: a stronger `summary_model` summarizes only the final lineup (`top_n`, default 15).
  - If the LLM is unreachable, a `_keyword_fallback` scores by keyword hits, so a digest is still produced.
  - [src/ai_digest.py `stage1_filter`, `stage2_summarize`, `run`, `_keyword_fallback`](https://github.com/Pappet/ai_digest/blob/HEAD/src/ai_digest.py)
- **auto-news**:
  - Relevance is *not* an LLM judgment. The scored text is `title - list_name - summary[:1024]`. It is embedded, and the top-2 nearest previously-rated items within `max_distance=0.45` are retrieved from Milvus. The score is the mean of their `user_rating`, or `-1` (unknown) if there are no neighbours.
  - Then `filter(k=3, min_score=4)` keeps items with `score >= 4 OR score < 0` (unknowns pass) and takes the top-k.
  - A separate LLM prompt (`LLM_PROMPT_CATEGORY_AND_RANKING_TPL2`) returns JSON `{feedback, topics:[{topic,category}], overall_score 0..1}` for quality and categorization. Its result is cached in Redis, and a parse failure gives `-0.01`.
  - [src/ops_rss.py](https://github.com/finaldie/auto-news/blob/HEAD/src/ops_rss.py) (`score`, `filter`, ranking ≈L370–395), [src/ops_milvus.py `score`](https://github.com/finaldie/auto-news/blob/HEAD/src/ops_milvus.py), [src/llm_prompts.py](https://github.com/finaldie/auto-news/blob/HEAD/src/llm_prompts.py)
- **RSS-GPT**: no relevance model. It applies per-source regex include/exclude (`filter_apply` on title/article/link), caps with per-source `max_items`, and the LLM only summarizes (keywords plus a summary of `summary_length` words) — [main.py `filter_entry`, `gpt_summary`](https://github.com/yinan-c/RSS-GPT/blob/HEAD/main.py), [config.ini](https://github.com/yinan-c/RSS-GPT/blob/HEAD/config.ini)
- **Miniflux** has no LLM. Its relevance layer is block/keep rules (`EntryTitle=`, `EntryURL=`, `EntryContent=`, `EntryAuthor=`, `EntryTag=`, date rules such as `max-age:`) evaluated in `IsBlockedEntry`. Block rules win. If keep rules exist, a non-matching entry is blocked. Filters run *before* the expensive crawl and again after content extraction — [internal/reader/filter/filter.go](https://github.com/miniflux/v2/blob/HEAD/internal/reader/filter/filter.go), [processor.go](https://github.com/miniflux/v2/blob/HEAD/internal/reader/processor/processor.go)
- Folo's open repo contains only client UI for AI summaries (`AISummary.tsx`, `ai-summary.ts` atoms). The summarization backend is not in the repo — [RSSNext/Folo apps/desktop/.../AISummary.tsx](https://github.com/RSSNext/Folo/tree/HEAD/apps/desktop)

### Inferences
- Source Feed's "small LLM judges relevance" stage should be: one batched call per 20–50 candidates, title plus a 300–500 char excerpt, a forced JSON/tool schema with a numeric score and a short reason, and `max_tokens` scaled to batch size. Cache the verdict by `(item_hash, profile_version)`, and **never cache a failure as a rejection**. That last bug class is exactly what NewsBlur documents, and it would silently shrink Source Feed's daily output.
- Use a graded score and threshold, not a binary pass/fail gate. Graded scores allow "best available" selection when the strict tier is thin (see Q4).

### Gaps
- No tool I examined published measured precision/recall of its LLM relevance scoring. Per-run dollar costs are not published either. NewsBlur only notes about 25 output tokens per story.

---

## Q4. How do they guarantee enough items in a digest without padding it with junk?

### Takeaway
None of the tools *guarantees* a count. They rely on (a) a large, cheap candidate pool, since intake is decoupled from selection; (b) a threshold plus top-N cap rather than sequential hard gates; (c) diversity guards (max per source, near-duplicate collapse); and (d) graceful degradation such as keyword fallback, partial results, letting unknown-score items through, or an honest "empty" result. Hard minimums are a Source Feed requirement that the open tools do not solve directly.

### Cited Findings
- ai_digest:
  - Selection walks the score-sorted list and stops at `top_n`. It skips items over `max_per_source` (default 4) and near-duplicates.
  - If no new articles exist it logs `log_digest(0, "empty")` and exits. It does not pad.
  - `lookback_days: 1` sets the candidate window.
  - [src/ai_digest.py `select_digest_articles`, `run`](https://github.com/Pappet/ai_digest/blob/HEAD/src/ai_digest.py), [src/config.yaml](https://github.com/Pappet/ai_digest/blob/HEAD/src/config.yaml)
  - Caveat: `run` calls `db.mark_seen(a)` for *all* new articles, including ones not selected, so items that miss the cut are never reconsidered on a later day — [src/ai_digest.py ≈L1170–1180](https://github.com/Pappet/ai_digest/blob/HEAD/src/ai_digest.py)
- auto-news keeps items with unknown score (`-1`, no rated neighbours) alongside items at or above `min_score`. Cold-start items are not starved — [src/ops_rss.py `filter`](https://github.com/finaldie/auto-news/blob/HEAD/src/ops_rss.py)
- NewsBlur never removes stories by score. It sorts them into three visibility tiers: Focus (score > 0), Unread/neutral (0) and Hidden (< 0), and the user picks the tier to view. The AI prompt is "told" most stories should be 0 — [apps/analyzer/models.py `compute_story_score`](https://github.com/samuelclay/NewsBlur/blob/HEAD/apps/analyzer/models.py)
- Glance renders partial content with a notice instead of failing the widget — [widget.go](https://github.com/glanceapp/glance/blob/HEAD/internal/glance/widget.go)
- Kagi News avoids the problem by design: one immutable daily batch per category built from hundreds of curated feeds. Coverage comes from breadth of sources, not from relaxed thresholds — [kite-public README](https://github.com/kagisearch/kite-public/blob/HEAD/README.md), [Nieman Lab](https://www.niemanlab.org/2025/10/kagi-news-is-an-ai-powered-app-for-keeping-up-with-the-world/)

### Inferences
- For Source Feed's "need 5" Feed lane:
  1. Grow the pool. Persist all intake for a rolling window (e.g., 3–7 days) and select from *stored, not-yet-shown* items, rather than only today's packet. Do not mark items "seen" until they are shown or explicitly rejected (avoid ai_digest's `mark_seen` caveat).
  2. Use tiered selection. Fill from score ≥ 7 first, then ≥ 5, and stop at a hard floor (e.g., 4). If still short, report "3 of 5 – pool exhausted" instead of padding. This mirrors NewsBlur's tiers and ai_digest's threshold plus top-N.
  3. Apply diversity caps (max N per source) and near-duplicate collapse *before* counting toward the quota.
- For the Research lane (0 of 3 under strict sequential gates): the open tools all use **one composite score with a threshold**, not a chain of independent hard gates. A chain multiplies rejection rates: three 50%-pass gates leave 12.5%. Consider scoring candidates on all criteria in a single pass, ranking them, and applying hard rejects only for verifiable disqualifiers (dead link, no source). That is an inference; the tools here are feed digests, not research QA.

### Gaps
- I found no open-source digest tool that enforces a minimum item count with explicit backfill logic. This appears to be unsolved in the projects examined.

---

## Q5. What explicit-feedback learning works (NewsBlur trainer, likes/dislikes)?

### Takeaway
NewsBlur's long-running trainer is deliberately simple and interpretable. The user gives explicit thumbs up or down on concrete features (feed, author, tag, title phrase, text, URL, optionally regex), each feature stores a score of ±1, and story score combines them with fixed precedence rules, with no statistical model. The newer LLM tools learn from like/dislike feedback by injecting recent examples and a periodically re-summarized "preference profile" into the scoring prompt (newscope), or by kNN over embeddings of rated items (auto-news).

### Cited Findings
- **NewsBlur classifier data model**:
  - Separate collections `MClassifierTitle`, `MClassifierAuthor`, `MClassifierTag`, `MClassifierFeed`, `MClassifierText`, `MClassifierUrl`. Each has `{user_id, feed_id, score:int, is_regex, scope: feed|folder|global, folder_name}`.
  - Plus `MClassifierPrompt {prompt, classifier_type: focus|hidden, include_images, feed_id/folder_id}`.
  - [apps/analyzer/models.py](https://github.com/samuelclay/NewsBlur/blob/HEAD/apps/analyzer/models.py) (L155–360, L992+)
- **NewsBlur scoring precedence** (`compute_story_score`, mirrored in `apps/reader/models.py UserSubscription.score_story` and the JS client):
  - Compute `max` and `min` over the title, title_regex, author, author_regex, tags, text, text_regex, url, url_regex and prompt scores.
  - If `min <= -2` (manual Hide), return -2. Else if `max > 0`, return max (the strongest like wins). Else if `min < 0`, return min. Else fall back to the feed-level classifier.
  - The AI prompt is "a classifier like any other": a match is +1 for focus and −1 for hidden.
  - [apps/analyzer/models.py ≈L586–675](https://github.com/samuelclay/NewsBlur/blob/HEAD/apps/analyzer/models.py), [apps/reader/models.py ≈L2327](https://github.com/samuelclay/NewsBlur/blob/HEAD/apps/reader/models.py)
- NewsBlur also contains older naive-Bayes-style feature counters (`Classifier.increment_feature`, `FeatureCategory`) and a `tfidf` helper. The live scoring path above uses the explicit classifiers, not these — [apps/analyzer/classifier.py](https://github.com/samuelclay/NewsBlur/blob/HEAD/apps/analyzer/classifier.py), [apps/analyzer/tfidf.py](https://github.com/samuelclay/NewsBlur/blob/HEAD/apps/analyzer/tfidf.py)
- **newscope feedback loop**:
  - A like or dislike sets `user_feedback` and `feedback_at`.
  - The classifier prompt includes the last `feedback_examples` (default 10) rated items, plus a compressed `PreferenceSummary`.
  - `PreferenceManager` regenerates that summary only after `preference_summary_threshold` new feedbacks (schema default 10, min 5; the example config uses 25) to avoid excessive LLM calls.
  - [pkg/config/schema.json](https://github.com/joinserve/newscope/blob/HEAD/pkg/config/schema.json), [pkg/scheduler/preference_manager.go](https://github.com/joinserve/newscope/blob/HEAD/pkg/scheduler/preference_manager.go), [ARCHITECTURE.md](https://github.com/joinserve/newscope/blob/HEAD/ARCHITECTURE.md)
- **auto-news**: user ratings are written to Notion and then pushed as embeddings with `user_rating` metadata into Milvus. New items are scored by the mean rating of their 2 nearest rated neighbours (distance ≤ 0.45) — [src/ops_milvus.py](https://github.com/finaldie/auto-news/blob/HEAD/src/ops_milvus.py), [src/ops_rss.py](https://github.com/finaldie/auto-news/blob/HEAD/src/ops_rss.py)

### Inferences
- For a single-user local app, the cheapest robust combination is: (1) NewsBlur-style explicit feature rules (source, author, keyword/title phrase) as deterministic overrides, with "hide" always winning; (2) a newscope-style rolling few-shot block of the last ~10 likes and dislikes, plus a preference summary rebuilt every 10–25 feedbacks, inside the small-LLM judge prompt. Both are transparent and need no training infrastructure. auto-news' kNN-on-ratings needs a vector store and enough ratings before it helps; it falls back to "unknown" until then.

### Gaps
- None of these projects publish offline evaluation of how much feedback improves ranking quality.
