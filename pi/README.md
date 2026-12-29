# Pi

## Setup

1. Install Pi and GNU Stow. From the repository root, run `stow pi`. Stow manages `agents/`, `extensions/`, `prompts/`, the research skill and `permissions.json` under `~/.pi/agent/`. If migrating from another permission handler, see below before reloading.
2. Configure credentials locally via `/login` or environment variables. Define any custom endpoints in your local `models.json`; use `$NAME` references for secrets. Keep credentials, machine-specific settings, sessions and personal `AGENTS.md` instructions out of the repo. Keep external changes user-only in those instructions.
3. To match this setup, merge these preferences into local `settings.json` **after** configuring the models. Replace the example provider/model IDs with ones available on your machine. The enabled model list also scopes delegation. With automatic compaction off, use `/compact` as needed.

   ```json
   {
     "defaultProvider": "basalt",
     "defaultModel": "qwen4",
     "enabledModels": ["basalt/qwen4", "local-qwen4/qwen4"],
     "defaultTools": ["+codemode"],
     "compaction": { "enabled": false }
   }
   ```

4. For optional browser tools, follow [Browser research](#browser-research-and-local-previews-optional). Restart Pi after changing startup defaults. For extension changes use `/reload`, then `/permissions` to check the role, YOLO state and policy path.
5. Delegation preferences are local, not stowed. Use `/subagents auto` and `/subagents cloud 3` to match this setup (one local slot). Auto skips the delegation prompt and may incur charges; use `/subagents ask` to confirm launches.

### Offline checks

With a managed Pi install and research dependencies installed, run from the repo root (tested with Pi 1.12.0 and Node 26):

```sh
node --test pi/.pi/agent/extensions/*/*.test.mjs
```

Check for **zero failures and zero skips**. If integration tests skip, check `~/.pi/agent/install/current-version` or set `PI_MANAGED_INSTALL_ROOT` to the directory containing `current-version` and `releases/`.

## Permissions

`/permissions` shows the role, YOLO state and policy path. `/permissions edit` opens the Stow source in `$EDITOR` and validates on exit. Use `/reload` after external edits. Invalid editor changes retain the last valid in-memory policy. Starting without a valid policy allows only `read`, `ls`, `grep` and `find`.

`/yolo on` (default) skips ordinary `ask` prompts. `/yolo off` restores them. The override follows the session branch; children use the parent's decisions. Explicit denies and role restrictions still apply. Flagged shell commands require fresh approval. Outside managed Draft, the Plan, explorer and reviewer roles block them instead. Ordinary approvals can be remembered for the exact action until reload, branch switch or policy edit. Unanswered child requests expire after two minutes.

Use `/permissions edit` to change [permissions.json](.pi/agent/permissions.json). Tool names are exact; shell rules match literal command words plus simple arguments, not globs. Role overrides cannot relax a deny. `externalWrite` applies to `write` and `edit` outside the working directory except active feature documents. In managed Build only the parent can use these tools on the active `PLAN.md` and `TODO.md`, including creating the checklist.

**User-only external changes:** In `/permissions edit`, paste the missing entries at the start of the existing `"bash"` object, before its first rule. Keep the trailing comma; duplicate keys are rejected. Save, exit and check `/permissions`. The rules apply only once saved in the policy.

```text
    "git push": "deny",
    "gh pr create": "deny", "gh pr edit": "deny", "gh pr comment": "deny",
    "gh pr review": "deny", "gh pr merge": "deny", "gh pr revert": "deny",
    "gh pr close": "deny", "gh pr reopen": "deny", "gh pr ready": "deny",
    "gh pr lock": "deny", "gh pr unlock": "deny", "gh pr update-branch": "deny",
    "gh issue create": "deny", "gh issue edit": "deny", "gh issue comment": "deny",
    "gh issue close": "deny", "gh issue reopen": "deny", "gh issue delete": "deny",
    "gh issue lock": "deny", "gh issue unlock": "deny", "gh issue transfer": "deny",
    "gh issue pin": "deny", "gh issue unpin": "deny", "gh issue develop": "deny",
    "gh release create": "deny", "gh release edit": "deny", "gh release upload": "deny",
    "gh release delete": "deny", "gh release delete-asset": "deny",
```

These denies cover recognized commands (including common `git -C` and `gh -R` forms), not all external changes. Read-only commands like `gh pr view` retain the ordinary policy. The checks cover agent tool calls, **not** arbitrary shell effects, aliases, API clients, user `!` commands or trusted extension code. Browser and delegation prompts are separate.

**Migrating from pi-permission-system:** Before reloading, back up `~/.pi/agent/settings.json` and your old `pi-permissions.jsonc`. Disable the external package's extension via `pi config`. Run `stow pi` from the repo, reload Pi, then check `/permissions` before working. Do not run both permission handlers. The old policy is not read by this extension.

## Plan and build

1. `/plans` finds, creates or clears features. `/plans NAME`, a picker selection or `/plan NAME` selects one and enters **Plan · Draft**; choosing the already active row keeps its current approval. A fresh selection never inherits approval. Describe the task in your next message.
2. `/plan open` edits `PLAN.md` in `$EDITOR`. Save and quit to return to Pi; the next prompt includes a short diff of external plan edits. `/plan` on a selected feature re-enters Plan and revokes Build approval.
3. `/build` requires a nonempty valid plan, approves its exact current contents for this branch and feature, enters **Build · Approved** and notifies the model once. Send instructions or `/autopilot` to begin. Without a selection, `/build` is only a role switch and the normal permission policy applies. Role switches never substitute for `/build`.
4. Editing `PLAN.md` during Build revokes approval and returns to Plan before more implementation; review the diff and run `/build` again to reapprove. An unchanged save and TODO edits do not revoke.
5. `/todo` opens `TODO.md`. Use `/autopilot resume` to continue and **Alt+I** to inspect subagents.
6. `/done` is user-only: it requires approved Build and a TODO checklist with no unchecked items, then asks you to confirm verification. It clears the selection and approval but keeps both files.

In `/plans`, the **●** marks the active feature and pins it first. Other rows are grouped by status, newest document edit first within each group. The right columns show checklist progress and time since the last edit. Use the arrow keys and Enter to select, or Esc to cancel.

- **Ctrl+F** cycles through the statuses present in the current scope and back to all. Type to search by name. Search includes **Done** plans even when **Completed** is collapsed; Enter on the group expands or collapses it.
- **Draft** is new or revised, **Approved** has no checked tasks yet, **Started** has some checked, and **Verify** has all checked. Only a confirmed `/done` marks **Done**. Older plans without a completion record show **Verify** at most. Unreadable documents show **Unavailable**.
- The picker records `/build`, `/plan` (without a name) and `/done` in the feature's `state.json`. This history is shared across sessions, **not permission to build**. It applies to the recorded plan contents; Done also requires the same checklist. Selecting a previous plan does not erase its history.

Clear search and status filters to see **New feature** and, when a plan is selected, **Clear active plan**. Clearing the active feature or running `/agent none` asks to confirm leaving the workflow; acceptance clears the branch selection and approval and returns to the default unmanaged workflow, keeping both files. Cancel changes nothing.

- **Tab** toggles between this project and all projects without clearing the search. Search by project or feature name. Only duplicate project names show a hash. Enter on another project's result shows its storage path and how to reopen it there; it doesn't switch projects.
- **→** at the end of the search opens a feature’s saved sessions in either tab, newest first (**●** current). **←** or **Esc** goes back. **Enter** resumes the session in its own directory, not the point where it worked on that feature. **Historical** means the resumed branch no longer selects the feature. Links match the recorded project and name, so they don’t follow renames. Sessions are scanned only on the first **→** per picker.
- **Ctrl+R** in the current project view renames the highlighted feature folder, including all its files. Edit the prefilled name, then Enter to rename or Esc to cancel. Existing names are rejected. Renaming the active feature keeps it selected and preserves Build approval only if `PLAN.md` is unchanged.
- **Ctrl+X** in the current project view asks before moving the entire highlighted feature folder to desktop Trash with `gio trash`. Restore it from your file manager. If Trash is unavailable nothing is deleted.

Other sessions and branches still reference the old name. When they next check the missing folder, they show `PLAN · <old name> · Unavailable` and drop approval. In the terminal, `/plan open` shows the branch’s last saved `PLAN.md` snapshot, if available (read-only; ↑↓ or PgUp/PgDn to scroll, Esc to close). It may predate recent edits and never includes `TODO.md`. Use `/plans` to select the renamed feature, then `/build` to approve it again.

Files live in `$XDG_STATE_HOME/pi/plans/<project>-<hash>/<feature>/` (default `~/.local/state`). Projects use the Git worktree root or the starting directory. Pi remembers the selection per session branch. Use `/plans` to reopen it in another session.

In **Draft**, Plan and its explorers/reviewers can run ordinary Bash commands and pipelines even with YOLO off. Flagged commands require **Allow once** every time. Explicit denies still apply. Browser research, `codemode` and delegation keep their usual permission checks and confirmations.

Only the parent can use `write` or `edit`, and only on the selected regular `PLAN.md`. Workers are blocked. Nested tool calls follow the same rules. Avoiding changes through Bash or other APIs relies on agent instructions, not a sandbox. In **Approved** Build the normal policy applies; on its first turn Build creates or resumes `TODO.md`.

The footer shows `PLAN · <feature> · Draft`, `BUILD · <feature> · Approved` or `PLAN · <feature> · Unavailable`. An unavailable plan restricts tools to basic inspection, questions and explorer/reviewer launches until repaired, cleared or replaced. Autopilot is a prompt, not a background runner or approval: in Draft it stops for `/build` even when a plan already exists. Child calls can incur costs.

## Notifications in tmux

Click a live Pi banner to switch to its tmux session, window and pane. This assumes one attached client and one terminal tab. On Arch, use `notify-send` (`libnotify`) with the included Quickshell and Hyprland configs; right-click dismisses without switching. On WSL, `powershell.exe` listens for the Windows toast click until dismissal or 15 seconds and requests focus for Windows Terminal Preview. No Windows Terminal settings or background service are needed. Old notifications in Windows notification history aren't actionable.

## Browser research and local previews (optional)

After `stow pi`, run `sh ~/.pi/agent/extensions/research/install.sh` with Node.js 22.19+ and npm, then `/reload` in Pi. Dependencies and persistent browser profiles live under `$XDG_DATA_HOME/pi-research` (default `~/.local/share/pi-research`). No browser or relay starts with Pi.

```text
/skill:research Check the current Playwright installation instructions against the version in this project. Cite the docs.
```

- **Dedicated** (default): the first `browser_open` launches `/usr/bin/brave` with the original `profile/` directory and a private control pipe. `/browser use default` and `/browser dedicated` open it explicitly. On this Hyprland setup, **Super+Shift+S** toggles its workspace.
- **Named**: `/browser use jobs` opens or creates `profiles/jobs/` with its own cookies and logins. Sign in manually in Brave. Names are 1–32 lowercase letters, digits, `_` or `-`, starting with a letter or digit. `/browser profiles` lists managed profiles; `/browser use ` offers completions. Different Pi sessions can run different profiles, but only one can own a given profile at a time.
- **Attached**: start an isolated Chromium-based browser yourself with a separate user data directory and a loopback CDP port, then run `/browser attach 9222` in Pi. For example, inside your isolated environment: `brave --user-data-dir="$HOME/.local/share/pi-external" --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222`. The endpoint must be reachable on Pi's `127.0.0.1`; never expose it to a network. Only Pi-created tabs are offered to the agent, but CDP is browser-wide and tabs share that profile's logins. Never attach a sensitive daily profile.

**Local previews:** For HTTP(S) on `localhost`, `127.0.0.1` or `[::1]`, Pi asks before the first `browser_open` or direct link click per origin (scheme, host and port). Approval covers all paths and tabs until you reload or leave the Pi session. Without an interactive prompt, access is denied. Redirects do not grant access, and clicks still need separate confirmation.

**Human verification:** When `browser_open` or `browser_read` detects a likely CAPTCHA, Pi asks before showing the tab. Solve it in the browser, use **Super+Shift+S** if the dedicated window covers Pi, then choose **Continue** to read the same tab without reloading. **Skip** leaves the page alone; **Cancel research** stops the turn. Pi only hides a workspace it revealed. In attached mode it selects the tab but leaves workspace switching to you. A plain HTTP 429 doesn't trigger this prompt.

`/browser` or `/browser status` shows the selection and tab count. The footer shows the connected profile or port. These controls are local to the user UI, not agent tools. Switching while Pi is idle or running `/browser close` closes the managed window or disconnects from the supplied browser after closing Pi's tabs. After a close, failed launch or disconnect, explicitly run `/browser use NAME` or `/browser attach PORT` to reconnect. Reloading or leaving a session closes its connection; each new runtime starts with the lazy default, not the last selection. Switching profiles does not erase earlier tool results from the conversation; use separate Pi sessions for separate people.

`browser_open` accepts a URL or query. Queries go directly to Google by default, regardless of the browser’s address-bar setting. Use `engine: "brave"` or `engine: "duckduckgo"` for alternatives. The tool never forwards a query to another engine automatically. Omit `tab` for new pages; passing an existing ID navigates that tab away from its current page. `browser_read` without arguments lists Pi-owned tab IDs, titles and URLs. Both tools accept `find`, `offset`, `limit` (up to 16000 characters) and JSON `fields` such as `["tag_name", "assets.0.name"]`. `view: "snapshot"` shows interactive refs and resolved public or approved local link URLs when available. Use `find` to focus on a label; JavaScript-only buttons may have no link.

`browser_act` scrolls, hovers, closes tabs or requests approval for a click. `action: "close_all"` closes only Pi tabs without disconnecting. Every click requires confirmation. The prompt shows the target, available surrounding text and link, and the agent's optional `reason` separately. Page labels and agent intent are not guarantees. Pi rechecks the same element after approval. `rejected`, `stale_ref` and `target_changed` mean no click was attempted. Refresh stale refs with a new snapshot. `clicked` means the browser completed the click, not that the site accepted the action. For `outcome_unknown`, inspect the page rather than retrying.

No direct HTTP or hosted search fallback in these tools. Websites run normally, including scripts, redirects and cross-origin requests. URL checks are not network isolation: use your own container/firewall for that. Browser output enters the Pi conversation. The independent `pi-web-access` package, if installed, is outside these controls.

After installation run the [offline checks](#offline-checks), which include browser tests.
