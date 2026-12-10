---
trigger: model_decision
description: Apply when posting a closeout comment on a GitHub issue after its PR is merged.
---

# Issue Closeout Comment

Before posting a closeout comment on an issue:

1. Read the issue's **Acceptance criteria** checklist.
2. Verify every criterion against the merged diff and test/check output.
3. Include a Markdown table summarizing each criterion, its status (`Pass` / `Fail` / `N/A`), and concrete evidence (file path, test name, or command output).
4. After posting the issue closeout comment, update the PR description by marking the corresponding checkbox as completed ([x])

## Template

```markdown
Closed via PR #<num> (`<branch>` merged into `main`).

### Acceptance Criteria Verification

| # | Acceptance Criterion | Status | Evidence            |
|---|----------------------|--------|---------------------|
| 1 | <criterion>          | Pass   | <file/test/command> |
```
