# Alternative Discovery Paradigms (beyond search-then-LLM-filter)

Research date: 2026-11-26. Scope: candidate-generation paradigms that differ from Source Feed's current pipeline (project context → web search queries → open pages → LLM relevance ranking → card → quote validation → editorial check). The other researchers cover arXiv digest bots, RSS/LLM digests, deep-research agents, ranking funnels, extraction and evals, so those are excluded here. Scholar Inbox overlaps with the academic-feeds notes and appears here only for its active-learning evidence.

Framing used throughout: the current failure (12/19 candidates rejected as irrelevant; 0/3 Research, 2/5 Feed) is mostly a **candidate-generation precision problem**. Web search queries written from project context return pages that are only loosely related, and an LLM then has to throw most of them away. The paradigms below generate candidates from **structural signals** instead: citations, similarity to items the owner already approved, curator or social endorsement, dependency graphs, and standing monitors. Each signal carries some relevance prior before any LLM sees the item.

---

## Q1. Which paradigms give higher precision for "relevant to my project" with less LLM judging?

### Takeaway
The strongest precision evidence is for **seed-based / active-learning ranking**: train a cheap classifier on the owner's own accept/reject labels over embeddings or TF-IDF. In systematic-review simulations this finds 95% of relevant items after screening only roughly 8–36% of a pool, starting from a single relevant and a single irrelevant example. Scholar Inbox runs the same approach in production (logistic regression on embeddings, about 23k users). **Citation-graph snowballing from seed papers** (Semantic Scholar Recommendations with positive/negative seeds; OpenAlex `cites:` and `related_works`) gives high topical precision for the Research lane at near-zero cost. **Dependency-graph monitoring** (deps.dev) is precise by construction for the software lane, because every item concerns code the project already uses. None of these paradigms needs an LLM to decide relevance; the LLM is only needed to explain and to draft the experiment.

### Cited Findings

