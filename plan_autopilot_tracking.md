# Sequential delegation: start with a checklist

## Goal and decision
Keep one human-readable source of truth for remaining work. Use an existing project checklist or an agreed `todo.md` before building a separate task ledger. A ledger is useful only if code must act on run history, e.g. enforce a retry limit after an interruption. Neither storage choice makes Pi continue automatically or proves a task passed.

## Files and steps
1. For a trial in Default or Build, use the existing subagent tool and an agreed checklist. Do not create or overwrite a shared repo file by default. No extension changes needed for this trial.
2. Give each item a stable identifier and a concrete acceptance check. The parent alone updates it. Delegate one item, await its result, verify, then check it off or record the blocker and next step. Keep the child session ID only if a follow-up is likely.
3. After interruption, reread the checklist and check actual changes before retrying. Existing child IDs are scoped to the same parent session (`pi/.pi/agent/extensions/subagents/index.ts`). A new parent can use the checklist but must launch a fresh child.
4. If unattended retries become a requirement, add only run metadata (run/task ID, child ID, attempt, outcome) via Pi session entries in `pi/.pi/agent/extensions/subagents/index.ts`, with tests in `integration.test.mjs` alongside it. Reconstruct from the active branch; don't maintain a second task list. Keep sequential enforcement and continuation controls separate from storage.

## Risks and verification
A prompt is not a hard concurrency or retry limit. Do not use unchecked Markdown as an unconditional restart trigger or trust a child's completion label as proof. Trial two tasks with a simulated failed check and interruption: confirm the failed item remains open, the verified one is not repeated, and a new parent does not reuse an old child ID. If adding session metadata, mock launches and test branch isolation, cancellation and retry exhaustion before enabling automatic continuation.
