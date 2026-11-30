---
trigger: model_decision
description: Apply when interviewing, grilling, or asking the user design, testing-seam, or ticket-breakdown decisions and confirmations (e.g. /wayfinder, /grill-with-docs, /grilling, /to-spec, /to-tickets).
---

# Interactive Questioning

When asking the user design, scope, seam, or workflow decisions (including `/wayfinder`, `/grill-with-docs`, `/grilling`, `/to-spec`, and `/to-tickets`):

1. **Ask one question at a time** using the `ask_question` selection UI (`questions` array length = 1). Do not dump multiple questions in a single plain-text message, even when a skill (such as `grilling`) suggests asking a full frontier round at once.
2. **Put the recommended option first**, prefixed with `(Recommended)`.
3. Keep each option concise and mutually exclusive; wait for the user's selection before asking the next question.
4. If the user asks to clarify an option, explain it clearly (temporarily dropping caveman mode if active) and immediately re-ask that same question via `ask_question`.
