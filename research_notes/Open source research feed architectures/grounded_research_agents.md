# Grounded Deep-Research / Literature-Research Agents: How Citation Grounding Actually Works in Code

Research date: 2026-11-26. I read the source of shallow clones (HEAD commits): paper-qa `c692d0d` (last commit 2026-10-25), ai2-scholarqa-lib `19e6827` (2026-10-26), storm `fb951af` (2025-09-30), gpt-researcher `9d39a2f` (2026-11-23), open_deep_research `1b7d2e8` (2026-08-10), dzhng/deep-research `1f8f3e2` (2026-04-11), Perplexica `348feca` (2026-09-01), OpenScholar `0e9b8fb` (2025-08-12), ALCE `246c476` (2024-10-09), MiniCheck `b58b9fa`. File and line references point to those commits. Paper numbers come from arXiv HTML and abstract pages.

Context for the reader: Source Feed's Research lane runs search → open → LLM relevance rank → draft JSON card → quote-exists validation → editorial "claim supported" check. In one run, 19 candidates produced 0 cards.

---

## Q1. What does each project's pipeline look like, from query to verified citation?

### Takeaway
Every working system uses the same broad shape: retrieve many chunks, have an LLM score or extract from each chunk independently, keep the top-k by score, then synthesize while citing chunk or source IDs supplied in the prompt. None of them runs a sequential chain of independent hard pass/fail LLM gates on one candidate the way Source Feed does. Where verification exists, it is post-hoc and repairs output (adds citations, removes bad indices); it does not reject.

### Cited Findings

