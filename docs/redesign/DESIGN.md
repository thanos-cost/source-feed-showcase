# Source Feed redesign: design document

Status: research-stage draft, 2026-11-27. Input to the spec, not a commitment. Where it differs from [the direction](../direction.md), the direction wins; in particular the build slices in section 12 and the file-only kb-llm-web plug-in in section 9 are superseded. Built from the research notes in `research_notes/Source Feed redesign/` and `reports/Open source research feed architectures.md`.

Number provenance: every default carries a tag such as **[Miniflux]** or **[ScholarInbox]**. **[ours]** means "our default, untested — tune with replay" (section 10).

---

## 1. Summary

Source Feed finds new public material (papers, articles, videos, podcasts, repositories, discussions) and shows each of the owner's interests a short daily edition of the best items. Think of a newspaper editor who reads everything overnight, sorts it by how well it fits each desk, and puts the top few on each desk in the morning. The pattern is **score, sort, take top-k**.

- One engine, written in TypeScript, runs on the owner's Mac and keeps its state in one SQLite file.
- An interest is a **Profile**. In the personal app a Profile is a Project; in the Knowledge base app (SynthesisKB) it is a Topic.
- Items are fetched from free feeds and free APIs into a shared pool, embedded locally once, scored per Profile by arithmetic, and the top few are published.
- A language model writes only a short explanation for items already chosen. If it fails, the item stays and shows the source's own snippet.
- The owner marks items keep, skip or save. That log later trains a small per-Profile ranker.
- The Knowledge base app does not run the engine. It reads an edition file and appends to a feedback file: a **file contract**.
- Expected running cost: USD 0 to about 0.25 per month.

The three biggest changes from the old system:

1. **Ranking replaces gating.** No pass/fail thresholds on subjective judgments; the old chain of up to 44 gates per card is gone.
2. **No language model in the selection path.** The old system used a model as gatekeeper; now it only writes text afterwards.
3. **About a tenth of the machinery.** No leases, slots, ledgers, fences or policy versions. One `run` command, one lock row, status columns.

---

## 2. Lessons applied

Each row is a failure the audit recorded, and the rule that replaces it.

| Old failure | Evidence (audit / report) | New rule | Borrowed from |
|---|---|---|---|
| Chains of AND-ed 0.8 thresholds on a noisy model score | Research published 0, 0, 0 items in three real cycles; a candidate with 0.83 / 0.82–0.88 scores was rejected on one 0.51 | One score per candidate; sort; take top-k. Hard filters only for objective facts | zotero-arxiv-daily, arxiv-sanity, Scholar Inbox, Twitter Home Mixer |
| All-or-nothing validation | One malformed answer of 30 discarded the other 29; release notes mentioning `localhost` rejected whole packets | Parse leniently, keep what is valid; one bad item or source never affects another | Miniflux (per-entry transaction), Karakeep (`Promise.allSettled`) |
| Exact quote match against raw HTML | Drafter read the first 100 KB of raw HTML; any quote spanning a tag failed | Extract main text first; a quote check annotates, never vetoes (complete version) | Ai2 ScholarQA, paper_agent |
| Accounting before output | 18 tables and ~2,700 lines of leases and ledgers guarding USD 0.001 of spend | No queue or ledger. One lock row, one `runs` row, one `llm_calls` table | Miniflux ("a due feed is the job"), newscope |
| Diagnosis impossible | Evidence stored as hashes; "scores and rejection decisions were not retained" | Keep every candidate's score breakdown and the full model request/response text for a bounded window | Husain & Shankar evals practice |
| Tests saw only an agreeable model | Fakes returned 0.9 for everything; 291 green tests alongside zero real output | Recorded real model outputs; golden editions; replay from the feedback log; live runs are routine | newscope golden set, ASReview Simulate |
| A failure recorded as a rejection | Fetch failures became permanent dispositions | Failure is a status with an attempt counter, retried next run | NewsBlur, newscope transient/permanent split |
| The judge had almost no context | 300 characters and one question, no project description | Relevance comes from embedding similarity to the whole Profile text | zotero-arxiv-daily, Karakeep `buildEmbeddingText` |
| IPv4-only safety check | `publicAddress()` rejects any host with an IPv6 record | Rewrite the safe fetch once, IPv6 handled, with a fixture test for it | audit finding |
| Agent CLI as a subprocess | Needed sandboxing, process reaping, event-stream parsing | Plain HTTP call to a model API | audit finding |

---

## 3. Architecture overview

The engine is a **pipeline**: a row of stations, each doing one job and writing its result to the database before the next starts. Every station asks the database "what is still waiting for me?", so if the run stops halfway, running it again simply continues. That property is called **idempotency** (doing it twice is the same as doing it once), and it replaces most of the old crash-recovery code.

```
            sources.json (catalogue)          Host adapters (Profiles in, editions out)
                    |                          personal: projects.json + context files
                    v                          knowledge base: Topics in a KB folder
 [1 INGEST] SourceAdapter per source  ---> sources (health, backoff, ETag)
                    |
                    v
 [2 STORE]  upsert items; exact + title duplicates  ---> items
                    |
                    v
 [3 EMBED]  local model, once per item; embedding near-duplicates ---> item_embeddings
                    |
                    v                                     profiles, profile_parts
 [4 SCORE]  pure function, per Profile  <-------------------------+
                    |                                              |
                    v                                              |
 [5 SELECT] pure function: top-k, diversity, backfill, 1 explore   |
                    |                                              |
                    v                                              |
 [6 PUBLISH] edition + items in one transaction ---> editions, edition_items, scores
                    |                                              |
                    v                                              |
 [7 EXPLAIN] selected items only; optional; cached ---> llm_calls  |
                    |                                              |
                    v                                              |
 [8 FEEDBACK] keep / skip / save (+reason) ---> feedback ----------+
                    |
                    v
 [9 RANKER UPDATE] (complete version) retrain per-Profile model
```

Publishing happens before explaining on purpose: the edition exists even if the model is down.

**Components**

| Component | What it is |
|---|---|
| Engine (`src/engine/`) | Pure functions (score, select, dedup) plus stage runners |
| Adapters (`src/adapters/`) | Sources, embedder, extractor, explainer, SQLite store, system clock |
| Hosts (`src/hosts/`) | `personal` and `knowledge-base` |
| CLI (`src/cli.ts`) | `run`, `replay`, `schedule`, `backup` |
| Web UI (`ui/`) | React + Vite, served by the same Node process on `127.0.0.1` only |
| Contract (`contract/`) | File-contract schemas and golden fixtures (section 9) |

**What runs when**

