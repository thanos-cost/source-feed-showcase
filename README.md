# Source Feed

Source Feed is a personal daily research feed. It looks at each git project in one folder on your Mac and writes a short profile of what that project cares about. Every day it collects outside items (papers, articles, videos, podcasts, repositories, releases and discussions) and ranks them against each profile. Each project gets a short edition of the top few items. Thumbs up and thumbs down on an item change the next day's ranking for that project.

## Built for one setup

The author built Source Feed for their own setup, and the code assumes it:

- a Mac, with launchd for scheduling and `~/Library/Application Support` for data;
- a folder of local git projects, read with `git` and the GitHub CLI `gh`;
- an optional Anthropic API key for profiles, notes and briefings;
- Tailscale, to read the page on an iPhone;
- Desk, an optional companion task app that is private and not published.

It is not a packaged product, and it has no installer or support. Treat it as a starting point and adapt it to your own setup.

## Requirements

- macOS. The engine and tests may run elsewhere, but scheduling uses launchd.
- Node 22.18 or later. Node runs the TypeScript files directly, so the engine has no compile step.
- `git`, and optionally `gh` signed in, so profiles can read commit and issue titles.
- Optional API keys for the paid features: Anthropic, Parallel (web search) and TypeSafe (second-stage scoring).

## Quick start

```sh
npm ci
npm run install-model -- --data DIR   # download the local embedding model once (free)
npm run run-day -- --data DIR         # collect, rank and make today's editions
npm run serve -- --data DIR           # build the page and serve it on http://127.0.0.1:4321/
```

`DIR` is the data folder. Without `--data`, it is `SOURCE_FEED_DATA` or, failing that, `~/Library/Application Support/source-feed`.

With no configuration, the first run follows a starter set of free feeds and finds no projects. Add a `config.json` to the data folder that points at your projects folder, then switch projects on in the Profiles page. A project needs a profile before it gets an edition, and profiles are written by a paid model, so also see "The paid switch" below.

## Configuration

`config.json` in the data folder holds the settings. Every key is optional.

```json
{
  "timeZone": "Europe/London",
  "projectsFolder": "/path/to/projects",
  "feeds": [{ "url": "https://simonwillison.net/atom/everything/" }],
  "repositorySearch": true,
  "paid": { "profiles": false, "notes": false, "briefings": false, "focusedSearch": false, "scoring": false, "monthlyCapUsd": 5 },
  "scoring": { "dailyLimit": 200, "weight": 0.7 },
  "profiles": { "my-project": { "editionSize": 5 } },
  "allowedHosts": [],
  "deskUrl": "http://127.0.0.1:7780"
}
```

| Key | Meaning | Default |
|---|---|---|
| `timeZone` | The time zone that decides which day a run belongs to. | The system time zone |
| `projectsFolder` | The folder whose git repositories are your projects. | None, so no projects |
| `feeds` | Feeds to follow. They are added once. After that, the Sources page manages the list. | A starter set of six free feeds |
| `repositorySearch` | A free GitHub repository search for each approved search term. | `true` |
| `paid` | One switch per paid feature, and the monthly cap in US dollars. | All off, cap 5 |
| `scoring` | Candidates per project per day sent to the second ranking stage, and that stage's share of the final score. | 200 and 0.7 |
| `profiles.<id>` | Per-project settings: `editionSize` (1 to 50) and `focusedSearch` (`searchesPerDay`, `resultsPerSearch`, `tier`). | 5 items |
| `allowedHosts` | Extra host names the page server answers, such as the Mac's Tailscale name. | None |
| `deskUrl` | Where the Send to Desk button posts items. | `http://127.0.0.1:7780` |

### The secrets file

API keys live in a secrets file outside the repository, one `NAME='value'` line per key. The default is `~/Library/Application Support/Source Feed/config/secrets.env`. Set `--secrets FILE` or `SOURCE_FEED_SECRETS` to use another file.

```sh
ANTHROPIC_API_KEY='...'
PARALLEL_API_KEY='...'
TYPESAFE_API_KEY='...'
```

Only `src/cli.ts` reads the values. The page shows which keys are present and never shows a value.

### The paid switch

Five features cost money: profile writing, notes, briefings, focused search and second-stage scoring. Each is off until you set its switch under `paid` to `true` and its key is in the secrets file. All paid requests share one monthly cap, `paid.monthlyCapUsd`, which defaults to 5 US dollars. The engine checks each request's worst-case cost against the cap before sending it, and records each request in a ledger in the database.

With every switch off, Source Feed still collects and ranks for free. A project without a profile has no edition, though, so either switch on `paid.profiles` or write a `source-feed-profile.md` in the project yourself. `src/engine/profile.ts` defines the file's format. When a paid step fails, is switched off or meets the cap, items still appear. They are ranked by the local score and shown with the source's own summary.

[docs/operating.md](docs/operating.md) has the detail: how profiles are written and approved, each paid switch and its key, Desk, the iPhone setup and the launchd agents.

## Architecture