**PaperQA2 (FutureHouse), `src/paperqa/`**
- Agent tools: `paper_search` → `gather_evidence` → `gen_answer`, run by an LLM agent loop (`agents/tools.py`, `GatherEvidence.gather_evidence` at L225, `GenerateAnswer.gen_answer` at L323). The `gen_answer` docstring tells the agent: "The tool may fail, indicating that better or different evidence should be found. Aim for at least five pieces of evidence from multiple sources" — [agents/tools.py](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/agents/tools.py)
- Chunking defaults: `reader_config = {"chunk_chars": 5000, "overlap": 250}` — [settings.py L239](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/settings.py)
- Retrieval: embedding search with MMR (`Docs.retrieve_texts` → `texts_index.max_marginal_relevance_search`, docs.py L456–480; `mmr_lambda` ≥1 disables MMR, llms.py L61–64). Top `evidence_k` chunks are kept (default 10 in code; the paper uses k=30 for LitQA) — [docs.py](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/docs.py), [settings.py L98](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/settings.py)
- "RCS" (rerank + contextual summarization): `Docs.aget_evidence` (docs.py L492) calls `map_fxn_summary` in parallel on every retrieved chunk. Each call has the summary LLM return JSON `{"summary": "...", "relevance_score": 0-10}`. The prompt says: "The excerpt may or may not contain relevant information. If not, leave `summary` empty, and make `relevance_score` be 0." — [prompts.py `summary_json_system_prompt` L108](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/prompts.py)
- Context selection for the answer: `Settings.context_serializer` sorts contexts by `-score`, takes the top `answer_max_sources` (default 5), then drops those below `evidence_relevance_score_cutoff` (default **1**, so only score-0 chunks are removed) — [settings.py L1190–1201, L106–112, L127](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/settings.py)
- Answer prompt: "If the context provides insufficient information reply 'I cannot answer.' … indicate which sources most support it via citation keys … Only cite from the context above and only use the citation keys from the context." — [prompts.py `qa_prompt` L52](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/prompts.py)
- Citation resolution: `PQASession.used_contexts` is simply `{c.id for c in self.contexts if c.id in self.raw_answer}`. `populate_formatted_answers_and_bib_from_raw_answer` parses parentheticals and maps known context IDs to doc names; unknown keys are silently dropped (`if id_to_name_map.get(key)`) — [types.py L398–401, L475–505](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/types.py)
- Paper description of RCS: dense retrieval selects top-k chunks; an LLM writes a summary of about 200–400 tokens per 2,250-token chunk plus a relevance score out of 10 in JSON; chunks are re-ranked by those scores; the answer uses the top 15 summaries by default (5 in the best-accuracy config) — [arXiv 2409.13740 HTML §8.1.1](https://arxiv.org/html/2409.13740v2)

**Ai2 ScholarQA (ai2-scholarqa-lib), `api/scholarqa/`**
- Pipeline from the paper: moderation → LLM query decomposition and filter extraction → retrieval (up to 20 keyword-search abstracts + up to 256 full-text snippets; mxbai-embed-large-v1, 0.6/0.4 embedding/BM25 hybrid) → mxbai-rerank-large-v1 cross-encoder keeping the top 50 → per-paper verbatim quote extraction (papers judged irrelevant are discarded) → LLM clustering into a themed outline → serial section generation with TLDRs → optional comparison tables — [arXiv 2504.10861 HTML](https://arxiv.org/html/2504.10861v2)
- Paper-level aggregation and threshold: `aggregate_into_dataframe` keeps papers with `relevance_judgement >= self.context_threshold`. The class default for `PaperFinderWithReranker` is 0.5, but the README sample config sets `"n_rerank": 50, "context_threshold": 0.0` — [rag/retrieval.py L61–72, L174–176](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/rag/retrieval.py), [README L125–134](https://github.com/allenai/ai2-scholarqa-lib/blob/main/README.md)
- Step 1, quote extraction: `MultiStepQAPipeline.step_select_quotes` makes one LLM call per paper with `response_format=QuoteOutput` (Pydantic, single `quote: str` field). Outputs equal to "None" or shorter than 10 chars are dropped. No other gate applies — [rag/multi_step_qa_pipeline.py L47–81](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/rag/multi_step_qa_pipeline.py)
- Quote prompt: "Stitch together text from the paper content to directly answer the question. To be clear, copy EXACT text ONLY … Use ... to indicate that there is a gap … If the paper does not answer the user query at all, just output None." — [llms/prompts.py `SYSTEM_PROMPT_QUOTE_PER_PAPER`](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/llms/prompts.py)
- Step 2, clustering: `step_clustering` uses `response_format=ClusterPlan`, where dimensions reference quotes **by integer index** (`quotes: List[int]`). Out-of-range indices are filtered with `if item < len(ref_str_list)` — [multi_step_qa_pipeline.py L24–45](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/rag/multi_step_qa_pipeline.py), [scholar_qa.py L246–247](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/scholar_qa.py)
- Step 3, section writing: the LLM cites reference keys formatted `[ID | AUTHOR_REF | YEAR | Citations: CITES]` that were given to it with their quotes. `get_json_summary` resolves them; a key that isn't found is only logged ("Reference not found in the summary quotes") — [llms/prompts.py `PROMPT_ASSEMBLE_SUMMARY`](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/llms/prompts.py), [postprocess/json_output_utils.py L119–179](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/postprocess/json_output_utils.py)
- Content generated from model parameters is cited as "LLM Memory" rather than rejected — [arXiv 2504.10861 HTML](https://arxiv.org/html/2504.10861v2)

**STORM (Stanford OVAL), `knowledge_storm/storm_wiki/`**
- Pipeline: persona generation → simulated writer/expert conversations (`knowledge_curation.py`; `TopicExpert` generates queries, searches, "filter[s] out unreliable sources", answers) → outline → per-section retrieval from the collected snippets via SentenceTransformer `paraphrase-MiniLM-L6-v2` cosine top-k (`StormInformationTable.retrieve_information`, storm_dataclass.py L110–130) → `WriteSection` (DSPy) with sources numbered `[1]..[n]` → polish — [article_generation.py L33–185](https://github.com/stanford-oval/storm/blob/main/knowledge_storm/storm_wiki/modules/article_generation.py)
- Expert answer prompt: "ensuring that every sentence is supported by the gathered information … If no appropriate answer can be formulated, respond with, 'I cannot answer this question based on the available information'" — [knowledge_curation.py `AnswerQuestion` L167](https://github.com/stanford-oval/storm/blob/main/knowledge_storm/storm_wiki/modules/knowledge_curation.py)
- Section info is truncated to 1,500 words (`limit_word_count_preserve_newline(info, 1500)`) — [article_generation.py `ConvToSection.forward`](https://github.com/stanford-oval/storm/blob/main/knowledge_storm/storm_wiki/modules/article_generation.py)
- Paper: articles are written section by section, with retrieval by Sentence-BERT similarity using section and subsection titles; then concatenated, deduplicated and given a lead summary (v2, 8 Apr 2024) — [arXiv 2402.14207](https://arxiv.org/html/2402.14207)

**OpenScholar (AkariAsai/OpenScholar), `src/open_scholar.py`**
- Pipeline: retrieval from peS2o datastore / Semantic Scholar → cross-encoder reranking (`rerank_paragraphs_bge`, `reranking_passages_cross_encoder`) → `generate_response` with numbered passages → optional self-feedback loop (`get_feedback` → `edit_with_feedback` / `edit_with_feedback_retrieval`) → optional post-hoc attribution (`insert_attributions_posthoc*`) — [open_scholar.py L40–690](https://github.com/AkariAsai/OpenScholar/blob/main/src/open_scholar.py)
- The self-feedback loop generates up to 3 natural-language feedback items. If a feedback item names missing content, it also produces a retrieval query; refinement then applies the items one at a time — [arXiv 2411.14199 HTML §2.2](https://arxiv.org/html/2411.14199v1); code `feedbacks[:3]` at [open_scholar.py L641–644](https://github.com/AkariAsai/OpenScholar/blob/main/src/open_scholar.py)

**gpt-researcher, `gpt_researcher/`**
- Pipeline: sub-query generation (`actions/query_processing.py`) → web retrievers → scraping → context compression (`context/compression.py`: `RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=100)` + LangChain `EmbeddingsFilter(similarity_threshold=...)`; env default 0.35 in code, `SIMILARITY_THRESHOLD: 0.42` in `config/variables/default.py`) → optional LLM source curation (`skills/curator.py`) → report writer — [compression.py L98–139](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/context/compression.py)
- An alternative chunk filter, `context/jev_filter.py` (`JevContextCompressor`), scores every chunk against a 4-level "usefulness" rubric ("Unrelated" / "Same topic, but does not help answer" / "Partially answers" / "Directly answers") using an external small model. It keeps chunks with `score >= min_score`, sorted, top `max_results`. Its docstring argues that "Cosine similarity measures topical closeness, not whether a passage helps answer the question" — [jev_filter.py](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/context/jev_filter.py)
- Citation is prompt-only: "Every substantive claim, figure or quote MUST carry an in-text citation … Do NOT cite sources that do not appear in the provided information," formatted as markdown hyperlinks `([in-text citation](url))` — [prompts.py L281–310](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/prompts.py)

**langchain-ai/open_deep_research, `src/open_deep_research/`**
- LangGraph pipeline: `clarify_with_user` → `write_research_brief` → `supervisor` (spawns parallel `ConductResearch` units) → `researcher` ReAct loop with search tools → `compress_research` → `final_report_generation` — [deep_researcher.py](https://github.com/langchain-ai/open_deep_research/blob/main/src/open_deep_research/deep_researcher.py)
- Webpages are summarized into `summary` + `key_excerpts` (`summarize_webpage`, utils.py L175–213). Citation is prompt-only: "Assign each unique URL a single citation number … End with ### Sources … Number sources sequentially without gaps" — [prompts.py L197–219, L298](https://github.com/langchain-ai/open_deep_research/blob/main/src/open_deep_research/prompts.py)

**dzhng/deep-research (TypeScript, Vercel AI SDK)**
- Recursive breadth/depth loop: `generateObject` with zod schemas for SERP queries → `processSerpResult` extracts `learnings: string[]` from `trimPrompt(content, 25_000)` → recurse → `writeFinalReport`. Sources are a flat appended list `## Sources\n- url` built from `visitedUrls`, with no per-claim citation — [src/deep-research.ts L51–145](https://github.com/dzhng/deep-research/blob/main/src/deep-research.ts)

**Perplexica (TypeScript)**
- Search results are embedded and filtered by `similarity > 0.5` to the query, then deduplicated at `> 0.75` similarity. The writer prompt demands "[number] notation" and that "every sentence in your response includes at least one citation" — [baseSearch.ts L55–150](https://github.com/ItzCrazyKns/Perplexica/blob/master/src/lib/agents/search/researcher/actions/search/baseSearch.ts), [prompts/search/writer.ts L13–27](https://github.com/ItzCrazyKns/Perplexica/blob/master/src/lib/prompts/search/writer.ts)

### Inferences
- The two academic systems with strong published grounding numbers (PaperQA2, ScholarQA) both put an LLM read of each chunk or paper ("summarize + score" or "extract verbatim quote or None") between retrieval and synthesis. Synthesis then sees only that extracted evidence. This is the closest analogue to Source Feed's "rank + draft card", but it is a single LLM step per source, not separate rank, draft and editorial gates.
- The general web deep-research agents (gpt-researcher, open_deep_research, dzhng, Perplexica) do no claim-level verification at all. Citation correctness rests on prompting plus the source list given in context.

### Gaps
- I did not examine Khoj, nickscamara/open-deep-research or the HKUDS repos in source. Time and tool budget went to the deeper academic systems.
- I did not open the PaperQA2 agent's search-tool query planning (`agents/search.py`) in detail.

---

## Q2. Do they validate quotes by exact string match, fuzzy match, or by having the model cite chunk IDs?

### Takeaway
The dominant pattern is **citing IDs by construction**. The model sees numbered or keyed chunks and emits keys, and the code maps keys back to stored text, dropping any key it doesn't recognize. Only Ai2 ScholarQA asks for verbatim quotes, and it locates them with a **3-tier cascade (exact → alphabet-only normalized → ≥75% word-overlap via difflib)**. A quote that cannot be located is **kept anyway** (it falls back to the abstract or title or keeps no offsets); it is not rejected.

### Cited Findings
- **ScholarQA quote matching** (`ScholarQA.passage_to_quotes_metadata`): the quote is split on "...", and each fragment is matched per sentence. Method 1 is exact case-insensitive `find`. Method 2 strips everything but `[a-zA-Z]` and lowercases both sides. Method 3 is used only for quotes longer than 20 chars: `_word_overlap_match` with `difflib.SequenceMatcher` over word lists, `threshold=0.75` (matching words / quote words). The docstring calls Method 1 "high precision" and Method 2 "high recall" — [scholar_qa.py L228–320, L346–373](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/scholar_qa.py)
- **ScholarQA unmatched-quote handling**: if no sentence matches, the code tries title and abstract with the same three methods. Either way, `mapped_quotes.append(curr_quote_map)` runs unconditionally, so the quote survives without offsets — [scholar_qa.py L322–332](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/scholar_qa.py)
- ScholarQA postprocessing normalizes curly quotes to straight quotes and strips leading or trailing "..." before splitting snippets — [json_output_utils.py L161–165, L95](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/postprocess/json_output_utils.py)
- The ScholarQA paper confirms there is no automated verification at generation time. Attribution is checked only in evaluation, with GPT-4o entailment labels (Attributable / Contradictory / Extrapolatory) — [arXiv 2504.10861 HTML](https://arxiv.org/html/2504.10861v2)
- **PaperQA2**: no quote matching. Evidence is an LLM *summary* of a chunk, and the answer cites context IDs. `used_contexts` checks only that the ID string appears in the answer — [types.py L398–401](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/types.py). `strip_citations(context)` removes citations inside summaries "that collide with our grounded citations" — [core.py `_map_fxn_summary`](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/core.py)
- **STORM**: `[n]` indices into the numbered snippet list. Indices larger than the list are deleted from the text, and unused references are trimmed (`StormArticle.update_section`, storm_dataclass.py L266–285; `ArticleTextProcessing.clean_up_citation`, utils.py L428–455) — [storm_dataclass.py](https://github.com/stanford-oval/storm/blob/main/knowledge_storm/storm_wiki/modules/storm_dataclass.py). (Observation: the deletion loop is `range(len(list), max_ref_num + 1)`, so with 1-based citations it also strips the last valid index `[len]`. This looks like an off-by-one bug.)
- **OpenScholar**: numbered passages `[0]..[n]`. The post-hoc attribution prompt says: "If the statement is fully supported by any of the listed passages … insert the citation numbers … If none of the passages support the statement, do not insert any citation, and leave the original sentence as is" — [src/instructions.py `posthoc_attributions` L218](https://github.com/AkariAsai/OpenScholar/blob/main/src/instructions.py)
- **gpt-researcher / open_deep_research / Perplexica**: URL or `[n]` citations, prompt-only, with no post-check found in code — [gpt-researcher prompts.py](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/prompts.py), [open_deep_research prompts.py](https://github.com/langchain-ai/open_deep_research/blob/main/src/open_deep_research/prompts.py), [Perplexica writer.ts](https://github.com/ItzCrazyKns/Perplexica/blob/master/src/lib/prompts/search/writer.ts)

### Inferences
- Source Feed's "invalid passage" failure (a quoted passage not found in the source) is the exact failure ScholarQA designed around. ScholarQA uses normalized and fuzzy matching, and on a miss it degrades (no offsets) instead of rejecting. An alternative, by-construction design: split the source into numbered sentences or chunks and have the LLM return sentence IDs. The quote text is then copied from storage, so it is always "valid".
- If verbatim quotes are kept, a normalization layer (Unicode quotes and dashes, whitespace, case, "..." splitting, alpha-only fallback, word-overlap ≥0.75) would likely turn many "invalid passage" cases into matches. This is an inference from ScholarQA's design; I found no measured hit-rate improvement.

### Gaps
- I found no published numbers for how often each ScholarQA matching tier fires.

---

## Q3. Hard gates or soft scoring? How do they avoid rejecting everything?

### Takeaway
They use **soft scores and top-k ranking with very permissive floors**. PaperQA2 drops only score-0 chunks (cutoff = 1 on a 0–10 scale) and then takes the top 5. ScholarQA's reference config sets the reranker threshold to 0.0 and keeps the top 50. Failure paths fall back to *more* content (raw page, uncurated sources, similarity = 1), not less. Abstention ("I cannot answer") happens once, at the final answer, not per candidate.

### Cited Findings
- PaperQA2 `evidence_relevance_score_cutoff` defaults to **1**: "only evidence with relevance score >= 1 will be used". Selection is top `answer_max_sources=5` by score — [settings.py L106–131, L1190–1201](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/settings.py)
- When no summary LLM is used, PaperQA2 assigns score 5 by default: "why 5? Because we filter out 0s in another place" — [core.py `_map_fxn_summary`](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/core.py)
- PaperQA2 abstains at the answer level. On LitQA2 it answered "insufficient information" on 21.9% ±0.9% of questions, which gave precision 85.2% vs accuracy 66.0% — [arXiv 2409.13740 HTML](https://arxiv.org/html/2409.13740v2)
- ScholarQA: `context_threshold: 0.0`, `n_rerank: 50` in the README sample config (class default 0.5). Quote step drop rule: only "None" or length ≤ 10 — [README](https://github.com/allenai/ai2-scholarqa-lib/blob/main/README.md), [multi_step_qa_pipeline.py L75–80](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/rag/multi_step_qa_pipeline.py)
- gpt-researcher curator: "json_repair never raises … Guard so such a result still falls back to the uncurated sources below instead of emptying the context". On any exception it returns `source_data` unchanged — [skills/curator.py L79–113](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/skills/curator.py)
- gpt-researcher compressors skip filtering when there is little content (`total_chars < COMPRESSION_THRESHOLD (8000)` and few docs) — [jev_filter.py `async_get_context`](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/context/jev_filter.py)
- open_deep_research: summarization timeout or error → "returning original content" — [utils.py L206–213](https://github.com/langchain-ai/open_deep_research/blob/main/src/open_deep_research/utils.py)
- Perplexica: if embedding fails, every result is kept with `similarity: 1` — [baseSearch.ts L73–88](https://github.com/ItzCrazyKns/Perplexica/blob/master/src/lib/agents/search/researcher/actions/search/baseSearch.ts)
- dzhng/deep-research: a failed query returns `{learnings: [], visitedUrls: []}` and the other branches continue (`Promise.all` of per-query try/catch) — [deep-research.ts L275–285](https://github.com/dzhng/deep-research/blob/main/src/deep-research.ts)
- OpenScholar keeps an edited answer only if it is at least 90% the length of the original (`len(edited_answer) / len(item["output"]) > 0.9`); otherwise it keeps the original ("skipping as edited answers got too short"). Verification therefore cannot shrink output to nothing — [open_scholar.py L644–655](https://github.com/AkariAsai/OpenScholar/blob/main/src/open_scholar.py)
- MiniCheck, when used as a gate, is a single probability with threshold `final_score > 0.5` — [minicheck/inference.py L494–499](https://github.com/Liyan06/MiniCheck/blob/main/minicheck/inference.py)

### Inferences
- Source Feed's run had 5 sequential gates (rank → schema → passage → editorial → source validity). Suppose each gate passes a good candidate with p≈0.8. Five gates then give 0.8^5 ≈ 0.33, and the 12/19 "not relevant" cut at the first gate leaves very few candidates to survive. Illustrative arithmetic, not a measurement. None of the examined systems chains more than one or two hard per-candidate gates.
- In the examined systems, "relevance" is a ranking signal (keep top-k even when scores are mediocre), not an absolute cutoff. Source Feed's ranking score of 0.83 being labeled "not relevant" suggests an absolute threshold that is too strict, or that the score and the verdict are decoupled. Exposing the numeric score and sorting by it would match common practice.
- An editorial score of 0.51 against claim-judgment scores of 0.82–0.88 suggests the editorial check is stricter or measures something different. The examined systems run no separate "editorial" support gate after per-claim checks.

### Gaps
- No examined project publishes a per-stage yield funnel (candidates → kept) that I could cite for comparison.

---

## Q4. How do they repair invalid structured output?

### Takeaway
They layer **provider-side schema enforcement** (`response_format` / `with_structured_output` / `generateObject`), **lenient parsing** (regex salvage, `json_repair`), and **one retry that feeds the error back** (PaperQA2). Model fallbacks and backoff handle transport errors. Per-item failures return `None` and are skipped; they never abort the run.

### Cited Findings
- **PaperQA2 `llm_parse_json`** salvages JSON. It converts fractions like `"relevance_score": 8/10` to integers on a 10-point scale, regex-extracts `summary` and `relevance_score` when `json.loads` fails, renames misnamed score keys, and coerces float or str scores — [core.py L19–123](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/core.py)
- **PaperQA2 retry with error**: `map_fxn_summary` catches `LLMContextError`. If `exc.retryable`, it retries once with `_prior_attempt=exc`, which appends the message "In a prior attempt, we failed with this failure message: {exc}". If that fails too, it logs "Failed twice to create a context" and returns `(None, llm_results)`, so that chunk is dropped and the others continue. Timeouts and provider failures are marked `retryable = False` — [core.py L128–170, L210–222, L383–400](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/core.py)
- PaperQA2 multimodal fallback: on `BadRequestError` with `evidence_text_only_fallback`, it retries without images — [core.py](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/core.py), [settings.py L119–125](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/settings.py)
- **ScholarQA** uses Pydantic `response_format` (`QuoteOutput`, `ClusterPlan`) plus `litellm.completion_with_retries(..., fallbacks=[...], num_retries=NUM_RETRIES)`. Batch mode re-queues only the pending failed items with exponential backoff `sleep(2 ** curr_retry)` — [llms/litellm_helper.py L96–151](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/llms/litellm_helper.py). Its schemas are deliberately tiny: a single `quote` string, or integer index lists — [multi_step_qa_pipeline.py L24–50](https://github.com/allenai/ai2-scholarqa-lib/blob/main/api/scholarqa/rag/multi_step_qa_pipeline.py)
- **open_deep_research** uses `.with_structured_output(Schema).with_retry(stop_after_attempt=max_structured_output_retries)` (default 3) — [deep_researcher.py L91–92, L144–145, L208, L409](https://github.com/langchain-ai/open_deep_research/blob/main/src/open_deep_research/deep_researcher.py), [configuration.py](https://github.com/langchain-ai/open_deep_research/blob/main/src/open_deep_research/configuration.py). On token-limit errors it truncates findings to `model_token_limit * 4` chars, then cuts 10% per retry — [deep_researcher.py L637–682](https://github.com/langchain-ai/open_deep_research/blob/main/src/open_deep_research/deep_researcher.py)
- **gpt-researcher** uses `json_repair.loads` together with `parse_json_markdown` to handle "```json fences or … prose" — [query_processing.py L1–156](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/actions/query_processing.py), [curator.py L79–92](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/skills/curator.py)
- **dzhng/deep-research (TS)** uses Vercel AI SDK `generateObject({schema: z.object(...)})` for every LLM step — [deep-research.ts](https://github.com/dzhng/deep-research/blob/main/src/deep-research.ts)
- **STORM** avoids JSON for generation (free text with `[n]`) and cleans up afterwards: it removes incomplete sentences from token-limit truncation, deduplicates citation groups, and strips "In summary/Overall" paragraphs (`ArticleTextProcessing.clean_up_section`) — [utils.py L506–538](https://github.com/stanford-oval/storm/blob/main/knowledge_storm/utils.py)

### Inferences
- Source Feed's "2 drafts schema-invalid" losses map onto techniques present here: (1) native structured output / constrained decoding, (2) one retry that includes the validator error, (3) lenient field-level salvage instead of rejecting the whole card, and (4) smaller schemas per step. ScholarQA splits extraction (one string) from organization (index lists) from prose. A large card schema filled in one call is the riskiest shape among the examined designs.

### Gaps
- No examined project reports schema-failure rates before and after repair.

---

## Q5. How do they separate "is this source relevant" from "is this claim supported"?

### Takeaway
**Relevance** is decided per chunk or paper *before* synthesis: an embedding or cross-encoder rerank, then an LLM score (PaperQA2) or an "extract quote or None" decision (ScholarQA). **Support** is either guaranteed structurally (the answer may only cite supplied IDs and evidence) or checked *post hoc*. The post-hoc check is either an LLM that *adds* citations (OpenScholar) or, in benchmarks, an NLI model (ALCE uses T5-XXL TRUE; STORM uses Mistral-7B; ScholarQA uses GPT-4o). Production pipelines rarely run a claim-level support gate.

### Cited Findings
- PaperQA2's summary prompt merges extraction and relevance into one call (summary + 0–10 score). The answer step gets only top-scored summaries, so "support" relies on the answer LLM citing them — [prompts.py L108–118, L52–68](https://github.com/Future-House/paper-qa/blob/main/src/paperqa/prompts.py)
- ScholarQA: relevance comes from the cross-encoder plus the quote LLM saying "None". Support is the verbatim quote that the section LLM must cite by key. The paper reports no automated generation-time verification — [arXiv 2504.10861 HTML](https://arxiv.org/html/2504.10861v2)
- OpenScholar post-hoc attribution runs per sentence. It splits the answer into lines; lines without "[" are replaced by placeholders and sent individually with all passages to the attribution prompt (`insert_attributions_posthoc_paragraph`) — [open_scholar.py L366–450](https://github.com/AkariAsai/OpenScholar/blob/main/src/open_scholar.py). The paper says it "does not remove sentences that lack citation-worthy content" — [arXiv 2411.14199 HTML](https://arxiv.org/html/2411.14199v1)
- **ALCE citation metric (code)**: `AUTOAIS_MODEL="google/t5_xxl_true_nli_mixture"`, input `"premise: {passage} hypothesis: {claim}"`, output "1" means entailed. **Citation recall** is the share of sentences whose *concatenated* cited passages entail them. **Citation precision** flags a citation as irrelevant if it alone doesn't entail the sentence *and* removing it doesn't break entailment. `--at_most_citations` defaults to 3 — [eval.py L29, L267–300, L301–430, L483](https://github.com/princeton-nlp/ALCE/blob/main/eval.py)
- **MiniCheck aggregation (code)**: the document is sentence-tokenized and packed into chunks (`default_chunk_size = max_model_len - 300`). The claim is split into sentences. It builds a prob matrix (chunks × claim sentences), takes the max over chunks for each sentence, then the **min over sentences**; label = `final_score > 0.5` — [minicheck/inference.py L135–145, L300, L480–500](https://github.com/Liyan06/MiniCheck/blob/main/minicheck/inference.py). README: "MiniCheck is a sentence-level model", so split multi-sentence claims. Models: roberta-large, deberta-v3-large, flan-t5-large (770M), Bespoke-MiniCheck-7B (Aug 2024), also on Ollama (Sep 2024) — [MiniCheck README](https://github.com/Liyan06/MiniCheck)
- **RARR** (ACL 2023) post-edits any LM output: it researches attribution via web search, then revises unsupported content while "preserving the original output as much as possible" — [arXiv 2210.08726](https://arxiv.org/abs/2210.08726)

### Inferences
- A min-over-sentences aggregator like MiniCheck's makes a multi-claim card fail if *any* sentence is weak. That may be the behavior behind Source Feed's editorial 0.51 alongside per-claim scores of 0.82–0.88, if the editorial check judges the whole card holistically. The examined systems either check per sentence and repair (OpenScholar adds citations; STORM and RARR edit or remove), or check per sentence only at evaluation time.
- A cheaper, more reliable support check than a second general LLM editorial pass is a dedicated small NLI or fact-check model (MiniCheck-Flan-T5 770M, or Bespoke-MiniCheck-7B via Ollama locally) scored per claim against the quoted passage, then used as a soft score. It runs locally on a Mac, which suits Source Feed.

### Gaps
- I did not verify how STORM's evaluation splits claims or what entailment prompt it gives Mistral-7B.

---

## Q6. What evidence shows their grounding works? (benchmarks, numbers, costs)

### Takeaway
The published numbers are strong but measured at the *answer* or *article* level: PaperQA2 at 85% precision with 22% abstention, ScholarQA at roughly $0.50 per report, STORM at about 85% citation recall and precision, OpenScholar-8B with Cite-F1 47.9 against GPT-4o's 0.1 without retrieval. Automatic attribution judgment itself tops out around 80% macro-F1 (AttributionBench). This argues against trusting any single LLM verdict as a hard gate.

### Cited Findings
- **PaperQA2** (arXiv 2409.13740, Sep 2024), LitQA2: precision 85.2% ±1.1%, accuracy 66.0% ±1.2%, abstention 21.9%; human experts 73.8% / 67.7%. Adding RCS to RAG "significantly increases retrieval accuracy (t(3.92)=9.29, p<0.001)". Smaller RCS models (GPT-3.5-Turbo, Llama3 70B) lowered accuracy. Top-k gains were significant from 1 to 10 and diminishing from 10 to 30. WikiCrow vs Wikipedia: cited-but-unsupported 13.5% vs 24.9%; precision 86.1% vs 71.2%. Cost: $1–3 per query; WikiCrow $4.48 ±$1.02 per article — [arXiv 2409.13740 HTML](https://arxiv.org/html/2409.13740v2)
- **Ai2 ScholarQA** (ACL 2025 demo; v2 Jul 2025), ScholarQA-CS with a GPT-4o judge. Cite scores: SQA-Claude 3.7 48.1, SQA-Claude 3.5 52.1, STORM 40.2, OpenScholar-GPT-4o 25.9, PaperQA2 25.3, Perplexity Sonar Deep Research 25.2. Rubric totals 61.9 / 61.3 / 59.5 / 53.5 / 51.4 / 52.8. Latency about 2.5 min per report; cost about $0.50 per response (about 2.4k words) — [arXiv 2504.10861 HTML](https://arxiv.org/html/2504.10861v2)
- **OpenScholar** (arXiv 2411.14199, Nov 2024): Cite-F1 on ScholarQA-CS of 47.9 (OpenScholar-8B) vs 0.1 (GPT-4o without retrieval). GPT-4o hallucinated papers in 78.7% (CS) and 94.8% (biomed) of cases. Cost per query: $0.003 (OS-8B), $0.05 (OS-GPT-4o) — [arXiv 2411.14199 HTML](https://arxiv.org/html/2411.14199v1)
- **STORM** (arXiv 2402.14207 v2, Apr 2024): citation recall 84.83%, precision 85.18%, judged by Mistral 7B-Instruct entailment — [arXiv 2402.14207 HTML](https://arxiv.org/html/2402.14207)
- **ALCE** (EMNLP 2023): on ELI5, "even the best models lack complete citation support 50% of the time" — [arXiv 2305.14627](https://arxiv.org/abs/2305.14627)
- **AttributionBench** (Feb 2024): even fine-tuned GPT-3.5 reaches about 80% macro-F1 at binary attribution judgment. Errors come from "nuanced information" and from annotator/model information mismatch — [arXiv 2402.15089](https://arxiv.org/abs/2402.15089)
- **MiniCheck** (EMNLP 2024): MiniCheck-FT5 (770M) "reaches GPT-4 accuracy" on LLM-AggreFact at "400x lower cost" — [arXiv 2404.10774](https://arxiv.org/abs/2404.10774)
- gpt-researcher's Jev filter is priced at USD 0.042 per million input tokens (`JEV_INPUT_PRICE_PER_MTOK`) — [jev_filter.py](https://github.com/assafelovic/gpt-researcher/blob/main/gpt_researcher/context/jev_filter.py)

### Inferences
- If an LLM attribution judge is about 80% accurate (AttributionBench), two chained LLM judges (claim judgment, then editorial) will wrongly reject a meaningful share of genuinely supported cards. Treating the judge outputs as scores for ranking and surfacing, and keeping the best card even when imperfect with its score shown, matches PaperQA2's top-k-plus-final-abstain approach better than sequential rejection does.
- The cheapest sound grounding pattern in this survey is ScholarQA's: extract a verbatim quote or "None" per source, fuzzy-locate it, write with key citations, and run no generation-time judge. It costs about $0.50 per multi-section report with Claude.

### Gaps
- No project reports end-to-end yield for a "card per source" format like Source Feed's. All numbers are answer- or report-level.
- I could not retrieve exact LLM-AggreFact balanced-accuracy figures for MiniCheck from the pages fetched.
- Note on dates: the git last-commit dates above come from clones made 2026-11-26. Paper numbers date from 2023–2025 and may not reflect current repo behavior (for example, ScholarQA now defaults to newer Claude/GPT models per `llms/constants.py`).
