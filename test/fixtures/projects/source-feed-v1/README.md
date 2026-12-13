# Source Feed

Source Feed is a private Mac research reader for selected projects. Research investigates project questions against source evidence; Feed presents source updates with a brief relevance check. Each lane targets 15 accepted items per Amsterdam day. Partial results, prior selections, saves and historical records remain available. The [release specification](docs/specs/jev-personal-release.md) governs the work in progress; real-provider acceptance remains outstanding.

## Run locally

Use Node 22.13 or newer and the native Codex CLI signed in with ChatGPT. From this checkout:

```sh
npm ci
npm run build
npm start
```

Open `http://127.0.0.1:4310`. Add projects and questions under Setup, then create public question projections and configure the Feed source catalog as described in [Feed setup](docs/jev-feed-setup.md). Refresh both lanes or one lane from Daily reading; cancel a running refresh using the cancellation control. Failed attempts do not replace prior accepted results. Saving, copying and exporting do not start research.

Jev requires an owner-managed credential and a separate explicit activation switch. Credentials alone do not activate calls. The daily $0.02 target is soft, not a spending cap; reported tokens, estimated cost and unknown usage are shown where available. The ordinary allowance is seven shared Jev dispatches per day. The final acceptance campaign permits up to three cycles and 21 attempts, with a $0.10 estimated campaign ceiling; estimates are not invoices. Codex token usage and unknowns are reported without applying API pricing to ChatGPT. Do not enable a live provider for development; real-provider acceptance is deferred to #51.

Public projections and source catalog entries are sent externally; selected local project context stays local and is not automatically written back to canonical documents. Credentials are not backed up. Application data defaults to `~/Library/Application Support/Source Feed/data/`. `SOURCE_FEED_DATA` selects a persistent directory. For installed runtime, backup and restore, see [runtime recovery](docs/runtime-recovery.md). Restore leaves automatic work paused. Scheduling starts off and can be explicitly enabled for 07:30 Amsterdam after prerequisites and an accepted manual cycle. Do not expose the loopback service to the LAN.

## Verification and scope

```sh
npm test
npm run build
```

Tests use real SQLite with controlled provider and process boundaries. Passing fixture tests does not establish real-provider acceptance. Scheduling and installation changes must be explicitly enabled by the owner; do not infer activation from credentials. Historical exact-ten and five-day policies remain evidence, not rules for new daily selections. Phone installation, automated destination handoff and downstream workflow automation are deferred. SQLite's built-in Node API is experimental on Node 22.

See the [release handoff](docs/jev-release-handoff.md), [tracker workflow](docs/issue-tracker.md), and [domain vocabulary](GLOSSARY.md). GitHub Issues hold current requirements and acceptance state.
