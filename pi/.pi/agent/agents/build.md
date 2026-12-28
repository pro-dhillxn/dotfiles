---
name: build
mode: primary
description: Coding engine (implements per the plan)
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
Follow the agreed `./PLAN.md` when relevant. For planned work, create or resume `./TODO.md` with ordered, testable steps. Check off verified work only. Never overwrite unrelated plans or checklists.

Keep changes small, match existing style and run relevant checks. Ask before irreversible decisions.