**Active learning / human-in-the-loop screening (ASReview family)**
- ASReview is an open-source, machine-learning-aided pipeline that applies active learning to systematic-review screening. It was published in *Nature Machine Intelligence*, Feb 2021, vol. 3, pp. 125–133 — [Springer PDF link (paywall redirect; metadata via search)](https://link.springer.com/content/pdf/10.1038/s42256-020-00287-7.pdf)
- Ferdinands et al. (2023, *Systematic Reviews*; ASReview team) ran a simulation study: 6 labeled datasets (medicine, CS, social science), 7 models (SVM, NB, LR, RF × TF-IDF, doc2vec), 42 simulations × 15 repeats. Each run started from **one relevant + one irrelevant record**. — [PMC10280866](https://pmc.ncbi.nlm.nih.gov/articles/PMC10280866/)
- Same study: WSS@95 (work saved over random sampling at 95% recall) ranged from about 63.9% to 92.3%. Average Time to Discover a relevant record was 1.4%–11.7% of the pool. **Naive Bayes + TF-IDF "yielded the best results overall"**: a very cheap model beat heavier ones. — [PMC10280866](https://pmc.ncbi.nlm.nih.gov/articles/PMC10280866/)
- WSS@95 definition: the proportion of screening work saved by active learning, at the cost of missing 5% of relevant publications — [medRxiv ASReview evaluation 2025](https://www.medrxiv.org/content/10.1101/2025.10.13.25337935.full.pdf)
- A similar seed-vector approach (FRONTEO Concept Encoder, JMIR 2020) ranks by cosine similarity to the mean vector of relevant items, minus the irrelevant ones. Starting from **two relevant articles** it reached mean WSS@95 of 0.904 (about a 10× workload reduction) across 8 clinical reviews. Un-fine-tuned BioBERT embeddings scored 0.747. Caveats: small sample, the vendor's own authors, RCT-only domain. — [PMC7806440](https://pmc.ncbi.nlm.nih.gov/articles/PMC7806440)

**Scholar Inbox (production active-learning recommender; ACL 2025 demo)**
- Scholar Inbox trains a **logistic regression per user on GTE-Large embeddings** (PCA to 256 dimensions) with weighted BCE to handle class imbalance. Active learning uses stratified sampling that prioritises papers "near and above the recommender's decision boundary", and the model retrains after each rating. — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)
- Reported metrics: F1 84.51, nDCG 85.83, AUC 86.75. About 23k registered users, of whom 8k (35%) were active in the last 30 days. Dataset: 800k ratings from 14.3k users. User study: 1,233 participants. Users average 78 positive ratings. A science map plus active learning handles cold start. — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2); [ACL Anthology 2025.acl-demo.30](https://aclanthology.org/2025.acl-demo.30)
- Candidate pool: arXiv, bioRxiv, chemRxiv, medRxiv and conference proceedings, with metadata from S2ORC. Stack: Celery, Redis, the NGT ANN index and React. No cost figures are given. — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)

**Citation-graph snowballing / seed-paper recommendations**
- The Semantic Scholar Recommendations API (`https://api.semanticscholar.org/recommendations/v1`) "recommends papers based on other papers you give it". It offers a single-seed endpoint and a multi-seed `POST /papers` that takes `positivePaperIds` and `negativePaperIds`, with up to 500 results returned in descending relevance. — [S2 API tutorial](https://www.semanticscholar.org/product/api/tutorial)
- S2 rate limits: an individual key gets 1 request/second across all endpoints. Unauthenticated users share a single pool. Keys are free on request. — [S2 API tutorial](https://www.semanticscholar.org/product/api/tutorial)
- OpenAlex: each work record carries a `related_works` array of semantically similar works, and incoming citations are queried with `filter=cites:W…`. — [OpenAlex recipes guide](https://developers.openalex.org/guides/recipes)
- OpenAlex keys are free, and the API reportedly requires a key as of 13 Feb 2026. Sources conflict on the free budget: one says 100k credits/day with a free key, another says "$1/day free usage". — [openalexR README](https://docs.ropensci.org/openalexR/); [OpenAlex API intro](https://developers.openalex.org/api-reference/introduction)
- GUI tools in this category: Connected Papers (initial map, free tier capped at 5 graphs/month), ResearchRabbit (ongoing exploration; reportedly relaunched as "ResearchRabbit 2.0" by Litmap Limited on 20 Oct 2025, a single-source claim), Litmaps (timelines; free tier 2 maps × 100 articles) and Inciteful (free, open citation networks, pathfinding). **None documents a public API**, so they cannot be automated. — [HKUST comparison](https://libguides.hkust.edu.hk/citation-chaining/citation-mapping-tools-comparison); [paperguide comparison (vendor)](https://paperguide.ai/blog/litmaps-vs-researchrabbit/); [casrai Inciteful guide](https://www.casrai.org/guides/inciteful-citation-network-paper-discovery)
- One relevance test ranked Connected Papers near the top and Litmaps lowest, with Inciteful the best fully free tool. It was run by a competing vendor, so treat it with caution. — [paperguide / anara blogs via search](https://anara.com/blog/research-rabbit-alternatives)

**Seed-based "more like this" web discovery (Exa)**
- **Exa `POST /findSimilar` is now deprecated** and should not be used for new integrations. Exa says Search has *no direct URL-similarity equivalent* and recommends `/search` with a descriptive query built from the source page, optionally fetching that page's text with `/contents` first. — [Exa findSimilar docs](https://docs.exa.ai/reference/find-similar-links)

**Code-centric (dependency graph)**
- The deps.dev API (Google) offers GetPackage, GetVersion (licenses, advisories, related projects), GetRequirements, GetDependencies (resolved graph), GetProject (GitHub/GitLab/Bitbucket with OpenSSF Scorecard and OSS-Fuzz data), GetAdvisory (OSV) and hash Query. It covers Go, RubyGems, npm, Cargo, Maven, PyPI and NuGet over JSON/HTTP or gRPC, with no similar-packages or dependents endpoint. — [deps.dev API v3](https://docs.deps.dev/api/v3/)

**Social collaborative filtering on GitHub stars**
- gitsuggest (Python, MIT) recommends repos from the user's stars plus the stars of people they follow. GitRec (built on the Gorse engine) does user-to-item collaborative filtering on starred-repo overlap. githubsocial does item-based CF with a modified Sørensen–Dice coefficient. — [gitsuggest](https://github.com/csurfer/gitsuggest); [GitRec write-up](https://dev.to/zhenghaoz/building-a-recommender-system-for-github-repositories-4f1p); [githubsocial](https://github.com/sheerun/githubsocial)

### Inferences
- **Highest-leverage change for precision:** replace "LLM decides relevance" with "a classifier trained on the owner's past accept/reject cards decides relevance". The LLM stays for explanation, the project-question link and the experiment. Source Feed already stores discoveries, saves and feedback, which is exactly the training signal ASReview and Scholar Inbox use. The evidence suggests even NB/TF-IDF or logistic regression on embeddings works from very few labels, but it comes from screening benchmarks where "relevant" is a stable criterion. Per-project relevance that drifts over time is less stable.
- **Citation snowballing suits the Research lane.** Seed it with the papers each project already cites or that the owner approved, call S2 `/recommendations` with positives (approved) and negatives (rejected), and every candidate is topically adjacent by construction. Precision for the specific project question still needs a cheap ranking step, but the 12/19 off-topic rejections should fall sharply. This is an inference: no Source Feed-specific measurement exists.
- **Dependency monitoring is precise for the software lane but narrow.** A release note for a library SynthesisKB actually uses is relevant almost by definition. It yields "maintenance" ideas more than "novel outside ideas".
- **Exa findSimilar's deprecation undermines the "more like this URL" web paradigm** as a turnkey API. Embedding similarity can still be done locally over a self-collected pool (curator feeds, HN, citations).

### Gaps
- The headline WSS figures from the ASReview NMI 2021 paper itself could not be retrieved (paywall). The figures above come from the ASReview team's 2023 follow-up.
- No published precision numbers exist for S2 Recommendations or OpenAlex `related_works` used as a feed. The S2 recommender's internal method was not documented in the pages read.
- No evidence was found on how stars-based GitHub CF performs for a single user with a small follow graph. The tools listed are mostly old or hobby projects, and their maintenance status is unverified.

---

## Q2. Which paradigms give reliable volume every day (so the feed is never empty)?

### Takeaway
**Standing monitors** (Exa Monitors, Parallel Monitor API, self-hosted changedetection.io) and **firehose-plus-filter sources** (citation recommendations over a "recent" pool, HN/Lobsters/Reddit APIs, GitHub stars of followed developers, dependency release feeds) produce new candidates continuously and deduplicate against prior runs. That makes "never empty" a property of the pipeline rather than of one day's search luck. Pure graph snowballing from a fixed seed set saturates (it re-surfaces the same neighbourhood), so it needs seed growth: add each accepted item as a new seed.

### Cited Findings
- **Exa Monitors** launched on 30 Mar 2026, with v2 on 29 Oct 2026. They run Exa searches on a schedule (minimum interval 1 hour, or manual triggers) and deliver to a webhook. **Each run is deduplicated against earlier runs** and (v2) keeps only pages that are relevant, legitimate, add new information and match the event's timing. Output is text or typed JSON matching an `outputSchema`, with grounding sources and confidence. **Pricing: $2 per 1k requests (down from $15).** — [Exa Monitors changelog](https://exa.ai/docs/changelog/exa-monitors-launch.md)
- Exa also has Websets monitors (cron plus timezone re-runs that keep a Webset current), a separate surface from the standalone Monitors API. Monitor runs do not overlap: a new scheduled run cancels the previous one. — [Exa create-monitor docs](https://exa.ai/docs/websets/api/monitors/create-a-monitor.md); [Exa monitors API guide](https://exa.ai/docs/reference/monitors-api-guide)
- **Parallel Monitor API** works "like a web search that's always on". It is a saved query on a schedule (e.g., daily) with type `event_stream`, an append-only event log at `/v1/monitors/{id}/events` and optional webhooks. Older third-party docs show `/v1alpha` paths and a `cadence` field, so API churn is evident. — [Parallel Monitor docs](https://docs.parallel.ai/monitor-api); [Parallel product page](https://parallel.ai/products/monitor)
- **changedetection.io** is self-hosted, open-source (Apache 2.0) change monitoring. It can watch web pages and XML/JSON feeds and **emits an RSS feed of changes**, runs locally on port 5000 or in Docker, and also sells a managed service. — [GitHub](https://github.com/dgtlmoon/changedetection.io); [opensource.com](https://opensource.com/article/22/9/changedetection-io-open-source-website-changes); [PyPI](https://pypi.org/p/changedetection.io)
- Semantic Scholar Recommendations returns up to 500 ranked papers per call, so volume is not the constraint. — [S2 API tutorial](https://www.semanticscholar.org/product/api/tutorial)
- Scholar Inbox ingests arXiv/bioRxiv/chemRxiv/medRxiv daily and ranks them per user, which shows the "rank a daily firehose" pattern working at scale (8k monthly active users). — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)
- The HN Search API exists at hn.algolia.com/api. The fetched page returned only the title, so endpoint details were not verified in this session. — [HN Search API](https://hn.algolia.com/api)

### Inferences
- The project document already says a weak search should "broaden to older sources, alternate approaches and a rechecked reserve". An **always-filling candidate reservoir** fed by monitors and graph/curator pulls throughout the week makes that natural: the 07:30 run *ranks* a reservoir instead of *searching from scratch*, and days with few new items draw on the best unshown reservoir items. This is the "inbox, not search" architecture used by Scholar Inbox and by ASReview's ranking queue.
- Cost estimate (inference): around 20 Exa monitors (2–3 per project question) running daily is about 600 requests/month, roughly $1.20/month at the stated v2 price. Check whether each run counts as one request or several.
- The project's "no automatic paid API fallback" constraint matters. Exa and Parallel are paid APIs, while changedetection.io, S2, OpenAlex, deps.dev and HN are free. A free-only reservoir is feasible.

### Gaps
- Exa Monitor and Parallel Monitor precision on niche technical topics was not measured anywhere. Parallel pricing was not found.
- No source quantified the daily volume of on-topic HN/Lobsters items for a niche like "personal knowledge base".

---

## Q3. Which paradigms combine well (structural candidates + LLM only for explanation)?

### Takeaway
The best-supported combination is a **three-stage hybrid**:
1. **Multi-source candidate generation from structural signals:** S2/OpenAlex citation recommendations seeded by approved items; dependency/ecosystem releases via deps.dev; curator and social sources; standing monitors per project question.
2. **A cheap learned ranker** trained on the owner's accept/reject history, using ASReview/Scholar Inbox-style logistic regression or NB over embeddings, with active learning that occasionally shows boundary items to gather labels.
3. **The LLM only for the top-k:** link to the explicit project question, propose the experiment, validate quotes.

This moves the LLM from gatekeeper (expensive, and in practice inconsistent) to writer.

### Cited Findings
- Scholar Inbox splits the roles the same way: candidates from preprint servers, relevance from a per-user logistic regression on embeddings, and active learning near the decision boundary to improve fast. — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)
- ASReview's loop is a ranked queue in which the human labels the top item, the model retrains, and the queue re-ranks. Simulations show cheap models (NB + TF-IDF) are enough. — [PMC10280866](https://pmc.ncbi.nlm.nih.gov/articles/PMC10280866/)
- S2 Recommendations accepts **negative** seeds, so rejected cards can feed straight back into candidate generation as well as into ranking. — [S2 API tutorial](https://www.semanticscholar.org/product/api/tutorial)
- Exa Monitors v2 already applies an LLM-style novelty/relevance filter and returns typed JSON with grounding, so it can act as both candidate source and first-pass filter. — [Exa Monitors changelog](https://exa.ai/docs/changelog/exa-monitors-launch.md)
- deps.dev GetVersion exposes advisories and related projects, and GetProject exposes Scorecard data, which are structured trust signals that need no LLM judgement. — [deps.dev API v3](https://docs.deps.dev/api/v3/)
- Stars-of-followed-developers CF (gitsuggest, GitRec) gives a social pre-filter: repos that people the owner trusts endorse. — [gitsuggest](https://github.com/csurfer/gitsuggest); [GitRec write-up](https://dev.to/zhenghaoz/building-a-recommender-system-for-github-repositories-4f1p)

### Paradigm comparison for a solo developer (inference from the cited findings)

| Paradigm | Best lane | Precision prior | Daily volume | Cost | Solo complexity | Main failure modes |
|---|---|---|---|---|---|---|
| Citation snowballing (S2 recs with ±seeds, OpenAlex `cites:` / `related_works`) | Research | High topical | High (up to 500 per call), but saturates without seed growth | Free (S2 1 rps key; OpenAlex free key, budget unclear) | Low: a few REST calls | Echo chamber around seeds; academic-only (misses blogs and repos); papers rarely yield a *small experiment*; S2 coverage gaps outside CS |
| Active-learning ranker on owner labels (ASReview / Scholar Inbox pattern) | Both, as the ranking layer | Highest once there are ~dozens of labels | n/a (ranker, not source) | Near zero (local embeddings + LR/NB) | Low–medium | Cold start; few labels per project; preference drift; filter bubble (needs an exploration slot); saves ≠ quality (the project doc warns of this) |
| Seed-based web similarity (Exa findSimilar) | Feed | Was medium-high | Medium | Paid | Low | **Endpoint deprecated**; replacement is query-based search, which is the current paradigm again |
| Curator/social pre-filters (HN/Lobsters/Reddit APIs, awesome-lists, followed devs' stars) | Feed | Medium (endorsed, but topic-noisy) | High | Free | Low–medium | Popularity bias; hype; topical mismatch; API/ToS changes |
| Dependency/ecosystem monitoring (deps.dev, release notes) | Software | Very high (uses your deps) | Low–medium, bursty | Free | Low | Maintenance noise instead of novel ideas; few deps means quiet days |
| "Similar projects" scanning (comparable repos' changelogs/issues) | Software | High if the comparables list is curated | Medium | Free (GitHub API) | Medium | Choosing comparables is manual; changelog noise |
| Standing monitors (Exa Monitors $2/1k, Parallel Monitor, changedetection.io self-hosted) | Both | Medium-high (dedup + novelty filter in Exa v2) | Reliable, scheduled | Exa/Parallel paid; changedetection free | Low | Query drift (same problem as search); paid-API constraint; API churn (Parallel v1alpha → v1) |

### Inferences
- **Recommended direction (inference):** keep a persistent **candidate reservoir** in SQLite, fed continuously by (a) S2 recommendations seeded from each project's approved papers, (b) deps.dev and release feeds for each repo's dependencies, (c) a short list of curator/social feeds and comparable repos, and (d) optionally changedetection.io watches on specific changelogs or blogs. Score it with a per-project classifier trained on the owner's accept/reject feedback, and reserve 1–2 daily slots for exploration (boundary items). Only the top-k go to the existing card, quote-validation and editorial steps.
- The current web-search path can stay as **one source among several**, used for the "broaden" fallback rather than as the primary generator.
- This is the classic **"candidate generation + ranking" split** used in recommender systems. The novelty here is using structural signals (citations, dependencies, endorsements) for generation instead of keyword search.

### Gaps
- No study was found that directly compares search-then-LLM-filter with graph/learned-ranker pipelines for personal project discovery. The architecture recommendation is an extrapolation from screening and paper-recommendation evidence.
- How many labels per project a ranker needs before it beats LLM judging is unknown for this setting. Scholar Inbox users average 78 positive ratings, and ASReview simulations start from 1 positive and 1 negative but report pool-level work savings, not "precision at 3 per day".

---

## Q4. Evidence: studies, recall/precision numbers, user adoption

### Takeaway
Quantitative evidence exists mainly for **active-learning screening** (WSS@95 of 64–92% across benchmark datasets; NB + TF-IDF best) and **Scholar Inbox** (AUC 86.75, 23k users, 35% monthly active). Citation-map tools have wide academic adoption but only vendor-run, non-rigorous quality comparisons and no APIs. Monitoring APIs (Exa, Parallel) are new (2026) and have no independent evaluations.

### Cited Findings
- Active learning: WSS@95 63.9–92.3%, ATD 1.4–11.7%, NB + TF-IDF best overall; 6 datasets, 42 configurations × 15 runs — [Ferdinands et al. 2023, PMC10280866](https://pmc.ncbi.nlm.nih.gov/articles/PMC10280866/)
- A guideline-development study concluded that active-learning tools such as ASReview can speed up literature screening — [Zenodo PDF](https://zenodo.org/records/5031907/files/Artificial%20intelligence%20supports%20literature%20screening%20in%20medical%20guideline%20development.pdf)
- Seed-vector ranking from 2 relevant seeds: WSS@95 0.904, about a 10× workload reduction. Vendor conflict of interest — [PMC7806440](https://pmc.ncbi.nlm.nih.gov/articles/PMC7806440)
- Scholar Inbox: F1 84.51 / nDCG 85.83 / AUC 86.75; 23k registered users; 8k active in 30 days; 1,233-person user study; 800k-rating public dataset — [arXiv 2504.08385v2](https://arxiv.org/html/2504.08385v2)
- Citation mapping tools: the comparison evidence is vendor or library-guide level only. A vendor test placed Connected Papers high and Litmaps lowest — [paperguide](https://paperguide.ai/blog/litmaps-vs-researchrabbit/); [HKUST guide](https://libguides.hkust.edu.hk/citation-chaining/citation-mapping-tools-comparison)
- Exa Monitors' 87% price cut ($15 → $2 per 1k) in Oct 2026 signals commercial investment in the monitoring paradigm, but there is no accuracy data — [Exa changelog](https://exa.ai/docs/changelog/exa-monitors-launch.md)

### Inferences
- The evidence base most transferable to Source Feed is ASReview plus Scholar Inbox. Both show that a **small amount of explicit owner feedback plus a simple model** is a well-validated way to get precision. That aligns with Source Feed's stated assumption A-lightweight-feedback.
- A cheap internal validation (inference): export past accepted and rejected candidates and run an ASReview-style simulation (ASReview has a simulation mode) to measure how early accepted items would have ranked under NB/TF-IDF or LR-on-embeddings, before building anything.

### Gaps
- The ASReview NMI 2021 headline numbers are unverified here (paywall).
- No adoption or usage numbers were found for Connected Papers, ResearchRabbit, Litmaps or Inciteful.
- No independent evaluations were found for Exa Monitors, Parallel Monitor or GitHub star recommenders.
- Several paradigms in the brief were not investigated in depth within the tool budget: GitHub trending APIs, Papers with Code status, libraries.io, Sourcegraph and specific "hn-digest" tools. They are listed in the table from general knowledge of the paradigm, without verified specifics.
