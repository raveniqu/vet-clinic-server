---
trigger: model_decision
description: Apply when interviewing, grilling, quizzing comprehension, or asking the user design, review-finding triage, testing-seam, or ticket-breakdown decisions and confirmations (e.g. /wayfinder, /grill-with-docs, /grilling, /to-spec, /to-tickets, /scrutinize follow-ups).
---

# Interactive Questioning

When asking the user design, scope, seam, review-finding triage, or workflow decisions (including `/wayfinder`, `/grill-with-docs`, `/grilling`, `/to-spec`, `/to-tickets`, `/scrutinize` follow-ups, and mental-model quizzes):

1. **Ask one question at a time** using the `ask_question` selection UI (`questions` array length = 1). Do not dump multiple questions in a single plain-text message, even when a skill (such as `grilling`) suggests asking a full frontier round at once.
2. **Put the recommended option first**, prefixed with `(Recommended)`.
3. Keep each option concise and mutually exclusive; wait for the user's selection before asking the next question.
4. If the user asks to clarify an option, explain it clearly (temporarily dropping caveman mode if active) — using a concise terminal-friendly ASCII diagram (timeline, state machine, tree, or before/after example) whenever the trade-off involves multi-case state transitions, time ranges, hierarchies, or ordering — and immediately re-ask that same question via `ask_question`.
5. For **mental-model quizzes / comprehension checks**, ask one scenario at a time via `ask_question`, omit the `(Recommended)` prefix, and vary the correct option's position so answers are not spoiled; critique each answer before asking the next question.
