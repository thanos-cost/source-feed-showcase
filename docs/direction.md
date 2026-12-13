# Source Feed: direction

Status: agreed with the owner on 2026-11-28. This is the founding document of the rebuilt Source Feed. It records what we are building and why. It is not a specification or an implementation plan; those come next, through the spec and ticket workflow.

## What we are building

A personal daily feed for the owner's own software and research projects. Each project gets a short edition every day: a handful of outside items (papers, articles, videos, podcasts, repositories and releases, discussions) that are relevant to that project, each with a short note on why it matters.

The first and only target for now is the owner's own projects folder on their Mac. A paid feed feature inside kb-llm-web (SynthesisKB) is a later goal and is tracked separately; nothing here should be built for it yet, but nothing should block it either.

## Why we are starting again

The first version (archived on the `archive/v1` branch) failed three real acceptance runs on 2026-11-17. It asked an AI to approve or reject every candidate at several strict checkpoints in a row, so almost nothing survived: the last run produced 0 of 3 Research items and 2 of 5 Feed items. Its tests used a fake AI that always agreed, so they stayed green throughout.

Research into roughly 30 working open-source systems found that none of them work that way. They give every candidate a score, sort, and show the top few. The full findings are in [the research report](../reports/Open%20source%20research%20feed%20architectures.md).

## Principles

1. **Rank, never gate.** Every candidate gets a score; the edition is the top few. Items are removed only for objective reasons: duplicate, already shown, dead link, blocked source.
2. **AI helps, it does not gatekeep.** A model may write searches, add to an item's score, and write the "why this matters" note. It never passes or fails an item, and if it fails the item still appears with the source's own summary.
3. **Learn from the owner.** Thumbs up and thumbs down are recorded from the first day and become the ranking signal. Save is a bookmark and teaches nothing.
4. **Free sources first, focused search on top.** Followed feeds and public APIs fill a stored pool at no cost. A focused search stage reads a project's richer context and searches the web for what that project needs now. Every paid service is switched on by the owner and sits under one monthly cap.
5. **Simple and restartable.** One run command does all due work and can safely be run again. No queues, leases or ledgers until a real need appears.
6. **Tested against reality.** Ranking and selection are plain functions tested with fixtures; model behaviour is tested with recorded real outputs, never an always-agreeing fake.
7. **An edition is never silently empty and never padded.** A thin day draws on earlier unshown items; if the pool is truly empty the edition says so.

## How it works for the owner's projects

The engine runs on the owner's Mac and points at the projects folder. The owner switches on the projects that should get a feed.

Each project has a **profile**: a short, readable description of what the project cares about, kept as a file inside the project folder. A small AI model writes it from the README, context documents, dependency names, recent commit titles and open issue titles: a summary, search terms, questions and interests, and things to avoid. The summary and search terms it writes count as approved, so search and explanations work on the first run. The owner edits the profile in plain language; an edit to the summary or search terms is sent nowhere until the owner approves it, with one exception. When a project has changed a lot, the rewrite request reads the current profile text, approved or not, because the owner chose rewrites without asking. The model writes the profile again, keeping the owner's wording where it still fits, and the replaced text is kept in the database. The engine only reads the projects; apart from the profile file, its data lives in its own folder.

The daily cycle:

1. **Collect** — new items from all followed sources go into one shared pool. An item is fetched once even if several projects could use it. For projects with focused search on, a model reads the project's open issues, recent commits, profile and questions, writes specific searches, and the results join the pool.
2. **Rank** — two scores per item. A local model measures closeness to the profile, for free, and picks the candidates worth a closer look. A small, cheap scoring model then rates how likely each of those is to help the project, up to a fixed number per project per day. The scores only sort; they never pass or fail an item.
3. **Select** — the top five per project become that day's edition, with variety across sources and one exploration slot.
4. **Explain** — each selected item gets a two-line note, and can be expanded into a briefing written on demand: what it would solve in the project, how to try it, what the community says, the evidence, and the risks.
5. **Learn** — thumbs up and thumbs down adjust the next day's ranking for that project.

