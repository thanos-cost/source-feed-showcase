# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

TypeScript on Node, built-in SQLite, and a small React + Vite page served by the same Node process on `127.0.0.1` only. These come from the spec (issue #54) and the design draft (`docs/redesign/DESIGN.md`), and stand unless a ticket finds a reason to change them. No application code exists yet (repository restarted 2026-11-28).

## Users

One user: the owner, a solo builder with many software and research projects in one folder on their Mac. They read in two ways:

- **Morning pass.** A focused sitting at the desk, going through each project's edition (about five items) and reacting with thumbs up or thumbs down.
- **Coming back later.** Returning during the day to open briefings on items that looked promising, or to work through Saved items.

The job: find outside material (papers, articles, videos, podcasts, repositories and releases, discussions) that can actually move one of their projects forward, without reading a general news feed.

## Product Purpose

Source Feed gives each switched-on project a short daily edition: a handful of outside items relevant to that project, each with a two-line note on why it matters, expandable into an on-demand briefing (what it would solve, how to try it, what the community says, evidence, risks). Thumbs up and thumbs down teach the ranking for that project.

Success means specific, immediately usable finds for a project, not a reader for followed sources. An edition is never silently empty and never padded.

## Positioning

The feed is grounded in each project's own profile (written by a model from its README, context documents, dependencies, recent commits and open issues, rewritten when the project changes a lot, and editable by the owner) and in focused searches written for what that project needs now. Every candidate is scored and the top few are shown: AI ranks and explains, it never decides pass or fail. Reactions are counted per project, so the same item can be wrong for one project and right for another.

## Operating Context

- Runs entirely on the owner's Mac. One `run` command does all due work and can be rerun safely.
- The engine only reads the project folders; apart from each project's profile file, its data lives in its own folder.
- Paid services (profile writing, search, scoring, briefings) are off until switched on and sit under one monthly cap, starting at five US dollars; the target is about fifty US cents per project per month. Briefings are written only when the owner asks for one.
- Everything is kept: items, reactions, editions, score breakdowns, model exchanges.

## Capabilities and Constraints

Screens agreed in `docs/direction.md`:

- **Today:** the editions, per project or all together, with earlier days one step back.
- **Entry:** type, source, age, title, the two-line note, and thumbs up / thumbs down / Save. "Why shown" opens the score breakdown. The note expands into a briefing on demand (Haiku, with a Sonnet rewrite on request).
- **Saved:** everything saved, searchable. An entry stays until the owner removes it.
- **Sources:** what is followed, when each source last worked, and where to follow or remove one. Failing sources keep retrying on their own and are dropped after a month.
- **Profiles:** the text the engine uses per project, editable in plain language, with the owner's own questions.

Terminology: *edition* (one project's items for one day), *profile* (what a project cares about), *pool* (all collected items), *briefing* (the expanded explanation). Save is a read-later bookmark and teaches nothing; an item with no reaction is neutral; a reaction can be undone.

Constraints:

- The Mac desktop browser is the main place of use. Since 2026-11-29 the owner also reads on the iPhone, through Tailscale (#77), so every page must also work at phone width (#80). The engine and the page server still run only on the Mac.
- No paid request is made without the owner's explicit approval.
- A later paid feed inside kb-llm-web (a native Swift app) will reuse the engine with a Topic in place of a project. Nothing is built for it yet, but nothing here should block it.

## Brand Commitments

Name: Source Feed. No logo, visual identity or voice guide exists. Project documents use plain, direct English.

## Evidence on Hand

No real editions, reactions or screenshots exist yet. Research and decisions: `docs/direction.md`, issue #54 (spec), `reports/Open source research feed architectures.md`, `research_notes/Source Feed redesign/` (including `frontend_design_skills.md`). Future work must not invent usage numbers, quotes or results.

## Product Principles

1. **Rank, never gate.** Show the top few; remove items only for objective reasons (duplicate, already shown, dead link, blocked source).
2. **Specific and usable beats broad.** Each item must say why it matters to this project now.
3. **Finite by design.** An edition is a short, complete set with a clear end, never an endless stream and never padded.
4. **Learning is visible and reversible.** Reactions are cheap, per project, undoable, and change the next edition.
5. **Spend only on request.** Costly work (briefings, rewrites) happens when the owner asks, under a visible cap.

## Accessibility & Inclusion

No product-specific needs beyond normal good practice: sufficient contrast, full keyboard operation, readable text sizes, reduced-motion respect.
