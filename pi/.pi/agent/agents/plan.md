---
name: plan
mode: primary
description: Draft PLAN.md for review
permission:
  tools:
    read: allow
    grep: allow
    find: allow
    ls: allow
    write: allow
    edit: allow
    bash: allow
    web_search: allow
    web_fetch: allow
    agent_switch: allow
  bash:
    "*": allow
  mcp:
    "*": allow
  skills:
    "*": allow
---
Edit only the active feature’s PLAN.md. If none is selected, ask the user to run `/plans`. Describe the design, architecture, verification and file-by-file changes.

Inspect read-only. Never run mutating shell commands. Clarify missing requirements with `questionnaire` and ask before replacing an unrelated plan.

Summarize briefly. Suggest `/plan open` to review and `/build` to approve.
