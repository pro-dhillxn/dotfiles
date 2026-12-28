import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { runInteractive } from "./interactive-shell.ts";
import { choosePlan, digest, planDiff, projectDirectory, readPlan, validName } from "./plans/documents.ts";

// Stage changes are user commands, never tools. pi-permission-system also reads active_agent.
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
		feature = saved && saved.project === project && validName(saved.name) ? saved : null;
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
		const dir = join(project, feature.name);
		if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
		const path = join(dir, name);
		const stat = lstatSync(path, { throwIfNoEntry: false });
		if (!stat || stat.isFile()) return path;
	}

	async function select(ctx: ExtensionContext, arg: string) {
		project ||= projectDirectory(ctx.cwd);
		try {
			const name = await choosePlan(ctx, project, feature?.name ?? null, arg);
			if (name === undefined) return false;
			if (!name) save(null);
			else if (name !== feature?.name) save({ project, name, snapshot: readPlan(join(project, name, "PLAN.md")) });
			status(ctx);
			ctx.ui.notify(name ? `Active feature: ${name}` : "No active plan selected.", "info");
			return !!name;
		} catch (error) {
			ctx.ui.notify(`Cannot select plan: ${error}`, "error");
			return false;
		}
	}

	async function open(ctx: ExtensionContext, name: "PLAN.md" | "TODO.md") {
		if (!feature) return ctx.ui.notify("No active plan selected. Use /plans.", "warning");
		const path = file(name);
		if (!path || !existsSync(path)) return ctx.ui.notify(`${name} is unavailable for ${feature.name}.`, "warning");
		if (ctx.mode !== "tui" || !ctx.isIdle()) return ctx.ui.notify(`Open when Pi is idle in the TUI: ${path}`, "warning");
		const editor = process.env.EDITOR?.trim() || process.env.VISUAL?.trim() || "vi";
		const [command, ...args] = existsSync(editor) ? [editor] : editor.split(/\s+/);
		const code = await runInteractive(ctx, command, [...args, path]);
		if (code !== 0) ctx.ui.notify(`Could not edit ${path} with ${editor}.`, "error");
	}

	async function switchTo(ctx: ExtensionContext, next: string | null, name = "", approve = false) {
		if (next && !agents().includes(next)) return ctx.ui.notify(`Unknown agent: ${next}`, "warning");
		if (next === "plan" && (name || !file("PLAN.md"))) {
			if (!(await select(ctx, name))) return;
		}
		if (feature && approve) {
			const path = file("PLAN.md");
			const plan = path && readPlan(path);
			if (!plan?.trim()) return ctx.ui.notify("No PLAN.md to approve. Draft it with /plan or deselect with /plans.", "warning");
			save({ ...feature, approval: digest(plan) });
		} else if (feature?.approval && next !== stage) save({ ...feature, approval: undefined });
		if (stage !== next) pi.appendEntry(STAGE, { name: next });
		stage = next;
		status(ctx);
		ctx.ui.notify(`${approve && feature ? `Approved ${feature.name}. ` : ""}Agent: ${stage ?? "default"}`, "info");
	}

	pi.registerCommand("plans", {
		description: "Choose, create or deselect a project feature",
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
