# Source Feed agent instructions

[Issue #46](https://github.com/thanos-cost/source-feed/issues/46) and the [Jev release specification](docs/specs/jev-personal-release.md) govern the first Mac release. Read the [release handoff](docs/jev-release-handoff.md), [tracker workflow](docs/issue-tracker.md), and live native children and blockers before selecting work. Earlier #1, #10 and #29 requirements apply only where consistent with #46.

Read [GLOSSARY.md](GLOSSARY.md) for domain language. Editorial and runtime evidence documents are historical where superseded; retain their evidence. Implementation has not yet established #46 acceptance. The 2026-11-17 owner amendment makes USD 0.02 a soft daily target and defers real-provider smoke to final #51 acceptance; preserve persistent campaign and daily attempt accounting.

For implementation, fetch refs and verify ancestry and dirty state, then create a fresh integration branch from the current documentation/release-plan tip descending from `7b6945ef5e9cf18f7e5db095a627545366420401`. Preserve the existing draft PR stack and its bases as described in the release handoff.

For an explicitly requested `implement-spec` run, use fresh implementer agents in isolated worktrees based on one integration branch and a merger agent to integrate their results. Respect live blocking edges. Run TDD per ticket and code review on the integrated result. Preserve existing user changes; worktree cleanup must not delete dirty work.

The product interview is complete. Make reversible engineering choices within the spec without reopening the interview. Report an unmet applicable acceptance gate accurately and continue independent work.
