# Source Feed

A personal daily feed for the owner's projects: a handful of relevant outside items per project per day, ranked against each project's profile and improved by thumbs up and thumbs down.

This repository was restarted on 2026-11-28.

- [Direction](docs/direction.md) — what we are building and why. Start here.
- [Research report](reports/Open%20source%20research%20feed%20architectures.md)
- [Design draft](docs/redesign/DESIGN.md) — research-stage technical draft, input to the spec.
- [GitHub tracker workflow](docs/issue-tracker.md)

The first version is archived on the `archive/v1` branch.

## Running it

Needs Node 22.18 or later. TypeScript files run directly on Node; there is no compile step for the engine.

```sh
npm install
npm test            # all tests, no network access
npm run typecheck
npm run run-day -- --data DIR   # collect and make today's editions
npm run serve -- --data DIR     # build the page, serve it on http://127.0.0.1:4321/
```

The data folder defaults to `~/Library/Application Support/source-feed` (or `SOURCE_FEED_DATA`). It holds `config.json` and the database:

```json
{
  "timeZone": "Europe/London",
  "projects": [{ "id": "kb-llm-web", "name": "kb-llm-web", "path": "/path/to/kb-llm-web" }],
  "feeds": [{ "url": "https://simonwillison.net/atom/everything/" }]
}
```

Each project needs a hand-written `source-feed-profile.md` in its folder. The engine reads projects and never writes to them.

See [docs/code-layout.md](docs/code-layout.md) for the module layout, the two test seams and the conventions.