```
                          config.json, secrets file
                                    |
  launchd (daily) ----> src/cli.ts run ----> engine: runDay()
                                    |
     +------------------------------+------------------------------+
     |                              |                              |
  Profiles                       Collect                       Focused search
  git and gh read each project;  followed feeds and free        a model writes searches,
  a model writes                 APIs (arXiv, Hugging Face,     Parallel, arXiv, GitHub
  source-feed-profile.md         Hacker News, GitHub)           and Hacker News run them
     |                              |                              |
     +------------------------------+------------------------------+
                                    |
                            Rank: local embeddings (bge-small),
                            questions and things to avoid,
                            learning from reactions,
                            optional second-stage scorer
                                    |
                            Select: the top few per project,
                            with variety and one exploration pick
                                    |
                            Explain: two-line notes,
                            briefings on request
                                    |
                     SQLite database (node:sqlite) in the data folder
                                    |
  launchd (at login) --> src/cli.ts serve --> page server on 127.0.0.1
                                    |                 |
                         JSON API, React page   Tailscale serve, for the iPhone
```

- **Engine.** `src/engine/run.ts` has `runDay()`, the one run command. It does all due work for the day, can run again safely, and resumes an interrupted run. Only `src/cli.ts` builds the real clock, network access, command runner and API clients. Everything else receives them, so tests can pass in recorded versions.
- **Collectors.** `src/engine/collect.ts` reads every due followed source into one shared pool of items. `src/engine/feeds/` reads RSS and Atom feeds and the Hugging Face and Hacker News APIs. `src/engine/focused-search.ts` and `src/engine/search/` run the per-project searches. Feeds and web pages are fetched through one guarded fetcher that allows public http(s) addresses only.
- **Ranking.** `src/engine/rank.ts` scores each item by its closeness to each profile, using a local embedding model (`bge-small-en-v1.5` through transformers.js). A profile's questions lift a score and its things to avoid lower it. `src/engine/learn.ts` trains a small per-project classifier on your thumbs up and down. `src/engine/score/` adds an optional second, paid score. Scores only sort items. They never remove one.
- **Selection and notes.** `src/engine/editions.ts` picks each edition. `src/engine/notes.ts` and `src/engine/briefings/` write the notes and briefings with Claude models.
- **Storage.** One SQLite database, `source-feed.sqlite` in the data folder, opened with Node's built-in `node:sqlite`. Schema changes are numbered migrations in `src/engine/db.ts`. Every item, reaction, edition, score breakdown and model exchange is kept. Each day's run log is `logs/YYYY-MM-DD.log`.
- **Page build and server.** `scripts/build-web.ts` bundles the React page in `web/` into `dist/web/app.js` with esbuild. `src/server/server.ts` serves the page and a JSON API on 127.0.0.1 only.
- **Scheduling.** `src/schedule/launchd.ts` installs two launchd agents, each off until you switch it on: a daily run and the page server at login.

[docs/code-layout.md](docs/code-layout.md) lists every module and the coding conventions.

## Tech stack

- TypeScript, run directly by Node 22.18 or later through type stripping, and checked with `tsc` (TypeScript 7)
- Node's built-in `node:sqlite`, `node:http` and `node:test`
- React 19, bundled with esbuild
- transformers.js (`@huggingface/transformers`) running `Xenova/bge-small-en-v1.5` locally
- The Anthropic SDK (`@anthropic-ai/sdk`) with Claude Haiku 5.5 for profiles, notes and briefings, and Claude Sonnet 5.5 for search queries and briefing rewrites
- `fast-xml-parser` for RSS and Atom
- The Parallel Search API for web search, and TypeSafe's System One API for second-stage scoring
- macOS launchd for scheduling, and Tailscale for phone access

## Testing

```sh
npm test            # all tests
npm run typecheck
```

The tests make no network requests. `test/support/no-network.ts` refuses any connection that is not to the local machine. The tests replay real recorded responses from `test/fixtures/`: feeds, web pages, model replies, search results and embeddings. [docs/code-layout.md](docs/code-layout.md) describes the two places tests drive the system: the run command and the page's HTTP interface. The scripts in `scripts/record-*.ts` record new fixtures. Most of them make paid requests.

## Phone access through Tailscale

The page server only listens on 127.0.0.1. To read the page on an iPhone, add the Mac's Tailscale name to `allowedHosts` and forward it with `tailscale serve --bg 4321`. Only devices signed in to your Tailscale account can open it. Never use `tailscale funnel`, which would make the page public. [docs/operating.md](docs/operating.md) has the step-by-step setup.

## Background

- [Direction](docs/direction.md): what Source Feed does, its principles and the decisions on record.
- [Research report](reports/Open%20source%20research%20feed%20architectures.md): how about 30 open-source feed and recommendation systems rank items, and why this version ranks instead of filtering.
- [Design draft](docs/redesign/DESIGN.md): the research-stage technical draft.
- The first version is archived on the `archive/v1` branch.

## License

Source Feed is released under the [MIT License](LICENSE). The bundled agent skills and fonts are other people's work under their own licenses. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists them.
