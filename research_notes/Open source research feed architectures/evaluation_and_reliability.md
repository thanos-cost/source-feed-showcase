# Evaluation, Judge Calibration, and Reliability Practices for LLM Pipelines (applied to Source Feed)

Scope note: research done 2026-11-26. Sources are tool docs, practitioner writing (Hamel Husain/Shreya Shankar, Eugene Yan), and papers. Several page dates show 2026 modification dates (Hamel's posts are maintained living documents). Where I could not verify a claim from a primary source it is in Gaps.

## Q1. What is the minimum effective eval loop (error analysis on traces -> labeled set -> per-stage evals -> judge alignment)?

### Takeaway
Practitioners agree the loop begins with reading real traces by hand, not with building infrastructure or running more live cycles. The steps: open-code about 30-100 traces, group the notes into a failure taxonomy (axial coding), fix the obvious failures, then write code assertions where a rule can catch the failure. Build binary, per-failure-mode LLM judges only for failures that remain, and validate each judge against human labels using TPR/TNR on held-out splits. Source Feed's "run live, observe, fix narrowly, repeat" cycle skips the trace-reading and labeled-set steps, so each fix is anchored to one observed failure rather than a measured failure rate.

### Cited Findings
- **Start with error analysis, not infrastructure.** Review 20-50 outputs (about 30 minutes) whenever you make significant changes. — [Husain & Shankar, "AI Evals FAQ" (pub. 2026-09-18 per page)](https://hamel.dev/blog/posts/evals-faq/)
- **Four-step error analysis:** build a dataset of traces, open-code notes, axially code them into a failure taxonomy, then refine iteratively. Annotate at least 30 traces yourself. Review at least 100 diverse traces, or keep going until new failure modes stop appearing. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Don't write the rubric before you look.** Hold off until you've reviewed examples, because criteria drift and rubrics make reviewers miss problems outside them. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Criteria drift has empirical support.** In the EvalGen study, grading outputs is how people discover their criteria, and participants went back and changed earlier grades. "Evaluation criteria cannot be fully specified before humans judge outputs." Some criteria depend on the specific outputs observed. — [Shankar et al., "Who Validates the Validators?", UIST 2024, arXiv 2404.12272](https://arxiv.org/abs/2404.12272); [NSF PAR copy](https://par.nsf.gov/servlets/purl/10646607)
- **Log non-model problems too.** Missing features and broken integrations belong in the log, with root-cause analysis deferred until you prioritize. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/) (relevant here: some Source Feed failures may be fetch/parse problems, not LLM quality)
- **Prefer code assertions.** Use them whenever a rule can detect the failure, and reserve LLM judges for failures that need judgment. Build one judge per failure mode, not one overall-quality judge. Don't build evaluators for every failure; reserve them for failures that persist after prompt fixes. Write evaluators for failures you observe, not ones you imagine. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Binary pass/fail over 1-5 Likert.** Binary forces decisions and gives more consistent labels. Report a "pass all" rate with drill-down into each check. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Distrust a 100% pass rate.** It may mean the evals aren't challenging the system. Retire evals that always pass. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Cadence:** re-run analysis after major changes, review 10-20 traces weekly between cycles (focusing on outliers), and expect a full cycle to take 2-4 weeks. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Name one domain expert as the final arbiter of quality.** For a personal app, that is the user. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/); [Husain, "Using LLM-as-a-Judge" (pub. 2024-10-29, mod. 2026-09-01)](https://hamel.dev/blog/posts/llm-judge/)
- **Critique shadowing**, in order:
  1. Find the principal domain expert.
  2. Build a diverse dataset (about 30 examples to start).
  3. Collect pass/fail labels, each with a written critique.
  4. Fix obvious errors first and re-review.
  5. Build a judge prompt that uses the critiques as few-shot examples.
  6. Measure agreement on dev/test splits, freezing the prompt before the single test run.

  The Honeycomb example took 3 iterations to exceed 90% agreement. — [Husain, LLM-as-a-Judge](https://hamel.dev/blog/posts/llm-judge/)
- **Sources of examples:** sample from random draws, clustering, outlier detection, classifier flags, and negative feedback, and keep some random traces in every batch. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Make review fast:** show intermediate facts with source links, render outputs in familiar formats, and add keyboard shortcuts and progress indicators to review tools. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Golden dataset tooling:**
  - Langfuse datasets can be created directly from production traces ("Add to dataset", or `dataset.createItem` in JS/TS).
  - Items keep `sourceTraceId`/`sourceObservationId` back-links.
  - Every add, update, delete, or archive creates a new dataset version, and experiments (`runExperiment` in JS/TS) run against a fixed version for reproducibility.

  — [Langfuse docs, Datasets](https://langfuse.com/docs/evaluation/dataset-runs/datasets)
- **How research-agent projects evaluate themselves:**
  - PaperQA2 (LitQA2) reports both *precision* (correct among questions answered) and *accuracy* (correct among all questions). It allows an "insufficient information" answer, scores by matching the cited source DOI, and keeps a held-out validation set (248 questions = 147 initial + 101 validation) to check overfitting. Results: 85.2% ±1.1 precision, 66.0% ±1.2 accuracy over 3 runs. — [Skarlinski et al., PaperQA2, arXiv 2409.13740](https://arxiv.org/html/2409.13740v2)
  - STORM evaluates each stage separately. Outlines are scored with heading soft recall and heading entity recall. Articles are scored with ROUGE, entity recall, and rubric grading by prometheus-13b. The dataset is FreshWiki, recent articles chosen to avoid training-data leakage. — [Shao et al., STORM, arXiv 2402.14207](https://arxiv.org/html/2402.14207v2)

### Inferences
- **Minimal loop for Source Feed:**
  - (a) One live run that persists every stage's inputs and outputs, including text (see Q4).
  - (b) Read 50-100 items across stages in a simple review UI or spreadsheet, writing free-text notes.
  - (c) Cluster the notes into about 5-10 failure modes and attribute each to a stage.
  - (d) Turn the deterministic ones (schema violations, a passage not found verbatim in the source, missing fields) into code assertions.
  - (e) Hand-label pass/fail on each LLM gate's decisions (relevance, passage validation, support judging) for about 100 items per gate.
  - (f) Replay each stage offline against the frozen inputs to measure each change.
- **This replaces the "0 of 3 Research, 2 of 5 Feed" whole-pipeline acceptance metric.** That number is too small and too entangled to learn from. You get a per-stage failure rate on a fixed set.
- **PaperQA2's precision/accuracy split fits Source Feed's gates.** A gate that abstains (rejects) a lot can have high precision but low accuracy. Tracking both shows whether quality problems come from over-rejection or from bad acceptances.
- **STORM's per-stage metrics show the pattern:** each stage gets its own metric, so you can see which stage degrades.

### Gaps
- I did not read the paper-qa or STORM repo eval code directly. The descriptions come from the papers.
- I found no published eval loop written specifically for a single-developer personal feed. The recommendation above is extrapolated from the general practitioner guidance.

## Q2. LLM-as-judge calibration against human labels, and threshold tuning

### Takeaway
LLM judges show measurable position, verbosity, self-preference, and leniency biases. Pointwise numeric scores cluster and are poorly calibrated, and raw agreement or correlation can hide that a judge misses most real defects. The recommended fixes:
- Use binary judges per failure mode.
- Measure TPR/TNR (or Cohen's κ) against human labels on held-out splits.
- If numeric scores must be kept, use probability-weighted scores and pick thresholds empirically from labeled data rather than by intuition.

### Cited Findings
- **MT-Bench biases (Zheng et al. 2023):**
  - Position bias: about 50% of the time for gpt-3.5, about 70% for claude-v1.
  - Verbosity: claude-v1 and gpt-3.5 preferred padded, longer answers more than 90% of the time.
  - Self-enhancement: about +10% win rate for gpt-4 judging itself, about +25% for claude-v1.
  - Agreement: gpt-4 matched experts 85% of the time (ties excluded), vs. 81% human-human.

  — summarized in [Eugene Yan, "Evaluating the Effectiveness of LLM-Evaluators" (2024-08-18)](https://eugeneyan.com/writing/llm-evaluators/)
- **"Judging the Judges" (Thakur et al. 2024):** gpt-4 reached κ=0.84 and llama-3-70b κ=0.79, vs. human-human 0.97. llama-3-8b had 80% raw agreement but κ of only 0.62, showing that raw agreement overstates quality. — [Yan](https://eugeneyan.com/writing/llm-evaluators/)
- **Correlation can be over-optimistic:** in UMBRELA, κ was 0.3-0.5 while Kendall τ/Spearman ρ were 0.8-0.9. — [Yan](https://eugeneyan.com/writing/llm-evaluators/)
- **Defect recall is the key risk.** ChatGPT as a factual-consistency judge found >95% of consistent summaries but only 30-60% of inconsistent ones (Luo et al. 2023). gpt-4-turbo failed to lower scores for perturbed answers more than 50% of the time (Doddapaneni et al. 2024). — [Yan](https://eugeneyan.com/writing/llm-evaluators/)
- **Leniency on scales:** in Shepherd, gpt-4 gave average critique scores of 4.7 vs. 2.9 from humans. Likert-style Spearman ρ was only 0.27-0.46 on a consistency task. — [Yan](https://eugeneyan.com/writing/llm-evaluators/)
- **Pointwise vs. pairwise:** pairwise aligns better for subjective criteria. For objective criteria such as faithfulness, direct scoring is as good or better (SummEval factual consistency, gpt-4-turbo: pairwise 0.47 vs. direct 0.46). — [Yan](https://eugeneyan.com/writing/llm-evaluators/)
- **G-Eval:** gpt-4 averaged Spearman ρ=0.514 with humans. Its method weights each score value by its token probability, Σ i·P(score=i), producing continuous scores instead of tied integers. — [Yan](https://eugeneyan.com/writing/llm-evaluators/); [Bhayani, "G-Eval, Explained"](https://arpitbhayani.me/blogs/g-eval)
- **Pointwise scores are unstable and compressed.** Judge scores are unstable under sampling and poorly calibrated, with compression near the top of the scale and frequent ties. The mean of the judgment distribution consistently beats the mode. — [Wang et al., "Improving LLM-as-a-Judge Inference with the Judgment Distribution", arXiv 2503.03064](https://arxiv.org/html/2503.03064v1)
- **Heaping on fine scales:** zero-shot pointwise outputs disagree with scores inferred from human annotations, and heaping is especially likely on fine-grained scales. — [Measuring Scalar Constructs in Social Science with LLMs, arXiv 2509.03116](https://arxiv.org/pdf/2509.03116)
- **Judge validation protocol:**
  - Measure TPR (catching failures) and TNR (passing good outputs) against human labels.
  - Split roughly 10-20% train (few-shot examples), 40-45% dev, 40-45% test.
  - Label 100-200 examples per failure mode, including both passes and failures.
  - If test scores fall well below dev scores, suspect overfitting.
  - Inspect disagreements before tuning; the cause may be missing context or unclear labels.
  - Give the judge only the trace context it needs.

  — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Imbalance trap:** if only 5% of examples fail, an always-pass judge scores 95% agreement while catching nothing. Report TPR and TNR separately. Aim for 30-50 examples of each label in dev and test. Below about 60 examples, confidence intervals are often too wide to be useful. — [Husain, LLM-as-a-Judge](https://hamel.dev/blog/posts/llm-judge/)
- **Same model as app and judge** is often fine if it aligns with human labels. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **EvalGen** selects among candidate evaluator implementations (code functions or LLM grader prompts) by agreement with a human-graded subset. — [Shankar et al., arXiv 2404.12272](https://arxiv.org/abs/2404.12272)
- **Panels of smaller models (PoLL)** beat gpt-4 alone at about 1/7 the cost. Fine-tuned judges behave like task-specific classifiers and degrade off-distribution. — [Yan](https://eugeneyan.com/writing/llm-evaluators/)

### Inferences
- **Threshold tuning for Source Feed's scored gates** (relevance score, support-judge score):
  - Hand-label about 100 items per gate as "should pass / should fail", using the stored scores.
  - Sweep the threshold over the labeled set and plot TPR/TNR (or precision/recall) at each cut, then choose the operating point deliberately. For a personal feed, that probably means favoring recall on the relevance gate and precision on the support gate.
  - Because judge scores compress and tie, a threshold sitting inside the dense cluster flips many items on tiny score changes. Check the score histogram first.
- **Prefer binary outputs for the editorial support judge.** "Is claim X supported by passage Y: yes/no", plus a critique, is easier to calibrate than a numeric score. Validate it with TPR/TNR, not raw agreement, because supported/unsupported is likely imbalanced.
- **Position bias may matter for relevance ranking.** If the ranker sees candidates in a list, randomizing or reversing the order in eval runs (MT-Bench style) is a cheap check.

### Gaps
- I found no source giving a standard procedure for threshold selection on LLM-judge scores specifically. The sweep procedure above is ordinary binary-classifier practice, inferred rather than cited.
- I did not verify current judge-calibration numbers for frontier models from 2025-2026. Most cited bias figures are from 2023-2024 models.

## Q3. How to tell whether a gate is too strict vs. inputs genuinely bad, using retained data?

### Takeaway
This cannot be decided from scores alone. It needs a human-labeled sample of the gate's rejections and acceptances, scored against the gate's decision.
- Many rejections a human would accept (low TNR on good items) means the gate is too strict.
- Rejections humans agree with mean the inputs are bad.

Score-only receipts can show *where* rejections pile up (histograms near the threshold, per-source rejection rates), but they cannot show *why* without the text.

### Cited Findings
- **Judge validation needs both rates.** Compare the judge (here, the gate) to human labels and report both TPR and TNR. A gate that rejects good outputs has low TNR. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/); [Husain, LLM-as-a-Judge](https://hamel.dev/blog/posts/llm-judge/)
- **Inspect disagreements before tuning:** the cause may be missing context given to the judge, not the prompt. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/) (for Source Feed, the passage validator may be judging truncated or poorly extracted text)
- **Separate abstention from errors.** PaperQA2's precision vs. accuracy framing (answered-correct vs. all-correct) does exactly this, and a high-precision / low-accuracy system is over-abstaining. — [PaperQA2, arXiv 2409.13740](https://arxiv.org/html/2409.13740v2)
- **Non-LLM causes:** error analysis should log failures that aren't the model's fault (integrations, missing features). — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Use scores to find traces, not as quality measures:** generic metrics are useful as signals for finding traces to review. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Judges miss defects:** they often catch only 30-60% of real inconsistencies (Luo et al.). Gate strictness and gate blindness can coexist. — [Yan](https://eugeneyan.com/writing/llm-evaluators/)

### Inferences
- **Diagnostic recipe with Source Feed's existing receipts:**
  1. Plot each gate's score distribution and mark the threshold. A large mass just below the cut suggests threshold sensitivity, and possibly over-strictness.
  2. Break rejection rate down by source and by upstream stage. If one source accounts for most rejections, suspect input or extraction quality there.
  3. Check chained attrition (ranked -> drafted -> validated -> supported). A cliff at one stage localizes the problem.
  4. Only then sample about 30-50 rejections and 30-50 acceptances per gate, re-fetch or replay their text, and hand-label them. That gives the gate's false-reject rate (strictness) and false-accept rate.
- **Step 4 is impossible without stored text or a deterministic way to recover it.** That is the main argument for retaining intermediate text (Q4).

### Gaps
- No source I found addresses diagnosing gate strictness from score-only logs. The recipe is inference.

## Q4. How to cache/replay so tuning costs nothing after one live run, and how to checkpoint stages?

### Takeaway
Use two layers:
- **HTTP-level record/replay** for source fetching: nock.back or Polly.js fixtures in Node.
- **LLM-response caching** keyed on (model version + full messages + generation config + tools), as promptfoo and Inspect AI do.

Combine these with **per-stage persisted outputs** (Prefect-style cache keys of inputs + code version) so any stage can be rerun from its stored inputs without re-fetching or re-calling upstream stages. Pin explicit model versions so cache keys stay valid.

### Cited Findings
- **promptfoo caches successful provider responses on disk:**
  - Location: `~/.promptfoo/cache`. Default TTL: 14 days.
  - Cache key: provider id + prompt/request digest + provider config + context vars.
  - Errors and empty responses aren't cached.
  - Controls: `--no-cache`, `PROMPTFOO_CACHE_TTL`, `PROMPTFOO_CACHE_PATH`. `--repeat` gives each repeat index its own cache namespace.
  - The docs don't describe a fully offline mode.

  — [promptfoo docs, Caching](https://www.promptfoo.dev/docs/configuration/caching/)
- **Inspect AI's cache key** covers: model name and base URL, constructor args (API keys excluded), the full message history, the epoch, generate config (temperature etc.), and tools/tool_choice.
  - Default expiry is 1 week. `CachePolicy(expiry=None)` never expires. Named `scopes` can be added. Use the `--cache 4W` CLI flag, and `inspect cache list/clear/prune` to manage entries.
  - The docs warn that model aliases can resolve to new versions, so use explicitly versioned model names to avoid stale hits.

  — [Inspect AI docs, Caching](https://inspect.aisi.org.uk/caching.html)
- **nock (Node HTTP):**
  - `nock.recorder.rec({output_objects:true})` captures real calls as JSON objects (scope, method, path, body, status, response, headers).
  - `nock.back` uses a fixtures directory, with modes `wild` (real only), `dryrun` (default: replay + allow real), `record` (replay existing, record new), `update` (re-record), and `lockdown` (replay only; block other HTTP). Set the mode via `NOCK_BACK_MODE`.
  - nock works by overriding Node `http.request`. The README section I read does not confirm `fetch` interception.

  — [nock README](https://github.com/nock/nock#recording)
- **Polly.js (Netflix)** records requests it hasn't seen and replays ones it has. It supports passthrough per route, Fetch/XHR adapters plus Node adapters, and saves recordings to disk. Maintenance status was unclear from the README (about 10.3k stars, 44 open issues). — [Polly.js GitHub](https://github.com/Netflix/pollyjs)
- **Prefect task caching:**
  - A cached task returns its stored result instead of running.
  - Cache keys hash inputs + task source code + run id, with policies `INPUTS`, `TASK_SOURCE`, `DEFAULT`, `FLOW_PARAMETERS`, `NO_CACHE`. They are composable (`INPUTS - 'debug'`), with `cache_expiration` and a custom `cache_key_fn`.
  - Caching requires result persistence.
  - Framed as making pipelines idempotent when retried after failures.

  — [Prefect docs, Caching](https://www.prefect.io/docs/v3/concepts/caching)
- **Langfuse** pins experiments to a dataset version for reproducibility. — [Langfuse docs](https://langfuse.com/docs/evaluation/dataset-runs/datasets)

### Inferences
- **Concrete design for Source Feed (Node/TS + SQLite):**
  - (1) A `llm_calls` table keyed by `sha256(model_id_pinned + JSON(messages) + JSON(params) + JSON(schema) + prompt_version)`, storing the raw response text, parsed JSON, usage, and timestamp. Wrap every LLM call in a `cachedComplete()` function with modes `live | record | replay | lockdown`, mirroring nock.back's modes.
  - (2) A `fetch_cache` table (or nock.back fixtures) keyed by URL + normalized request, storing the response body, so source fetches replay.
  - (3) Each stage reads its inputs from the previous stage's persisted outputs (`stage_outputs(run_id, item_id, stage, input_hash, output_json, code_version)`), so `rerun --from=validation --run=<id>` costs only that stage's LLM calls.
  - After one live run, changing a prompt invalidates only that stage's cache keys. Downstream stages re-call only where their inputs actually changed.
- **In replay/eval runs, put the cache key on the prompt version, not just the text.** Unchanged stages then hit the cache, and you pay only for the stage being tuned. promptfoo's `--repeat` namespacing shows how to measure nondeterminism deliberately rather than by accident.
- **Use lockdown mode for regression tests.** It guarantees the full test suite makes zero network or LLM calls, which addresses the "repeated full test suites" cost.

### Gaps
- I did not verify whether nock's current version intercepts Node's native `fetch` (undici). Check this before choosing it, or use an app-level cache wrapper, which avoids the question.
- I did not verify Polly.js's latest release date or activity.

## Q5. Structured-output reliability (JSON schema strict modes, validation-retry)

### Takeaway
Constrained decoding ("strict" JSON-schema modes) guarantees schema *shape* except when there are refusals or truncation. It does not guarantee correct *values*. The standard complement is validate-and-reask: run code validators (Zod/Pydantic), including semantic checks such as "the quoted passage must appear verbatim in the source", and feed the validation error back to the model for a bounded number of retries. Log the raw text on failure.

### Cited Findings
- **OpenAI Structured Outputs (2024-08-06):**
  - Mechanism: the JSON Schema is converted to a context-free grammar, and invalid tokens are masked at each step.
  - Adherence: 100% on OpenAI's complex-schema eval for gpt-4o-2024-08-06, vs. under 40% for gpt-4-0613 and 93% for the model alone without constrained decoding.
  - Limits: a subset of JSON Schema only; added latency on the first request with a new schema (up to about a minute); refusals break adherence (exposed via a `refusal` field); `max_tokens` truncation can break the schema; and it "doesn't prevent all kinds of model mistakes" within values.

  — [OpenAI, Introducing Structured Outputs](https://openai.com/index/introducing-structured-outputs-in-the-api/)
- **instructor's reask loop:**
  - Pydantic validators (code-based, or `llm_validator`) and JSON decode errors trigger a retry, up to `max_retries`.
  - On failure, it appends the model's previous response plus a user message containing the validation error and asking for a correction.
  - Validators can use `context` (e.g., the source text) to reject a "supporting quote" not found in the source.
  - `disable_pydantic_error_url()` trims retry tokens.

  — [instructor docs, Reask Validation](https://python.useinstructor.com/concepts/reask_validation/)
- **Vercel AI SDK (TS):** with a Zod schema via `Output.object({schema})`, a parse or schema failure rejects with `AI_NoObjectGeneratedError`. The error carries the raw `text`, response metadata, `usage`, and `cause`, which is useful for logging failed drafts. — [AI SDK docs, Generating Structured Data](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data)

### Inferences
- **For Source Feed's card-drafting stage:**
  - Use the provider's strict schema mode where available.
  - Keep a Zod validator for semantic rules (passage verbatim in source, lengths, required citations).
  - On validation failure, reask once or twice with the Zod error text, the instructor pattern ported to TS.
  - Record each attempt (raw text + error) in the `llm_calls` table, so schema failures can be counted per failure mode instead of appearing only as a disposition code.
- **The instructor "quote must exist in context" validator** is a direct, cheap code assertion for passage validation. It may replace part of an LLM validation gate.

### Gaps
- I did not fetch Anthropic's or other providers' current strict-structured-output docs, so I can't confirm the current support level for Source Feed's provider.
- I could not find docs for AI SDK's `experimental_repairText` on the fetched page.
- Outlines/constrained decoding for local models was not researched in depth.

## Q6. What retention of intermediate text is necessary for debugging (vs. storing no free text)?

### Takeaway
Every eval practice above needs the actual inputs and outputs of each stage: trace review, labeled datasets, judge validation, replay, and diagnosing gate strictness. Score-only receipts support monitoring (where and how often) but not error analysis (why). The minimum is a content-addressed store of each stage's input and output text plus raw LLM responses, kept locally. Retention can be bounded (TTL, or only for sampled or failed items) rather than permanent.

### Cited Findings
- **Error analysis runs on traces.** The method starts with "build a dataset of traces" and open-coding their content. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Judges need labeled examples with written critiques:** each label is pass/fail plus a free-text critique, and the critiques become the judge's few-shot examples. — [Husain, LLM-as-a-Judge](https://hamel.dev/blog/posts/llm-judge/)
- **For sensitive data, the advice is to keep real traces,** with careful redaction and in-place expert review, and to treat synthetic data as a last resort. — [Evals FAQ](https://hamel.dev/blog/posts/evals-faq/)
- **Datasets link back to source traces** (`sourceTraceId`), which presumes traces exist. — [Langfuse docs](https://langfuse.com/docs/evaluation/dataset-runs/datasets)
- **Caching means storing the full response.** Both promptfoo (full response data) and Inspect AI (keyed on full message history) persist complete text. — [promptfoo](https://www.promptfoo.dev/docs/configuration/caching/); [Inspect](https://inspect.aisi.org.uk/caching.html)
- **Errors preserve raw text for logging by design:** AI SDK's `NoObjectGeneratedError` carries the raw `text`. — [AI SDK docs](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data)
- **Bounded retention is standard in the tools:** promptfoo uses a 14-day default TTL, Inspect a 1-week default expiry, and Prefect has `cache_expiration`. — [promptfoo](https://www.promptfoo.dev/docs/configuration/caching/); [Inspect](https://inspect.aisi.org.uk/caching.html); [Prefect](https://www.prefect.io/docs/v3/concepts/caching)

### Inferences
- **The "no free text" choice is the main blocker** to every practice in this document. For a local, single-user Mac app, the privacy and cost argument for discarding text is weak: the text is public source material plus the user's own LLM outputs.
- **Recommended retention tiers:**
  - (a) Raw fetched source bodies plus extracted text, hash-addressed (needed for replay).
  - (b) Every LLM request and response (needed for caching and debugging).
  - (c) Per-stage output JSON (needed for stage reruns).
  - (d) Human labels and critiques (the golden set, kept permanently).
  - Prune (a)-(c) after N days except items promoted into the golden set.
- **Golden-set items must be frozen copies.** Live sources change, so re-fetching later won't reproduce the inputs a gate saw.

### Gaps
- I found no source that quantifies how much stored trace text is "enough". The tiers above are inferred from what each tool needs to function.