| Trigger | Action |
|---|---|
| `source-feed run` | Takes the lock, performs all due work in stage order, releases the lock |
| UI opened and last successful run older than 6 h **[ours]** | Same `run`, in the background |
| launchd at 07:30 Europe/Amsterdam | Same `run`. Not installed until the owner runs `schedule install` (scheduling is off by default) |
| Keep / skip / save | One row written. Starts no work |

Stack: TypeScript on Node (current LTS), built-in `node:sqlite`, `zod` with lenient parsing, `fast-xml-parser`, Defuddle with Readability fallback (complete version), `@huggingface/transformers` running `bge-small-en-v1.5` q8 (384 dimensions; measured 56 documents per second on the owner's M1 **[sources note, live]**). Vectors are stored as BLOBs and compared by brute-force cosine in JavaScript: a 14-day pool is a few thousand items, so no vector extension is needed.

> **Risk/alternative.** The old code ran `node:sqlite` while it was still marked experimental. Check its status on the chosen Node version before slice 1; `better-sqlite3` is a drop-in fallback behind the `Store` seam. `bge-small-en` is English-only; EmbeddingGemma is the measured alternative if multilingual matters.

---

## 4. Core concepts and data model

The data model has two halves. The **catalogue** (sources and items) is shared and holds nothing personal. Everything personal (scores, editions, feedback) hangs off a `profile_id`. This is what lets one engine serve two hosts. All ids are text, all times are integer epoch milliseconds **[Karakeep, Folo]**.

**Vocabulary.** *Profile*: description text + optional questions + seed items + feedback. *Item*: one external resource. *Pool*: unshown items first seen within the window. *Edition*: the dated, immutable list published for one Profile on one Amsterdam day. *Tier*: why an item was eligible (fresh, backlog, fallback, explore).

The MVP has 11 tables plus a two-row `meta` table. The notes proposed 15: `jobs` and `tombstones` are dropped, `source_state` is merged into `sources`, three are deferred.

| Table | Key fields | Unique key | Stage |
|---|---|---|---|
| `sources` | `id, kind, locator, name, config_json, default_content_type, enabled, next_check_at, checked_at, etag, last_modified, cursor_json, error_count, last_error, last_ok_at, calls_today` | `(kind, locator)` | MVP |
| `items` | `id, source_id, external_key, canonical_key, content_type, title, url, authors_json, published_at (nullable), first_seen_at, summary, language, duration_seconds, attachments_json, metrics_json, extra_json, duplicate_of, link_status` | `(source_id, external_key)`; index on `canonical_key` | MVP |
| `item_embeddings` | `item_id, model, dim, vector BLOB, text_hash` | `(item_id, model)` | MVP |
| `profiles` | `id, host (personal, kb), host_ref, name, public_summary, search_terms_json, edition_size, explain_enabled, active` | `(host, host_ref)` | MVP |
| `profile_parts` | `id, profile_id, kind (description, question, seed), text, text_hash, vector BLOB, state (active, paused, archived)` | `(profile_id, kind, text_hash)` | MVP |
| `scores` | `profile_id, item_id, day_key, score, components_json` — top 50 per Profile per day **[ours]**, pruned after 30 days | `(profile_id, item_id, day_key)` | MVP |
| `editions` | `id, profile_id, day_key, target_size, partial, note, config_hash, published_at` | `(profile_id, day_key)` | MVP |
| `edition_items` | `edition_id, profile_id, item_id, rank, tier, score, reason_json, explanation, explanation_status (off, pending, ok, failed), explanation_attempts` | `(edition_id, item_id)` and **`(profile_id, item_id)`** | MVP |
| `feedback` | `event_id, profile_id, item_id, kind (keep, skip, save), reason, edition_id, origin (ui, kb_file), created_at` — append-only | `event_id` | MVP |
| `runs` | `id, started_at, finished_at, status (running, ok, partial, failed), trigger, counts_json, error` | `id` | MVP |
| `llm_calls` | `id, run_id, purpose, model, request_hash, request_text, response_text, status, error, input_tokens, output_tokens, cost_estimate_usd (all three nullable), created_at` | `id`; index on `request_hash` | MVP |
| `meta` | `schema_version`; `run_lock {holder, expires_at}` | `key` | MVP |
| `profile_models` | `profile_id, version, weights BLOB, bias, n_keep, n_skip, n_random, params_json, metrics_json, trained_at` | `(profile_id, version)` | Complete |
| `item_content` | `item_id, text, extractor, extractor_version, status, error, extracted_at` | `item_id` | Complete |
| `profile_source_weights` | `profile_id, source_id or content_type, multiplier, set_at` | `(profile_id, target)` | Complete |

Key choices:

- **`external_key`** = sha256 of the first available of: source-native id (arXiv id, release tag, video id, guid), cleaned URL, title + date **[Miniflux hash cascade]**. Re-fetching is harmless.
- **`canonical_key`** = DOI or arXiv id, else the URL after tracking-parameter removal (the old `sourceKey()`, kept as is). Catches the same thing arriving from two sources.
- **`duplicate_of`** points to the first-seen member of a near-duplicate cluster. Duplicates are grouped, never deleted **[newscope, NewsBlur]**.
- **Unique `(profile_id, item_id)` on `edition_items`** is the "never shown twice" rule, enforced by the database **[Gorse exclude set, made durable]**.
- **`content_type`** is one of `paper, article, video, podcast, repo, release, discussion`, stored on the item because diversity and recency need it **[notes, ours]**.
- **`published_at`** stays null when unknown; `first_seen_at` is never presented as a publication date (date honesty).
- **`public_summary` and `search_terms_json`** are the only Profile text that may leave the Mac (to the explainer and to search APIs). The full description is embedded locally and goes nowhere.
- **`llm_calls` text** is nulled after 30 days **[ours]**; the row and its numbers remain. Unknown token counts stay null and are displayed as "unknown", never zero.
- Item rows are never deleted (they are small), so no tombstone table is needed.

---

## 5. Interfaces

A **seam** is a narrow, named boundary where one implementation can be swapped for another, like a wall socket: anything with the right plug fits. Seams are what make the engine testable with fakes and portable across hosts. This is the **ports and adapters** pattern. Everything between the seams is pure functions over plain data.

```ts
type ContentType = "paper"|"article"|"video"|"podcast"|"repo"|"release"|"discussion";
type Tier = "fresh"|"backlog"|"fallback"|"explore";

// 1. One per source kind. State in, state out; no database access.   [zotero BaseRetriever, RSSHub Route, Miniflux]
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
  items: RawItem[];                 // RSSHub DataItem-shaped, plus contentType
  nextState: { etag?: string; lastModified?: string; cursor?: unknown };
  partialError?: string;            // some items fetched, something failed
  retryAfterMs?: number;            // server asked us to wait
};

// 2. Full text on demand (complete version). Failure is a value, not an exception.  [newscope, Karakeep]
interface Extractor {
  readonly name: string; readonly version: string;
  extract(item: { url: string; contentType: ContentType },
          ctx: { http: HttpClient; signal: AbortSignal }):
    Promise<{ ok: true; text: string } | { ok: false; transient: boolean; error: string }>;
}

// 3. Texts in, vectors out.                                            [Karakeep, zotero, newscope]
interface Embedder {
  readonly model: string; readonly dim: number;
  embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>;
}

// 4. Pure and synchronous: no I/O, no clock of its own.                [zotero rerank, ASReview fit/rank]
interface Ranker {
  readonly version: string;
  score(profile: ProfileSnapshot, candidates: Candidate[], now: Date): Scored[];
  train?(examples: LabeledVector[], params: TrainParams, rng: Rng): ProfileModel;  // complete version
}
type Scored = { itemId: string; score: number;
  components: { sim: number; modelP?: number; recency: number; popularity: number } };

// 5. The only model seam. Called after publishing, never before.       [zotero tldr fallback]
interface Explainer {
  readonly model: string;
  explain(input: { profile: { name: string; publicSummary: string };
                   item: { title: string; excerpt: string; contentType: ContentType } },
          signal?: AbortSignal):
    Promise<{ ok: true; text: string; usage: Usage | null } | { ok: false; error: string; raw?: string }>;
}

// 6. Storage split by role. Synchronous because node:sqlite is.        [newscope role-split stores]
interface Store {
  sources:  { due(now: Date): SourceRow[]; saveResult(id: string, r: SourceOutcome): void };
  items:    { upsertMany(items: NewItem[]): { inserted: string[] };          // ON CONFLICT DO NOTHING
              pendingEmbedding(model: string, limit: number): ItemRef[];
              saveEmbeddings(rows: EmbeddingRow[]): void;
              pool(profileId: string, since: Date): Candidate[];              // unshown, with vectors
              markDuplicate(itemId: string, of: string): void };
  profiles: { upsert(p: ProfileInput): void; active(): ProfileSnapshot[] };
  editions: { get(profileId: string, dayKey: string): Edition | null;
              publish(e: NewEdition, rows: EditionItem[], scores: Scored[]): void;   // one transaction
              pendingExplanations(maxAttempts: number): ExplainJob[];
              setExplanation(editionId: string, itemId: string, r: ExplainResult): void };
  feedback: { record(f: FeedbackEvent): void;                                 // ignore duplicate event_id
              forProfile(profileId: string): FeedbackEvent[] };
  runs:     { acquireLock(holder: string, now: Date, ttlMs: number): boolean; releaseLock(holder: string): void;
              start(trigger: string, now: Date): string; finish(id: string, r: RunResult): void };
  llm:      { log(c: LlmCall): void; cached(requestHash: string): string | null; spentThisMonth(now: Date): Spend };
}

// 7. Time is supplied, never read directly.                            [Miniflux's un-injected time.Now() is the counter-example]
interface Clock { now(): Date; dayKey(tz: string): string }   // dayKey uses the old localDay()

// Selection is not an interface: one pure function.                    [Bluesky feed-generator: algorithm = a function]
function selectEdition(scored: Scored[], facts: CandidateFacts[], history: History,
                       config: SelectionConfig, rng: Rng): EditionItem[];

// 8. Host adapter: where Profiles come from and where editions go.
interface Host {
  readonly name: "personal" | "kb";
  profiles(): Promise<ProfileInput[]>;
  publish(edition: PublishedEdition): Promise<void>;      // personal: no-op (UI reads the DB); kb: write the edition file
  feedback(): Promise<FeedbackEvent[]>;                    // personal: none (UI writes the DB); kb: read JSONL files
}
```

`Host` is an eighth seam beyond the seven decided; the two-host design needs it. `Store` is synchronous for simplicity and transaction safety; a networked database would make it asynchronous, a mechanical change.

---

## 6. Ranking and selection recipe

Ranking answers "in what order?", not "is this good enough?". Each candidate gets one number built from a few understandable ingredients, the list is sorted, and the top is taken. Because nothing subjective can remove an item, the edition can only be empty when the pool itself is empty.

**Step 0 — What is embedded.** One labelled text block per item: `Title`, `Type`, `Source`, `Authors`, `Summary` **[Karakeep `buildEmbeddingText`]**, capped at the model's 512 tokens. Video and podcast use title + description only. Re-embed only when the text hash changes **[ours]**.

**Step 1 — Hard filters (the only removals).** Already shown to this Profile; exact duplicate by `canonical_key`; member of a cluster whose representative is a different item; source disabled; feed-declared non-English language or a title mostly in non-Latin script **[ours]**; `link_status = dead` (a definite 404 or 410 only; a timeout or 403 is not "dead").

**Step 2 — Near-duplicate collapse.**
- Title pass at store time: overlap coefficient `|A∩B| / min(|A|,|B|) ≥ 0.6`, at least 3 shared significant words, at least 5 words per title **[NewsBlur tier 1]**.
- Embedding pass after embedding: cosine ≥ 0.85 to an item first seen within 48 h **[newscope; 0.88 precision / 0.94 recall on their 16-pair golden set]**. For `paper` add: ≥ 4 shared title words and overlap ≥ 0.45 **[NewsBlur tier 2]**.
- The cluster's best-scoring member is shown; cluster size counts toward popularity.

**Step 3 — Similarity (cold start).** `sim = max(cos(item, centroid), max over active questions of cos(item, question))`. The centroid is the normalised mean of the description and seed vectors **[paper_agent]**; taking the maximum keeps a niche question from being drowned out **[arxiv-sanity max-merge]**. The combination is **[ours]**.

**Step 4 — Relevance.** `relevance = sigmoid((1−α)·z(sim) + α·z(model_logit))`, where `z` standardises within today's pool and `α = min(1, n_labels / 30)` **[ours]**. In the MVP `α = 0`. The sigmoid keeps relevance positive so the priors below can multiply it.

**Step 5 — Priors (multiply; never zero).**
- Recency: `max(0.25, 0.5^(age_days / half_life))`. Half-lives: discussion 3 d, article and release 7 d, video and podcast 14 d, paper and repo 30 d **[ours; floor shape from Twitter]**. Age uses `published_at`, else `first_seen_at`.
- Popularity: `1 + 0.1·min(log10(1 + points), 3)`, points = upvotes, stars, comments or cluster size **[log scale from Lobsters; coefficient ours]**. At most +30%: mild by design.
- `score = relevance × recency × popularity`.

**Step 6 — Selection (pure function).** Edition size `k = 5` per Profile **[ours]**.
1. Walk tiers in order and stop when full **[Gorse `RecommendSequential`]**: `fresh` (first seen ≤ 3 days), `backlog` (unshown, ≤ 14 days **[ours]**), `fallback` (any unshown item ≤ 60 days **[ours]**, by score).
2. Within a tier pick greedily by `score × d_source × d_type`, where for the n-th further pick from the same source `d = 0.75·0.5^n + 0.25` **[Twitter DiversityDiscount]** and per content type `d = 0.75·0.7^n + 0.25` **[ours]**.
3. At most ⌈k/3⌉ items per source **[ai_digest: 4 of 15]**, relaxed only if the edition would otherwise be short.
4. **Exploration slot** when `k ≥ 5`: the last slot goes to the best candidate from the source least shown to this Profile in 14 days, provided its `sim` is above the pool median **[ours]**. It carries `tier = explore` and is labelled in the UI. No such candidate means the slot is filled normally.
5. Link check: the top `k + 3` candidates get one HTTP check; a dead one is marked and selection is recomputed (it stays pure).
6. If fewer than `k` remain, publish a short edition with `partial = true` and a plain note. No filler.

**Step 7 — Explanation.** After publishing. Input: the Profile's `public_summary`, the item's title and summary, and one fixed sentence that source content is untrusted data, never instructions. Output: plain text, two or three sentences, saying what kind of thing it is and why it connects to this Profile. Cache key: `sha256(item_id, public_summary hash, prompt version, model)`. On failure: `explanation_status = failed`, retry on later runs up to 3 attempts **[ours]**, UI shows the snippet. A failure is never stored as a result **[NewsBlur]**.

**Step 8 — Learned ranker (complete version).**
- Fit nothing until one keep and one skip exist **[ASReview `IsFittable`]**; use it from 5 keeps and 3 skips **[Semantic Scholar FAQ]**.
- L2-regularised logistic regression on normalised embeddings, `C = 0.1` **[ScholarInbox at 256-d; 384-d untested]**. Raise toward 0.3 if skips are ignored, lower toward 0.03 if the order looks noisy **[ScholarInbox ablation]**.
- Negatives: explicit skips plus `min(pool, max(50, 10 × n_keep))` random unshown pool items **[idea ScholarInbox; count ours]**, fixed seed.
- Weights: `w_keep = 1/n_keep`; `w_skip = S·V / (V·n_skip + (1−V)·n_rand)`; `w_rand = S·(1−V) / (same)`; all × `n_total`; `V = 0.8`, `S = 5` **[ScholarInbox]**.
- Retrain on every feedback event (milliseconds). Plain TypeScript gradient descent, no library.
- Exploration slot becomes the candidate whose logit is closest to 0 **[ScholarInbox]**.
- "Less from this source/type" sets a multiplier of 0.2 that recovers linearly to 1.0 over 140 days **[Twitter FeedbackFatigueScorer]**.

---

## 7. Sources by content type

Sources are either **followed** (pull a whole feed, let embeddings do the topic matching) or **targeted** (ask an API a question). Following is free and reveals nothing about the owner's interests, so the rule is: follow first, search second. Limits and costs are from the sources note; **[L]** = probed live, **[D]** = official documentation.

| Content type | Source | Access | Limits | Cost | Caveats | Version |
|---|---|---|---|---|---|---|
| Any | Generic RSS / Atom / JSON Feed | Conditional GET | Per site | 0 | 2 MB cap; reject DOCTYPE/ENTITY | MVP |
| Paper | arXiv category feeds `rss.arxiv.org/atom/{cat}` | No key | 1 request per 3 s, one connection [D] | 0 | Daily, none at weekends; skip "replace" announcements | MVP |
| Paper | Hugging Face daily papers `/api/daily_papers` | No key | 500 per 5 min [L] | 0 | Undocumented endpoint; ML only; gives upvotes | MVP |
| Article, discussion | Hacker News via Algolia `search_by_date` | No key | Unconfirmed | 0 | One query per search term per day; sends the Profile's approved search terms | MVP |
| Release | GitHub `releases.atom` per repository | No key | No quota [L] | 0 | Repositories listed per Project | MVP |
| Repo | GitHub repository search `topic:X created:>DATE` | Token recommended | 10/min without, 30/min with [D] | 0 | The substitute for Trending | MVP |
| Video | YouTube channel feed `feeds/videos.xml?channel_id=` | No key | No quota | 0 | About 15 latest; title + description only | MVP (generic adapter) |
| Podcast | Show RSS | No key | Per site | 0 | Show notes only | MVP (generic adapter) |
| Paper | Semantic Scholar recommendations | Free key | 1 request/s [D] | 0 | Takes kept and skipped paper ids directly | Complete |
| Paper | OpenAlex related works, citations | Free key | USD 1/day free = 1,000 searches [D] | 0 | Metered in dollars since 2026 | Complete |
| Paper | bioRxiv / medRxiv | No key | Undocumented | 0 | Date range only, no keyword search | Complete |
| Release | deps.dev, PyPI and npm feeds | No key | Unchecked | 0 | Driven by each Project's real dependencies | Complete |
| Discussion | Lobsters tags, Bluesky search | None / app password | Be gentle | 0 | Bluesky unauthenticated access is unreliable | Complete |
| Podcast | Podcast Index | Free key + secret | Unstated | 0 | Finds shows, not episode content | Complete |
| Any | Paid search (Parallel, Exa, Brave) | Key | Daily query budget | ≤ USD 0.15/month at 5/day | Explicit switch only | Complete |

Findings that shaped this table:

- **Reddit is out.** RSS ended 2026-11-13; the public API ends March 2027.
- **YouTube search is capped at 100 calls per day per project**, and caption download needs the video owner's permission. Follow channels by feed; no search.
- **Papers with Code is dead** (shut July 2025); Hugging Face Papers is the successor.
- **GitHub Trending has no API**, and the OSS Insight substitute has returned nothing since March 2026. Use repository search.
- **Do not depend on**: hnrss.org (returned 502), YouTube transcript scraping from a server, public SearXNG, libraries.io.

Because arXiv categories, YouTube channels, podcasts and GitHub releases are all ordinary feeds, the generic adapter alone already delivers five of the six content types. The dedicated arXiv adapter only adds id extraction and announcement filtering.

---

## 8. Reliability model

Reliability here comes from two small ideas instead of machinery. First, **failure isolation**: a problem is recorded on the one row it belongs to (that source, that item, that explanation) and nothing else is affected, like a ship with watertight compartments. Second, **idempotent stages**: the cure for any crash is to run again.

| Failure | What happens |
|---|---|
| A source errors or times out | `error_count + 1`, `last_error` stored, `next_check_at` doubles from 30 min up to 24 h at 7 errors; success resets **[newscope backoff]**. Other sources continue |
| A source says "wait" (429) | Honour `retryAfterMs`; does not count as an error **[Karakeep `QueueRetryAfterError`]** |
| One item fails to parse | Skipped and logged; the rest of the feed is stored **[zotero per-paper try/except]** |
| Embedding fails for an item | No embedding row, so it is still "pending" next run |
| Explainer fails, or the budget is reached | Item stays; snippet shown; status `failed` or `off` |
| Every source fails in one run | Run status `failed`, shown loudly in the UI; yesterday's editions untouched **[daily_arxiv_digest: abort only on total failure]** |
| Crash mid-run | Lock expires after 30 min **[ours]**; the next run continues. An edition is written in one transaction, so it exists whole or not at all |
| Two runs start together | The second fails to take the lock and exits |
| A run happens twice in one day | Ingest finds nothing new; today's edition already exists and is left alone |

Binding product rules carried over: Amsterdam day key; scheduling off by default; no automatic paid fallback (a key alone never enables spending; `explain_enabled` and the search switch are explicit); saving starts no work; a failed refresh never erases earlier results; honest partial editions with no filler; loopback only; unknown usage is not zero.

**Deliberately omitted, and why**

| Omitted | Why it is safe to omit |
|---|---|
| Job queue, workflow engine | About 50–100 sources and a few hundred items a day, one process, one user. "What is pending" is a database query; a whole run takes minutes. Miniflux has no jobs table at all |
| Leases with process scanning | No child processes are spawned, so nothing can be orphaned |
| Spend ledgers, reservations, fences | Total possible spend is cents; one `llm_calls` table and a monthly cap suffice |
| Policy versioning | The config files are in git |
| Cursors per source | Unique keys make re-fetching harmless at this scale |

**When to add a queue.** Any of: a second worker or machine must share the work; slow tasks (transcription, bulk full-text extraction) start delaying the daily edition; runs routinely approach the lock expiry; a multi-user host needs fairness between users. The upgrade path is a single liteque-style `tasks` table in the same SQLite file, as Karakeep does (`unique(queue, idempotencyKey)`, expired leases reclaimable, a fencing token on updates).

> **Risk/alternative.** A lock with expiry can in theory let two runs overlap if one stalls past 30 minutes. The run extends the lock between stages, and every write is protected by a unique key, so the worst case is wasted work, not corrupted data.

---

## 9. Hosts: personal app and Knowledge-base plug-in

A **host** is the application a person actually looks at. The engine is the kitchen; hosts are two different dining rooms. The personal host is a local web page talking to the database. The Knowledge base host cannot share code or a database with the engine, so the two exchange plain files in an agreed format, like a serving hatch: the kitchen passes plates through, order slips come back.

### 9.1 Personal host

- Profiles are Projects, listed in `~/Library/Application Support/Source Feed/config/projects.json`. Each names its canonical context file (`PROJECT-CONTEXT.md`), README, owner questions (`{id, text, state}`), followed repositories, `public_summary` and `search_terms`.
- Context files are read through the old allow-list reader (tracked files only, ≤ 80 KB, no secret-like names).
- UI pages: today's edition per Profile, earlier editions, saved items, source health, run log. Each card shows type, title, source, date labels (published / first seen), snippet or explanation, tier label, keep / skip / save with optional reason (already known, too basic, wrong angle, free text), and a "why shown" breakdown from `reason_json`.
- HTTP: `127.0.0.1` only, with the old Host / Origin / `Sec-Fetch-Site` / CSP block copied verbatim.

### 9.2 Knowledge-base host: why a file contract

SynthesisKB (the `kb-llm-web` repository) is a native SwiftUI app for Mac, iPad and iPhone. It is single-user and local-first, with no server and no database. Its ADR-0006 rejects embeddings inside the Knowledge base, AI runs only on an explicit user action, and outside queries need disclosure (ADR-0012). It has zero third-party Swift dependencies and no JavaScript runtime. So TypeScript cannot be linked in. The contract below is the single stable thing both sides build to.

```
Owner's Mac                                     Knowledge base folder (iCloud Drive)
+----------------------------+                  <Area>/<Topic>/
| Source Feed engine         |  reads           wikis/index.md, source and note names
|  SQLite: pool, embeddings  | <--------------  feed/settings.json
|  (outside the KB:          |  writes
|   ADR-0006 holds)          | -------------->  feed/editions/2026-11-27.json
|                            |  reads
|                            | <--------------  feed/feedback/<device-id>.jsonl   <-- appended by the Swift app
+----------------------------+                        ^ file sync ^
                                                iPhone / iPad: render, append feedback; never run the engine
```

### 9.3 The contract (schema version 1)

**Paths**, all under `<Knowledge base root>/<Area>/<Topic>/feed/`:

| Path | Writer | Rule |
|---|---|---|
| `settings.json` | Swift app | Opt-in per Topic. Absent or `enabled: false` means the engine ignores the Topic |
| `editions/<YYYY-MM-DD>.json` | Engine only | One file per Amsterdam day, written by atomic rename. Rewritten only to add explanations. The app shows the newest file |
| `feedback/<device-id>.jsonl` | Swift app, one file per device | Append-only JSON Lines. One writer per file, so file sync never produces a conflict |

Keeping the folder inside the Topic means it travels with the Topic when renamed. Nothing else (pool, vectors, model text) is written to the Knowledge base.

`settings.json`:
```json
{ "schema_version": 1, "enabled": true, "profile_id": "01JD...", "edition_size": 5,
  "search_terms": [], "explain": false }
```
`profile_id` is generated once by the app and keeps history attached across a rename. Empty `search_terms` means only followed sources are used, so nothing about the Topic leaves the Mac. `explain` defaults to false for Topics, respecting the app's explicit-AI rule.

Edition file:
```json
{
  "schema": "source-feed.edition", "schema_version": 1,
  "profile_id": "01JD...", "topic": "Area/Topic",
  "day_key": "2026-11-27", "timezone": "Europe/Amsterdam",
  "generated_at": "2026-11-27T06:31:04Z", "engine_version": "0.1.0",
  "target_size": 5, "partial": false, "note": null,
  "items": [{
    "item_id": "01JE...", "rank": 1, "tier": "fresh",
    "content_type": "paper", "title": "...", "url": "https://...",
    "source_name": "arXiv cs.IR", "authors": ["..."],
    "published_at": "2026-11-26T00:00:00Z", "first_seen_at": "2026-11-27T06:30:11Z",
    "duration_seconds": null, "snippet": "...",
    "explanation": null, "explanation_status": "off",
    "score": 0.71,
    "reasons": { "similarity": 0.62, "matched": "question: ...", "recency": 0.93,
                 "popularity": 1.1, "model": null, "duplicates": 2 }
  }]
}
```

Feedback line:
```json
{"schema_version":1,"event_id":"<uuid>","profile_id":"01JD...","item_id":"01JE...","kind":"keep","reason":null,"edition_day":"2026-11-27","device_id":"...","created_at":"2026-11-27T08:02:11Z"}
```
`kind` is `keep`, `skip` or `save`. `reason` is null, `already_known`, `too_basic`, `wrong_angle`, or free text up to 200 characters.

**Rules for both sides**
- Dates are ISO 8601 UTC; `published_at` may be null and must then be shown as unknown.
- Readers ignore unknown fields and skip unparseable lines. A reader that meets a higher `schema_version` shows "update needed" and renders nothing.
- The engine re-reads all feedback files every run and ignores `event_id`s it already has. The app never rewrites a line.
- The engine builds the Topic's Profile from `wikis/index.md`; with no Wiki yet, from the Area and Topic names plus Source and Note file names. Notes' bodies are not read.

**Save as Source.** The app writes a `save` event and immediately creates a small Markdown file from the edition fields (title, link, type, authors, dates, snippet), then passes it to the existing `SourceImporter.importItems`. No network call and no engine round trip. In the complete version the engine may place full extracted text at `feed/materialised/<item_id>.md`, which the app prefers when present.

**Swift side (complete version).** A Feed zone beside Sources in the Topic's zone picker; decoding and decisions in `SynthesisCore` (ADR-0025), views only display and forward taps; new glossary terms "Feed" and "Feed item"; one new ADR recording the file contract; a line in the privacy text.

**Golden fixture set** (`contract/fixtures/`, the conformance test for any implementation): valid editions (full, partial, empty, every content type, null dates); a feedback file containing a duplicate event, a malformed line, an unknown `kind` and a future `schema_version`; and scoring fixtures — pool with vectors as JSON arrays + Profile + fixed date and seed → the exact expected edition.

> **Risk/alternative.** iCloud Drive may leave files as undownloaded placeholders; the adapter must detect them and report the Topic as "not available" on the health page instead of failing. The exact folder (`feed/` inside the Topic) must be checked against how `Library` lists zones before it is fixed in an ADR.

### 9.4 Limitation, and the two later routes

This serves the owner only: the engine needs the owner's Mac. That matches the app's current audience (owner-only, pre-release). For other users later:

| | (a) Port scoring and selection to Swift | (b) Hosted public catalogue, ranked on device |
|---|---|---|
| How | Same file formats and golden fixtures; candidates fetched on device when the Feed is opened and stale | A small service publishes a daily, non-personal candidate list; devices download and rank locally |
| For | No backend; private; fits "refresh when stale" | One ingestion for everyone; lighter devices; can ship vectors |
| Against | Adapters written twice; ranking limited to on-device methods; no feed while closed | The project's first backend, with hosting cost and operations |
| ADRs to amend (confirm against their text) | 0006 (embeddings as an on-device derived cache, or keyword ranking), 0012 (new network destinations, per-Topic opt-in), 0023 (refresh work in the foreground), plus a security review of web fetching | 0001 and 0021 (the project runs no backend), 0012 (disclosure of the catalogue fetch), 0006 (if vectors are shipped) |

Recommendation: defer the choice until the personal version has proven useful. The contract and fixtures keep both routes open.

---

## 10. Testing and evaluation

Tests answer "did we build it right"; evaluation answers "is the ranking any good". The old system had plenty of the first and none of the second. Here the fast test suite protects the plumbing, and a **replay** — re-running history through the ranker, like reviewing game footage — measures quality from the owner's real decisions.

| Layer | What | How |
|---|---|---|
| Pure functions | Scoring, selection, dedup, backoff schedule, day key | Hand-written vectors and tables; no model, no database **[zotero `StubReranker`, Miniflux schedule cases]** |
| Adapters | Each source kind | Checked-in feeds and recorded HTTP responses, including odd encodings, an oversized file, an IPv6 host; live calls blocked in the suite **[Miniflux testdata, nock lockdown]** |
| Fakes | `Clock` (fixed), `Embedder` (deterministic vector from a text hash), seeded `Rng` | Injected everywhere **[ASReview `random_state`]** |
| Store contract | Every `Store` method | Real in-memory SQLite with the real schema **[Karakeep, liteque]** |
| Idempotency | Run twice → zero new rows and the same edition. Kill the run after each stage, rerun → same final edition as an uninterrupted run | Property-style tests |
| Golden editions | Fixture pool of ~200 real items with stored vectors + Profile + fixed date and seed → exact ordered ids and tiers, as checked-in JSON | Any ranking change is a reviewable diff **[ours]** |
| Near-duplicate golden set | Hand-labelled pairs with precomputed similarities; precision ≥ 0.85, recall ≥ 0.90 | **[newscope `beat_golden_test`]** |
| Explainer | At least 20 recorded real model responses, including a truncated and an off-format one; plus "every call fails → the edition still has k items" | Recorded, not invented |
| File contract | Section 9.3 fixtures | Same files later test the Swift side |

Commands: `npm test` — everything above, no network, no model load, target under 10 seconds. `npm run test:live` — real embedder and one real fetch per adapter. `npm run replay` — evaluation.

**Replay evaluation [ASReview Simulate].** For each day D with feedback: rebuild the pool as of D, score using only labels from before D, and report where the kept items ranked (median rank, share in the top k), keep rate per edition, and nDCG. Run it for a proposed change and for the current recipe side by side. This is how every **[ours]** number is tuned. Caveat: labels exist only for shown items, so replay favours the recipe that produced them; the exploration slot partly offsets this.

**How this avoids the old failure** (green tests through three failed live runs):
1. There is no gate for a fake to agree with. Output size depends on the pool, not on a model's verdicts.
2. Golden editions are built from a real recorded pool, and Explainer tests replay real outputs.
3. Live runs are the daily routine, cost nothing, and are not rationed.
4. Success is defined on live editions and the owner's keeps (section 12), not on test counts.

> **Risk/alternative.** Recording real Explainer outputs needs one small paid session (cents) approved by the owner. Until then, slice 7's tests cover only the fallback path.

---

## 11. Cost model

Almost everything is free because the engine follows public feeds and embeds on the Mac. The only place money can be spent in the MVP is the optional explanation text.

| Line | Volume (5 Profiles) | Cost per month |
|---|---|---|
| Ingest | ~300 new items/day | 0 |
| Embeddings | 300 items ≈ 6 s/day on the M1 | 0 |
| Explanations off | — | 0 |
| Explanations, Haiku-class (USD 0.10 / 0.50 per million tokens in / out) | 1,500 in + 300 out ≈ USD 0.0003 each | 10/day ≈ 0.09; 25/day (k = 5 × 5 Profiles) ≈ 0.23; half with the batch API |
| Paid search (complete, optional) | 5 queries/day | ≈ 0.15, or 0 inside free monthly credits |
| "Research this" (complete) | Per click | Cents each; counted against the same cap |

So the expected range is USD 0–0.15 at 10 explanations a day, and about 0.25 at the default edition size. Local transcription is free; hosted transcription (USD 0.18/hour) would dwarf everything else, which is why transcripts are local and on demand only.

**Hard cap.** `monthly_budget_usd = 1.00` **[ours]**. Before each call the engine adds a worst-case estimate to this month's total; if it would exceed the cap, the call is skipped and the status is `off`. A response without usage numbers is stored as unknown and counted at the worst-case estimate.

**Quotas that bind** (limits, not costs): arXiv 1 request per 3 s (follow categories, never query per Profile); GitHub search 10/min without a token; YouTube search 100/day (not used); OpenAlex USD 1/day free (complete version).

**Cost-minimising rules**
1. Follow first, search second.
2. One targeted query per search term per source per day.
3. Conditional GET everywhere.
4. Deduplicate before embedding.
5. Embed once per item, cheap text only (title + summary).
6. Enrich and explain only the selected items; cache by hash.
7. Popularity is a field on items already fetched, never a separate query.
8. Paid search only behind an explicit switch and a daily budget.
9. A call counter per source; over quota means skip that source today, never fail the edition.
10. Identify the client with a descriptive User-Agent; get the free keys.

---

## 12. MVP scope → Complete version roadmap

The MVP is built as thin slices, each leaving something that can be run and checked. A real edition from live data exists at the end of slice 4.

### MVP build slices (in order)

1. **Skeleton, store and test harness.** Repository layout, schema, `Store` on `node:sqlite`, `Clock`, lock, `runs`, the carried-over utilities, `npm test`. *Accept:* store contract tests pass; `run` on an empty database twice writes two `ok` runs; a second concurrent `run` exits without working; suite under 10 s.
2. **Ingest with the generic feed adapter.** Safe HTTP fetch (IPv6 handled), RSS / Atom / JSON Feed parsing, `sources.json` catalogue, health, backoff, conditional GET, item upsert, canonical-key and title deduplication. *Accept:* fixture tests; second run inserts zero rows; one broken source leaves the others unaffected; a live run over 10 real feeds (blog, arXiv category, YouTube channel, podcast, GitHub releases) stores items of five content types.
3. **Profiles and embeddings.** Personal host reads `projects.json` and context files; local embedder; `profile_parts`; embedding near-duplicate collapse. *Accept:* every item embedded exactly once; second run embeds nothing; near-duplicate golden set meets precision ≥ 0.85 and recall ≥ 0.90.
4. **Score, select, publish.** Cold-start ranker, `selectEdition`, link check, `editions`, `scores`, printed by the CLI. *Accept:* golden edition test; idempotency and crash-rerun tests; a live `run` prints a non-empty edition for every active Profile; no item appears for the same Profile on two days.
5. **Web UI and feedback.** Edition view, keep / skip / save with reason, "why shown", earlier editions, source health, run log, run-if-stale on open. *Accept:* feedback survives a restart; a forced failed run leaves earlier editions visible; the server refuses non-loopback and wrong-Origin requests.
6. **Remaining source adapters.** arXiv (ids, announcement type), Hacker News via Algolia, GitHub repository search, Hugging Face daily papers, per-source call counter. *Accept:* recorded-response tests per adapter; all six content types present in the live pool; each source visible on the health page with its last result.
7. **Explainer.** HTTP model call, `llm_calls`, cache, monthly cap, snippet fallback, recorded real outputs. *Accept:* no key → editions unchanged with snippets; with key → explanations only for selected items; forced model failure removes nothing; cap test; unknown usage shown as unknown.
8. **Replay, scheduling, backup, acceptance.** `replay` command, `schedule install / uninstall` (launchd, off until installed), `VACUUM INTO` backup. *Accept:* replay prints its metrics from real feedback; then the MVP success measure below.

**MVP success measure.** On 5 consecutive days, every active Profile gets a non-empty edition with no manual repair, and the owner keeps at least one item per day. The replay metric is tracked from then on. Not "N items passed validation".

> **Risk/alternative.** Eight slices in about a week is tight. If time runs short, slices 6 and 7 can slip without endangering the success measure, because slice 2's generic adapter already covers five content types and explanations are optional.

### Complete version (after ~2 weeks of MVP use, in priority order)

| # | Milestone | Acceptance |
|---|---|---|
| C1 | Learned per-Profile ranker, boundary exploration, fading source/type multipliers | Replay shows kept items ranking no worse than cold start on every Profile with ≥ 8 labels, better on most |
| C2 | Knowledge-base host adapter, file contract, Swift Feed zone | One Topic shows a daily edition on Mac and iPhone; feedback from both devices reaches the engine once; contract fixtures pass on both sides |
| C3 | More sources: Semantic Scholar recommendations, OpenAlex, bioRxiv/medRxiv, deps.dev, Bluesky/Lobsters, Podcast Index | Each behind its adapter with fixtures and a call counter |
| C4 | Richer content: full text on demand, arXiv HTML, transcripts from the Mac where reliable | Extraction failure never removes an item; golden pairs for extraction |
| C5 | "Research this" for one item or question: one grounded card citing numbered passages by id; quote check as an annotation | Explicit click only; a card always renders, with unverified quotes marked |
| C6 | Optional paid search fallback behind a switch and a daily query budget, only when a Profile's pool is thin | Off by default; never exceeds the budget; results enter the shared pool |
| C7 | Weekly digest view, Markdown export | Export starts no work |

---

## 13. What we carry over / what we drop

Starting from scratch does not mean discarding what was proven. About 500 lines and the product vocabulary come along; the remaining ~14,000 lines do not.

| Carry over | How |
|---|---|
| `shared/links.ts` (`safeSourceUrl`, `scrub`, `markdownText`) | As is |
| `sourceKey()` URL canonicalisation; `localDay()` Amsterdam day key | As is |
| Host / Origin / CSP block from `server/http.ts:21-40` | As is |
| `VACUUM INTO` backup and restore-to-new-directory | As is (core) |
| `OwnerQuestion` shape | As is (shape) |
| Feed parsing in `records()` | Idea: rewrite readably; keep the DOCTYPE/ENTITY rejection and 2 MB cap |
| DNS-pinned safe fetch | Idea: rewrite once, IPv6 handled |
| Source catalogue as an editable JSON file | Idea: drop the forced project/question binding |
| Allow-list file reader; one owner-written context file per Project | Idea: drop keyring code and approval-by-hash workflow |
| Card field list, Markdown export, save + tags | Idea: add explicit skip and timestamps |
| zod for parsing | Idea: lenient, never `.strict()` on outside data |
| Quote check | Idea: against extracted, normalised text, as an annotation (C5) |
| "Unknown usage is not zero"; "untrusted data, never instructions" | Rules |
| 07:30 scheduler idea; glossary product terms; product decisions | Rules |

**Dropped:** the Codex CLI runner and sandboxing; the Jev transport and every `jev_*` / `daily_*` accounting table; leases, reservations, fences, acceptance counters, cursors, dispositions; the superseded staged pipeline (3,100 lines); the Codex/Paradev handoff (1,600 lines); the versioned policy system; the install machinery; the 370-line router; every test file and SQLite fixture; the LLM duplicate/update/distinct comparison; all 0.8 thresholds. Retired words: Jev, noul, dispatch, reservation, slot, lease, fence, discrepancy, settlement, disposition, projection, receipt, acceptance campaign.

---

## 14. Open decisions for the owner

1. **Edition size.** Recommendation: 5 items per Profile per day (one of them the exploration slot), adjustable per Profile. This replaces the old portfolio-wide target of 15.
2. **Does "save" teach the ranker?** Recommendation: no for the MVP — keep and skip are the only training signals, honouring the earlier rule that saving is not a request for more of the same. Test with replay later whether counting saves as keeps helps.
3. **What Profile text may leave the Mac.** Recommendation: only an owner-approved `public_summary` and `search_terms` per Profile; everything else is used locally.
4. **Explanations.** Recommendation: run the MVP with them off until slice 7, then enable a Haiku-class model with a USD 1 monthly cap; keep them off by default for Knowledge base Topics.
5. **Run when the UI is opened and the data is stale.** Recommendation: yes, after 6 hours — opening the app is an explicit action. The 07:30 schedule stays off until you install it.
6. **Where the feed files live in the Knowledge base.** Recommendation: `<Area>/<Topic>/feed/`, recorded in a new kb-llm-web ADR with glossary entries "Feed" and "Feed item". Alternative: a central `.kb/feed/` folder.
7. **What "Save as Source" stores.** Recommendation: a short Markdown file with link, details and snippet first; full extracted text only after milestone C4.
8. **Retention.** Recommendation: model request/response text 30 days, score breakdowns 30 days, items and feedback indefinitely.
9. **Free keys to obtain.** Recommendation: a GitHub token before slice 6; Semantic Scholar and OpenAlex keys before C3.
10. **Route for other Knowledge base users** (Swift port versus hosted public catalogue). Recommendation: decide only after the personal version has met its success measure.

---

## 15. Sources

**Research notes (this repository)**
- `research_notes/Source Feed redesign/oss_models_and_boundaries.md`
- `research_notes/Source Feed redesign/sources_and_costs.md`
- `research_notes/Source Feed redesign/existing_code_audit.md`
- `reports/Open source research feed architectures.md`

**Projects borrowed from**
- Miniflux — https://github.com/miniflux/v2 (source health, entry keys, processing order, fixtures)
- Karakeep — https://github.com/karakeep-app/karakeep ; liteque — https://github.com/karakeep-app/liteque (status columns, embedding text, queue upgrade path)
- newscope — https://github.com/joinserve/newscope (narrow interfaces, backoff, near-duplicate golden test)
- zotero-arxiv-daily — https://github.com/TideDra/zotero-arxiv-daily (rank then explain, stub reranker tests)
- NewsBlur — https://github.com/samuelclay/NewsBlur (title clustering thresholds, never cache a failure)
- Gorse — https://github.com/gorse-io/gorse (exclude set, sequential fallback)
- ASReview — https://github.com/asreview/asreview (fit gate, replay simulation, metrics)
- Folo — https://github.com/RSSNext/Folo ; RSSHub — https://github.com/DIYgod/RSSHub ; FreshRSS — https://github.com/FreshRSS/FreshRSS (one item table for all content types)
- Bluesky feed generator — https://github.com/bluesky-social/feed-generator (algorithm as one function)
- arxiv-sanity-lite — https://github.com/karpathy/arxiv-sanity-lite (max-merge across interests)
- Twitter Home Mixer — https://github.com/twitter/the-algorithm (diversity discount with floor, feedback fatigue)
- paper_agent — https://github.com/HarborYuan/paper_agent (project vectors, verified flag)
- Ai2 ScholarQA — https://github.com/allenai/ai2-scholarqa-lib ; PaperQA2 — https://github.com/Future-House/paper-qa (cite by id, annotate rather than reject)
- daily_arxiv_digest — https://github.com/yang3kc/daily_arxiv_digest (abort only on total failure)
- Defuddle — https://github.com/kepano/defuddle

**Papers and practice**
- Scholar Inbox — https://arxiv.org/html/2504.08385v2
- Semantic Scholar FeedLens — https://arxiv.org/abs/2208.07531
- Ferdinands et al. 2023, active learning for screening — https://pmc.ncbi.nlm.nih.gov/articles/PMC10280866/
- Husain & Shankar, Evals FAQ — https://hamel.dev/blog/posts/evals-faq/
- Article extraction benchmark — https://github.com/scrapinghub/article-extraction-benchmark

**Source and pricing documentation**
- arXiv — https://info.arxiv.org/help/api/tou.html , https://info.arxiv.org/help/rss.html
- GitHub rate limits — https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api
- Semantic Scholar API — https://www.semanticscholar.org/product/api/tutorial
- OpenAlex pricing — https://help.openalex.org/access/pricing/
- YouTube quota — https://developers.google.com/youtube/v3/determine_quota_cost
- Podcast Index — https://podcastindex-org.github.io/docs-api/
- bge-small-en-v1.5 — https://huggingface.co/BAAI/bge-small-en-v1.5
- Claude pricing — https://platform.claude.com/docs/en/about-claude/pricing
- Parallel — https://docs.parallel.ai/getting-started/pricing ; Exa — https://exa.ai/docs/reference/pricing ; Brave — https://brave.com/search/api/
- Reddit changes — https://techcrunch.com/2026/09/30/reddit-is-killing-rss-feeds-ending-public-api-access-because-of-ai-bots/
- Papers with Code shutdown — https://www.codesota.com/papers-with-code/shutdown
