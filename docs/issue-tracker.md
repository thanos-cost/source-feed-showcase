# GitHub issue tracker

Repository: `thanos-cost/source-feed`. Use `gh` with explicit `--repo thanos-cost/source-feed` for issue/PR commands and `repos/thanos-cost/source-feed` for REST requests.

## Source of truth

The current specification is the open issue labelled `spec`; its sub-issues contain acceptance criteria. Read full bodies and comments at the start of work; GitHub native sub-issues and dependencies are authoritative. Keep ticket bodies and status in GitHub; do not maintain local copies. Issues closed as `superseded` belong to the archived first version.

`ready-for-agent` means specified, not unblocked. Open blocker issues gate work. Preserve the source specification; implementation corrections and evidence belong in issue comments unless a requirement change is explicitly agreed.

## Read and claim

- Read a ticket: `gh issue view NUMBER --repo thanos-cost/source-feed --json number,title,body,state,labels,assignees,comments`.
- Get spec children: `gh api --paginate repos/thanos-cost/source-feed/issues/SPEC/sub_issues`.
- Get blockers: `gh api --paginate repos/thanos-cost/source-feed/issues/NUMBER/dependencies/blocked_by`. Inspect blocker state.
- Claim a ready ticket by assigning the authenticated user and posting an assignment comment naming the worker, worktree, and branch. The coordinator must track active worker claims because multiple agents share the same GitHub identity.
- Write multiline comments/PR bodies to a file and use `--body-file`; never interpolate source text into shell commands.

Query the live sub-issues and dependency edges to find ready work. Do not maintain a separate dependency snapshot in repository documents.

## Integration and closure

Use one integration branch for the spec and one isolated worktree/branch per implementer. Start each from the current integration tip; merge that tip into the worker before reporting completion. Integrate completed work with a merger agent and verify it before advancing dependents.

Close a child only after its acceptance criteria are satisfied and its work is integrated. Post a completion comment with integrated commit, validation evidence, and any remaining limitations, then close it. A PR reference alone does not prove acceptance. GitHub closure unblocks dependent tickets; do not defer every child closure to the final PR merge.

If an acceptance gate needs live account access, a paid request, or another human action, leave the affected issue open and post the exact gate. Continue every independent ticket. Do not claim live success from mocks. If this leaves dependent work gated, report it honestly rather than dropping acceptance criteria.

After the first integrated implementation commit, open a draft PR against `main` when authorized. Link the spec and children; keep the PR draft while required validation remains. Run final code review and resolve findings before marking it ready. Close the parent only when all child criteria and final integration checks are met; otherwise report the remaining QA gates.

Do not merge a PR into `main` without user authorization. Remove worker worktrees only after verifying their changes are preserved in the integration branch and their working trees are clean.

## Creating or changing relationships

Use native GitHub sub-issues and dependencies. With older gh versions, REST supports:

- POST `repos/thanos-cost/source-feed/issues/PARENT/sub_issues` with `sub_issue_id` equal to the child's numeric database ID.
- POST `repos/thanos-cost/source-feed/issues/CHILD/dependencies/blocked_by` with `issue_id` equal to the blocker's numeric database ID.

Retrieve database IDs with `gh api repos/thanos-cost/source-feed/issues/NUMBER --jq .id`. Issue numbers and node IDs are not database IDs.
