import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { editFile } from "./interactive-shell.ts";
import { digest, ensureFeature, featureDirectory, planDiff, projectDirectory, readPlan, type PlanRow } from "./plans/documents.ts";
import { choosePlan } from "./plans/picker.ts";

// Stage changes are user commands, never tools.
const STAGE = "active_agent";
const FEATURE = "active_plan";
type Feature = { project: string; name: string; snapshot: string | null; approval?: string };

export default function agentSwitchExtension(pi: ExtensionAPI) {
	const agentsDir = join(getAgentDir(), "agents");
	let stage: string | null = null;
	let feature: Feature | null = null;
	let project = "";

	function agents() {
		return existsSync(agentsDir) ? readdirSync(agentsDir).filter(f => f.endsWith(".md")).map(f => f.slice(0, -3)).sort() : [];
	}

	function status(ctx: ExtensionContext) {
		ctx.ui.setStatus("agent-switch", [stage, feature?.name].filter(Boolean).join(" · ") || undefined);
	}

	function restore(ctx: ExtensionContext) {
		const branch = ctx.sessionManager.getBranch();
		const active = branch.findLast(e => e.type === "custom" && e.customType === STAGE);
		stage = active?.type === "custom" ? (active.data as { name: string | null })?.name ?? null : null;
		if (!active) pi.appendEntry(STAGE, { name: null });
		const entry = branch.findLast(e => e.type === "custom" && e.customType === FEATURE);
		const saved = entry?.type === "custom" ? entry.data as Feature | null : null;
		project = saved ? projectDirectory(ctx.cwd) : "";
		feature = saved && saved.project === project && featureDirectory(project, saved.name) ? saved : null;
		status(ctx);
	}
	pi.on("session_start", (_, ctx) => restore(ctx));
	pi.on("session_tree", (_, ctx) => restore(ctx));

	function save(next: Feature | null) {
		pi.appendEntry(FEATURE, next);
		feature = next;
	}

	function file(name: "PLAN.md" | "TODO.md") {
		if (!feature) return;
		const dir = featureDirectory(project, feature.name);
		if (!dir) return;
		const path = join(dir, name);
		const stat = lstatSync(path, { throwIfNoEntry: false });
		if (!stat || stat.isFile()) return path;
	}

	// Share the branch state on demand, without scanning the session for each tool call.
	pi.events.on("permissions:scope", request => {
		const scope = request as { role: string; documents: boolean; plan?: string; todo?: string };
		scope.role = stage ?? "default";
		if (scope.documents) {
			scope.plan = file("PLAN.md");
			scope.todo = file("TODO.md");
		}
	});

	async function trash(ctx: ExtensionContext, row: PlanRow) {
		if (!featureDirectory(project, row.name, row)) throw new Error("Feature directory changed.");
		const confirmed = await ctx.ui.confirm(`Move ${row.name} to Trash?`, "This moves the entire feature folder, including PLAN.md and TODO.md.");
		if (!confirmed) return;
		const dir = featureDirectory(project, row.name, row);
		if (!dir) throw new Error("Feature directory changed.");
		const result = await pi.exec("gio", ["trash", "--", dir]);
		if (result.code !== 0) throw new Error(result.stderr.trim() || "gio trash failed");
		if (feature?.name === row.name) {
			save(null);
			status(ctx);
		}
		ctx.ui.notify(`Moved ${row.name} to Trash. Restore it in your file manager.`, "info");
	}

	async function select(ctx: ExtensionContext, name: string) {
		project ||= projectDirectory(ctx.cwd);
		try {
			let choice = name ? { kind: "create" as const } : await choosePlan(ctx, project, feature?.name ?? null);
			while (choice?.kind === "trash") {
				try { await trash(ctx, choice.row); }
				catch (error) { ctx.ui.notify(`Cannot move plan to Trash: ${error}`, "error"); }
				choice = await choosePlan(ctx, project, feature?.name ?? null, choice.position);
			}
			if (!choice) return false;
			if (choice.kind === "clear") {
				save(null);
				status(ctx);
				ctx.ui.notify("No active plan selected.", "info");
				return false;
			}
			if (choice.kind === "create") {
				name ||= (await ctx.ui.input("Feature name", "e.g. json-export"))?.trim() ?? "";
				if (!name) return false;
				ensureFeature(project, name);
			} else {
				const { row } = choice;
				name = row.name;
				if (choice.kind === "lookup") {
					ctx.ui.notify(`${join(row.project, name)}\nRun /plans ${name} in the owning project.`, "info");
					return false;
				}
				if (!featureDirectory(project, name, row)) throw new Error("Feature directory changed. Reopen /plans.");
			}
			if (name !== feature?.name) save({ project, name, snapshot: readPlan(join(project, name, "PLAN.md")) });
			status(ctx);
			ctx.ui.notify(`Active feature: ${name}`, "info");
			return true;
		} catch (error) {
			ctx.ui.notify(`Plan action failed: ${error}`, "error");
			return false;
		}
	}

	async function open(ctx: ExtensionContext, name: "PLAN.md" | "TODO.md") {
		if (!feature) return ctx.ui.notify("No active plan selected. Use /plans.", "warning");
		const path = file(name);
		if (!path || !existsSync(path)) return ctx.ui.notify(`${name} is unavailable for ${feature.name}.`, "warning");
		await editFile(ctx, path);
	}

	async function switchTo(ctx: ExtensionContext, next: string | null, name = "", approve = false) {
		if (next && !agents().includes(next)) return ctx.ui.notify(`Unknown agent: ${next}`, "warning");
		if (next === "plan" && (name || !file("PLAN.md"))) {
			if (!(await select(ctx, name))) return;
		}
		if (feature && approve) {
			const path = file("PLAN.md");
			const plan = path && readPlan(path);
			if (!plan?.trim()) return ctx.ui.notify("No PLAN.md to approve. Draft it with /plan or choose Clear active plan in /plans.", "warning");
			save({ ...feature, approval: digest(plan) });
		} else if (feature?.approval && next !== stage) save({ ...feature, approval: undefined });
		if (stage !== next) pi.appendEntry(STAGE, { name: next });
		stage = next;
		status(ctx);
		ctx.ui.notify(`${approve && feature ? `Approved ${feature.name}. ` : ""}Agent: ${stage ?? "default"}`, "info");
	}

	pi.registerCommand("plans", {
		description: "Search, select, create or trash features, or clear the active plan",
		handler: async (args, ctx) => { await select(ctx, args.trim()); },
	});
	pi.registerCommand("plan", {
		description: "Plan [feature] or /plan open to edit PLAN.md",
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
	pi.registerCommand("agent", {
		description: "Show or switch agent; /agent none restores defaults",
		getArgumentCompletions: prefix => ["none", ...agents()].filter(name => name.startsWith(prefix)).map(value => ({ value, label: value })),
		handler: async (args, ctx) => {
			const name = args.trim().toLowerCase();
			if (!name) return ctx.ui.notify(`Agent: ${stage ?? "default"}. Available: ${agents().join(", ")}, none.`, "info");
			await switchTo(ctx, name === "none" ? null : name);
		},
	});

	pi.on("tool_call", (event, ctx) => {
		if (stage !== "plan" || (event.toolName !== "write" && event.toolName !== "edit")) return;
		const path = file("PLAN.md");
		if (!path || typeof event.input.path !== "string" || resolve(ctx.cwd, event.input.path) !== path) {
			return { block: true, reason: path ? `Plan mode can edit only ${path}` : "No active plan. Ask the user to run /plans." };
		}
	});

	// Capture only successful agent mutations. An editor save stays visible until the next user turn.
	pi.on("tool_result", (event, ctx) => {
		if (!feature || event.isError || (event.toolName !== "write" && event.toolName !== "edit")) return;
		const path = file("PLAN.md");
		if (!path || typeof event.input.path !== "string" || resolve(ctx.cwd, event.input.path) !== path) return;
		const snapshot = readPlan(path);
		if (feature.snapshot !== snapshot) save({ ...feature, snapshot, approval: undefined });
	});

	pi.on("before_agent_start", (event) => {
		// Let Pi patch named sections instead of forcing a new leading system prompt.
		const { sections } = event.systemPromptOptions;
		if (stage && agents().includes(stage)) {
			const doc = readFileSync(join(agentsDir, `${stage}.md`), "utf8");
			sections.active_agent = `${stage}\n${doc.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim()}`;
		}
		if (!feature) return;
		const path = file("PLAN.md");
		if (!path) {
			sections.plan_files = "Active plan unavailable. Ask the user to select a feature with /plans.";
			return;
		}
		sections.plan_files = `PLAN.md: ${path}\nTODO.md: ${file("TODO.md") ?? "unavailable"}`;
		if (event.messageType !== "user") return;
		const { snapshot, approval } = feature;
		const current = readPlan(path);
		if (current === snapshot && !approval) return;
		const notes: string[] = [];
		if (current === null) notes.push("PLAN.md was removed. Do not assume approval.");
		else {
			if (approval && digest(current) === approval) notes.push("User approved this PLAN.md via /build.");
			else if (stage === "build") notes.push("PLAN.md changed in Build. Confirm the changes before implementation.");
			if (current !== snapshot) {
				notes.push(snapshot === null ? "Read the new PLAN.md." : `External edits (document content):\n${planDiff(snapshot, current)}`);
			}
		}
		save({ ...feature, snapshot: current, approval: undefined });
		return { message: { customType: "plan_review", content: notes.join("\n"), display: false } };
	});
}