## Frontend

A local web page in the browser, served only on the owner's Mac.

- **Today** — the editions, per project or all together, with earlier days one step back.
- **Entry** — type, source, age, title, the two-line explanation, and thumbs up / thumbs down / Save. "Why shown" opens the score breakdown.
- **Saved** — everything saved, searchable. An entry stays until the owner removes it.
- **Sources**: what is followed, when each source last worked, and where to follow or remove one.
- **Profiles** — the text the engine uses per project, editable.

The visual and interaction design is not improvised. It follows the design skills installed in `.claude/skills/` and the patterns collected in [the frontend design notes](../research_notes/Source%20Feed%20redesign/frontend_design_skills.md), starting from the first prototype.

## Later: a paid feature in kb-llm-web

kb-llm-web is a native Swift app that stores everything as files, with no server. The agreed direction for a paid feed there:

- The same engine runs on a small server the owner operates. It collects once for all subscribers.
- A subscriber switches the feed on per Topic and approves a short summary of that Topic. Only that summary, and their thumbs up/down feedback, leave the device.
- The server ranks and prepares the daily edition; the app downloads and shows it beside Sources. "Save as Source" stores the item as a file in the Topic.
- An intermediate step is possible first: the engine on the owner's Mac writes feed files into the owner's own knowledge base, to design the Swift screen without a server.

This is why the engine treats "a profile" as the central idea: a project today, a Topic later.

## Decisions on record

| Decision | Choice |
|---|---|
| Old code | Not carried over, apart from a few small utilities named in the code audit. Archived on `archive/v1`. |
| First target | The owner's own projects folder. |
| Profile location | A file inside each project folder. |
| Personal frontend | Local web page in the browser. |
| kb-llm-web premium ranking | Done on the server to start. |
| Reactions | Thumbs up and thumbs down teach the ranking. Save is a read-later bookmark only. |
| Retention | Everything is kept: items, reactions, editions, score breakdowns, model exchanges. |
| Focused search | In the first version, per project, using the richer project context. Agreed 2026-11-29. |
| Scoring | Two scores: a local embedding model, then a cheap scoring model (Jev) with a hard daily limit per project. Agreed 2026-11-29. |
| Briefings | Expandable, written on demand by Claude Haiku 5.5 after reading the item and its public discussion, with a Sonnet rewrite on request. Agreed 2026-11-29. |
| Query writing | A standing set of searches per project, rewritten weekly and topped up only when the project changes. Agreed 2026-11-29. |
| Profile writing | A model writes each profile's four parts from the project's own material, and writes them again when the project has changed a lot. What it writes starts approved. Rewrite requests read the current profile text, approved or not, because the owner chose rewrites without asking, and any extra sections and free text the owner added are kept in the rewritten file. This replaces the earlier rule for the owner's projects, under which a long private description was drafted without AI, stayed on the Mac, and only a summary the owner had written and approved by hand was sent out. Why: focused search already sends commit and issue titles to a model, so a model-written profile adds no new exposure, and the owner no longer has to write and approve a summary before search and explanations work. The private description is retired; the local ranking model read only its first 512 tokens. Profile writing is a paid feature with its own switch (`paid.profiles`), under the monthly cap. Owner decision 2026-11-30. |
| Cost target | About fifty US cents per project per month. |
| Paid spend | One monthly cap for search, scoring and explanations, starting at five US dollars. |
| Planning method | Spec, then tickets, as vertical slices. No implementation plan is fixed in this document. |

## Supporting material

- [Research report](../reports/Open%20source%20research%20feed%20architectures.md) — what working open-source systems do, and the diagnosis of the first version.
- [Design draft](redesign/DESIGN.md) — a detailed technical draft from the research stage: data model, interfaces, ranking recipe, sources, costs. Input to the spec, not a commitment. Its build slices and its file-only kb-llm-web section are superseded by this document.
- `research_notes/` — the underlying notes, including the audit of the old code, the source and cost catalogue, the kb-llm-web investigation and the frontend design research.
