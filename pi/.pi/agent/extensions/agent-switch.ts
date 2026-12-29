import { accessSync, constants, existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { editFile } from "./interactive-shell.ts";
import { digest } from "./shared/digest.ts";
import { ensureFeature, featureDirectory, planDiff, projectDirectory, readChecklist, readPlan, recordStatus, renameFeature, type PlanRow } from "./plans/documents.ts";
import { choosePlan, promptRename } from "./plans/picker.ts";
import { planEntry as FEATURE } from "./plans/sessions.ts";
import { showSnapshot } from "./plans/snapshot.ts";
import { draft, restoreFeature, roleFor, transition, type Feature, type Observation } from "./plans/workflow.ts";
import type { Scope, ScopeRequest } from "./permissions/bridge.ts";
import { absolute, inspection } from "./permissions/policy.ts";

const STAGE = "active_agent";
const review = "Review PLAN.md with /plan open and run /build to approve.";

function unavailable(ctx: ExtensionContext, item: Feature) {
	const hint = item.snapshot !== null && ctx.mode === "tui" ? "Use /plan open to view the last saved snapshot. " : "";
	return `Feature "${item.name}" is unavailable. It may have been renamed or deleted. ${hint}Choose or clear a feature with /plans.`;
}

export default function agentSwitchExtension(pi: ExtensionAPI) {
	const agentsDir = join(getAgentDir(), "agents");
	let stage: string | null = null;
	let feature: Feature | null = null;
	let project = "";
	let generation = 0;
	let activeSession = false;
	let guarded = false;

	function agents() {
		return existsSync(agentsDir) ? readdirSync(agentsDir).filter(f => f.endsWith(".md")).map(f => f.slice(0, -3)).sort() : [];
	}

	function status(ctx: ExtensionContext) {
		const role = roleFor(feature, stage);
		ctx.ui.setStatus("agent-switch", feature ? [role?.toUpperCase(), feature.name || "?", feature.phase].join(" · ") : role ?? undefined);
	}

	function save(ctx: ExtensionContext, next: Feature | null, invalidate = true) {
		if (invalidate) generation++;
		// The feature record is authoritative. Reset the legacy stage before detaching.
		const role = roleFor(next, null);
		if (stage !== role) pi.appendEntry(STAGE, { name: role });
		stage = role;
		pi.appendEntry(FEATURE, next);
		feature = next;
		status(ctx);
	}

	function observe(item: Feature): Observation {
		try {
			if (item.project !== project) return;
			const dir = featureDirectory(project, item.name);
			if (!dir) return;
			accessSync(dir, constants.R_OK | constants.X_OK);
			return readPlan(join(dir, "PLAN.md"));
		} catch { return undefined; }
	}

	function reconcile(ctx: ExtensionContext, item = feature) {
		if (!item) return;
		const text = observe(item);
		const next = transition(item, "observe", text);
		if (next !== feature) {
			const revoked = item.phase === "Approved" && next.phase !== "Approved";
			save(ctx, next);
			if (text === undefined) ctx.ui.notify(unavailable(ctx, next), "warning");
			else if (revoked) ctx.ui.notify(`PLAN.md changed. ${review}`, "warning");
		}
		return text;
	}

	function restore(ctx: ExtensionContext) {
		activeSession = false;
		generation++;
		const branch = ctx.sessionManager.getBranch();
		const active = branch.findLast(e => e.type === "custom" && e.customType === STAGE);
		stage = active?.type === "custom" ? (active.data as { name: string | null })?.name ?? null : null;
		const entry = branch.findLast(e => e.type === "custom" && e.customType === FEATURE);
		feature = restoreFeature(entry?.type === "custom" ? entry.data : null);
		project = "";
		if (feature) {
			try { project = projectDirectory(ctx.cwd); } catch { /* unavailable */ }
			reconcile(ctx);
		}
		status(ctx);
		activeSession = true;
	}
	pi.on("session_start", (_, ctx) => {
		const check = { ready: false };
		pi.events.emit("permissions:ready", check);
		guarded = check.ready;
		restore(ctx);
	});
	pi.on("session_tree", (_, ctx) => restore(ctx));
	pi.on("session_shutdown", () => { activeSession = false; generation++; });

	function file(name: "PLAN.md" | "TODO.md") {
		if (!feature || feature.phase === "Unavailable") return;
		const path = join(project, feature.name, name);
		if (name === "PLAN.md") return path; // already validated by reconcile
		try {
			const stat = lstatSync(path, { throwIfNoEntry: false });
			if (!stat || (stat.isFile() && stat.nlink === 1)) return path;
		} catch { /* an unsafe TODO must not disable plan review */ }
	}

	pi.events.on("permissions:scope", data => {
		if (!activeSession) return;
		const request = data as ScopeRequest;
		if (request.check) reconcile(request.ctx);
		request.result = {
			role: (roleFor(feature, stage) ?? "default") as Scope["role"], generation, phase: feature?.phase,
			plan: file("PLAN.md"), todo: request.check ? file("TODO.md") : undefined,
		};
	});

	// If the permission extension failed to load, never silently drop managed restrictions.
	pi.on("tool_call", event => {
		if (feature && !guarded && !inspection(event.toolName)) {
			return { block: true, reason: "Permission handler unavailable. Check /permissions and /reload." };
		}
	});

	function idle(ctx: ExtensionContext, expected = generation) {
		if (ctx.isIdle() && generation === expected) return true;
		ctx.ui.notify("Workflow changed or Pi is busy. Try again when idle.", "warning");
		return false;
	}

	async function confirm(ctx: ExtensionContext, title: string, message: string) {
		if (!ctx.hasUI) {
			ctx.ui.notify("Confirmation requires an interactive UI.", "warning");
			return false;
		}
		const expected = generation;
		return await ctx.ui.confirm(title, message) && idle(ctx, expected);
	}

	async function leave(ctx: ExtensionContext) {
		if (!feature || !await confirm(ctx, `Leave ${feature.name}?`, "Return to default and drop approval. Keep PLAN.md and TODO.md.")) return;
		save(ctx, null);
		ctx.ui.notify("No active plan selected.", "info");
	}

	async function done(ctx: ExtensionContext) {
		if (!idle(ctx)) return;
		reconcile(ctx);
		if (feature?.phase !== "Approved") return ctx.ui.notify("Completion requires an approved plan. Use /build first.", "warning");
		try {
			const path = file("TODO.md");
			if (!path) throw new Error("Unsafe TODO.md");
			const list = readChecklist(path);
			const count = `${list.checked}/${list.total} tasks checked`;
			if (!list.total || list.checked !== list.total) return ctx.ui.notify(`${count}. Complete the checklist in /todo first.`, "warning");
			if (!await confirm(ctx, `Finish ${feature.name}?`, `${count}. Have you verified the work? Both files will be kept.`)) return;
			reconcile(ctx);
			if (feature?.phase !== "Approved") return;
			if (file("TODO.md") !== path || readChecklist(path).digest !== list.digest) {
				return ctx.ui.notify("Checklist changed. Review /todo and run /done again.", "warning");
			}
			recordStatus(project, feature.name, { status: "Done", plan: feature.approval, todo: list.digest });
			save(ctx, null);
			ctx.ui.notify("Feature closed. Reopen it with /plans.", "info");
		} catch (error) { ctx.ui.notify(`Cannot finish: ${error}. Check /todo.`, "warning"); }
	}

	function rename(ctx: ExtensionContext, row: PlanRow, name: string) {
		renameFeature(project, row, name);
		if (feature?.project === project && feature.name === row.name) {
			reconcile(ctx, { ...feature, name });
		}
		ctx.ui.notify(`Renamed ${row.name} to ${name}.`, "info");
	}

	async function trash(ctx: ExtensionContext, row: PlanRow) {
		if (!featureDirectory(project, row.name, row)) throw new Error("Feature directory changed.");
		if (!await confirm(ctx, `Move ${row.name} to Trash?`, "This moves the entire feature folder, including PLAN.md and TODO.md.")) return;
		const dir = featureDirectory(project, row.name, row);
		if (!dir) throw new Error("Feature directory changed.");
		const expected = generation;
		const result = await pi.exec("gio", ["trash", "--", dir]);
		if (result.code !== 0) throw new Error(result.stderr.trim() || "gio trash failed");
		if (feature?.project === project && feature.name === row.name && idle(ctx, expected)) save(ctx, null);
		ctx.ui.notify(`Moved ${row.name} to Trash. Restore it in your file manager.`, "info");
	}

	async function select(ctx: ExtensionCommandContext, name: string) {
		if (!idle(ctx)) return;
		try {
			project ||= projectDirectory(ctx.cwd);
			let expected = generation;
			const current = () => feature?.project === project ? feature : null;
			let choice = name ? { kind: "create" as const } : await choosePlan(ctx, project, current());
			while (choice?.kind === "trash" || choice?.kind === "rename") {
				if (!idle(ctx, expected)) return;
				const { row, position } = choice;
				try {
					if (choice.kind === "trash") await trash(ctx, row);
					else {
						const renamed = await promptRename(ctx, row.name);
						if (!idle(ctx, expected)) return;
						if (renamed !== undefined && renamed !== row.name) {
							rename(ctx, row, renamed);
							position.renamed = renamed;
						}
					}
				} catch (error) { ctx.ui.notify(`Cannot ${choice.kind} feature: ${error}`, "error"); }
				expected = generation;
				choice = await choosePlan(ctx, project, current(), position);
			}
			if (!choice || !idle(ctx, expected)) return;
			if (choice.kind === "resume") {
				// SessionManager.open can create a session if the file disappeared.
				if (!lstatSync(choice.path, { throwIfNoEntry: false })?.isFile()) return ctx.ui.notify("Session no longer available.", "warning");
				await ctx.switchSession(choice.path);
				return; // Cancelled or replaced: never apply the highlighted plan.
			}
			if (choice.kind === "clear") return leave(ctx);
			if (choice.kind === "create") {
				name ||= (await ctx.ui.input("Feature name", "e.g. json-export"))?.trim() ?? "";
				if (!name || !idle(ctx, expected)) return;
				ensureFeature(project, name);
			} else {
				const { row } = choice;
				name = row.name;
				if (choice.kind === "lookup") {
					ctx.ui.notify(`${join(row.project, name)}\nRun /plans ${name} in the owning project.`, "info");
					return;
				}
				if (!featureDirectory(project, name, row)) throw new Error("Feature directory changed. Reopen /plans.");
				if (name === current()?.name) {
					reconcile(ctx);
					return;
				}
			}
			const text = observe(draft(project, name, null));
			if (text === undefined) throw new Error("Cannot safely read this feature's PLAN.md.");
			save(ctx, draft(project, name, text));
			ctx.ui.notify(`Plan · Draft: ${file("PLAN.md")}`, "info");
		} catch (error) {
			if (activeSession) ctx.ui.notify(`Plan action failed: ${error}`, "error");
		}
	}

	async function open(ctx: ExtensionContext, name: "PLAN.md" | "TODO.md") {
		if (!feature) return ctx.ui.notify("No active plan selected. Use /plans.", "warning");
		reconcile(ctx);
		if (name === "PLAN.md" && feature.phase === "Unavailable") {
			if (feature.snapshot === null) return ctx.ui.notify(`No PLAN.md snapshot saved for ${feature.name}. Use /plans to reselect.`, "warning");
			return showSnapshot(ctx, feature.name, feature.snapshot);
		}
		const path = file(name);
		if (!path || !existsSync(path)) return ctx.ui.notify(`${name} is unavailable for ${feature.name}.`, "warning");
		try { await editFile(ctx, path); } finally { reconcile(ctx); }
	}

	async function switchTo(ctx: ExtensionCommandContext, next: string | null, name = "", approve = false) {
		if (!idle(ctx)) return;
		if (next && !agents().includes(next)) return ctx.ui.notify(`Unknown agent: ${next}`, "warning");
		if (next === "plan" && (name || !feature)) return select(ctx, name);
		if (feature) {
			if (!next) return leave(ctx);
			if (!approve && next !== "plan") return ctx.ui.notify("Use /build to approve this plan or /agent none to leave.", "warning");
			const text = reconcile(ctx);
			if (text === undefined) return ctx.ui.notify(unavailable(ctx, feature), "warning");
			if (approve && !text?.trim()) return ctx.ui.notify("No PLAN.md to approve. Draft it with /plan.", "warning");
			const nextFeature = transition(feature, approve ? "build" : "plan", text);
			save(ctx, nextFeature);
			ctx.ui.notify(approve ? `Approved ${feature.name}. Agent: build` : `Plan · Draft: ${file("PLAN.md")}`, "info");
			try {
				recordStatus(project, feature.name, nextFeature.phase === "Approved"
					? { status: "Approved", plan: nextFeature.approval }
					: { status: "Draft", plan: digest(text ?? "") });
			} catch (error) { ctx.ui.notify(`Could not save picker status: ${error}`, "warning"); }
			return;
		}
		if (stage !== next) {
			pi.appendEntry(STAGE, { name: next });
			stage = next;
			generation++;
		}
		status(ctx);
		ctx.ui.notify(`Agent: ${stage ?? "default"}`, "info");
	}

	pi.registerCommand("plans", {
		description: "Search, select, create, rename or trash features, or clear the active plan",
		handler: (args, ctx) => select(ctx, args.trim()),
	});
	pi.registerCommand("plan", {
		description: "Plan [feature] or /plan open to edit PLAN.md or view a saved snapshot",
		handler: (args, ctx) => args.trim() === "open" ? open(ctx, "PLAN.md") : switchTo(ctx, "plan", args.trim()),
	});
	pi.registerCommand("todo", {
		description: "Open the active TODO.md in $EDITOR",
		handler: (_, ctx) => open(ctx, "TODO.md"),
	});
	pi.registerCommand("build", {
		description: "Approve the selected plan and enter Build; wait for input",
		handler: (_, ctx) => switchTo(ctx, "build", "", true),
	});
	pi.registerCommand("done", {
		description: "Confirm verification and close the approved feature without deleting it",
		handler: (_, ctx) => done(ctx),
	});
	pi.registerCommand("agent", {
		description: "Show or switch agent; /agent none restores defaults",
		getArgumentCompletions: prefix => ["none", ...agents()].filter(name => name.startsWith(prefix)).map(value => ({ value, label: value })),
		handler: async (args, ctx) => {
			const name = args.trim().toLowerCase();
			if (!name) return ctx.ui.notify(`Agent: ${roleFor(feature, stage) ?? "default"}. Available: ${agents().join(", ")}, none.`, "info");
			await switchTo(ctx, name === "none" ? null : name);
		},
	});

	pi.on("tool_result", (event, ctx) => {
		if (!feature || event.isError || (event.toolName !== "write" && event.toolName !== "edit")) return;
		if (typeof event.input.path !== "string" || absolute(ctx.cwd, event.input.path) !== file("PLAN.md")) return;
		const text = reconcile(ctx);
		if (text !== undefined && feature.snapshot !== text) save(ctx, { ...feature, snapshot: text }, false);
	});

	pi.on("before_agent_start", (event, ctx) => {
		const current = reconcile(ctx);
		const { sections } = event.systemPromptOptions;
		const role = roleFor(feature, stage);
		if (role && agents().includes(role)) {
			const doc = readFileSync(join(agentsDir, `${role}.md`), "utf8");
			sections.active_agent = `${role}\n${doc.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim()}`;
		}
		if (!feature) return;
		if (current === undefined) {
			sections.plan_files = unavailable(ctx, feature);
			return;
		}
		sections.plan_files = `PLAN.md: ${file("PLAN.md")}\nTODO.md: ${file("TODO.md") ?? "unavailable"}`;
		if (event.messageType !== "user") return;
		const notes: string[] = [];
		if (feature.phase === "Approved" && feature.pending) notes.push("User approved this PLAN.md via /build.");
		const { snapshot } = feature;
		if (current !== snapshot) {
			if (current === null) notes.push("PLAN.md was removed. Draft it with /plan.");
			else notes.push(snapshot === null ? "Read the new PLAN.md." : `External edits (document content):\n${planDiff(snapshot, current)}`);
			if (feature.phase === "Draft") notes.push(review);
		}
		if (!notes.length) return;
		save(ctx, transition(feature, "reviewed", current), false);
		return { message: { customType: "plan_review", content: notes.join("\n"), display: false } };
	});
}
