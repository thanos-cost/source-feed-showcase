# Open-Source Web & PDF Content Extraction / Ingestion for Source Feed

Research date: 2026-11-26. Scope: extraction accuracy, Node vs Python usability, PDF/academic parsing, how research tools ingest sources, canonical text normalization for quote validation, and API-vs-scrape choices. Items marked "(unverified)" come from general knowledge, not a source fetched in this session.

## Which extractor gives the best main-text accuracy per benchmarks, and which are usable from Node?

### Takeaway
On every benchmark, trafilatura and its ports (go-trafilatura, rs-trafilatura) come out at or near the top. Mozilla Readability.js is roughly as good on plain news articles (ScrapingHub F1 0.947 vs 0.958) but does much worse on mixed page types like docs, forums and listings (WCXB F1 0.674 vs 0.791 for trafilatura). For a Node app, the practical first choices are Readability.js or Defuddle (both in-process JS). trafilatura should be a Python sidecar used as fallback or arbiter. JS-rendered pages need a headless browser (Playwright/Puppeteer) placed in front of any extractor.

### Cited Findings
**ScrapingHub article-extraction-benchmark** (news/article pages; ~181 articles per WCXB's description; repo archived read-only 2026-06-24):
- Latest run F1 (± CI): rs_trafilatura 0.970, go_trafilatura 0.960, trafilatura 2.0.0 0.958, readability_js 0.6.0 **0.947**, go_readability_fork 0.947, go_readability 0.934, go_domdistiller 0.927, readability-lxml 0.922, goose3 0.896, dom_smoothie 0.865, llm_readability 0.829, justext 0.804, html2text 0.662, beautifulsoup (all text) 0.665 — [scrapinghub/article-extraction-benchmark](https://github.com/scrapinghub/article-extraction-benchmark)
- Earlier (not re-run) run: newspaper4k 0.9.3.1 F1 0.949 (precision 0.964, highest of the OSS tools), news_please 0.948. Commercial baselines from Nov 2019: AutoExtract 0.970, Diffbot 0.951 — [same](https://github.com/scrapinghub/article-extraction-benchmark)
- readability_js went from F1 0.887 (Feb 2021) to 0.947 (v0.6.0), so it has improved substantially — [same](https://github.com/scrapinghub/article-extraction-benchmark)
- "Accuracy" (exact full-match rate) is low for every tool, at most about 0.33 (trafilatura 0.293, readability_js 0.166). Even the best extractors seldom reproduce the reference text exactly — [same](https://github.com/scrapinghub/article-extraction-benchmark)

**trafilatura's own evaluation** (latest 2026-10-02: 990 docs, 2951 text / 2966 boilerplate segments, Python 3.13):
- trafilatura 2.3.0 standard F1 0.926 (P 0.906 / R 0.946), precision mode 0.922, fast 0.920; magic-html 0.889; justext 0.862; readability-lxml 0.9 0.853; news-please 0.836; resiliparse 0.811 (fastest at 0.3x baseline time); goose3 0.810; boilerpy3 0.807; newspaper4k 0.9.6 0.803 (P 0.878, R 0.739, low recall); raw HTML 0.667 — [trafilatura evaluation](https://trafilatura.readthedocs.io/en/latest/evaluation.html)
- Readability.js (JS) is **not** in trafilatura's benchmark, only the Python port readability-lxml — [same](https://trafilatura.readthedocs.io/en/latest/evaluation.html)
- Caveat: this benchmark is maintained by the trafilatura author.

**WCXB (Web Content Extraction Benchmark)**, arXiv 2605.21097, single author Murrough Foley, 2026-05-20: 2,008 pages from 1,613 domains, 7 page types:
- Dev-set overall F1: rs-trafilatura 0.859, MinerU-HTML (0.6B neural) 0.827, Resiliparse 0.797, trafilatura 0.791, dom-smoothie 0.762, ReaderLM-v2 (1.5B) 0.741, Newspaper4k 0.720, magic-html 0.719, jusText 0.707, BoilerPy3 0.687, **Readability.js 0.674**, Goose3 0.651 — [WCXB paper](https://arxiv.org/html/2605.21097v1)
- **Documentation pages** (relevant for docs sources): rs-trafilatura 0.931, trafilatura 0.888, Resiliparse 0.883, dom-smoothie 0.868, MinerU-HTML 0.838, ReaderLM-v2 0.776. Article pages: trafilatura 0.924, rs-trafilatura 0.932 — [same](https://arxiv.org/html/2605.21097v1)
- Forums, listings and products are hard for everyone (trafilatura 0.575 / 0.550 / 0.562) — [same](https://arxiv.org/html/2605.21097v1)
- JS/SPA pages get empty ground truth (19 dev, 4 test). The benchmark rewards an extractor that returns nothing and does not measure JS rendering — [same](https://arxiv.org/html/2605.21097v1)
- Conflict of interest: the author built rs-trafilatura and tuned it on the dev set. On the held-out test set it scores 0.903 — [same](https://arxiv.org/html/2605.21097v1)
- Defuddle is not evaluated — [same](https://arxiv.org/html/2605.21097v1)
- Earlier benchmarks are small and news-heavy: CleanEval (797 pages, 2007), Dragnet (143), ScrapingHub (181), Google-Trends-2017 (180) — [WCXB via search](https://arxiv.org/pdf/2605.21097)

**WebMainBench / MinerU-HTML (Dripper)**, late 2025: 7,887 human-annotated pages. MinerU-HTML scores 81.82% ROUGE-N F1 vs trafilatura 63.58% — [arXiv 2511.23119](https://arxiv.org/html/2511.23119v1); [WebMainBench HF](https://huggingface.co/datasets/opendatalab/WebMainBench/blob/main/README.md). This is the authors' own benchmark and metric.

**Node-usable tools:**
- **Defuddle** (kepano, MIT, ~10.2k stars): built for the Obsidian Web Clipper. The `defuddle/node` entry takes a DOM Document from linkedom, JSDOM or happy-dom and can return Markdown (`markdown: true`, or `separateMarkdown` for HTML plus `contentMarkdown`). Metadata: title, author, published, description, site, domain, favicon, image, language, schema.org data, word count. The README says it is "more forgiving, removes fewer uncertain elements" than Readability, standardizes footnotes, math and code blocks, and is "very much a work in progress." It requires ESM — [kepano/defuddle](https://github.com/kepano/defuddle)
- **Readability.js** (Mozilla): ScrapingHub F1 0.947. Runs in Node with JSDOM/linkedom. Apache-2.0 (unverified). It returns `title`, `byline`, `excerpt`, `siteName`, `publishedTime`, `textContent` and `content` (HTML) (unverified field list).
- **jina-ai/reader** (TypeScript, Apache-2.0 per secondary sources): headless Chrome via Puppeteer, then Readability.js, then Turndown to Markdown. Since 2026-04 the OSS branch runs stateless with MongoDB storage stripped, and the SaaS proxy features are not included — [jina-ai/reader architecture via search](https://raw.githubusercontent.com/jina-ai/reader/main/architecture.md); [Simon Willison 2024-06-16](https://simonwillison.net/2024/jun/16/jina-ai-reader)
- **Firecrawl** OSS: AGPL-3.0. Self-hosting needs Docker, Postgres and Redis, reported as about six containers — [Geekflare](https://geekflare.com/open-source/firecrawl/); [Thunderbit review](https://thunderbit.com/blog/firecrawl-review)
- **Crawl4AI** (Python): license reported as Apache-2.0 by [Firecrawl's comparison](https://www.firecrawl.dev/alternatives/firecrawl-vs-crawl4ai) but MIT by [Apify](https://blog.apify.com/crawl4ai-vs-firecrawl/). The sources conflict; check the LICENSE file.
- **go-readability / go-trafilatura**: F1 0.934 / 0.960 on ScrapingHub. Could ship as a single static binary called from Node, with no Python needed — [ScrapingHub](https://github.com/scrapinghub/article-extraction-benchmark)

### Inferences
- **Recommended HTML stack for Node:** (1) fetch with undici; if the extracted text is empty or very short (SPA signal), re-fetch with Playwright and take the rendered DOM. (2) Run Defuddle (metadata plus Markdown) and Readability.js in-process. (3) Optionally run trafilatura (Python sidecar) or go-trafilatura (binary) as a second opinion on docs or forum-like pages, where Readability is weak per WCXB. Choose by agreement or length heuristics.
- For quoting, what matters most is **recall** (not losing the passage) more than precision. trafilatura's "recall" mode (R 0.942) and Defuddle's "more forgiving" behavior both fit that. Readability's tendency to drop uncertain blocks likely contributes to "passage invalid" failures.
- Firecrawl self-host (AGPL, six containers) is heavy for a personal Mac app. AGPL is fine for personal, non-distributed use.
- newspaper4k has high precision but low recall (R 0.739 in trafilatura's eval), so it is a poor fit for quote validation.

### Gaps
- No benchmark found that evaluates Defuddle head-to-head.
- No benchmark measures JS-rendered page handling. WCXB explicitly sidesteps it.
- markitdown (Microsoft) HTML extraction quality: no benchmark found. License believed MIT (unverified).
- No primary source fetched for Readability.js's exact license or output fields.

## PDF and academic layout: GROBID, marker, docling, Nougat, MinerU, pymupdf4llm, unstructured

### Takeaway
For arXiv papers, prefer the **arXiv HTML** rendering (LaTeXML) over parsing the PDF. When a PDF is unavoidable, the best open models on olmOCR-bench (~80–83) are VLM-based and GPU-heavy (olmOCR 2, Chandra, PaddleOCR-VL). Marker is the most practical on a Mac (it supports MPS, and `fast` mode scores ~66.6 on olmOCR-bench). Docling scores lower on olmOCR-bench (50.3 per Marker's README) but is MIT-licensed and outputs a structured document with provenance. GROBID remains the standard for header metadata and references. pymupdf4llm is fast but AGPL (unverified).

### Cited Findings
- **olmOCR-bench** (AllenAI) overall scores: Chandra OCR 0.1.0 83.1, Infinity-Parser 7B 82.5, **olmOCR v0.4.0 82.4** (released 2025-10-21), PaddleOCR-VL 80.0, Marker 1.10.1 76.1, DeepSeek-OCR 75.7, MinerU 2.5.4 75.2, Mistral OCR API 72.0, Nanonets-OCR2-3B 69.5. On the ArXiv category: PaddleOCR-VL 85.7, Infinity 84.4, Marker 83.8, olmOCR 83.0. olmOCR is Apache-2.0 and needs an NVIDIA GPU with ≥12 GB plus 30 GB disk, or a remote vLLM server — [allenai/olmocr](https://github.com/allenai/olmocr)
- **Marker** (datalab) self-reported OmniParseBench scores: marker vllm 85.9 at 4.5 pg/s, balanced 80.5 at 16.9 pg/s, fast (CPU/MPS) 71.0 at 23.6 pg/s, no_ocr 40.8 at 57 pg/s. Docling 67.5 at 2.1 pg/s, MinerU 2.5-Pro 87.1 at 0.54 pg/s, LlamaParse 90.4. On olmOCR-bench: marker vllm 83.7, balanced 76.0, fast 66.6, MinerU pipeline 72.7, **docling 50.3**. Outputs are Markdown, JSON block tree, HTML and chunks. Code is Apache-2.0; weights are under a modified OpenRAIL-M (free for research, personal use and companies under $5M, paid beyond that). Runs on MPS, and VLM modes on Apple Silicon use llama.cpp — [datalab-to/marker](https://github.com/datalab-to/marker). The README's claim that Marker beats MinerU is contradicted by its own table (MinerU 87.1 > 85.9).
- **Docling** (IBM / docling-project): MIT code (model licenses separate), ~71.1k stars, version 2.70+. Handles PDF, DOCX, PPTX, XLSX, HTML, EPUB, LaTeX, images and audio. Extracts layout, reading order, tables, code, formulas, and uses GraniteDocling-258M. Exports a DoclingDocument to Markdown, HTML, DocTags and lossless JSON — [docling-project/docling](https://github.com/docling-project/docling)
- **GROBID**: on PMC_sample_1943 (v0.7.3), header author F1 about 94.8 (strict) and macro-average F1 84.48 across fields. Citation-context F1 is around 58. The docs warn that the results are "more a relative indication of error rates" because PMC annotations are not uniform — [GROBID PMC benchmark](https://grobid.readthedocs.io/en/latest/benchmarks/Benchmarking-pmc/) (from search snippets, not opened). An independent 2018 study of reference parsing gives GROBID F1 0.89, CERMINE 0.83, ParsCit 0.75 — [arXiv 1802.01168](https://arxiv.org/pdf/1802.01168)
- **arXiv HTML**: beta HTML for papers converted from TeX with NIST's LaTeXML team. arXiv is "gradually backfilling," and "a small percentage of papers will not have an HTML version." Some LaTeX packages don't convert. No failure rate is published — [arXiv accessible HTML](https://info.arxiv.org/about/accessible_HTML.html)

### Inferences
- **Recommended PDF/academic stack:** (1) arXiv ID → try `arxiv.org/html/<id>` (URL pattern unverified on that page but standard) → run the HTML extractor. (2) If there is no HTML, use Marker `fast` on MPS, or Docling, as a local Python sidecar, called from Node as a job and caching the output. (3) GROBID (Java/Docker) only if structured references or headers are needed. Usually it isn't, because metadata comes from APIs (next sections).
- Nougat has been surpassed by the tools above and is not in current leaderboards. Do not use it.
- For quote validation on PDFs, keep the **page number plus char offsets** in the extracted text. Marker's JSON blocks and Docling's lossless JSON keep structure that can map a quote back to its page.
- A pure-JS alternative (pdf.js / unpdf text extraction) gives no layout analysis. Multi-column papers then interleave columns and hyphenated line breaks, which is a likely cause of "passage invalid" failures on PDFs (inference).

### Gaps
- No primary benchmark numbers fetched for unstructured, pymupdf4llm or Nougat.
- pymupdf4llm and markitdown licenses not verified (believed AGPL-3.0 and MIT respectively).
- The arXiv HTML coverage percentage is not published.

## How do research tools (PaperQA, OpenScholar, GPT Researcher) ingest sources and chunk them?

### Takeaway
PaperQA2 is the most rigorous. It parses PDFs page by page (pypdf by default, with Docling or Nemotron as optional parsers), chunks the text, and resolves metadata by title or DOI against Crossref, Semantic Scholar, OpenAlex and Unpaywall. GPT Researcher is cruder: it scrapes with BeautifulSoup by default, uses 8192-character chunks, and filters by embedding similarity. Neither validates quotes against the source text. Source Feed's exact-quote requirement is stricter than either.

### Cited Findings
- **PaperQA2**: the default PDF parser is `paperqa_pypdf.parse_pdf_to_pages`. Optional parsers are Docling (`paper-qa-docling`) and Nvidia nemotron-parse. Defaults include `page_size_limit` of 1,280,000 chars and `multimodal=True`. It also takes txt, md, html, docx, xlsx, pptx and code. Metadata comes from Semantic Scholar, Crossref (BibTeX), Unpaywall (OA PDFs) and OpenAlex, plus retraction checks. `DocMetadataClient` queries all clients and matches titles exactly, with tolerance for case and missing words, or by DOI. Without a manifest, title and DOI are inferred by an LLM. Citations are built per chunk. The README example uses `--parsing.chunk_size 5000`, but the default is not stated on that page — [Future-House/paper-qa](https://github.com/Future-House/paper-qa)
- **GPT Researcher**: `SCRAPER` is `bs` (default) or `newspaper`. `BROWSE_CHUNK_MAX_LENGTH` defaults to 8192, `SIMILARITY_THRESHOLD` to 0.42, and embeddings to `openai:text-embedding-3-small` — [GPTR config docs](https://docs.gptr.dev/docs/gpt-researcher/gptr/config). The README adds a context filter (`CONTEXT_FILTER`: auto / jev / keyword(BM25) / embeddings / none) and "JavaScript-enabled web scraping" — [assafelovic/gpt-researcher](https://github.com/assafelovic/gpt-researcher)

### Inferences
- Borrow PaperQA's pattern: **page-anchored text plus metadata resolved from APIs, not from scraping**, and a manifest (known DOI/arXiv ID) to skip LLM metadata inference.
- GPT Researcher's BeautifulSoup default amounts to "all text" extraction (ScrapingHub F1 0.665 for beautifulsoup). It is high-recall and boilerplate-heavy. That is fine for finding quotes but bad as a citation display.

### Gaps
- OpenScholar ingestion: not researched within the tool-call budget (it is known to use a pre-built peS2o passage datastore, unverified).
- PaperQA's default chunk size and overlap were not stated on the fetched page.

## How should canonical text be normalized so LLM-quoted passages validate?

### Takeaway
No source fetched in this session covers this directly, so the points below are engineering inferences grounded in the benchmark observation that extractors rarely reproduce text exactly (ScrapingHub exact-match "accuracy" at most 0.33). The approach: store the raw bytes and a derived canonical text, validate quotes against a normalized view with an offset map back to the canonical text, and use a fuzzy fallback with a strict threshold.

### Cited Findings
- Even the top extractors reach full-text exact match on only about 17–33% of articles (readability_js 0.166, trafilatura 0.293) — [ScrapingHub benchmark](https://github.com/scrapinghub/article-extraction-benchmark). Different extractors yield different text, so quotes must be validated against the **same snapshot and extractor version** they were drawn from.

### Inferences
- **Store per fetch (versioned snapshot):** `snapshot_id`, URL, final URL, fetched_at, HTTP status, content-type, ETag/Last-Modified, `sha256(raw)`, raw HTML/PDF blob (on disk, gzipped), extractor name and version, `canonical_text` (plain text, the quoting source of truth), `markdown` (display only), and metadata JSON. A new snapshot is created only when the hash changes. Quotes reference `snapshot_id` plus `[start, end)` offsets into `canonical_text`, never into Markdown, because Markdown syntax shifts offsets.
- **Canonicalization (applied once at ingest, deterministically):** Unicode NFC; convert CRLF to LF; collapse runs of whitespace to a single space, but keep paragraph breaks as `\n\n`; remove soft hyphens (U+00AD) and zero-width chars (U+200B–U+200D, U+FEFF); convert NBSP to space. For PDFs, rejoin end-of-line hyphenation (`exam-\nple` → `example`) only when the joined word is plausible, and drop running headers, footers and page numbers.
- **Matching view (derived, with an offset map back to canonical):** additionally apply NFKC (ligatures ﬁ→fi, full-width forms), map curly quotes and apostrophes to ASCII, map en/em dashes to `-`, map ellipsis `…` to `...`, lowercase optional, and strip whitespace entirely for a "whitespace-insensitive" pass. Keep an index array `matchIdx → canonicalIdx` so a hit maps back to exact canonical offsets for display and highlighting.
- **Validation ladder:** (1) exact substring in canonical; (2) exact in the matching view; (3) fuzzy, for example a token-level Levenshtein / Smith-Waterman alignment with ≥0.95 similarity over the quote length, which tolerates LLM elisions like "[...]" by splitting on ellipses and requiring each fragment to match in order. Record which tier matched, and reject anything below the threshold ("passage invalid").
- Ask the LLM to quote from the provided canonical text, numbered by paragraph or offset, rather than from its memory of the page. This removes most mismatches at the source.
- For "source invalid" and "open failed": classify fetch failures (DNS, 4xx/5xx, paywall, robots-disallowed, empty extraction, SPA) and store them per snapshot, then fall back to Playwright, then the Wayback Machine (`web.archive.org/web/<timestamp>/<url>`, unverified pattern details).

### Gaps
- No published benchmark or primary source found on quote validation and normalization for LLM citations. A targeted search (for example "citation verification exact match LLM quotes fuzzy") is recommended if the report needs external backing.
- Wayback Availability API details and robots.txt handling were not researched within budget.

## When are APIs (arXiv, OpenAlex, Semantic Scholar, GitHub API) better than scraping?

### Takeaway
For metadata (title, authors, date, abstract, DOI, OA PDF link), APIs beat scraping: they are canonical, structured and stable. Scrape or extract only for full text. Respect the hard limits: arXiv allows 1 request every 3 seconds on a single connection; OpenAlex requires an API key since 2026-02-13 under a cost budget; Semantic Scholar allows 1 RPS with a key.

### Cited Findings
- **arXiv API / OAI-PMH / RSS**: "make no more than one request every three seconds, and limit requests to a single connection at a time." The limits apply across all your machines combined. For bulk full text, use S3 bulk data — [arXiv API Terms of Use](https://info.arxiv.org/help/api/tou.html)
- **OpenAlex**: API key required for all requests since 2026-02-13 (free key at openalex.org/settings/api). Budgets are $0.01/day without a key and $1/day with a free key, capped at 100 req/s. A `/rate-limit` endpoint reports remaining budget — [OpenAlex users group announcement](https://groups.google.com/g/openalex-users/c/rI1GIAySpVQ); [OpenAlex auth docs](https://developers.openalex.org/api-reference/authentication). Third-party pages cite "100,000 credits/day," which conflicts with or predates the official figures.
- **Semantic Scholar**: introductory limit of 1 RPS on all endpoints with a key. Unauthenticated requests share a pool (100 requests / 5 min per IP per the API page) and get 429 when exceeded. Higher rates are possible after review, and bulk datasets are recommended for high volume — [S2 API overview](https://semanticscholar.org/product/api); [S2 tutorial](https://webflow.semanticscholar.org/product/api/tutorial). Third-party claims of 100 RPS conflict with this.
- PaperQA2 resolves metadata through exactly these APIs (Crossref, S2, OpenAlex, Unpaywall) rather than scraping — [paper-qa](https://github.com/Future-House/paper-qa)

### Inferences
- **Routing rules for Source Feed:**
  - `arxiv.org/abs|pdf/<id>`: metadata from the arXiv API (≤1 req/3 s, cached) or OpenAlex; full text from `arxiv.org/html/<id>`, falling back to a PDF parsed with Marker or Docling.
  - DOI / publisher URL: OpenAlex or Crossref for metadata, Unpaywall/OpenAlex `best_oa_location` for a fetchable PDF, then extract.
  - `github.com/<owner>/<repo>`: use the GitHub REST API (README via `/repos/{o}/{r}/readme`, raw file contents) instead of scraping the JS-heavy UI. Raw Markdown also gives clean canonical text for quoting. Rate limits not researched here.
  - Blogs and docs: HTML pipeline (Defuddle/Readability, then a trafilatura fallback, then Playwright if empty).
- Use a single global rate limiter keyed by host (token bucket), a descriptive User-Agent with contact info kept generic, conditional GETs (ETag), and robots.txt checks for non-API scraping.

### Gaps
- GitHub API rate limits, the Crossref polite pool, and Wayback Availability API specifics were not fetched.
- No data found on what share of the user's typical sources fall into each route.
