---
trigger: model_decision
description: Apply when starting or advancing a feature/API ticket through wayfinder, grilling, spec creation, ticket breakdown, implementation, review, PR, or Apidog E2E steps.
---

# Feature Delivery Workflow

Default pipeline for API/feature tickets in this repo:

`wayfinder` / `grill-with-docs` → `to-spec` → `to-tickets` → `implement` / `implement-spec` → `code-review` / `scrutinize` → `pr` → Apidog E2E test cases (`apidog-e2e`, using `apidog-cli`).

## Stage Guardrails

1. **Fresh session for implementation:** Stop after `/to-tickets` and prompt the user to start a fresh session for `implement` / `implement-spec`.
2. **Skills during implementation:** Read and apply `ponytail`, plus `elysiajs` whenever a feature or API endpoint is involved.
3. **Do not jump stages:** Only write glossary/ADR docs during `wayfinder` / `grill-with-docs`, Spec issue during `to-spec`, and tracer-bullet tickets during `to-tickets`.

## GitHub Issue Hierarchy & Links

- **Team tracking ticket** (e.g. `#18`) is the parent of the **Spec** issue (`Spec: <METHOD> <path> — ...`, label `ready-for-agent`, assignee `@me`).
- **Implementation** and **Apidog E2E** tickets are sub-issues of the **Spec** issue (`ready-for-agent`, assignee `@me`), referencing the team tracking ticket in `## Parent`.
- Link sub-issues via REST: `gh api -X POST repos/<owner>/<repo>/issues/<parent_num>/sub_issues -F sub_issue_id=<child_rest_id>`.
- Link blocking edges in dependency order via REST: `gh api -X POST repos/<owner>/<repo>/issues/<blocked_num>/dependencies/blocked_by -F issue_id=<blocker_rest_id>`.
