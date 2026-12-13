# Ranking-Funnel and Feed-Assembly Patterns in Open-Source Recommenders (translated to a single-user, LLM-judged Source Feed)

Scope note: primary code was read directly from GitHub raw files during this session (twitter/the-algorithm `main`, twitter/the-algorithm-ml, gorse-io/gorse `master`, lobsters/lobsters, mastodon/mastodon, ekzhu/datasketch) plus arXiv abstracts and HTML for the LLM-ranking papers. The current twitter/the-algorithm `main` branch has moved well past the March 2023 snapshot (it now includes Phoenix/Grok rescorers), so the file names below are from the current tree. The Twitter 2023 engineering blog post returned HTTP 403 and was not used. The Bluesky docs site redirected and returned an empty page, and the atproto lexicon raw paths returned 404, so Bluesky claims rely only on the feed-generator README.

---

## Q1. How do production feeds structure the funnel (candidate generation, filtering, light ranking, heavy ranking, mixing/diversity, final selection)?

### Takeaway
Every production system studied separates the work into (1) **several independent candidate sources**, unioned together, (2) **hard filters** for eligibility and safety only (seen, blocked, duplicate), (3) **a score** (one number per candidate), (4) **listwise rescoring** for diversity, fatigue and exploration, done by multiplying the score by factors, and (5) **sort and take top-k**. A stage never "fails" the feed. Only the hard filters remove items, and everything else just reorders them.

