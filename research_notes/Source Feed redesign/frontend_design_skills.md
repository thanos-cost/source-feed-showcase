# Frontend design skills, guidelines and reference UIs for the Source Feed page

Research date: 2026-11-28. Purpose: pick the design guidance an AI coding agent (Claude Code) should follow, instead of its default taste, when building the Source Feed "daily edition" page (React + Vite; calm editorial reading/triage UI; sidebar of projects, about 5 cards per project, Keep / Skip / Save, expandable "why shown", plus Saved, Sources and Profiles screens; keyboard-friendly; light and dark; desktop first, readable on a phone).

Nothing was installed and no downloaded code was run. Everything downloaded was read as untrusted data.

**What a "skill" is, in one line:** a folder with a `SKILL.md` instruction file (plus optional reference files and scripts) that Claude Code loads when a matching task comes up. Think of it as a house style guide the agent opens before it starts designing. Some skills are pure text; others also ship programs and "hooks" (commands the harness runs automatically, outside the agent's control). That difference is the main safety question below.

---

## 1. Bottom line

| Role | Pick | Why |
|---|---|---|
| **Primary design skill** | **Impeccable** (`pbakaus/impeccable`) | The only candidate that covers the whole workflow (spec, build, critique, audit, polish) and that has explicit modes for app screens ("Operate") and reading surfaces ("Read") which tell the agent to be restrained and precise instead of flashy. It also persists decisions to `PRODUCT.md` / `DESIGN.md`. |
| **Complement 1: audit rules** | **Vercel `web-design-guidelines`** | 10 KB of plain text, about 100 terse, checkable rules (accessibility, focus, keyboard, typography details, dark mode). No scripts. Used as a code-level checklist at review time. |
| **Complement 2: polish and stress test** | **Emil Kowalski `emil-design-eng` + `break-ui`** | Interaction-feel rules (notably "never animate keyboard-initiated actions", which matters for j/k triage) and a worst-case-data stress test for cards. Plain text only. |
| Already installed | Matt Pocock `prototype` (in `~/.claude/skills/prototype`) | Covers the prototype step: several radically different UI variants on one route, switched by `?variant=`. No extra install needed. |
| Zero-executable fallback for primary | **Anthropic `frontend-design`** | 9 KB, one file, no scripts. Use it instead of Impeccable if you do not want a skill that downloads and runs a binary (see safety notes). |
| Conditional | `shadcn` skill | Only if the build uses shadcn/ui. It runs `npx shadcn@latest info --json` every time it loads. |

**The one trade-off to decide:** Impeccable is the best fit but is not "just text". Its launcher downloads a native binary on first use, and its new-design flow contacts `impeccable.style`. The fallback stack (frontend-design + Vercel guidelines + Emil) is 100% Markdown with nothing to execute. Details in section 4.

---

## 2. Candidates surveyed (all verified to exist on 2026-11-28)

Stars and dates from the GitHub API on the research date. "Installs" from the skills.sh leaderboard page.

| Repo | Stars | Last push | Licence | skills.sh installs | What it is |
|---|---|---|---|---|---|
| `anthropics/skills` (`skills/frontend-design`) | 201.8k | 2026-11-16 (skill folder last changed 2026-09-03) | Apache-2.0 for this skill (`LICENSE.txt` in the folder; repo-level licence field is empty) | 1.2M (rank 16) | Official Anthropic skill. One 9.4 KB `SKILL.md`. Byte-identical copy ships as the `frontend-design` plugin in `anthropics/claude-plugins-official` (48.5k stars, Apache-2.0). |
| `pbakaus/impeccable` | 118.4k | 2026-11-28 | Apache-2.0 | 442k | One skill, 24 sub-commands, 50+ reference playbooks, a Rust "engine" binary (anti-pattern detector, screenshots, live browser mode), optional hooks and 5 sub-agents. v4.11.1. |
| `vercel-labs/agent-skills` (`skills/web-design-guidelines`) | 35.1k | 2026-11-20 | none declared at repo level (the rules come from `vercel-labs/web-interface-guidelines`, MIT, 1.3k stars, last push 2026-10-05) | 918k (rank 60) | Review-only skill: `SKILL.md` (2 KB) + `references/command.md` (8 KB rule list). Same repo also has `react-best-practices`, `composition-patterns`, `react-view-transitions`, `writing-guidelines`. |
| `emilkowalski/skills` | 60.8k | 2026-11-15 | MIT | `emil-design-eng` 490k, `review-animations` 344k, `apple-design` 338k | 20 Markdown-only skills on design engineering and motion. |
| `Leonxlnx/taste-skill` | 122.5k | 2026-11-26 | MIT | `design-taste-frontend` 839k | "Anti-slop" skill for **company/marketing websites**. 39 MB, Node scripts, headless Chrome, Stop hook. |
| `nextlevelbuilder/ui-ux-pro-max-skill` | 155.4k | 2026-11-27 | MIT | 478k | Searchable CSV database (styles, palettes, font pairings, 141 UX rules) queried through a Python script. |
| `shadcn-ui/ui` (`skills/shadcn`) | 129.3k | 2026-11-27 | MIT | n/a | Official shadcn skill: how to use the CLI and compose components correctly. Also `migrate-radix-to-base`. |
| `mattpocock/skills` | 334.6k | 2026-11-27 | MIT | `grill-me` 1.6M | Engineering workflow skills. Only design-relevant one is `engineering/prototype` (UI variants / logic demo). Already installed globally on this machine. |
| `ibelick/ui-skills` | 11.5k | 2026-11-27 | MIT | n/a | `baseline-ui` (3.4 KB of MUST/NEVER rules), `fixing-accessibility`, `improve-ui`, `create-design-md`. |
| `jakubkrehel/make-interfaces-feel-better` | 4.4k | 2026-11-18 | MIT | n/a | Small polish skill (not downloaded). |
| `raphaelsalaja/userinterface-wiki` | 963 | 2026-07-29 | MIT | n/a | "Living manual" of interface rules (not downloaded). |

Also seen on the skills.sh leaderboard but not pursued: `uizze` (`ui-taste`, 1.2M installs but the GitHub repo has only 154 stars, so the numbers do not line up) and `designed-by-ai/skills` (`design-mobile-apps`, mobile only).

**A caution on popularity:** star and install counts for agent skills are very high across the board and are a weak quality signal. The independent comparisons found in search were listicles or small one-prompt tests of landing pages, which is not this product's surface. The recommendation here rests on reading the files, not on rankings.

---

## 3. Downloaded candidates

All under `$TMPDIR/design-skills/` (the scratchpad is temporary and can be cleared by a reboot).

| Directory | Upstream | Commit | Size | The part that matters |
|---|---|---|---|---|
| `anthropics-skills/` | anthropics/skills | `e4bb5d9` (2026-11-16) | 16 MB | `skills/frontend-design/` (24 KB) |
| `impeccable/` | pbakaus/impeccable | `2fc5e14` (2026-11-26) | 116 MB | `.claude/skills/impeccable/` (2.3 MB), `.claude/agents/`, `plugin/hooks/hooks.json` |
| `vercel-agent-skills/` | vercel-labs/agent-skills | `5a37a63` (2026-11-20) | 9.4 MB | `skills/web-design-guidelines/` (12 KB) |
| `web-interface-guidelines/` | vercel-labs/web-interface-guidelines | `434b7f9` (2026-10-05) | 188 KB | `README.md` (the full prose guidelines), `command.md` |
| `emilkowalski-skills/` | emilkowalski/skills | `64eb3de` (2026-11-15) | 716 KB | `skills/emil-design-eng/`, `skills/break-ui/`, `ui-cheatsheet.md` |
| `taste-skill/` | Leonxlnx/taste-skill | `952435f` (2026-11-27) | 69 MB | `skills/taste-skill/` (39 MB) |
| `ui-ux-pro-max/` | nextlevelbuilder/ui-ux-pro-max-skill | `11ca2b3` (2026-11-27) | 31 MB | `.claude/skills/ui-ux-pro-max/` |
| `shadcn-skill/` | shadcn-ui/ui (sparse checkout of `skills/` only) | `0e5b2e6` (2026-11-25) | 2.6 MB | `skills/shadcn/` (204 KB) |
| `ibelick-ui-skills/` | ibelick/ui-skills | `49289ef` (2026-11-27) | 6.4 MB | `skills/baseline-ui/` |
| `mattpocock-skills/` | mattpocock/skills | `bbadaa6` (2026-11-27) | 1.7 MB | `skills/engineering/prototype/` |

---

## 4. What each top candidate actually contains

### 4.1 Impeccable (recommended primary)

**What it instructs.** Work like a design director, but scale ambition to the surface's "mode":

- **Operate** (app UI, tools, settings): "scanability, consistency, native expectations, and the real usage scene outrank expression. Brand lives in precise details." The visual identity may lend only four things: type, palette, density and one signature move. It never supplies layout, navigation or controls.
- **Read** (articles, docs): the frame (masthead, nav rail, section openers) carries the identity; "the reading column inside it stays calm: a reading face, real contrast, a real measure" (about 60 to 75 characters, body near 16px).
- Persuade and Experience are for marketing pages and portfolios and are not relevant here.

Source Feed's daily edition is an Operate surface with a Read flavour, so these two modes are exactly the guidance wanted.

It also has a "craft floor" checklist read before any UI edit: contrast at least 4.5:1, body measure 65 to 75ch, more space above a heading than below it, all states designed (hover, disabled, loading, error, empty), and themed "browser surfaces" (text selection, caret, scrollbars, focus rings, tabular numerals). It lists default habits to refuse: same-size icon+heading+text cards as page structure ("cards are the lazy container; nested cards are always wrong"), eyebrow labels above headings (an outright ban), gradient text, a coloured bar down one side of a rounded box, monospace as a "technical" costume, emoji as icons.

**How it is invoked.** One skill, `/impeccable <command> [target]`:

| Stage | Commands |
|---|---|
| Build | `init` (writes `PRODUCT.md`), `shape` (interview, then a design brief with no code), `document` (writes `DESIGN.md` from code), `extract` |
| Evaluate | `critique` (UX review with heuristic scoring, two independent assessments), `audit` (accessibility, performance, responsive, scored 0 to 4) |
| Refine | `polish`, `distill`, `quieter`, `bolder`, `harden` (errors, edge cases), `onboard` (empty states, first run) |
| Enhance | `typeset`, `layout`, `colorize`, `animate`, `delight`, `overdrive` |
| Fix | `clarify` (UX copy), `adapt` (other screen sizes), `optimize` |
| Iterate | `live` (pick elements in the browser and try variants), `generate` |

**Size.** `SKILL.md` 12.7 KB; 55 reference files (about 500 KB of Markdown; biggest are `live.md` 42 KB, `new-work.md` 35 KB, `critique.md` 28 KB); 1.1 MB font index; 570 KB browser script for live mode. Only the needed playbook is loaded per command, so the context cost per task is modest.

**Scripts, hooks and network (read this before adopting).**

1. **Native binary.** `scripts/impeccable` is a shell launcher. It runs a self-contained "engine" binary. If the binary is not present it downloads it once from `https://github.com/pbakaus/impeccable/releases/download` into `~/.impeccable/bin/<version>/`, and refuses to run it unless its SHA-256 matches `scripts/engine-checksums.txt`. The engine source is in the repo (`crates/`, Rust, Apache-2.0), but what executes is the prebuilt release binary. `SKILL.md` step 1 tells the agent to run `impeccable context` once per session.
2. **Hooks.** The plugin install (and `npx impeccable install`) registers three hooks: `SessionStart`, `PostToolUse` on every `Edit|Write`, and `Stop` (30 s timeout). All run the launcher. The README states plainly: "Hooks run outside model approval... so the first edit can download the engine." **A manual folder copy installs no hooks**; the README confirms "a manual copy skips the design hook and subagents".
3. **Telemetry and catalogue fetch.** README: "When a new design starts, the skill fetches a set of visual directions from the impeccable.style catalog. Turning telemetry off doesn't stop that request; it stops the anonymous record of which directions were shown and which one you picked." It says project name, files, code and `PRODUCT.md` are never sent. Off switches: `DO_NOT_TRACK=1`, or `"telemetry": false` in `.impeccable/config.json`, or `npx impeccable telemetry off`. The API base is `https://impeccable.style/api` (`crates/context/src/telemetry.rs`).
4. **Live mode** injects a script tag into `index.html` during a session and runs a local server. Optional; do not use it unless wanted.
5. **Files it writes in the project:** `PRODUCT.md`, `DESIGN.md`, `.impeccable/` (config, critique snapshots, surface briefs).
6. **Fallback behaviour is built in.** If the launcher is refused or fails, `SKILL.md` tells the agent not to retry, to say "Context loading did not run; I'll read the existing project context directly", and to carry on from the Markdown playbooks. So the skill is still usable as text-only guidance if the binary is never allowed to run; you lose the detector, `shot` screenshots and live mode.
7. No instructions unrelated to design were found in the files read. One content rule is non-design but benign (do not use hate-movement symbols as decoration).

**Install options.**

- Plugin: `/plugin marketplace add pbakaus/impeccable`, then install from `/plugin`. Installs skill + agents + hooks at user level.
- Installer: `npx impeccable install` (asks project or global, offers the hook).
- Manual copy (project-local, no hooks): copy `.claude/skills/impeccable` into the project's `.claude/skills/`. Recommended here.

### 4.2 Anthropic `frontend-design` (zero-executable fallback primary)

**What it instructs.** Act as a design lead giving each client a distinct identity. Ground the design in the subject matter. Typography carries personality: one or two families, a deliberate scale following *The Elements of Typographic Style*, line length under 80 characters, a little more line-height for serif body. Motion sparingly; motion that answers a user action is welcome. Process: write a short token plan (4 to 6 named colours, type roles, ASCII layout sketch, principles), review it against the brief for generic defaults, then build, then self-critique with screenshots. "Spend your boldness in one place." A quality floor: responsive to mobile, visible keyboard focus, reduced motion respected. A final section on UX writing: plain verbs, sentence case, buttons say what happens, empty screens invite action, errors say what went wrong and how to fix it.

**Especially relevant warning.** It lists the looks AI-generated design clusters around, and a "calm editorial reader" brief pulls toward three of them:

1. warm cream background (near `#F4F1EA`) + high-contrast serif + terracotta accent (near `#D97757`);
2. broadsheet layout with hairline rules, zero radius, newspaper columns;
3. "template chrome": tracked-out ALL-CAPS eyebrow labels, meta strings joined with middle dots (`A · B · C`), monospace for small data labels, `→` appended to links.

The card metadata line ("type · source · age") is precisely the middle-dot pattern. Not forbidden, but it should be a decision, not a default.

**Invoked** automatically by description match (or `/frontend-design`). **Size** 9.4 KB, one file plus licence. **Scripts/hooks/network:** none. **Safety concerns:** none. **Install:** `/plugin install frontend-design@claude-plugins-official`, or copy the folder.

**Weakness for this project:** written mainly for pages with a "hero"; no modes for app UI, no spec/critique/audit commands, no persistent design file.

### 4.3 Vercel `web-design-guidelines` (recommended audit complement)

**What it instructs.** "Read the bundled guidelines, read the files, check every rule, output terse `file:line` findings." The rule file covers: accessibility (labels, semantic elements, `aria-live`), focus states (`:focus-visible`, never remove outlines without replacement, sticky headers must not cover the focused element), forms, animation (`prefers-reduced-motion`, transform/opacity only, never `transition: all`), typography details (real ellipsis `…`, curly quotes, non-breaking spaces, `tabular-nums`, `text-wrap: balance`), content handling (truncation, `min-w-0`, empty states, short/average/very long content), performance (virtualise lists over 50 items), navigation and state (URL reflects state, links are real `<a>`, destructive actions need confirm or undo), touch, safe areas, dark mode (`color-scheme: dark`, matching `theme-color`), i18n (`Intl.DateTimeFormat`), copy.

**Invoked** as `/web-design-guidelines <file-or-pattern>` or by phrases like "review my UI". **Size** 10 KB total. **Scripts/hooks:** none. **Network:** none at run time; it explicitly says "Do not fetch rules from the network", and the bundled rules are pinned by SHA-256 (verified: the hash of the bundled file matches the stated `d246b026…` and matches upstream `command.md`). The only shell commands are in an optional "how to update the snapshot" section for maintainers. **Safety concerns:** none.

**Install:** `npx skills add vercel-labs/agent-skills --skill web-design-guidelines`, or copy the folder.

The longer prose version of the same guidelines (worth reading once) is `web-interface-guidelines/README.md` and https://vercel.com/design/guidelines.

### 4.4 Emil Kowalski skills (recommended polish complement)

**What they instruct.** `emil-design-eng` (28 KB): the "invisible details" philosophy plus concrete rules. The animation decision table is directly useful: "100+ times/day (keyboard shortcuts, command palette toggle): No animation. Ever." and "Never animate keyboard-initiated actions." Also: buttons need an `:active` press state, popovers scale from their trigger, `ease-out` under 300ms, never animate from `scale(0)`. Reviews must be output as a Before / After / Why table. `break-ui` (15 KB): feed the component realistic worst-case data (very long titles, missing fields, a count of exactly 1, zero items, non-Latin text) behind a dev-only "Demo data / Worst case" toggle, and report what broke before fixing. `ui-cheatsheet.md` (16 lines): e.g. "Old timestamps read '340 days ago': switch to an absolute date after a week"; "cap the line at about 65 characters"; pluralise with `Intl.PluralRules`.

Other skills in the repo: `prototype` (variants behind a visual picker), `pick-ui-library` (curated list: Base UI, cmdk, Sonner, Vaul, motion, Virtuoso, zustand, clsx, cva, next-themes), `learn-taste` (turn the user's corrections into rules in `DESIGN.md`), `review-animations`, `animate`, `remove-animations`, `apple-design`, plus mobile/Swift/Expo ones that are irrelevant here.

**Invoked** by name (`/emil-design-eng`, `/break-ui`); several are `disable-model-invocation: true`, meaning they only run when you type the command. **Scripts/hooks/network:** none; all Markdown. **Quirks, not safety problems:** each skill prints a fixed one-line greeting when invoked without a question; `learn-taste` instructs the agent to read past session transcripts under `~/.claude/projects/` (local only, but worth knowing; not in the recommended set).

**Install:** `npx skills@latest add emilkowalski/skills`, or copy individual folders.

### 4.5 Looked at and not recommended for this project

- **taste-skill (`design-taste-frontend`).** Explicitly for "professional company websites at the level of figma.com and x.ai": one section per screen, real photographs, hero entrances, hover lifts on every card. That is the opposite of a calm triage tool. It also declares a **Stop hook in the skill's frontmatter** that runs `node gate.mjs` with a 600-second timeout, needs Node 22+ and Chrome, spawns headless Chrome, and fetches icons from jsDelivr and photos from Wikimedia Commons. Wrong fit and the heaviest runtime footprint.
- **ui-ux-pro-max.** A lookup database behind `python scripts/search.py` (local, standard library only for the main skill; sibling skills in the same repo call `subprocess` and make HTTP requests for logos/backgrounds). Good breadth, but it hands the agent canned "style + palette + font pairing" recipes, which tends toward the generic result the user wants to avoid. Its 141-rule UX checklist overlaps the Vercel list.
- **ibelick `baseline-ui`.** Sensible 3.4 KB MUST/NEVER list (use `h-dvh`, accessible primitives, `text-balance`, no gradients, "NEVER add animation unless explicitly requested"). Overlaps the Vercel rules and Impeccable's craft floor; adds little on top.
- **Vercel `react-best-practices`.** About Next.js/React performance (waterfalls, bundles). Engineering, not design; optional for the build step.

### 4.6 Overlaps and conflicts between the recommended three

| Topic | Who says what | Resolution for Source Feed |
|---|---|---|
| Capitalisation | Vercel: "Title Case for headings/buttons". Anthropic: "sentence case". | Sentence case (calmer, editorial). Record it in `DESIGN.md` so the Vercel audit does not flag it. |
| Cards | Impeccable: cards are "the lazy container"; same-size cards as page structure is a default to refuse. The product spec says "cards". | Design each item as an **entry row in a list** (title-led, separated by space or a hairline), not a boxed, shadowed card. NN/g agrees: lists scan better when every item has the same fields in the same place. |
| Eyebrow / kicker labels | Impeccable bans them; Anthropic calls ALL-CAPS labels an AI tell. The spec has a "type" label (paper / article / video / repo). | Keep type as information, not decoration: a small icon or a plain lowercase word in the metadata line, not a tracked-out caps eyebrow above the title. |
| Motion | Emil: none on keyboard actions. Impeccable: "one authored moment". Vercel: honour reduced motion, never `transition: all`. | Consistent. Keep/Skip via keyboard is instant; the "why shown" expand may animate briefly on pointer use. |
| Accessibility audit | Impeccable `audit` and the Vercel rule list overlap. | Use Vercel for the line-by-line code check, Impeccable `critique` for the judgment-based design review. |
| Design memory | Impeccable writes `DESIGN.md`/`PRODUCT.md`; Emil's `learn-taste` and ibelick's `create-design-md` do similar. | One owner: Impeccable's `DESIGN.md`. |
| Primary voice | Impeccable and Anthropic `frontend-design` both want to set direction. | Install one as primary. If both are present, `frontend-design` will auto-trigger on the same tasks and the agent gets two sets of process instructions. |

---

## 5. Recommended workflow: prototype, spec, build, review

| Step | Skill | What happens | Output |
|---|---|---|---|
| 0. Context | `/impeccable init` | Short interview about the product, user and usage scene. | `PRODUCT.md` |
| 1. Prototype | `/prototype` (Matt Pocock, already installed), "what should this look like" branch | 3 radically different versions of the daily edition on one route, switched with `?variant=`, using real feed items. | A chosen direction; throwaway code |
| 2. Spec | `/impeccable shape daily edition` | Discovery questions, then a confirmed design brief with no code. Decide list-vs-card, type scale, light/dark palette, shortcut map. | Design brief + `DESIGN.md` |
| 3. Build | Impeccable (auto, reads `craft-floor.md` before each UI edit); `shadcn` skill only if shadcn/ui is used | Implement screens against `DESIGN.md`. | Working UI |
| 4a. Review: rules | `/web-design-guidelines src/**/*.tsx` | Terse `file:line` list of rule violations. | Fix list |
| 4b. Review: design | `/impeccable critique`, then `/impeccable audit` | Scored UX critique and a technical audit. | Prioritised findings |
| 4c. Review: stress | `/break-ui` on the card and the sidebar | Worst-case titles, missing "why it matters", 0 items, 1 item. | Break report |
| 5. Polish | `/impeccable typeset`, `/impeccable polish`, `/impeccable adapt` (phone), `/impeccable onboard` (empty states); `/emil-design-eng` for press/hover/focus feel | Final pass. | Shipped UI |

**Screenshot review loop.** Both Anthropic's skill ("a picture is worth 1000 tokens") and Impeccable (`impeccable shot <url>` captures desktop and mobile) ask the agent to look at the rendered page. Without the Impeccable binary, the same loop works with whatever browser tool the session has (this environment exposes preview/screenshot tools; alternatives are Chrome DevTools MCP, Playwright MCP, or Vercel's `agent-browser` CLI, all Apache-2.0 and actively maintained).

---

## 6. Project-local install commands (not executed)

"Project-local" means the skills live inside this repo's `.claude/skills/` and apply only here. Copying folders is the safest method because nothing third-party runs during install, and no hooks are registered.

The scratchpad is temporary. If it has been cleared, re-clone first (`git clone --depth 1 https://github.com/<owner>/<repo>`), ideally at the commits listed in section 3.

```bash
S="$TMPDIR/design-skills"
P=".claude/skills"
mkdir -p "$P"

# Primary
cp -R "$S/impeccable/.claude/skills/impeccable"                   "$P/impeccable"

# Complement 1: audit rules
cp -R "$S/vercel-agent-skills/skills/web-design-guidelines"       "$P/web-design-guidelines"

# Complement 2: polish + stress test
cp -R "$S/emilkowalski-skills/skills/emil-design-eng"             "$P/emil-design-eng"
cp -R "$S/emilkowalski-skills/skills/break-ui"                    "$P/break-ui"
```

Resulting paths:

- `.claude/skills/impeccable/SKILL.md`
- `.claude/skills/web-design-guidelines/SKILL.md`
- `.claude/skills/emil-design-eng/SKILL.md`
- `.claude/skills/break-ui/SKILL.md`

Impeccable settings to apply with it:

```bash
# Turn off the anonymous choice telemetry for this project
mkdir -p .impeccable
printf '{\n  "telemetry": false\n}\n' > .impeccable/config.json
```

- Optional: Impeccable's five reviewer sub-agents (used by `critique` and `polish`; without them it runs a marked "degraded" single-context review): `cp "$S"/impeccable/.claude/agents/impeccable-*.md .claude/agents/`
- Do **not** copy `impeccable/.claude/settings.json` (that is the file that registers the three hooks) unless the automatic detector is wanted.
- The first `impeccable context` call will ask to run the launcher, which downloads the engine binary to `~/.impeccable/bin/`. Deny it to stay text-only; the skill then falls back to reading `PRODUCT.md`/`DESIGN.md` directly.

Zero-executable alternative primary (use instead of the Impeccable line, not in addition):

```bash
cp -R "$S/anthropics-skills/skills/frontend-design"               "$P/frontend-design"
```

Equivalent upstream install commands, for reference (these run third-party installers through `npx`, and the plugin route installs at user level, not project level):

| Skill | Command |
|---|---|
| Impeccable | `/plugin marketplace add pbakaus/impeccable` then install from `/plugin` (includes hooks); or `npx impeccable install` |
| frontend-design | `/plugin install frontend-design@claude-plugins-official` |
| web-design-guidelines | `npx skills add vercel-labs/agent-skills --skill web-design-guidelines` |
| Emil Kowalski | `npx skills@latest add emilkowalski/skills` |
| shadcn | documented at https://ui.shadcn.com/docs/skills |
| taste-skill (not recommended) | `/plugin marketplace add Leonxlnx/taste-skill` + `/plugin install taste-skill@taste-skill` |
| ui-ux-pro-max (not recommended) | `/plugin marketplace add nextlevelbuilder/ui-ux-pro-max-skill` + `/plugin install ui-ux-pro-max@ui-ux-pro-max-skill` |

---

## 7. Guideline sources that are not skills (all URLs returned HTTP 200 on 2026-11-28)

| Source | URL | Use for Source Feed |
|---|---|---|
| Vercel Web Interface Guidelines (prose) | https://vercel.com/design/guidelines and local `web-interface-guidelines/README.md` | The fuller reasoning behind the audit rules: keyboard everywhere, focus management, optimistic updates, URL as state, copy style. |
| Rauno Freiberg, "Web Interface Guidelines" | https://interfaces.rauno.me/ (repo `raunofreiberg/interfaces`, 2.0k stars, last commit 2023-09, no licence) | The original list the Vercel one grew from. Short, still accurate, unmaintained. |
| WAI-ARIA APG Feed pattern | https://www.w3.org/WAI/ARIA/apg/patterns/feed/ | The accessibility contract for a feed: container `role="feed"`, each item `role="article"` with `aria-labelledby` (title), `aria-describedby` (summary), `aria-posinset`/`aria-setsize`; suggested keys Page Down/Up for next/previous article. Notes that feed shortcuts have no established convention, so they must be documented in the UI. |
| WCAG 2.2 quick reference | https://www.w3.org/WAI/WCAG22/quickref/ | Contrast 4.5:1 (1.4.3), focus visible and not obscured (2.4.7, 2.4.11), target size 24px minimum (2.5.8), and character-key shortcuts must be remappable, switchable off, or active only on focus (2.1.4). The last one applies directly to single-key j/k/s shortcuts. |
| NN/g, Cards component | https://www.nngroup.com/articles/cards-component/ ; video https://www.nngroup.com/videos/card-view-vs-list-view/ | Cards suit heterogeneous, browse-style content; lists are better for scanning because each field sits in a predictable position and they use space efficiently. |
| NN/g, Recommendation guidelines | https://www.nngroup.com/articles/recommendation-guidelines/ | Five rules that map onto "why shown": clearly state the source of data behind a recommendation; separate recommendations into specific categories; let users fine-tune (thumbs up/down); update immediately and in place when feedback is given. |
| Refactoring UI | https://www.refactoringui.com/ (paid book; principles widely summarised) | Hierarchy through weight and colour before size; start with too much white space; limit choices with a spacing and type scale; de-emphasise secondary text instead of emphasising primary. |
| Butterick's Practical Typography | https://practicaltypography.com/ | Free, authoritative: line length 45 to 90 characters, line spacing 120 to 145%, body size first. |
| Apple HIG Typography | https://developer.apple.com/design/human-interface-guidelines/typography | Text-style hierarchy, minimum sizes, Dynamic Type thinking for the phone view. |
| Material 3 Typography | https://m3.material.io/styles/typography/overview | Role-based type scale (display, headline, title, body, label) as a naming model for tokens. |
| Tailwind Typography plugin | https://github.com/tailwindlabs/tailwindcss-typography (6.5k stars, MIT, last push 2026-06) | `prose` defaults for any long-form rendered HTML (e.g. an expanded abstract). Not needed for the card list itself. |
| Radix Primitives | https://www.radix-ui.com/primitives/docs/overview/introduction (19.6k stars, MIT, last push 2026-10-14) | Accessible unstyled components; slower release cadence now. |
| Base UI | https://base-ui.com/ (`mui/base-ui`, 11.5k stars, MIT, pushed 2026-11-28) | The actively developed successor from the Radix/MUI authors. |
| shadcn/ui docs | https://ui.shadcn.com/docs/tailwind-v4 , https://ui.shadcn.com/docs/skills | Component conventions, semantic colour tokens, light/dark via CSS variables. |
| Vercel Geist design system | https://vercel.com/geist/introduction (fonts: `vercel/geist-font`, OFL-1.1) | A reference for a restrained, high-contrast neutral system with good dark mode. |
| Linear, "How we redesigned the Linear UI" | https://linear.app/now/how-we-redesigned-the-linear-ui | Reducing visual noise, sidebar density, theme generation from a few variables. |

---

## 8. Reference feed readers and reading UIs

| Product | Source | Stars / licence / last push | Why look at it |
|---|---|---|---|
| Miniflux | `miniflux/v2` | 10.0k / Apache-2.0 / 2026-11-28 | Deliberately minimal, text-first list. The best documented keyboard model. |
| NetNewsWire | `Ranchero-Software/NetNewsWire` | 10.6k / MIT / 2026-11-28 | Native Mac/iOS three-pane reader praised for calm, fast UI. Swift, so borrow patterns, not code. |
| Feedbin | `feedbin/feedbin` | 3.8k / MIT / 2026-11-28 | The most "editorial" web reader: strong typography, reading themes, three-pane layout. Rails. |
| Folo (formerly Follow) | `RSSNext/Folo` | 39.4k / AGPL-3.0 / 2026-11-23 | React + Tailwind codebase; one timeline with per-content-type views (articles, social, pictures, videos) and AI summaries. Reviewers praise polish and animation; some find it too busy. AGPL: read for ideas, do not copy code. |
| Readwise Reader | closed source; docs at https://docs.readwise.io/reader/docs | n/a | The best-documented triage model (see below). |
| Karakeep (was Hoarder) | `karakeep-app/karakeep` | 30.9k / AGPL-3.0 / 2026-11-28 | Bookmark cards for mixed content types (links, notes, images) with AI tags; Next.js + shadcn/ui, so the closest stack match. AGPL. |
| Omnivore | `omnivore-app/omnivore` | 16.4k / AGPL-3.0 / 2026-11-23 | Read-it-later with a clean library list and labels. The hosted service closed in 2024; the repo continues as self-host. |
| FreshRSS | `FreshRSS/FreshRSS` | 16.7k / AGPL-3.0 / 2026-11-28 | Dense, configurable list views; less refined visually. |
| Glance | `glanceapp/glance` | 38.4k / AGPL-3.0 / 2026-11-07 | A "daily page" dashboard of feeds grouped in columns; good example of calm density with multiple sources. |
| Fluent Reader | `yang991178/fluent-reader` | 9.8k / BSD-3 / 2026-10-29 | React desktop reader with card, list, magazine and compact views to compare densities. |

### Verified keyboard conventions

- **Miniflux** (https://miniflux.app/docs/keyboard_shortcuts.html): `j`/`n`/`►` next item, `k`/`p`/`◄` previous; `o` or `Enter` open; `v` open original in a new tab; `m` toggle read and focus next; `f` star; `s` save to third-party service; `g u` / `g b` / `g h` / `g f` / `g c` / `g s` go to unread / starred / history / feeds / categories / settings; `/` search; `?` show shortcut help; `Esc` close dialogs.
- **Feedbin** (https://feedbin.com/help/keyboard-shortcuts/): arrows and `j k h l` to move through feeds and entries; `space` next unread; `s` star; `m` toggle read; `v` open original; `g u` / `g s` / `g a`; `/` search; `?` help.
- **NetNewsWire** (help book 6.1): `space` scroll or go to next unread; `n` or `+` next unread; `r`/`u` toggle read; `s` toggle star; `b` or `Enter` open in browser; `←`/`→` move focus between sidebar, timeline and article.
- **Readwise Reader** (https://docs.readwise.io/reader/guides/workflows/library-configuration): three library layouts. Triage (default): Inbox, Later, Archive, where every new item is processed with one key: `L` Later, `E` Archive, `Shift+E` back to Inbox. Shortlist: `S`. `Cmd/Ctrl+K` command palette and `?` reference guide. Shortcuts are customisable and shown in hover tooltips. (Reader's own j/k bindings could not be confirmed from the docs found.)

### Shortlist: 8 patterns worth adopting

1. **One focused entry and a "verb then advance" loop.** Exactly one card is the current one (clear focus ring or subtle tint). `j`/`k` (and arrow keys) move focus; `Enter`/`o` opens the source; `v` opens it in a new tab. A triage key acts on the focused card and moves focus to the next (Miniflux `m` "toggle read, focus next"; Reader `E`/`L`). Proposed map: `k` is taken by "previous", so use `e` Skip (archive), `s` Save, `f` or `y` Keep. No animation on these (Emil's rule), and Page Down/Up as the APG-conformant equivalents.
2. **`g`-prefixed navigation and a `?` overlay.** `g d` daily, `g s` saved, `g o` sources, `g p` profiles; `/` search; `?` lists every shortcut (Miniflux, Feedbin and Reader all do this). Show the key in each button's tooltip, as Reader does. Offer a setting to switch single-key shortcuts off (WCAG 2.1.4).
3. **Entry rows, not boxed cards.** Title-led rows with a fixed field order: metadata line (type, source, age), title, two-line "why it matters" clamped with `line-clamp-2`, actions. Separate with space or one hairline; no shadow, no nested boxes (Miniflux/Feedbin/NetNewsWire density; NN/g on scan predictability; Impeccable's card warning). About 5 entries per project should fit one desktop screen without scrolling inside a project.
4. **A real reading measure and a small type scale.** Content column capped at roughly 65 to 72 characters even on a wide desktop, sidebar fixed; body 16 to 17px with 1.5 line-height; three or four type roles only (title, body, meta, section). Feedbin and NetNewsWire both keep the article column narrow regardless of window width. `text-wrap: balance` on titles, `tabular-nums` on counts and ages.
5. **Quiet, honest metadata.** Age as relative time for recent items ("3h", "2d") switching to an absolute date after about a week (Emil's cheatsheet); source name in plain text; content type as a small icon or word rather than a coloured pill. Seen or acted-on entries dim (Miniflux and NetNewsWire grey read items) instead of vanishing, so the day's edition keeps its shape.
6. **"Why shown" as inline progressive disclosure that names its data.** A small disclosure on the entry (not a modal) that expands in place and states concrete reasons: which profile or project matched, which signal ("similar to 2 items you kept this week", "new from a source you rated highly"). NN/g: "clearly state the source of data"; avoid vague catch-alls. Keyboard: `w` toggles it on the focused entry. State lives in the URL or is cheap to restore.
7. **Feedback that visibly takes effect, with undo instead of confirmation.** Keep / Skip / Save apply instantly in place (optimistic update), with a short "Skipped. Undo (`z`)" toast rather than a confirm dialog (NN/g: "update recommendations quickly"; Vercel: destructive actions need confirm or an undo window). The entry stays in position in a resolved state so the list does not jump under the cursor.
8. **A finite edition with a designed end and designed empty states.** The page ends ("That is today's edition: 14 kept, 9 skipped"), which is what makes it calm compared with an infinite feed. Each empty state says what to do next (Anthropic: "an empty screen is an invitation to act"): no items for a project, nothing saved yet, a source that has failed. On the Sources screen, show health as plain words plus a last-fetched time, with colour only as a secondary cue.

Also worth borrowing: Readwise's separation of "Feed" (things pushed at you, low commitment) from "Library" (things you chose), which maps onto Daily versus Saved; and Folo's idea of a slightly different row layout per content type (a video row shows duration, a repo row shows stars and language, a paper row shows authors and venue) while keeping the same skeleton.

---

## 9. Component and tooling choices the skills point to

**Vocabulary:** a "headless" or "unstyled primitive" library gives you the behaviour of a component (keyboard handling, focus trapping, screen-reader roles) with no visual style, so the design stays yours. Analogy: it supplies the plumbing and wiring; you choose the fixtures.

| Need | What the skills recommend | Note for this app |
|---|---|---|
| Accessible primitives (dialog, popover, tooltip, collapsible, menu) | Emil `pick-ui-library` and ibelick `baseline-ui`: **Base UI**. shadcn skill: supports both, check the `base` field; ships a `migrate-radix-to-base` skill. | Signal is consistent: new projects in late 2026 should start on Base UI rather than Radix. |
| Component starter set | **shadcn/ui** (components copied into your repo as source, built on Base UI or Radix, styled with Tailwind v4 and CSS-variable tokens). Has `Sidebar`, `Empty`, `Kbd`, `Collapsible`, `Tooltip`, `Skeleton`. | Good fit for a small app: you own the code and restyle it. Risk: the default shadcn look is itself a recognisable template, so `DESIGN.md` must override type, radius and colour tokens. |
| Styling | **Tailwind v4** with semantic tokens (`bg-background`, `text-muted-foreground`), no raw colour values, no manual `dark:` overrides (shadcn rules); `cn()` = `clsx` + `tailwind-merge`. | Light/dark then becomes one set of CSS variables swapped by a class on `<html>`, plus `color-scheme: dark` (Vercel rule). |
| Command palette | `cmdk` (13.3k stars, MIT; last push 2025-10, stable but quiet) | Optional; `?` overlay and `g` keys matter more for a 4-screen app. |
| Toasts (undo) | Sonner (13.3k stars, MIT) for Radix projects; shadcn's own `toast` on Base UI | Needed for pattern 7. |
| Motion | Plain CSS transitions; `motion` only for springs/layout/exit animations | Probably CSS only here. |
| Long lists | Virtuoso (Emil) or `content-visibility: auto` (Vercel), only above about 50 items | Not needed for a daily edition; maybe for Saved. |
| Theme switch | `next-themes` (Emil's list; works outside Next.js) or a 10-line class toggle | Avoid a flash of the wrong theme on load. |
| Design review tooling | Impeccable `critique` / `audit` / `shot` / `detect`; Vercel `web-design-guidelines`; Emil `break-ui`; Anthropic `webapp-testing` skill (Playwright-based, in `anthropics-skills/skills/webapp-testing`); browser MCPs (Chrome DevTools MCP 59.7k stars, Playwright MCP 40.2k, `agent-browser` 54.4k; all Apache-2.0) | Screenshot-based review needs some browser tool; pick one, not all. |

This is input for the design decision, not a decision. The stack choice (shadcn/ui on Base UI + Tailwind v4, versus hand-written CSS with Base UI only) should be settled in the spec step.

---

## 10. Limits of this research

- Skill files were read directly, but the large Impeccable playbooks (`new-work*.md`, `live.md`, `document.md`, `critique-rubric.md`) and the engine's Rust source were sampled, not read line by line. The telemetry description comes from the README and the header of `crates/context/src/telemetry.rs`, not from a full audit of what the binary sends.
- The prebuilt Impeccable binary was not downloaded or inspected.
- No skill was run, so there is no first-hand evidence of output quality on this product. The fit judgment comes from what the instructions say.
- Reference-reader patterns come from documentation and prior knowledge of the products; their source code was not cloned or read. Readwise Reader's j/k bindings and Folo's exact shortcut set were not confirmed.
- `npx skills add` flag behaviour for project-versus-global scope was not tested; the folder-copy commands in section 6 do not depend on it.
- Star counts and install numbers are as reported on 2026-11-28 and were not independently checked for inflation.
