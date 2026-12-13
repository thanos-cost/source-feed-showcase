# Alternative System Architectures and Product Framings for a Personal "Research Feed for My Projects"

Research date: 2026-11-26. Scope: architectures *other than* the current gated daily batch pipeline (refresh context → search → open → LLM pass/fail rank → draft card → quote validation → editorial check → publish). Ranking funnels, deep-research agent internals, digest bots, extraction and evals are covered by sibling notes and are deliberately not repeated here.

Search budget note: about 18 search/fetch calls. Several vendor prices come from third-party trackers and are flagged as such. Pricing changes often, so check vendor pages before budgeting.

---

## Q1. What is the root cause class of the failures? (over-constrained pipeline, weak candidate generation, poorly specified usefulness, no feedback data, over-engineering)

### Takeaway
The evidence points to a compound cause. "Usefulness to my project" is a **latent, personal preference with no feedback data** (a cold-start recommender problem). The pipeline tries to stand in for that missing signal with a chain of strict LLM gates. Each gate removes candidates, so the conjunction of gates leaves zero to two survivors. LLM idea generation and judging also have known failure modes: low diversity, ideas that look better than they execute, and self-evaluation scores with no ground truth. More gates cannot fix these. What fixes them is a better candidate supply plus human signal.

### Cited Findings
- **LLM judges overrate their own ideas, and the ratings flip once the ideas are executed.** In Si, Yang & Hashimoto's ideation study (100+ NLP researchers), LLM-generated ideas were rated more novel than expert ideas (p<0.05) and slightly weaker on feasibility. The authors say the study lacked the statistical power to settle the feasibility gap. — [Si et al., arXiv 2409.04109](https://arxiv.org/abs/2409.04109)
- In the June 2025 follow-up, 43 experts each spent 100+ hours executing randomly assigned ideas. "The scores of the LLM-generated ideas decreased significantly more than expert-written ideas on all evaluation metrics." On many metrics human ideas then ranked above LLM ideas: the "ideation-execution gap". The LLM ideas came from an agent built on Claude 3.5 Sonnet, and the design was pre-registered. — [Si, Hashimoto, Yang, arXiv 2506.20803](https://arxiv.org/abs/2506.20803v1)
- **Generating more ideas does not produce more distinct ideas.** Of 4,000 seed ideas generated per topic, only about 200 were non-duplicates (duplicate = cosine similarity above 0.8 to an earlier idea). Unique ideas plateau, and "increasing the number of generated ideas simply leads to repeating duplicate ideas." — [Si et al., arXiv 2409.04109](https://arxiv.org/pdf/2409.04109)
- A 2026 paper (Deng, Brucks, Toubia) finds that collectively, LLMs "consistently lack idea diversity relative to humans." It attributes this to fixation within a single sample and to missing knowledge partitioning across samples. — [arXiv 2602.20408](https://arxiv.org/abs/2602.20408)
- **Automated "quality" scores are self-referential.** Google says the AI co-scientist's Elo "is an auto-evaluation and is not based on an independent ground truth." Its concordance with expert preference rested on a small sample. — [Google Research blog, 2025-02-19](https://research.google/blog/accelerating-scientific-breakthroughs-with-an-ai-co-scientist/)
- **Cold-start research suggests stated preferences are a usable starting signal.** Sanner et al. (RecSys '23) found that LLMs given only natural-language preferences, with no item history, are competitive with item-based collaborative filtering in the near cold-start case. They also argue that language preferences are easier to inspect and edit than vectors. — [arXiv 2307.14225](https://arxiv.org/abs/2307.14225)
- The project's own context document already lists "meaningful feedback" as roadmap work not yet done. It also says a weak search "should broaden … rather than report a successful empty selection". That confirms the empty-output failure mode is known. — local file `PROJECT-CONTEXT.md`, not in this repository

### Inferences
- **Root-cause class 1: poorly specified usefulness plus no feedback loop.** "Helps my project" is a preference only the owner can judge. Without logged accepts and rejects, every gate is a guess. Si et al. show that LLM judges tend to be confidently wrong in exactly this setting: plausible-sounding ideas that fail on execution.
- **Root-cause class 2: an over-constrained conjunction.** If each of about five gates passes, say, 60% of what reaches it, the end-to-end yield is about 8%. A small candidate pool therefore often ends at zero. That matches the 0/3 and 2/5 acceptance results. This is arithmetic, not a measured property of this pipeline.
- **Root-cause class 3: weak, homogeneous candidate generation.** Re-querying or re-prompting the same model produces near-duplicates (the 4,000 → 200 finding), so retrying the same pipeline adds little.
- **Over-engineering is a symptom, not the cause.** Leases, receipts and budgets fix reliability, but the failing property is *relevance*. Durable execution cannot fix relevance.
- Architectures that address the root cause share three traits: (a) the owner states the question at the moment of need (pull), (b) each output is cheap to judge and the judgment is logged, and (c) candidates come from more varied sources (multiple sources, multiple framings, a deliberate diversity step).

### Gaps
- There is no published study of "LLM-recommended outside ideas for a single person's software projects". All evidence is borrowed from NLP research-idea studies and recommender systems.
- Per-gate pass rates of the current pipeline were not available to me. The yield arithmetic above is illustrative.

---

## Q2. Which alternative architectures exist, with concrete implemented examples, and how would each work for this owner?

### Takeaway
Seven families were examined. **Pull/on-demand** and **human-in-the-loop triage** directly attack the missing-feedback root cause and are the cheapest to build. **Delegating to deep-research APIs** removes most of the search/open/rank code. **Hypothesis-first (generate-then-verify)** reframes the product around "experiments for my question" but inherits LLM novelty and feasibility weaknesses. **Long-running agents with memory and tournaments** are the most ambitious and the least proven outside well-funded labs. **Durable-workflow frameworks** only help if the batch shape is kept.

### Cited Findings

**A. Pull / on-demand / event-triggered research**
- The official `anthropics/claude-code-action` "allows you to run Claude Code directly within your GitHub Actions workflows". It responds to `@claude` mentions, issue assignment, or explicit automation prompts, and listens on `issue_comment` events. — [claude-code-action README](https://raw.githubusercontent.com/anthropics/claude-code-action/main/README.md); [Claude Code GitHub Actions docs](https://code.claude.com/docs/en/github-actions.md)
- Its documented issue patterns are implementation-oriented (label → branch → PR). I found no published template for a *research* bot, so a custom agent-mode prompt would be needed. — [Script Kit guide](https://script-kit.github.io/claude-research/docs/collaboration/workflows/github-issue-driven-development)
- Exa Monitors are scheduled searches with a cron cadence that push webhooks "only when something new appears". This is an event-driven alternative to a nightly full rerun. — [Exa Websets API guide](https://exa.ai/docs/websets/api-guide-for-coding-agents.md); [Hermes summary of Monitors v2](https://hermes-ai.net/news/exa-slashes-monitors-v2-web-search-costs-by-87-for-ai-agents/)
- *How it would work here:* the owner writes a one-line question on a project issue, or in the app ("why is X flaky, what have others done?"). One deep-research or agent call runs and returns three to five sources plus one proposed experiment. A standing monitor per project question supplies a "new since last time" trickle. Usefulness is defined by the asker at the moment of need, which removes the hardest gate.

**B. Long-running agent with persistent memory (research notebook per project)**
- Letta sleep-time agents "share the memory of your primary agents, but run in the background and can modify the memory asynchronously". Enabling the feature creates a primary agent plus a sleep-time agent that rewrites memory blocks from conversation history and uploaded documents. Letta flags the feature as experimental. — [Letta docs](https://docs.letta.com/guides/agents/architectures/sleeptime/index.md); [Letta blog, 2025-04-21](https://letta.com/blog/sleep-time-compute); paper [arXiv 2504.13171](https://arxiv.org/abs/2504.13171)
- Memory blocks are persisted in the database with IDs and can be shared across agents. — [Letta memory blocks](https://letta.com/blog/memory-blocks)
- I found no documented "research notebook" example built on Letta. — [same search, Letta docs](https://docs.letta.com/guides/agents/architectures/sleeptime/index.md)
- Sakana AI Scientist v2 (end-to-end idea → experiment → paper). Sakana gives about $15 per paper for v1. Secondhand estimates for v2 range from $20–25 up to $50–200 per cycle. — [Sakana](https://sakana.ai/ai-scientist/); [AI-Scientist-v2 repo](https://github.com/sakanaai/ai-scientist-v2); [arXiv 2502.14297](https://arxiv.org/abs/2502.14297)
- *How it would work here:* one agent per project maintains a notebook (open questions, things tried, sources read, rejected ideas). It does a little work each night and surfaces a notebook diff rather than "cards". The notebook doubles as the project's memory of what was rejected and why.

**C. Generate-then-verify (hypothesis-first)**
- Google AI co-scientist, published in *Nature* on 2026-05-19, has three phases: **Generate** (Generation agent, plus a Proximity agent that clusters hypotheses to keep diversity), **Debate** (Reflection agent as peer reviewer, plus a Ranking agent running an Elo "idea tournament" of pairwise debates), and **Evolve** (Evolution agent, plus a Meta-review agent). A supervisor schedules them in parallel. "Most of its computation goes to verifying hypotheses against literature and data." — [Google DeepMind blog, 2026-05-19](https://deepmind.google/blog/co-scientist-a-multi-agent-ai-partner-to-accelerate-research/); [arXiv 2502.18864](https://arxiv.org/abs/2502.18864)
- Reported wet-lab outcomes include a repurposed liver-fibrosis candidate that blocked 91% of a scarring-linked response, and AML drug-repurposing candidates validated in vitro. Google gives no quantitative benchmark beyond these case studies on the blog page. — [DeepMind blog](https://deepmind.google/blog/co-scientist-a-multi-agent-ai-partner-to-accelerate-research/); [arXiv abstract](https://arxiv.org/abs/2502.18864)
- Google reports that Elo rose with more test-time compute and correlated with correctness on GPQA-diamond. — [Google Research blog 2025](https://research.google/blog/accelerating-scientific-breakthroughs-with-an-ai-co-scientist/)
- Open re-implementations exist. Open Coscientist (Jataware; LangGraph; Elo tournament plus meta-review; *source-available*, on PyPI). Open CoScientist Agents (conradry; LangGraph + GPT Researcher; Streamlit transcript dashboard; marked dormant). AI-CoScientist (The Swarm Corporation; MIT). Google's own code is not released. — [open-coscientist on PyPI](https://pypi.org/project/open-coscientist/); [RISE listing](https://bhanneke.github.io/RISE/projects/open-coscientist/); [ecosyste.ms listing](https://awesome.ecosyste.ms/projects/github.com%2Fthe-swarm-corporation%2Fai-coscientist)
- SciMON runs an explicit novelty loop. It retrieves k=20 related papers, compares the idea to them, and revises until cosine similarity to all of them is below 0.6. — [SciMON, arXiv 2305.14259](https://arxiv.org/html/2305.14259v5)
- ResearchAgent (NAACL 2025) grounds ideas in a core paper plus related papers from a citation graph plus an entity store, then revises through multiple LLM ReviewingAgents. The full system beat ablations. — [arXiv 2404.07738](https://arxiv.org/abs/2404.07738); [ACL Anthology](https://aclanthology.org/2025.naacl-long.342)
- *How it would work here:* start from the project question and the repo context, have the LLM propose about ten candidate small experiments, and cluster them for diversity. Then search *for each experiment* for supporting or contradicting prior art. Keep the two or three with real evidence, and show the owner both "supporting" and "contradicting" links. This inverts retrieve-then-filter: search becomes targeted verification instead of open-ended discovery.

**D. Delegate to existing services**
- OpenAI o4-mini-deep-research cost $2 / $8 per million input/output tokens plus per-tool-call fees. The model page says it **was shut down on 2026-07-23** and points to the web-search guide's "run longer web research" section. o3-deep-research still has a model page. — [OpenAI o4-mini-deep-research](https://developers.openai.com/api/docs/models/o4-mini-deep-research); [o3-deep-research](https://developers.openai.com/api/docs/models/o3-deep-research)
- Perplexity sonar-deep-research (official): $2 input, $8 output, $2 citation, $3 reasoning per million tokens, plus $5 per 1,000 search queries. — [Perplexity pricing docs](https://docs.perplexity.ai/getting-started/pricing)
- Gemini Deep Research / Deep Research Max are in public preview through the Interactions API on paid tiers. — [Google blog on Deep Research Max](https://blog.google/innovation-and-ai/models-and-research/gemini-models/next-generation-gemini-deep-research/); [Gemini API docs](https://ai.google.dev/gemini-api/docs/interactions/deep-research)
- Elicit and Undermind are subscription tools (UI-first, academic-paper focus). — see costs in Q4.
- *How it would work here:* the app becomes a thin shell of project questions, a nightly or on-demand loop of `for each question: call deep_research(question + project brief)`, and storage of the report and citations in SQLite. Validation shrinks to spot-checking cited quotes. Most of the custom search/open/rank stages are deleted.
- The project context says "No automatic paid API fallback is permitted" and uses signed-in Codex research. Delegating to a paid API is therefore a *policy change* the owner must make, not just a technical change. — local `PROJECT-CONTEXT.md`

**E. Local-first, "boring" stacks**
- Simon Willison's `llm` CLI stores embeddings in SQLite next to prompt logs. `llm similar` finds nearest neighbours by ID or by text (`-c "term"`). He uses it to power related-article lists on his TIL site. — [LLM embeddings announcement, 2023-09-04](https://simonwillison.net/2023/Sep/4/llm-embeddings/); [Embeddings explainer, 2023-10-23](https://simonwillison.net/2023/Oct/23/embeddings/)
- Related content can be precomputed and saved into a table at build time (`openai-to-sqlite similar tils.db --all --save`). sqlite-vec can query LLM's binary embedding format directly in SQL. — [TIL: related content](https://til.simonwillison.net/llms/openai-embeddings-related-content); [TIL: sqlite-vec](https://til.simonwillison.net/sqlite/sqlite-vec)
- *How it would work here:* embed each project's question and brief, embed every incoming item (RSS, arXiv, HN, GitHub trending; fetching is covered by the sibling notes), take the top-k by cosine per project, and use a single LLM call only to write "why this might matter + one experiment". This needs on the order of a few hundred lines. It is fully local apart from the embedding/LLM calls, and degrades gracefully: you always get *some* top-k rather than zero.

**F. Human-in-the-loop triage (inbox + swipe + learning)**
- The cold-start literature supports starting with stated language preferences and then adding item-level feedback. — [Sanner et al. 2023](https://arxiv.org/abs/2307.14225)
- *How it would work here:* instead of the system deciding the 1–10 "publishable" items, it shows 20–40 lightly filtered candidates per day as one-line items. The owner swipes keep/skip/"turn into experiment" in about 2 minutes, and each swipe is logged as a label. The labels later drive a re-ranker, few-shot examples in the prompt, or a rewrite of the project's preference text. The strict editorial gate is replaced by the owner, who is the only true judge of usefulness.

**G. Durable-workflow frameworks (only if keeping batch)**
- DBOS Transact is an in-process library rather than a server, with about 1–2 ms per step (one Postgres write). Temporal is an external orchestration service with tens to hundreds of ms per step. Both recover workflows from the last completed step. — [DBOS vs Temporal](https://dbos.dev/compare/dbos-vs-temporal); [DBOS docs: comparing Temporal](https://docs.dbos.dev/explanations/comparing-temporal)
- DBOS recommends Postgres for production. Some SDKs support SQLite only for local development and testing. I could not confirm production SQLite support for the TypeScript SDK. — [DBOS docs llms.txt](https://docs.dbos.dev/llms.txt); [DBOS TypeScript v2 announcement](https://dbos.dev/blog/dbos-transact-v2-typescript)
- Temporal self-hosting supports SQLite among other persistence back-ends, but it runs as a separate service. — [DBOS vs Temporal comparison page](https://dbos.dev/compare/compare-dbos-vs-temporal-dbos)

### Inferences
- A and F are the two framings that change *who defines usefulness*. Both put the owner's judgment at the point of decision, which is exactly the missing ingredient identified in Q1.
- C is attractive because the product promise is "a small experiment tied to a project question", and hypothesis-first produces that shape natively. However, the Si et al. execution study warns that generated experiments will look better than they are. The verify step (prior-art search for or against each experiment) is where the value lies, and the owner's triage should remain the final filter.
- B (a multi-day agent with memory and tournaments) is the highest-complexity option. Google's system is a large lab effort and the open clones are small or dormant, so for a solo developer it is research, not a product path. The *notebook-per-project* idea is cheap to borrow without the agent framework: a markdown or SQLite record of tried, rejected and open questions, fed into every prompt.
- G treats the symptom. If the owner keeps batch, replacing hand-rolled leases and receipts with a library such as DBOS could reduce code, but its Postgres preference conflicts with the SQLite stack. A simpler alternative is to make each stage idempotent and rerunnable from SQLite state.

### Gaps
- I did not verify the current status or features of Readwise Reader Ghostreader, Omnivore (widely reported to have shut down in late 2024), Wallabag plugins, Obsidian Smart Connections, Khoj, Inngest, Trigger.dev or Hatchet in this session. They are omitted from the cited findings.
- No source quantified how good *issue-triggered* research bots are. Only the implementation-bot pattern is documented.
- Parallel's Task and Monitor API official pricing and quality were not confirmed. The tier list I found (Lite $5 up to Ultra8x $2,400 per 1,000) is from an Eden AI article that does not clearly name the vendor. — [Eden AI](https://www.edenai.co/post/best-deep-research-apis)

---

## Q3. Which architecture gives the fastest path to a working daily experience, and what minimal version could be built in days?

### Takeaway
The fastest credible path is a **hybrid of E + F + A**: a local embedding top-k "inbox" per project (always non-empty) with swipe feedback, plus an on-demand "research this question" button backed by one deep-research or agent call. Drop the publish gates. The owner's swipe is the gate, and the log of swipes becomes the training and evaluation data the current system lacks.

### Cited Findings
- The building blocks are short. `llm embed` / `llm similar` with SQLite storage covers embedding and nearest-neighbour search, and related-content tables can be precomputed in a single command. — [Willison, LLM embeddings](https://simonwillison.net/2023/Sep/4/llm-embeddings/); [TIL](https://til.simonwillison.net/llms/openai-embeddings-related-content); [sqlite-vec TIL](https://til.simonwillison.net/sqlite/sqlite-vec)
- Language-only preferences give competitive cold-start recommendations, so a short per-project "what I care about" text is a valid day-1 ranker. — [Sanner et al.](https://arxiv.org/abs/2307.14225)
- An on-demand deep-research call is a single API request: Perplexity sonar-deep-research, Gemini Deep Research through the Interactions API, or OpenAI's longer-web-research path. — [Perplexity](https://docs.perplexity.ai/getting-started/pricing); [Gemini docs](https://ai.google.dev/gemini-api/docs/interactions/deep-research); [OpenAI](https://developers.openai.com/api/docs/models/o4-mini-deep-research)
- Issue-triggered agents need only a workflow file plus a prompt, using claude-code-action. — [Claude Code GitHub Actions docs](https://code.claude.com/docs/en/github-actions.md)

### Inferences
Minimal version, roughly 3–5 days, reusing the existing SQLite and React app:
1. **Day 1:** a per-project "question + preference" text (reuse the existing context docs) and an embeddings table (sqlite-vec or the equivalent in TypeScript).
2. **Day 2:** an ingest of 3–6 broad sources into `items` (reuse existing fetchers), cosine top-k per project, and a single cheap LLM call per top item to write a two-line "why + experiment". No pass/fail gate.
3. **Day 3:** a triage UI with keep / skip / "make experiment" buttons, logging `(item, project, decision, reason?)`.
4. **Day 4:** a "Research this" button on any kept item or project question, which calls one deep-research service or the signed-in Codex/Claude agent and stores the report and citations.
5. **Day 5:** weekly re-use of labels: add the last N keeps and skips as few-shot examples, or regenerate the preference text from them.

Success criterion: "the owner kept at least one item per day for two weeks", which is measurable from the log. This replaces acceptance runs that test pipeline conformance. Claim-level quote validation can stay, but only on items the owner chose to keep, which shrinks its cost and failure surface.

### Gaps
- I found no user report of exactly this hybrid. The day estimates are judgment, not evidence.

---

## Q4. What evidence exists that each approach yields useful ideas, and what does it cost per day or month at personal scale (about 5 projects)?

### Takeaway
Evidence quality is weak across the board. The strongest controlled evidence (Si et al.) says LLM-generated ideas *look* novel but underperform on execution. The strongest positive evidence (AI co-scientist wet-lab hits) comes from a large lab with domain experts in the loop. Costs at personal scale are small for every option except multi-agent tournaments. Daily deep research for 5 projects is roughly $5–15/day using third-party per-task estimates.

### Cited Findings
**Evidence of usefulness**
- Hypothesis-first ideas: rated more novel at ideation, but significantly worse after execution than they appeared. — [arXiv 2409.04109](https://arxiv.org/abs/2409.04109); [arXiv 2506.20803](https://arxiv.org/abs/2506.20803v1)
- AI co-scientist: wet-lab confirmations in liver fibrosis (91% inhibition), aging/ISR and AML repurposing. The Elo metric is self-assessed, and its expert concordance rests on a small sample. — [DeepMind 2026](https://deepmind.google/blog/co-scientist-a-multi-agent-ai-partner-to-accelerate-research/); [Google Research 2025](https://research.google/blog/accelerating-scientific-breakthroughs-with-an-ai-co-scientist/)
- Literature-grounded generation with reviewer agents beats ungrounded variants (ablation-level evidence). — [ResearchAgent](https://arxiv.org/abs/2404.07738)
- LLMs as cold-start recommenders from language preferences: competitive with item-based collaborative filtering. — [Sanner et al.](https://arxiv.org/abs/2307.14225)
- Diversity ceiling: about 5% unique ideas out of 4,000 generated. — [Si et al.](https://arxiv.org/pdf/2409.04109)

**Costs (vendor-official unless flagged)**
- Perplexity sonar-deep-research: $2/M input, $8/M output, $2/M citation, $3/M reasoning tokens, plus $5 per 1,000 searches (official). — [Perplexity pricing](https://docs.perplexity.ai/getting-started/pricing)
- OpenAI o4-mini-deep-research: $2/M input, $0.50/M cached, $8/M output (official, model now shut down). A third-party estimate puts a typical mini query at about $0.41, plus about $0.10–0.30 in search calls. — [OpenAI model page](https://developers.openai.com/api/docs/models/o4-mini-deep-research); [tokencost (third-party)](https://tokencost.app/blog/openai-deep-research-api-pricing)
- Gemini Deep Research: third-party estimates of about $1–3 per task (standard) and about $3–7 (Max); one measured example was about $1.22 standard and $4.80 Max. Google Cloud lists 5,000 free grounding searches per month, then $14 per 1,000. Developers complain that per-task cost is hard to predict because the agent chooses how many searches to run. — [tokencost (third-party)](https://tokencost.app/blog/gemini-deep-research-agent-cost); [LevelUp (third-party)](https://levelup.gitconnected.com/i-tested-googles-new-deep-research-vs-deep-research-max-the-1-22-b31a7a78c70f); [Google Cloud pricing](https://cloud.google.com/gemini-enterprise-agent-platform/generative-ai/pricing?authuser=0); [Google AI forum](https://discuss.ai.google.dev/t/google-gemini-deep-research-costs/112804)
- Exa Monitors: reportedly cut from $15 to $2 per 1,000 requests in November 2026 (third-party tracker; not confirmed on Exa's own page). Websets Starter is $49/month for 8,000 credits. — [pricingsaas tracker](https://pricingsaas.com/companies/exa/diffs/2026W46); [Exa pricing](https://exa.ai/pricing); [Exa pricing doc](https://exa.ai/docs/reference/pricing.md)
- Undermind about $15–16/month (Pro, billed annually). Elicit Pro $49/user/month, with Scale listed at $169 or $229 depending on the snapshot (aggregators; inconsistent). — [CostBench Undermind](https://costbench.com/software/ai-research-tools/undermind/); [CostBench Elicit](https://www.costbench.com/software/ai-research-tools/elicit/)
- AI Scientist: about $15 per paper (v1, Sakana). v2 secondhand estimates run from $20–25 to $50–200. — [Sakana](https://sakana.ai/ai-scientist/); [AI-Scientist-v2 repo](https://github.com/sakanaai/ai-scientist-v2)

### Inferences
- **Delegate (D), daily, 5 projects × 1 deep-research task:** about $2–$15/day (≈$60–450/month) depending on vendor and tier. The low end is Perplexity- or mini-class, the high end Gemini Max. **On-demand (A)** at about 3 asks/day is about $1–10/day.
- **Local-first top-k + triage (E+F):** embeddings for a few thousand items/day plus about 25 short LLM writeups is likely well under $1/day on small models, or free on local models. This is an estimate; I found no specific source for that workload.
- **Co-scientist-style tournaments (B/C at full scale):** cost grows with the number of pairwise debates, and Google says quality scales with compute. For a solo budget, restrict the tournament to about 10 ideas × a few rounds, or replace it with owner swipes, which act as a free and better-grounded "tournament".
- **Subscriptions (Elicit, Undermind):** $15–50/month, but they are UI-first and academic-paper-centric, with no project-context integration. They are better as the owner's manual tool than as the engine.

### Gaps
- There is no head-to-head quality benchmark of deep-research APIs on "find practical prior art for a software project question". The sibling note `grounded_research_agents.md` may cover benchmarks.
- Official per-task prices for Gemini Deep Research and Parallel were not confirmed. OpenAI's current replacement path for deep research and its pricing were not fetched.

---

## Q5. Comparison table of architectures

### Takeaway
For one owner, the best ratio of usefulness to effort is the **local top-k inbox + swipe triage + on-demand deep research** hybrid. Hypothesis-first verification is the best *upgrade* once feedback data exists. Agentic tournament systems and durable-workflow frameworks are poor fits at this stage.

### Cited Findings
- All table cells below draw on sources cited in Q1–Q4 (Si et al.; Sanner et al.; Google co-scientist; Letta; Willison; vendor pricing pages; DBOS docs).

### Inferences

| Architecture | Fixes which root cause | Example implementations | Evidence of useful output | Est. cost (5 projects) | Solo-dev complexity | Time to first useful day |
|---|---|---|---|---|---|---|
| **Current: gated daily batch (retrieve → filter → publish)** | Reliability only; amplifies over-constraint | This repo | 0/3, 2/5 acceptance | Codex-subscription bound | Very high (~50 issues) | Not yet |
| **A. Pull / on-demand / event-triggered** | Usefulness defined by asker at time of need | claude-code-action; Exa Monitors; deep-research APIs | Indirect; quality = underlying agent | ~$1–10/day by usage | Low | 1–2 days |
| **B. Long-running agent + memory (+ tournaments)** | Continuity, remembers rejections | Letta sleep-time (experimental); AI Scientist v2; open co-scientist clones | Lab case studies only; Elo self-assessed | $$–$$$ (compute-scaled) | Very high | Weeks+ |
| **C. Generate-then-verify (hypothesis-first)** | Produces the "experiment" shape natively; targeted search | Google co-scientist (closed); Open Coscientist; SciMON; ResearchAgent | Novel at ideation, worse at execution (Si 2025); wet-lab hits at Google | ~$1–5/day if capped at ~10 ideas | Medium | ~1 week |
| **D. Delegate to deep-research services** | Removes weak in-house search/rank code | Perplexity sonar-deep-research; Gemini Deep Research; OpenAI deep research; Elicit/Undermind (UI) | No personal-project benchmark found | ~$2–15/day (API) or $15–50/mo (SaaS) | Low | 1–2 days (needs policy change: paid API) |
| **E. Local-first embeddings top-k** | Never-empty candidate supply; cheap | `llm` + SQLite / sqlite-vec; Datasette | Proven for related content, not for "ideas" | < $1/day (estimate) | Low (a few hundred LOC) | 1–2 days |
| **F. Human-in-the-loop triage + learning** | Supplies missing feedback/labels; owner is gate | Swipe inbox (custom); cold-start LLM recsys | Sanner et al.: language prefs competitive at cold start | ~0 extra | Low–medium | 2–3 days |
| **G. Durable workflow framework (keep batch)** | Reliability, not relevance | DBOS (Postgres-preferred), Temporal (server) | N/A for relevance | Infra only | Medium; DBOS/Postgres vs SQLite mismatch | Doesn't change outcomes |
| **Recommended hybrid: E + F + A (then C)** | Candidate supply + feedback + on-demand depth | Combination of above | Each component evidenced; combo untested | ~$1–5/day | Low–medium | 3–5 days |

### Gaps
- Cost and complexity cells for B, C and the hybrid are reasoned estimates, not measured.
- Readwise Ghostreader, Omnivore/Wallabag, Smart Connections, Khoj, Inngest, Trigger.dev and Hatchet were not verified in this session and are excluded from the table.