### Cited Findings
- Twitter's Home Mixer documents the For You pipeline as: Candidate Generation (Earlybird search index, User Tweet Entity Graph, CR Mixer, Follow Recommendations Service) → Feature Hydration ("~6000 features") → Scoring and Ranking (ML model) → Filters and Heuristics (Author Diversity, Content Balance in-network vs out-of-network, Feedback fatigue, Deduplication / previously seen Tweets removal, Visibility Filtering) → Mixing (Ads, Who-to-follow, Prompts) → Serving. It is built on "Product Mixer, our custom Scala framework that facilitates building feeds of content." — [home-mixer README](https://github.com/twitter/the-algorithm/blob/main/home-mixer/README.md)
- The candidate sources are separate pipeline configs, unioned before scoring: `ScoredTweetsInNetworkCandidatePipelineConfig`, `ScoredTweetsTweetMixerCandidatePipelineConfig`, `ScoredTweetsUtegCandidatePipelineConfig`, `ScoredTweetsFrsCandidatePipelineConfig`, scored by `ScoredTweetsScoringPipelineConfig`. — [home-mixer README](https://github.com/twitter/the-algorithm/blob/main/home-mixer/README.md)
- Heavy ranker: a parallel MaskNet that outputs several engagement probabilities (fav, retweet, reply, good_click, negative_feedback_v2, report and others). "The outputs of the model are combined into a final model score by doing a weighted sum across the predicted engagement probabilities." The April 2023 weights included reply 13.5, reply_engaged_by_author 75.0, negative_feedback_v2 −74.0 and report −369.0. The heavy ranker is "one of the final stages of the funnel, succeeded primarily by a set of filtering heuristics." — [the-algorithm-ml recap README](https://github.com/twitter/the-algorithm-ml/blob/main/projects/home/recap/README.md)
- After scoring, `HeuristicScorer` builds one list of rescorers and applies them all as a **product of multiplicative factors**: `val scaleFactor = rescorers.map(_(query, candidate)).product`, then `score * scaleFactor`. The list includes `RescoreOutOfNetwork`, `RescoreReplies`, `ContentExplorationListwiseRescoringProvider`, `AuthorBasedListwiseRescoringProvider`, `ImpressedAuthorDecayRescoringProvider`, `CandidateSourceDiversityListwiseRescoringProvider`, `GrokSlopScoreRescorer`, `RescoreFeedbackFatigue` and `MultimodalEmbeddingRescorer`. — [HeuristicScorer.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/HeuristicScorer.scala)
- Quality concerns such as "slop" are also implemented as a rescorer (`GrokSlopScoreRescorer`) inside that multiplicative chain, not as a pass/fail gate. — [HeuristicScorer.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/HeuristicScorer.scala)
- Final-assembly selectors in the tree include `DebunchCandidates`, `KeepBestOutOfNetworkCandidatePerAuthorPerSuggestType`, `KeepTopKCandidatesPerCommunity`, `ScoreAveragingPositionSelector` and `RemoveDuplicateCandidatesOutsideModule`. These are per-group caps and interleaving steps that run after scoring. — [the-algorithm repo tree, home_mixer selector/ dirs](https://github.com/twitter/the-algorithm/tree/main/home-mixer/server/src/main/scala/com/twitter/home_mixer)
- Gorse uses the same funnel. Several "recommenders" generate candidates (`latest`, `collaborative`, `non-personalized/most_starred_weekly`, `item-to-item/neighbors`, `user-to-user/neighbors`), and `[recommend.ranker]` reranks them. The ranker `type` can be `none`, `fm` (factorization machines), `reranker` (an external LLM rerank API) or `decision`. — [gorse config.toml](https://github.com/gorse-io/gorse/blob/master/config/config.toml)
- Gorse now ships an **LLM listwise reranker** option. Its query template is "Given a user is interested in the following repositories: {% for repo in feedback %}… Please sort repositories by the user's interests." The default model is `qwen3-rerank`. It also has a pointwise "decision" variant whose per-item template is "Would the user be interested in this repository?" — [gorse config.toml](https://github.com/gorse-io/gorse/blob/master/config/config.toml)
- Bluesky splits the feed generator from the rest of the system. The generator returns only a **skeleton**, "in its simplest form is a list of post URIs", each with a `post` and an optional `reason`, plus an opaque cursor ("treated as an opaque value and fully at the Feed Generator's discretion"). "For now, the PDS handles hydration itself." — [bluesky-social/feed-generator README](https://github.com/bluesky-social/feed-generator)

### Inferences (translation to Source Feed)
- Source Feed's current design (relevance gate → draft → passage validation → editorial gate, each pass/fail) is the opposite of all of these systems. In production, removal is limited to cheap, objective **eligibility filters**. Everything subjective ("how relevant", "how useful", "how novel") becomes a **score or multiplier**, and the feed is the top-k of the final ordering.
- A single-user mapping:
  1. **Candidate sources (fan-out):** one function per source type (RSS, GitHub releases, papers, HN, and so on). Each is tagged with `source_type` and `project_question_id`, like Twitter's `ServedType` and `SourceSignal`.
  2. **Hard filters only:** already shown, duplicate cluster, owner-blocked source, broken URL. Keep a `FilterResult(kept, removed)`-style log so you can see why items died.
  3. **Light ranker:** a cheap embedding-similarity or keyword score against each project question. Use it to cut hundreds of items down to about 30–50 for the LLM.
  4. **Heavy ranker:** an LLM listwise or pairwise ranking of the shortlist per question (see Q2). Its output is an order, not pass/fail.
  5. **Rescoring factors:** multiply in novelty, source diversity, owner feedback fatigue and exploration bonuses.
  6. **Selection:** apply per-question and per-source caps, then take the top N, where N is the daily target.
  7. **Expensive steps (draft, passage validation) run only on the selected top N plus a few spares.** A validation failure promotes the next item instead of reducing the count.
- Twitter's `GrokSlopScoreRescorer` is a direct precedent for turning "editorial support" into a **multiplier** (for example ×0.3 for weak support) rather than a gate.

### Gaps
- I did not read the Earlybird light-ranker code (`src/python/twitter/deepbird/projects/timelines/scripts/models/earlybird/README.md` exists in the tree) or the exact candidate counts per source. The often-quoted figures of "~1500 candidates" and "50/50 in-network split" come from the 2023 blog post, which returned 403, so they are unverified here.
- The `ScoredTweetsParam` values for the decay factors and floors in the current tree were not read. Only the hard-coded constants in `AuthorDiversityDiscountProvider` are cited.

---

## Q2. Why rank and take top-k instead of gating on absolute thresholds? Evidence on LLM pointwise calibration vs listwise/pairwise

### Takeaway
LLM pointwise scores are hard to compare across separate prompts. A fixed cutoff therefore behaves erratically: some days 12 of 19 items fail, other days everything passes. Relative ranking (listwise or pairwise) avoids the problem because it only needs "A is better than B". The 2025 "Likert or Not" paper complicates this: pointwise scoring on a fine-grained scale (around 11 points) nearly matches listwise. The safest design ranks first and uses absolute scores only as a low floor for "clearly irrelevant".

### Cited Findings
- PRP (Qin et al., "Large Language Models are Effective Text Rankers with Pairwise Ranking Prompting") on pointwise ranking: "ranking requires LLMs to output calibrated prediction probabilities before sorting", which "is not only very difficult to achieve across prompts". Also, "pointwise methods will not work for generation API, which is common, such as GPT-4." — [arXiv 2306.17563 (HTML)](https://arxiv.org/html/2306.17563)
- PRP on listwise failure modes: "Missing: When LLMs only outputs a partial list of the input documents." "Repetition: LLMs output the same document more than once." "The same list of documents have different output rankings when they are fed in with different order", and "the results are highly sensitive to input ordering." — [arXiv 2306.17563 (HTML)](https://arxiv.org/html/2306.17563)
- PRP costs: all-pairs comparison is O(N²) LLM calls. Heapsort brings it to O(N log N). "PRP-Sliding-K has favorable time complexity but may have high dependency on input order", and "we can perform K passes, where K is small, even if thousands of documents are ranked." — [arXiv 2306.17563 (HTML)](https://arxiv.org/html/2306.17563)
- PRP results: on Flan-UL2 (20B), PRP "performs favorably with the previous best approach in the literature," which is GPT-4-based with an estimated 50x larger model. It beats InstructGPT (175B) "by over 10% for all ranking metrics", and on seven BEIR tasks it beats ChatGPT by 4.2%. — [arXiv 2306.17563](https://arxiv.org/abs/2306.17563)
- RankGPT (Sun et al.): "properly instructed LLMs can deliver competitive, even superior results to state-of-the-art supervised methods" on passage ranking using permutation (listwise) generation. With "a permutation distillation scheme", "a distilled 440M model outperforms a 3B supervised model on the BEIR benchmark." The authors also built NovelEval to test ranking on knowledge the model has not seen. — [arXiv 2304.09542](https://arxiv.org/abs/2304.09542)
- Counterpoint: "Likert or Not" (2025) says "The current research community consensus is that listwise ranking yields superior performance". Its finding is that pointwise scoring on a fine-grained ordinal scale nearly matches listwise, with the gap statistically insignificant for many LLM/benchmark combinations. It tested four LLMs, eight BEIR/TREC-DL datasets and two proprietary post-cutoff datasets. — [arXiv 2505.19334](https://arxiv.org/abs/2505.19334)
- Two more papers argue pointwise LLM rankers have a calibration gap. These come from search-result summaries and were not read in full:
  - RankSteer: ranking information in hidden states is not fully captured by the scalar output. — [arXiv 2602.03422](https://arxiv.org/pdf/2602.03422)
  - PAGC: general LLM training leaves pointwise scores short of ranking-grade calibration; it adds global context to fix this. — [arXiv 2506.10859](https://arxiv.org/html/2506.10859v1)
- SCaLR builds a listwise reranker that also outputs explicit relevance scores, calibrated with self-generated pointwise scores, to get global comparability across sliding windows. — [arXiv 2411.04602](https://arxiv.org/abs/2411.04602)
- Production systems that do use absolute thresholds, such as Mastodon trends, are surfaces that are **allowed to be empty**. Mastodon's trending statuses use `threshold: 5`, `review_threshold: 3`, `score_halflife: 1.hour` and `decay_threshold: 0.3`. Items under the threshold score 0 and are deleted from trends: `to_delete = items.filter { |(score, _)| score < options[:decay_threshold] }`. — [mastodon app/models/trends/statuses.rb](https://github.com/mastodon/mastodon/blob/main/app/models/trends/statuses.rb)
- Twitter's heavy ranker outputs probabilities but uses them only to build a weighted-sum score for **sorting**. Even negatives (report weight −369) push items down rather than out. — [the-algorithm-ml recap README](https://github.com/twitter/the-algorithm-ml/blob/main/projects/home/recap/README.md)

### Inferences (translation to Source Feed)
- The run where 12 of 19 died at the relevance gate is the expected symptom of a pointwise threshold on an uncalibrated judge. The judge's internal "6/10" moves with prompt wording, batch makeup and candidate phrasing.
- Recommended pattern ("rank, then floor"):
  1. Rank each project question's shortlist with **one listwise prompt** (around 20 items fits in context). Shuffle the input order and run it twice, or use a sliding window, to reduce the order sensitivity PRP describes. Then combine the two runs, for example by summing each item's rank across runs (Borda count).
  2. Validate the output: every ID appears exactly once. This guards against PRP's "missing" and "repetition" failures.
  3. Use pointwise scoring only for a **low absolute floor**, such as "is this about the question at all? yes/no". If pointwise grades are needed, use a fine-grained 0–10 scale with anchored rubric descriptions, following "Likert or Not".
  4. Take the top-k per question. A threshold can decide which **badge** an item gets ("strong" vs "reserve") instead of whether it appears.
- For tiny candidate counts (under about 20 per question), full pairwise comparison is affordable (190 pairs for 20 items) and is the most robust option. For 50 or more items, use a sliding window or heapsort.
- Mastodon shows when thresholds are appropriate: on surfaces where emptiness is acceptable. Source Feed has a fill target (around 5 or more items a day), so thresholds should not decide inclusion.

### Gaps
- I found no study that directly measures LLM pointwise score drift across days or batches in a personal-feed setting. The calibration claims come from IR benchmarks.
- The full texts of RankSteer, PAGC and SCaLR were not read. Their claims are from search-result summaries and the abstract pages.

---

## Q3. How do systems backfill when candidates are scarce?

### Takeaway
Filling the feed is designed in, not left to hope. Systems keep **fallback candidate sources** (latest, popular, item-similar, evergreen) that switch on when the primary pool runs dry. Some can also **re-admit previously seen items with decayed weight**.

### Cited Findings
- Gorse: `[recommend.fallback] recommenders = ["item-to-item/neighbors", "latest"]`. "The fallback recommenders are used when cached recommendation drained out. The default values is ["latest"]." — [gorse config.toml](https://github.com/gorse-io/gorse/blob/master/config/config.toml)
- Gorse replacement: `enable_replacement` "Replace historical items back to recommendations", with `positive_replacement_decay = 0.8` and `read_replacement_decay = 0.6` ("Decay the weights of replaced items from positive feedbacks / read feedbacks"). — [gorse config.toml](https://github.com/gorse-io/gorse/blob/master/config/config.toml)
- Gorse non-personalized leaderboards act as an always-available pool: `name = "most_starred_weekly"`, `score = "count(feedback, .FeedbackType == 'star')"`, `filter = "(now() - item.Timestamp).Hours() < 168"`. — [gorse config.toml](https://github.com/gorse-io/gorse/blob/master/config/config.toml)
- Twitter has a dedicated `ScoredTweetsBackfillCandidatePipelineConfig`. It is a `PassthroughCandidateSource` that pulls `TimelineServiceTweetsFeature` (the existing timeline). Gates control when it runs, including `NonEmptySeqFeatureGate(TimelineServiceTweetsFeature)` and `EmptySeqFeatureGate(CachedScoredTweetsFeature)`, so it fires only when there is no cached scored set. It applies only light filters (`ReplyFilter`, `HasAuthorFilter`). — [ScoredTweetsBackfillCandidatePipelineConfig.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/candidate_pipeline/ScoredTweetsBackfillCandidatePipelineConfig.scala)
- Twitter has **evergreen** retrieval sources with their own rescorers: `EvergreenDeepRetrievalListwiseRescoringProvider` and `EvergreenDeepRetrievalCrossBorderListwiseRescoringProvider`. — [HeuristicScorer.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/HeuristicScorer.scala)
- Twitter adapts parameters for users with little data. `AuthorBasedListwiseRescoringProvider` checks `isSmallFollowGraph` (followed users ≤ `MinFollowed = 50`) and then uses `SmallFollowGraphAuthorDiversityDecayFactor` and `SmallFollowGraphAuthorDiversityFloor` instead of the normal values. In other words, it relaxes diversity penalties when the pool is thin. — [AuthorBasedListwiseRescoringProvider.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/AuthorBasedListwiseRescoringProvider.scala)

### Inferences (translation to Source Feed)
- Turn the existing "reserve" into a **tiered candidate-source cascade** with explicit triggers (a fallback chain, like Gorse's `fallback`):
  - Tier 0: fresh items matched to explicit project questions.
  - Tier 1: fresh items matched to the project in general, not to a specific question.
  - Tier 2: an **evergreen pool** of high-quality items found earlier but never shown, or ranked just below the cut (spares), stored with their scores and decayed by age.
  - Tier 3: **replacement**. Re-surface previously shown items that the owner rated positively, but only with a "revisit" framing and a decay factor (Gorse uses 0.8).
- Rule: run Tier N+1 only if the selected count is still below the target after Tier N. Label each item's tier in the UI, like Twitter's `ServedType`, so the owner knows a backfill item is a backfill item.
- Relax constraints as tiers go down, following Twitter's small-follow-graph pattern: loosen per-source caps and the novelty penalty before dropping below the target count. Never relax the hard filters (duplicate, blocked, already shown in the last N days).
- Store every candidate that was ranked but not selected, with its rank and score. These are tomorrow's evergreen pool, so work done today is never wasted.

### Gaps
- I did not find the Twitter code that enforces a minimum served count. `DropMaxCandidatesFilter` caps from above. How Twitter guarantees a minimum is not shown in the files read.

---

## Q4. How are filters (safety/eligibility) separated from ranking (preference)?

### Takeaway
Filters are separate, named, boolean components that return `(kept, removed)` and cover objective eligibility only: already seen, blocked or muted, duplicate, missing author. Preference, quality and diversity live in scorers. Even "negative" signals such as owner dislike usually become multipliers, not removals.

### Cited Findings
- Twitter filter interface: `PreviouslySeenTweetsFilter extends Filter[...]` returns `FilterResult(kept = ..., removed = ...)`. Its only logic is membership: `seenTweetIds.contains(tweetId) || engagedTweetIds.contains(tweetId) || bloomFilters.exists(filter => filter.mayContain(tweetId))`. — [PreviouslySeenTweetsFilter.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/functional_component/filter/PreviouslySeenTweetsFilter.scala)
- Other filters in the tree: `AuthorDedupFilter`, `ClusterBasedDedupFilter`, `MediaDeduplicationFilter`, `QuoteDeduplicationFilter`, `RetweetDeduplicationFilter`, `PreviouslyServedTweetsFilter`, `PreviouslyServedAncestorsFilter`, `FeedbackFatigueFilter` and `DropMaxCandidatesFilter`. — [the-algorithm repo tree](https://github.com/twitter/the-algorithm/tree/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/functional_component/filter)
- Visibility filtering (blocked or muted authors, NSFW settings) is listed as its own stage, apart from scoring. — [home-mixer README](https://github.com/twitter/the-algorithm/blob/main/home-mixer/README.md)
- Twitter's `HeuristicScorer` has `EnableNoNegHeuristicParam`. When the score is below `Epsilon`, the rescorer multipliers are not applied (`if (score < Epsilon && noNegHeuristic) score else score * scaleFactor`). This keeps the adjustment math separate from the base relevance score. — [HeuristicScorer.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/HeuristicScorer.scala)
- Mastodon separates review and safety from score: `allowed: status.trendable?`, and only `StatusTrend.allowed` items are shown publicly. Score is computed regardless of approval. — [mastodon trends/statuses.rb](https://github.com/mastodon/mastodon/blob/main/app/models/trends/statuses.rb)

### Inferences (translation to Source Feed)
- "Passage validation" is really two different things and should be split:
  - (a) A **factual-integrity filter**: does the cited passage exist at the URL? This is objective, so it is a legitimate removal filter. When it removes an item, the next-ranked item takes its place.
  - (b) **How strongly the passage supports the claim**. This is preference or quality, so it should be a multiplier or tie-breaker.
- "Editorial support" should also become a scorer, not a gate, unless it detects something objectively disqualifying (paywall, dead link, off-topic language).
- Log filter removals and scorer adjustments separately per run. A dashboard line such as "19 candidates: 2 filtered (seen), 17 ranked, top 5 selected" makes fill failures diagnosable.

### Gaps
- None material for the single-user translation.

---

## Q5. How do they encode novelty / "already seen" and diversity (including near-duplicate detection)?

### Takeaway
There are three separate mechanisms:
1. **Exact "seen" exclusion**: a set or Bloom filter of shown IDs, used as a hard filter.
2. **Soft repetition decay**: an exponential discount with a floor for the k-th item from the same author, source or topic, and for entities already shown recently.
3. **Near-duplicate clustering**: MinHash/LSH or embedding clusters, collapsed to one representative per cluster.

MMR is the classic formula for greedy "relevance minus redundancy" selection.

### Cited Findings
- **Exponential decay with a floor**, used in many places at Twitter: `AuthorDiversityDiscountProvider` with `Decay = 0.5`, `Floor = 0.25`, `discount(position) = (1 - Floor) * Math.pow(Decay, position) + Floor`, applied to candidates grouped by author and sorted by score descending. The best item from an author keeps ×1.0, the second gets ×0.625, the third ×0.4375, and so on toward 0.25. Items are never zeroed. — [DiversityDiscountProvider.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/DiversityDiscountProvider.scala)
- **Candidate-source diversity**: the same formula, grouped by `(ServedType, SourceSignal)`, which is the retrieval source plus the reason. In-network items are exempt (`case hmt.ServedType.ForYouInNetwork => 1.0`). — [CandidateSourceDiversityListwiseRescoringProvider.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/CandidateSourceDiversityListwiseRescoringProvider.scala)
- **Cross-session novelty**: `ImpressedAuthorDecayRescoringProvider` counts how many tweets from each author the user has already seen (`calculateAuthorImpressionFrequencies`) and shifts the decay index: `effectiveIndex = index + authorFreq.getOrElse(authorId, 0)`. Authors you saw yesterday start today already discounted. — [ImpressedAuthorDecayRescoringProvider.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/ImpressedAuthorDecayRescoringProvider.scala)
- Twitter also has cluster-based "impressed" rescoring (`ImpressedMediaClusterBasedListwiseRescoringProvider`, `ImpressedImageClusterBasedListwiseRescoringProvider`), embedding-based `MultimodalEmbeddingRescorer` and a `ClusterBasedDedupFilter`. This is novelty measured by **semantic cluster**, not only exact ID. — [HeuristicScorer.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/HeuristicScorer.scala); [filter dir](https://github.com/twitter/the-algorithm/tree/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/functional_component/filter)
- Exact seen-set exclusion uses a Bloom filter plus an explicit seen-ID list plus recently engaged IDs. — [PreviouslySeenTweetsFilter.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/functional_component/filter/PreviouslySeenTweetsFilter.scala)
- Time decay in community rankers:
  - Lobsters: `calculated_hotness` = `-((order * sign) + base + (created_at.to_f / HOTNESS_WINDOW))`, with `order = Math.log([(score + 1).abs + cpoints, 1].max, 10)`, `HOTNESS_WINDOW = 60 * 60 * 22`, and `base` adding per-tag `hotness_mod`. Age adds linearly while votes add logarithmically, and tags can boost or penalize topics. — [lobsters app/models/story.rb](https://github.com/lobsters/lobsters/blob/master/app/models/story.rb)
  - Mastodon trends: a chi-square-like surprise score `((observed - expected)**2) / expected`, multiplied by `0.5**(age / score_halflife)` with `score_halflife: 1.hour`. — [mastodon trends/statuses.rb](https://github.com/mastodon/mastodon/blob/main/app/models/trends/statuses.rb)
- Near-duplicate tooling: datasketch provides `MinHash` (Jaccard estimate), `MinHash LSH` (Jaccard threshold queries), `MinHash LSH Forest` (top-k) and `MinHash LSH Ensemble` (containment threshold). `MinHashLSH` chooses bands and rows by minimizing a weighted sum of false-positive and false-negative probability (`_optimal_param(threshold, num_perm, false_positive_weight, false_negative_weight)`). — [datasketch README](https://github.com/ekzhu/datasketch); [datasketch lsh.py](https://github.com/ekzhu/datasketch/blob/master/datasketch/lsh.py)
- MMR (Carbonell & Goldstein, SIGIR 1998) greedily selects the item that maximizes λ·Sim(item, query) − (1−λ)·max Sim(item, already selected). — [ACM DL 10.1145/290941.291025](https://dl.acm.org/doi/10.1145/290941.291025) (well-known reference, not re-fetched this session)

### Inferences (translation to Source Feed)
- **Novelty vs "old advice"** works on three levels:
  1. A hard filter on exact URLs or IDs shown before.
  2. A near-duplicate filter. At tens to hundreds of items a day, skip MinHash and simply embed each candidate's claim or summary, then compare cosine similarity against (a) today's other candidates and (b) the last 60–90 days of shown items. Collapse clusters above about 0.9 to the best item, which is "cluster dedup".
  3. A **soft novelty multiplier** for "same idea as something shown before" in the roughly 0.75–0.9 similarity band, using Twitter's decay-with-floor so a genuinely better version can still win: `factor = (1-floor)*decay^k + floor`, where k is the count of prior shown items in that cluster (the `ImpressedAuthorDecay` idea applied to topics).
- **Diversity** across projects, sources and questions: apply the same decay grouped by `project`, `source_domain` and `question_id`. Alternatively, run MMR greedy selection over the final ordering with λ ≈ 0.7, using embeddings for similarity. With N ≈ 5–10, MMR costs essentially nothing.
- An LLM can also judge novelty listwise: "Here are the last 20 items shown for this project; rank today's candidates by how much new information they add." Use that rank as a multiplier input, not as a gate.
- Lobsters' per-tag `hotness_mod` maps to per-project or per-question priority weights the owner can tune.

### Gaps
- I did not read the `ClusterBasedDedupFilter` implementation, so the clustering source (SimClusters vs embeddings) is unverified.
- I found no OSS DPP (determinantal point process) implementation in a production feed during this session. DPP is not covered with code citations.

---

## Q6. How is explicit feedback turned into signal at small data volume? (including cold start and explore/exploit)

### Takeaway
At small scale, production systems do not train on explicit feedback. They turn it into **time-bounded multiplicative discounts or boosts keyed on entities**: "see fewer" from an author or source lowers its multiplier, and the effect fades back over time. Cold start is handled with non-personalized pools (latest or popular) and explicit exploration slots that sit outside the main competition.

### Cited Findings
- Twitter `FeedbackFatigueScorer`:
  - It runs only `onlyIf` the user has feedback history.
  - It considers only `SeeFewer` feedback within `DurationForDiscounting = 140.days`, grouped by engagement type (Tweet author, Like, Follow, Retweet).
  - The multiplier ranges from `ScoreMultiplierLowerBound = 0.2` to `ScoreMultiplierUpperBound = 1.0` in `ScoreMultiplierIncrementsCount = 4` steps over 140 days. So fresh "see fewer" feedback gives ×0.2, and it recovers stepwise to ×1.0 by 140 days.
  - It is applied as `score.map(_ * multiplier)`, a down-weight, not removal.
  — [FeedbackFatigueScorer.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/functional_component/scorer/FeedbackFatigueScorer.scala)
- A related `DismissFatigueGate` and `FeedbackFatigueFilter` exist alongside the scorer. — [the-algorithm repo tree](https://github.com/twitter/the-algorithm/tree/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/functional_component)
- Heavy-ranker negative feedback carries large negative weights (`negative_feedback_v2: -74.0`, `report: -369.0`) versus `fav: 0.5`. Explicit negative signals dominate weak positive ones by about 150x. — [the-algorithm-ml recap README](https://github.com/twitter/the-algorithm-ml/blob/main/projects/home/recap/README.md)
- Gorse feedback typing:
  - `positive_feedback_types = ["star","like","read>=3"]`. Note that "read≥3" turns repeated implicit reads into a positive signal.
  - `read_feedback_types = ["read"]` marks items as seen but not positive.
  - `positive_feedback_ttl` expires old positives.
  - `context_size = 100` uses only the latest 100 feedbacks for online recommendations.
  — [gorse config.toml](https://github.com/gorse-io/gorse/blob/master/config/config.toml)
- Gorse's LLM reranker builds the user profile simply by **listing the user's positively rated items in the prompt** (`{% for repo in feedback %} - {{ repo.Comment }}`). This is the "in-context few-shot preference" approach, which needs no training data. — [gorse config.toml](https://github.com/gorse-io/gorse/blob/master/config/config.toml)
- Exploration in Twitter appears as distinct served types (`ForYouContentExploration`, `ForYouContentExplorationTier2`, `ForYouUserInterestSummary`, and others) with their own rescoring, so the quantity of exploration items is controlled separately. With `EnableContentExplorationCandidateMaxCountParam` on, exploration items get a ×0.0001 factor, which effectively caps them out of the main ranking so they can be placed by other logic. — [ContentExplorationListwiseRescoringProvider.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/ContentExplorationListwiseRescoringProvider.scala)
- Cold start in Gorse: `latest` and non-personalized leaderboards need no user history and are the default fallback. — [gorse config.toml](https://github.com/gorse-io/gorse/blob/master/config/config.toml)
- Cold start in Twitter: small-follow-graph users (≤50 followed) get separate diversity parameters. — [AuthorBasedListwiseRescoringProvider.scala](https://github.com/twitter/the-algorithm/blob/main/home-mixer/server/src/main/scala/com/twitter/home_mixer/product/scored_tweets/scorer/AuthorBasedListwiseRescoringProvider.scala)

### Inferences (translation to Source Feed)
- **Explicit owner feedback → entity multipliers with decay** (FeedbackFatigue pattern):
  - Store each thumbs-down with `(source_domain, author, project, question, topic-cluster, timestamp)`.
  - Multiplier = 0.2 when fresh, recovering linearly or stepwise to 1.0 over around 60–140 days. Thumbs-up gives a symmetric boost (for example ×1.5 decaying to 1.0).
  - Multiply into the score. Do not filter, unless the owner explicitly said "never show this source", which is a hard block filter.
- **Explicit feedback → in-context examples** (Gorse LLM reranker pattern): include the last approximately 10 liked and 10 disliked items per project, as short summaries, in the listwise ranking prompt. This is the most data-efficient way to use tens of labels, and it needs no training.
- **Explore/exploit at N≈5/day:** reserve one slot (around 15–20% of the feed) for exploration. Fill it from an under-tested source or question, chosen by a simple per-source Beta(successes+1, failures+1) Thompson sample, where success means a thumbs-up or open. Mark it in the UI as "exploration", as Twitter does with `ServedType`. This keeps exploration from competing with, or polluting, the main ranking.
- **Cold start for a new project or question:** no feedback yet. Rely on the explicit question text as the "query" for listwise ranking, plus Tier 2/3 evergreen backfill, and give the new question extra exploration slots for its first week.
- Use separate feedback types like Gorse: "shown" (read) ≠ "useful" (positive) ≠ "not useful" (negative). Only shown items feed the novelty decay. Only explicit labels feed the preference multipliers.

### Gaps
- I found no OSS small-scale personal recommender that implements Thompson sampling or epsilon-greedy in code during this session. The bandit suggestion above is standard practice, not a cited OSS implementation.
- Bluesky's interaction-feedback API (feed generators receiving "show more" or "show less" interactions) could not be verified: the docs page returned empty and the lexicon raw paths returned 404. The details are omitted.
- Hacker News's ranking formula has no official open-source code (HN's Arc source is not current), so it is not cited here. Lobsters and Mastodon serve as the verified community-ranking examples.
