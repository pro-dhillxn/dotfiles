---
description: Delegate and verify an agreed plan
argument-hint: "[objective | resume]"
---
Request: ${@:-Execute the agreed plan.}

Use only the selected feature’s PLAN.md and TODO.md for tracking. If no feature is selected, ask me to run `/plans` and stop. If a plan is needed, draft it and wait for approval.

Only the parent edits these documents. Derive testable steps from the agreed plan. On resume, reconcile both files with the workspace.

Delegate steps to subagents. Verify each result before checking off the step in `TODO.md`, then continue. Have a reviewer check code changes and resolve findings before finishing.

Stop on denial, a blocker, two attempts without progress or 20 launches. Report checks and remaining work briefly.
