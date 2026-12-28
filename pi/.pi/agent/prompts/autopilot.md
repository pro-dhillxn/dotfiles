---
description: Delegate and verify an agreed plan
argument-hint: "[objective | resume]"
---
Request: ${@:-Execute the agreed plan.}

Work in the parent's directory. Follow the agreed `./PLAN.md`. If a new plan is needed, draft the design, architecture and file-by-file changes there and wait for approval. Preserve unrelated files.

Only the parent edits the plan and `./TODO.md`. Derive ordered checkboxes with acceptance checks from the agreed plan. On resume, read both files and reconcile progress with the workspace.

Delegate steps to subagents. Verify each result before checking off the step in `TODO.md`, then continue. Have a reviewer check code changes and resolve findings before finishing.

Stop on denial, a blocker, two attempts without progress or 20 launches. Report checks and remaining work briefly.
