# Open-Source Personalized Academic Paper Feeds and Daily-Digest Bots: Architectures and Lessons for Source Feed

Method: shallow-cloned and read source of 7 repos (2026-11-26), read issue threads via `gh`, read the Scholar Inbox paper (arXiv 2504.08385v2) and the FeedLens paper (arXiv 2208.07531, which documents the Semantic Scholar Research Feeds backend). Repo metadata pulled from GitHub API on 2026-11-26.

Repos examined (stars / last push):
| Repo | Stars | Last push | Relevance method | Status |
|---|---|---|---|---|
| TideDra/zotero-arxiv-daily | 6,174 (5,376 forks) | 2026-11-01 | Embedding similarity to Zotero library, pure top-k | Actively maintained |
| dw-dengwei/daily-arXiv-ai-enhanced | 3,053 | 2026-09-08 | None (category crawl + LLM summary of everything) | Active |
| karpathy/arxiv-sanity-lite | 1,726 | 2023-06-19 | tf-idf + per-tag linear SVM, top-k | Unmaintained |
| tatsu-lab/gpt_paper_assistant | 553 | 2024-03-26 | Author match + h-index prefilter + GPT batch scoring with criteria prompt, fixed cutoffs | Dormant |
| AutoLLM/ArxivDigest | 472 | 2024-05-26 | Free-text interests + GPT relevancy score, fixed cutoff | Dormant |
| HarborYuan/paper_agent | 21 | 2026-11-26 | Embedding recall (projects) + Haiku screen, then Sonnet review, then deep read, with verdict bands | Very active, closest analog to Source Feed |
| yang3kc/daily_arxiv_digest | 22 | 2026-09-17 | LLM 0-1 relevance per topic, fixed threshold, neutral fallback | Active |
| Scholar Inbox (closed platform; dataset open) | n/a | paper 2025 | GTE-Large embeddings + per-user logistic regression + active learning | Production, ~23k users |
| Semantic Scholar Research Feeds (closed) | n/a | paper 2022 | Ensemble of tf-idf SVM + SPECTER SVM on user ratings + random pseudo-negatives | Production |

---

## Q1. Which relevance approach produces usable digests in practice, and how are thresholds calibrated (fixed cutoff vs. top-k)?

### Takeaway
The systems with the largest real-world use (zotero-arxiv-daily, arxiv-sanity, Scholar Inbox, Semantic Scholar) all use **cheap vector or linear scoring followed by sorting and top-k**, with no pass/fail gate on relevance. LLMs serve as summarizers, not gatekeepers. The LLM-as-judge projects (gpt_paper_assistant, ArxivDigest, yang3kc) use fixed integer cutoffs. Their own authors admit those scores are noisy and not comparable across calls. The one modern multi-stage LLM pipeline (paper_agent) makes its gates soft and recall-biased: OR-routes bypass the screen, failures are deferred and retried, and verdicts map to score bands rather than reject/accept.

### Cited Findings

**zotero-arxiv-daily (embedding similarity, pure ranking)**
- Pipeline in `Executor.run()`: fetch the Zotero corpus, filter collections by glob, retrieve new papers from each source, `reranker.rerank(all_papers, corpus)`, slice `[:max_paper_num]`, then generate a TL;DR and affiliations per paper, then email. There is no relevance threshold anywhere. — [executor.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/executor.py)
- Scoring in `BaseReranker.rerank()`:
  - Sorts the corpus by `added_date` descending.
  - Weights are `time_decay_weight = 1/(1+log10(rank+1))`, normalized to sum to 1.
  - `sim` is the candidate x corpus cosine matrix. `score = (sim * w).sum(axis=1) * 10`.
  - Candidates are sorted by score descending.
  - Effect: a time-decayed weighted mean similarity to everything in the library, so recently added Zotero papers count more. — [reranker/base.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/reranker/base.py)
- Embeddings come from one of two rerankers:
  - Local `jinaai/jina-embeddings-v5-text-nano-retrieval` via SentenceTransformer (`reranker/local.py`).
  - Any OpenAI-compatible embeddings API, batch 64 (`reranker/api.py`). — [config/base.yaml](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/config/base.yaml)
- Default `max_paper_num: 100` (email cap). — [config/base.yaml](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/config/base.yaml)
- The email shows a numeric score (`round(p.score,1)`). An earlier star rendering, `get_stars`, is commented out. Users in issue #245 felt relevance dropped after the "stars → score" switch. The maintainer said the ranking logic "has never changed", so this is a perception or display effect. — [construct_email.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/construct_email.py); [issue #245](https://github.com/TideDra/zotero-arxiv-daily/issues/245)

**arxiv-sanity-lite (tf-idf + per-tag SVM, top-k)**
- Features come from `compute.py`: `TfidfVectorizer(ngram_range=(1,2), max_features=20000, min_df=5, max_df=0.1)` over title and abstract. — [compute.py](https://github.com/karpathy/arxiv-sanity-lite/blob/master/compute.py)
- `svm_rank()` in `serve.py`:
  - `y[ptoi[pid]] = 1` for every tagged paper; every other paper in the DB is an implicit negative.
  - Fits `LinearSVC(class_weight='balanced', C=0.01)`.
  - Sorts by `decision_function`.
  - Also returns the top 40 positive and bottom 20 negative weighted words as an explanation. — [serve.py](https://github.com/karpathy/arxiv-sanity-lite/blob/master/serve.py)
- `send_emails.py: calculate_recommendation()`:
  - Trains one SVM per user tag.
  - Keeps papers newer than `time_delta=3` days.
  - Excludes already-tagged papers.
  - `render_recommendations` merges tags by **MAX score** across tags, sorts, and takes `n = min(len, num_recommendations=20)`.
  - No threshold. — [send_emails.py](https://github.com/karpathy/arxiv-sanity-lite/blob/master/send_emails.py)

**Semantic Scholar Research Feeds (production)**
- "Our backend preference model is an ensemble regression model that scores each paper by averaging the scores from two different linear SVM models." One uses tf-idf unigram+bigram features "following the public arxiv-sanity" recommender. The other uses SPECTER embeddings. Both are trained on the user's binary ratings plus "a small set of randomly drawn papers from the corpus that serve as 'pseudo-negative' ratings". The model is retrained each time ratings change. — [FeedLens, Kaur et al., arXiv 2208.07531 §5.4](https://arxiv.org/abs/2208.07531)
- **Calibration**: the SVM decision score `s` maps to `max(min((s − τ)γ + 0.5, 1), 0)`. τ is "the decision-score threshold that maximizes accuracy in three-fold cross validation on the user's papers", so the threshold is learned per user, not fixed. γ is a global constant. — [FeedLens §5.4](https://arxiv.org/abs/2208.07531)
- Explanations use LIMEADE over the linear tf-idf model. — [FeedLens §5.4](https://arxiv.org/abs/2208.07531)

**Scholar Inbox (production, ~23k registered, ~8k active in the last 30 days)**
- Title and abstract are encoded with GTE-Large, PCA-reduced to 256 dims, and stored in an NGT nearest-neighbor index.
- Per-user content-based **logistic regression** with weighted BCE. Output is linearly scaled to [-100, 100] and shown as a relevance score. — [Scholar Inbox, arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)
- Ablation at 256 dims:
  | Representation | F1 | nDCG | AUC |
  |---|---|---|---|
  | GTE-Large | 84.51 | 85.83 | 86.75 |
  | TF-IDF 10k | 83.60 | 88.67 (best) | 84.41 |
  | SPECTER2 | 83.22 | 84.21 | 86.36 |
  
  Plain TF-IDF is competitive. — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)
- The paper does not describe a fixed score threshold. The digest is a ranked list per day or week. — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)

**gpt_paper_assistant (LLM-as-judge, fixed cutoffs)**
- Stages in `filter_papers.py`:
  1. `filter_by_author`: papers by target author IDs are auto-selected with `author_match_score = 15`.
  2. `filter_papers_by_hindex`: drop a paper unless some author has h-index ≥ `hcutoff = 15`, looked up via the Semantic Scholar API. This is a cost reducer.
  3. `filter_papers_by_title`: a GPT title-only pass in batches of 20 that only removes *clearly* irrelevant papers.
  4. `run_on_batch`: abstracts in batches of `batch_size = 5`, scored for RELEVANCE and NOVELTY 1-10.
  5. Keep if `RELEVANCE >= relevance_cutoff (3)` and `NOVELTY >= novelty_cutoff (3)`. Sort by RELEVANCE + NOVELTY. — [filter_papers.py](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/filter_papers.py); [configs/config.ini](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/configs/config.ini)
- The rubric is anchored in the prompt: "10 must be directly related to the exact, specific criterion… 1 is irrelevant… 3 is papers that are relevant to the general interest area, but not specific criteria, and 5 is a direct match to a specific criterion." So a cutoff of 3 is deliberately low: anything in the general area passes. — [configs/postfix_prompt.txt](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/configs/postfix_prompt.txt)
- Config comment: "cost quality tradeoff - larger batches are cheaper but less accurate." `num_samples` can average several LLM samples. — [config.ini](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/configs/config.ini)
- Maintainer (thashim) on irrelevant results: "There is randomness in the LM even at temp zero, and at low relevance scores this randomness can be pretty big. The whole system is tuned for high recall, so it'll err on the side of including weird papers." — [issue #1](https://github.com/tatsu-lab/gpt_paper_assistant/issues/1)

**ArxivDigest (LLM-as-judge, fixed cutoff)**
- `generate_relevance_score()` batches `num_paper_in_prompt` papers (4 by default, 8 in `run_all_day_paper`) per gpt-3.5-turbo-16k call at temperature 0.4. `post_process_chat_gpt_response` drops any paper with `score < threshold_score`. `config.yaml` sets `threshold: 7`; the function default is 8. — [src/relevancy.py](https://github.com/AutoLLM/ArxivDigest/blob/main/src/relevancy.py); [config.yaml](https://github.com/AutoLLM/ArxivDigest/blob/main/config.yaml)
- Maintainer (rmfan): "we don't currently have a way of normalizing relevance across calls to the language model, so we want as many abstracts grouped together as possible." — [issue #19](https://github.com/AutoLLM/ArxivDigest/issues/19)

**paper_agent (multi-stage Claude pipeline; closest to Source Feed's Research lane)**
- Docstring stages:
  - `screen`: Haiku, title + abstract → relevance tier 0-5.
  - `review`: Sonnet, abstract + first 20k chars → verdict.
  - `deep`: Sonnet, whole paper → final verdict, TL;DR, notes. — [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py)
- The screen is not the only way in. In `_apply_screen`, `passed = relevance >= SCREEN_MIN_RELEVANCE (4) or p.id in keep or bool(matched_projects)`. `keep` = important-author papers ∪ embedding candidates (cosine ≥ `PROJECT_SIM_THRESHOLD = 0.74` to a project vector = mean of seed-paper vectors and the description embedding). This is **OR-routing**: any one signal is enough to advance. — [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py); [config.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/config.py); [project_service.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/project_service.py)
- Verdicts map to **score bands** (`BANDS`): must_read 92-99, worth_reading 85-91, skim 60-84, skip 20-59.
  - Position inside a band comes from (novelty + evidence + reusability)/15 (`verdict_score`).
  - The push threshold is `SCORE_THRESHOLD = 85`.
  - Important authors are boosted to at least 90.
  - Everything stays ranked and visible in the UI. — [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py); [config.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/config.py)
- Review candidates are sorted by screen relevance (`to_review.sort(key=lambda p: -s[p.id]["relevance"])`). Deep reads are prioritized by `select_for_deep` (must_read first, then score) and capped at `DEEP_READ_MAX_PER_RUN = 12`. The design is rank-then-cap, not gate. — [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py)

**yang3kc/daily_arxiv_digest**
- An LLM rates each paper against each topic on 0-1 via a structured (Pydantic) response. `select_papers` keeps `relevance >= relevance_threshold`. A paper may match several topics. — [src/digest.py](https://github.com/yang3kc/daily_arxiv_digest/blob/HEAD/src/digest.py); [src/llm.py](https://github.com/yang3kc/daily_arxiv_digest/blob/HEAD/src/llm.py)
- It also writes `build_scores()`, a full scoring record of every paper with all topic judgements and reasons, alongside the digest. That makes threshold tuning possible after the fact. — [src/digest.py](https://github.com/yang3kc/daily_arxiv_digest/blob/HEAD/src/digest.py)

### Inferences
- Every system with large real-world adoption ranks and takes top-k. Fixed LLM-score cutoffs appear only in smaller or dormant projects, and their maintainers describe them as noisy (gpt_paper_assistant #1, ArxivDigest #19). Source Feed's Research lane rejected 12 of 19 candidates "not relevant" at ranking. That is the failure mode a top-k design cannot produce.
- When a threshold is used successfully, it is either very permissive (gpt_paper_assistant's cutoff 3 on a 1-10 scale, explicitly "general interest area"), learned per user (Semantic Scholar's τ from cross-validation), or one of several OR-routes (paper_agent).
- An LLM "ranking" step that emits a binary relevant/not-relevant verdict is a classifier with an uncalibrated threshold. Making it output a score and sorting is more robust.
- Scholar Inbox's ablation suggests cheap lexical or embedding similarity is nearly as good as heavy models for ranking. LLM spend is better placed on summarizing the top few.

### Gaps
- No project publishes precision/recall of LLM-judge scoring against a held-out set. gpt_paper_assistant #6 asks exactly this and has no answer.
- The Scholar Inbox platform code is not open source. Only the dataset is ([avg-dev/scholar_inbox_datasets](https://github.com/avg-dev/scholar_inbox_datasets), per the paper). Exact digest-size logic is unpublished.
- I found no open components of "paperswithcode-style bots" with personalization. daily-arXiv-ai-enhanced (3k stars) does no relevance filtering at all: it crawls categories and summarizes everything.

---

## Q2. How do they guarantee a non-empty daily result (top-k vs. pass/fail gates)?

### Takeaway
Top-k systems are non-empty by construction whenever candidates exist. LLM-gated systems add explicit escape hatches:
- "keep at least two" instructions in the prompt.
- Recall-biased prefilters ("if unsure, don't drop").
- Graceful degradation: a failed TL;DR falls back to the abstract, and a failed parse skips one line or one paper, not the batch.
- Defer-and-retry queues instead of rejection.
- Hard abort when *every* call fails, so the system never silently writes an empty digest.

Empty digests in these projects come from upstream emptiness (arXiv weekends, misconfigured sources), not from gates.

### Cited Findings
- **zotero-arxiv-daily**:
  - `reranked_papers[:max_paper_num]`, so output is empty only if retrieval returned 0.
  - The `send_empty: false` flag controls whether an empty email is sent.
  - The LLM never removes items. `generate_tldr` catches any exception and sets `tldr = self.abstract`. `generate_affiliations` failure sets `None`. — [executor.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/executor.py); [protocol.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/protocol.py)
- The visible cost of that degradation: users report "TLDR is not summarized, just copied from abstract" and "Unknown Affiliation" when the LLM is misconfigured. The item is still delivered. — [issue #179](https://github.com/TideDra/zotero-arxiv-daily/issues/179)
- Empty-day causes are upstream: "arXiv doesn't work on weekends" and "No arxiv papers found… means a source configuration problem." The Test workflow "only takes the latest ten papers and doesn't rank". — [issue #199](https://github.com/TideDra/zotero-arxiv-daily/issues/199); [issue #225](https://github.com/TideDra/zotero-arxiv-daily/issues/225)
- **gpt_paper_assistant title prefilter prompt** (`filter_papers_by_title`): "Identify any papers that are absolutely and completely irrelavent… Be extremely cautious, and if you are unsure at all, do not add a paper in this list. You will check it in detail later… **Even if every paper seems irrelevant, please keep at least TWO papers**". The LLM outputs a *drop list*, not a keep list, so a parse failure keeps nothing out. On exception, though, `continue` skips that batch entirely, a latent bug. — [filter_papers.py](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/filter_papers.py)
- **gpt_paper_assistant JSONL parse**: each output line is parsed independently in a try/except, and bad lines are skipped (`run_and_parse_chatgpt`). Output is also pre-cleaned of code fences and trailing commas. One malformed item does not sink the batch. — [filter_papers.py](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/filter_papers.py)
- **ArxivDigest anti-pattern**: `post_process_chat_gpt_response` raises `RuntimeError("failed")` if *any* line fails `json.loads`, which kills the whole run. If the count of returned items differs from the input count, it truncates and flags `hallucination`. A truncated response from token limits caused JSON parse errors. — [relevancy.py](https://github.com/AutoLLM/ArxivDigest/blob/main/src/relevancy.py); [issue #19](https://github.com/AutoLLM/ArxivDigest/issues/19)
- **paper_agent defer-and-retry**:
  - `screen()`: "Papers below SCREEN_MIN_RELEVANCE… become FILTERED; the rest stay NEW until reviewed, so a failed review is simply retried on the next run." A missing or failed result means `continue  # stays NEW; retried next run`.
  - `_guarded()`: "a malformed result is logged and the paper stays where it was, so one bad answer never throws away the rest of a paid batch."
  - Deep-read failures are counted, and a paper is dropped from automatic retry only after `DEEP_MAX_FAILURES = 2`, after which it remains available on demand.
  - Budget overflow is reported as "deferred", not rejected.
  - `backlog()` exposes `deep_retry`, `deep_gave_up`, `deep_waiting`, `review_pending` and `screen_pending`. — [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py)
- **paper_agent schema enforcement**: every stage uses Claude structured output (`output_config.format = {"type":"json_schema", ...}`) with strict schemas (`additionalProperties: False`, enums for verdicts and 0-5 dims). `ClaudeRunner` retries "anything missing or failed (except refusals) once in real time" after the Batch API run. — [claude_runner.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/claude_runner.py); [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py)
- **paper_agent soft quote validation**: `_verify_flags()` checks whether each LLM-quoted `span` actually occurs (whitespace-normalized) in the referenced reading unit. It sets `f["verified"] = True/False`. It does **not** reject the paper or the note. — [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py)
- **yang3kc neutral fallback**: `read_paper` retries 3 times, then "falls back to a neutral judgement" (relevance 0.0, reason = error) and increments `failure_count`. `score_papers` raises "Every scoring call failed; aborting instead of writing an empty digest" only if *all* calls failed, and otherwise warns "N papers fell back to neutral scores". — [src/digest.py](https://github.com/yang3kc/daily_arxiv_digest/blob/HEAD/src/digest.py); [src/llm.py](https://github.com/yang3kc/daily_arxiv_digest/blob/HEAD/src/llm.py)

### Inferences
- Source Feed's run lost 2 drafts to JSON schema failure, 1 to an invalid passage, 1 to an editorial "unsupported" verdict, 1 to an invalid source and 1 to a failed open. Every reference project handles each of these by degrading or deferring, not discarding:
  - Schema failure: use API-enforced structured output (paper_agent), and retry once (ClaudeRunner).
  - Invalid quote: mark it `verified=false` or drop the quote and keep the card (paper_agent `_verify_flags`).
  - Failed open: fall back to abstract or snippet (zotero `generate_tldr`).
  - Over budget or uncertain: defer to the next run (paper_agent).
- Pattern worth copying: a hard alarm only when *everything* fails (yang3kc), so systemic misconfiguration is loud, while per-item failures are soft.
- Sequential AND-gates multiply survival probabilities. Nine-gate-style pipelines need each stage to be recall-biased (gpt_paper_assistant's "if unsure, don't drop") or OR-routed (paper_agent).

### Gaps
- None of the projects implement an explicit "backfill to minimum N" rule (for example, if fewer than 3 pass, take the next best by score). Top-k makes it unnecessary for them, and paper_agent relies on its backlog. I found no example of a "minimum quota" fallback in code.

---

## Q3. How do they represent the user's interests?

### Takeaway
There are four representations, in order of adoption:
1. **Seed library of positive examples** (Zotero library, tagged papers, rated papers). This is the dominant approach in the most-used tools.
2. **Free-text criteria** with explicit relevant/not-relevant sub-bullets for LLM judges.
3. **Author lists** as a hard-include channel.
4. **Hybrid**: project = seed papers + description embedding.

Negatives are either implicit (all other papers or random pseudo-negatives) or explicit downvotes.

### Cited Findings
- **zotero-arxiv-daily**: the user's whole Zotero library (conferencePaper, journalArticle and preprint items with non-empty abstracts) is the interest profile. It can be scoped with `include_path` / `ignore_path` collection globs, and recency weighting favors recently added items. — [executor.py `fetch_zotero_corpus`, `filter_corpus`](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/executor.py); [reranker/base.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/reranker/base.py)
- **arxiv-sanity-lite**: user-created tags, each a set of papers. One SVM per tag means a multi-interest user is modeled as several independent classifiers merged by MAX, so a niche interest is not drowned out by a dominant one. — [send_emails.py](https://github.com/karpathy/arxiv-sanity-lite/blob/master/send_emails.py)
- **Semantic Scholar**: multiple feeds per user, each from "liked ('More like this') or disliked" annotations. The FAQ suggests rating 5 relevant papers and 3 not-relevant papers to start. — [FeedLens §3](https://arxiv.org/abs/2208.07531); [S2 FAQ](https://www.semanticscholar.org/faq/fine-tune-research-feeds)
- **Scholar Inbox**:
  - Onboarding: users add their own or related authors' publications via author search, or pick papers on "Scholar Maps".
  - Users average 78 positive ratings.
  - About 5k random unseen papers serve as random negatives, and explicit downvotes are weighted separately (V = 0.8 balance, S = 5.0 negative scale, C = 0.1). — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)
- **gpt_paper_assistant**: `configs/paper_topics.txt` holds numbered criteria, each with "Relevant:" and "Not relevant:" sub-bullets plus general taste statements ("He does not want to read papers that are about primarily applications"). `configs/authors.txt` lists Semantic Scholar author IDs for auto-include. — [paper_topics.txt](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/configs/paper_topics.txt); [main.py](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/main.py)
- **ArxivDigest**: a free-text numbered interest list including negatives ("Do not care about specific application…", "Not interested in paper focus on specific languages"), plus arXiv subject filtering before the LLM. — [config.yaml](https://github.com/AutoLLM/ArxivDigest/blob/main/config.yaml)
- **paper_agent**:
  - A `USER_PROFILE` free text: interests, keywords and an "Avoid:" list.
  - Per-project vectors: the mean of seed-paper embeddings and the description embedding (voyage-4, 512-d).
  - Important authors.
  - The screen schema asks the LLM for `matched_interest` and `matched_section ∈ {core, strong, angle, excluded, none}` and, if projects exist, `matched_projects` constrained to an enum of project names. — [config.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/config.py); [project_service.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/project_service.py); [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py)
- **yang3kc**: a list of topic sentences. Each paper is scored per topic, so multi-interest is handled explicitly. — [src/llm.py](https://github.com/yang3kc/daily_arxiv_digest/blob/HEAD/src/llm.py)

### Inferences
- Source Feed's "projects" map naturally to arxiv-sanity's per-tag model and paper_agent's per-project vectors. Score each candidate against each project independently and take the MAX, rather than asking one judge whether it is relevant to "the owner's projects" in aggregate.
- Writing criteria as "Relevant: … / Not relevant: …" bullets (gpt_paper_assistant) and constraining `matched_project` to an enum (paper_agent) gives the judge anchors. This should reduce arbitrary "not relevant" calls compared with a single vague description.
- A seed set of example items per project (artifacts the owner already saved or valued) enables the cheap embedding-similarity scorer that the most-used tools rely on.

### Gaps
- No source quantifies free-text description against seed-library representation head to head for LLM-judged systems.

---

## Q4. How do they use feedback (thumbs, saves, Zotero additions) to improve?

### Takeaway
In the embedding and SVM systems, feedback is the model. Every save, tag or rating is a new training example, and the model retrains on each run or rating. The LLM-prompt systems have **no feedback loop**: the user must hand-edit prompts or cutoffs. paper_agent stores user scores but uses them only to skip re-scoring.

### Cited Findings
- **zotero-arxiv-daily**: implicit feedback. Adding a paper to Zotero changes tomorrow's ranking (recomputed from scratch daily, with recency decay weighting new additions highest). There is no explicit thumbs. — [reranker/base.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/reranker/base.py)
- **arxiv-sanity-lite**: tagging a paper adds it as a positive. The SVM is retrained per request (`svm_rank`) and per email run. Already-tagged papers are excluded from recommendations. — [serve.py](https://github.com/karpathy/arxiv-sanity-lite/blob/master/serve.py); [send_emails.py](https://github.com/karpathy/arxiv-sanity-lite/blob/master/send_emails.py)
- **Semantic Scholar**: "The model is also re-trained before application each time a user updates their paper ratings." The per-user threshold τ is recomputed via 3-fold cross-validation on those ratings. — [FeedLens §5.4](https://arxiv.org/abs/2208.07531)
- **Scholar Inbox**: active learning. Papers are selected by "stratified sampling, prioritizing papers near and above the recommender's decision boundary", and the model retrains after each rating. — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)
- **gpt_paper_assistant**: none. The maintainer's advice for bad results is to "modify the prompt… or adjust the cutoffs in config.ini". It dumps all scored batches to `gpt_paper_batches.debug.json` for manual inspection. — [issue #1](https://github.com/tatsu-lab/gpt_paper_assistant/issues/1); [filter_papers.py](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/filter_papers.py)
- **paper_agent**: `run_pipeline` skips papers with `user_score` set (`papers = [p for p in papers if p.user_score is None]`). In the code I inspected, user scores are not fed back into scoring. — [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py)

### Inferences
- A cheap learned layer (logistic regression or linear SVM over embeddings of liked and disliked items, with random pseudo-negatives) could rank Source Feed candidates and absorb thumbs feedback. The LLM would only explain and summarize the top-k. This is the Semantic Scholar / Scholar Inbox / arxiv-sanity pattern.
- Persisting every candidate's score and reason (yang3kc `build_scores`, gpt_paper_assistant debug dumps) is a prerequisite for tuning thresholds from data.

### Gaps
- No open-source project here combines LLM judging with learned feedback. Whether few-shot injecting liked and disliked examples into the judge prompt helps is not documented in any examined repo.

---

## Q5. Known failure modes (issue trackers), dedup, scheduling, cost

### Takeaway
Issue trackers are dominated by operational failures: scheduler not firing, SMTP, rate limits (arXiv 429), model or API misconfiguration silently degrading output, and weekends with no papers. Relevance complaints are rarer. In LLM-judge systems they are attributed to LLM noise and recall-tuned cutoffs. Dedup is mostly "only new announcements since last run" plus excluding already-saved items.

### Cited Findings
**Failure modes**
- zotero-arxiv-daily issues include:
  - Scheduled run succeeds but no email (#272, #253, #177, #205).
  - arXiv API 429 (#251, #248).
  - Workflow runs over 3 hours (#186).
  - Zotero library not fully fetched (#214).
  - TL;DR copied from abstract because the LLM failed (#179).
  - Embedding model compatibility errors (#228, #226).
  - "Relevance became weaker" after a major version update requiring re-config (#245). — [issues list](https://github.com/TideDra/zotero-arxiv-daily/issues)
- gpt_paper_assistant: irrelevant or low-novelty picks from LLM noise (#1), a crash on days with no new papers (#4: "only trigger on saturday/sunday when there are no new papers"), `author_match` config unused (#13), and `cost` referenced before assignment (#11). — [issue #1](https://github.com/tatsu-lab/gpt_paper_assistant/issues/1); [issue #4](https://github.com/tatsu-lab/gpt_paper_assistant/issues/4); [issues](https://github.com/tatsu-lab/gpt_paper_assistant/issues)
- ArxivDigest: prompt too long or response truncated, causing JSON parse errors (#19). — [issue #19](https://github.com/AutoLLM/ArxivDigest/issues/19)

**Dedup and candidate fetching**
- zotero-arxiv-daily fetches `rss.arxiv.org/atom/{categories}` and keeps only `arxiv_announce_type == "new"` (plus "cross" if `include_cross_list`), so each day's items are naturally new. Full text comes from HTML, PDF or TeX source with hard subprocess timeouts of 180 s (`_run_with_hard_timeout`). — [arxiv_retriever.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/retriever/arxiv_retriever.py)
- arxiv-sanity: a recency window of `time_delta = 3` days plus exclusion of already-tagged papers. — [send_emails.py](https://github.com/karpathy/arxiv-sanity-lite/blob/master/send_emails.py)
- gpt_paper_assistant: `force_primary = true` drops cross-lists. The RSS "since last timestamp" logic causes the weekend no-new-papers edge case. — [config.ini](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/configs/config.ini); [issue #4](https://github.com/tatsu-lab/gpt_paper_assistant/issues/4)
- yang3kc caches TL;DRs by paper ID across topics. — [src/digest.py `add_tldrs`](https://github.com/yang3kc/daily_arxiv_digest/blob/HEAD/src/digest.py)

**Scheduling**
- GitHub Actions cron: zotero-arxiv-daily `0 22 * * *` (main.yml), gpt_paper_assistant `0 13 * * *` (cron_runs.yaml). — [zotero main.yml](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/.github/workflows/main.yml); [gpt_paper_assistant cron_runs.yaml](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/.github/workflows/cron_runs.yaml)
- paper_agent: APScheduler in-process with `misfire_grace_time=6*3600, coalesce=True, max_instances=1`, so a sleeping laptop still runs the missed job, which matters for a local Mac app. A `RUN_LOCK` prevents overlapping runs. — [scheduler.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/scheduler.py); [worker.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/worker.py)

**Cost control**
- gpt_paper_assistant spends cheaply first:
  - An h-index ≥ 15 prefilter "to reduce costs".
  - A title-only pass in batches of 20.
  - Abstract scoring in batches of 5.
  - `calc_price()` logs dollar cost per run. — [filter_papers.py](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/filter_papers.py)
- zotero-arxiv-daily: embeddings run locally (free) or via API. The LLM is called only for the top ≤100 papers (TL;DR + affiliations), with the prompt truncated to 4000 tokens (TL;DR) and 2000 tokens (affiliations). — [protocol.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/protocol.py)
- paper_agent:
  - Uses the Anthropic Batch API (`BATCH_MAX_WAIT_MINUTES = 240`, then real-time retry).
  - Uses `claude_budget.affordable(stage, n)` before every stage.
  - Uses a cheap Haiku screen before the Sonnet stages.
  - Caps deep reads at 12 per night. — [config.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/config.py); [verdict_pipeline.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/services/verdict_pipeline.py)

**Output format**
- zotero-arxiv-daily: an HTML email with title, authors, affiliations, numeric relevance and TL;DR. — [construct_email.py](https://github.com/TideDra/zotero-arxiv-daily/blob/HEAD/src/zotero_arxiv_daily/construct_email.py)
- gpt_paper_assistant: JSON, Markdown and Slack. — [config.ini](https://github.com/tatsu-lab/gpt_paper_assistant/blob/main/configs/config.ini)
- paper_agent: Lark/Feishu digest chunked at `MAX_PAPERS_PER_MESSAGE = 10` with verdict labels, a web UI and an MCP server. — [worker.py](https://github.com/HarborYuan/paper_agent/blob/HEAD/src/worker.py)

### Inferences: lessons mapped to Source Feed's failure modes
1. **12 of 19 rejected "not relevant" at ranking.** Replace the binary gate with a score and top-k, as every high-adoption system does. If a cutoff is kept, make it permissive (gpt_paper_assistant's "general interest area" level) or learned from feedback (S2's τ).
2. **Sequential gates compound.** Use OR-routing (paper_agent: embedding hit OR LLM relevance OR priority source bypasses the screen). Make prefilters recall-biased ("if unsure, keep; you will check later"), and phrase cheap filters as drop-lists of *certainly* irrelevant items.
3. **2 drafts failed JSON schema.** Use API-enforced structured outputs with strict schemas and enums, plus one automatic retry (paper_agent `ClaudeRunner`). Parse per item and never fail the batch (gpt_paper_assistant JSONL per line, paper_agent `_guarded`).
4. **1 invalid passage, 1 editorial "unsupported".** Make validation annotate rather than veto: `verified: false` on the quote (paper_agent `_verify_flags`). Drop or replace the bad quote and keep the card, possibly at a lower rank.
5. **1 failed to open, 1 invalid source.** Degrade to the abstract or snippet (zotero `generate_tldr` falls back to the abstract). Defer and retry next run with a failure counter (paper_agent `DEEP_MAX_FAILURES = 2`) instead of counting it as a loss.
6. **Feed lane gave 2 of 5.** Rank all fetched items by a cheap similarity score to per-project seed sets and take the top 5 (arxiv-sanity's MAX across tags). Use the small LLM only to explain or summarize, or as a tie-breaker.
7. **Observability.** Persist every candidate's per-stage score and reason (yang3kc `build_scores`, gpt_paper_assistant debug JSON, paper_agent `backlog()`), so threshold changes can be evaluated offline against past runs.
8. **Fail loudly only on systemic failure.** Abort or alert if every item fails at a stage (yang3kc), because that indicates misconfiguration. Otherwise deliver what survived.

### Gaps
- No examined project reports per-run cost figures publicly beyond gpt_paper_assistant's in-code price table (gpt-4-1106-preview $0.01/$0.03 per 1k tokens).
- paper_agent has only 21 stars. Its design is sophisticated and well tested (for example `tests/test_verdict_pipeline.py` and `test_nightly_robustness.py` exist), but there is no evidence of broad adoption.
- I could not access Scholar Inbox's digest-size or empty-day handling. The paper mentions a "catch-up digest" for returning users, but no logic for it.
