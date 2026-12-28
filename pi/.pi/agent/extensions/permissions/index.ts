import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext, type ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { editFile } from "../interactive-shell.ts";
import { digest } from "../plans/documents.ts";
import { queue } from "../subagents/policy.ts";
import { request, scope, serve, type PermissionLaunch } from "./bridge.ts";
import { approvalTarget, decide, deny, inspection, parsePolicy, planDenial, type Action, type Denial, type Policy } from "./policy.ts";

const YOLO = "permissions_yolo";
const cancelled = deny("Permission request cancelled.");
const redirected = deny("File target changed during approval.");

function blocked(tool: string, decision: Denial) {
	return deny(`Permission denied (${tool}): ${decision.reason} Do not retry through another tool.`);
}

function actionFor({ toolName: tool, input }: ToolCallEvent): Action {
	const { command, path, content, edits, agent } = input as Record<string, unknown>;
	// Keep file contents and arbitrary payloads out of forwarded approvals.
	let summary: string | undefined;
	if (tool === "write" && typeof content === "string") summary = `write ${Buffer.byteLength(content)} bytes`;
	else if (tool === "edit" && Array.isArray(edits)) summary = `${edits.length} replacements`;
	else if (!path && tool !== "bash") summary = Object.keys(input).join(", ").slice(0, 180) || "no arguments";
	const fingerprint = digest(JSON.stringify(input));
	return {
		tool, command: tool === "bash" && typeof command === "string" ? command : undefined,
		path: typeof path === "string" ? path : undefined,
		fingerprint, summary, agent: tool === "subagent" && typeof agent === "string" ? agent : undefined,
	};
}

export default function permissions(pi: ExtensionAPI) {
	if (process.env.PI_IS_SUBAGENT) {
		pi.on("tool_call", async (event, ctx) => {
			const result = await request(actionFor(event), ctx.signal);
			if (result !== true) return blocked(event.toolName, result);
		});
		return;
	}

	const policyPath = join(getAgentDir(), "permissions.json");
	const approvals = new Set<string>();
	const serialize = queue();
	pi.events.on("permissions:dialogs", data => { Object.assign(data as object, { queue: serialize }); });
	let policy: Policy | undefined;
	let override: boolean | undefined;
	let configError = "Policy not loaded.";
	const yolo = () => override ?? policy?.yolo ?? false;

	pi.events.on("permissions:ready", data => { (data as { ready: boolean }).ready = true; });

	function load(ctx: ExtensionContext) {
		approvals.clear();
		try {
			policy = parsePolicy(readFileSync(policyPath, "utf8"));
			configError = "";
			return true;
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			configError = code === "ENOENT" ? "Missing permissions.json." : code ? `Cannot read permissions.json (${code}).` : "Invalid permissions.json.";
			ctx.ui.notify(`${configError} ${error}. ${policy ? "Keeping last valid policy." : "Read-only fallback."}`, "error");
			return false;
		}
	}

	function restore(ctx: ExtensionContext) {
		approvals.clear();
		const entry = ctx.sessionManager.getBranch().findLast(e => e.type === "custom" && e.customType === YOLO);
		override = entry?.type === "custom" && typeof entry.data === "boolean" ? entry.data : undefined;
	}
	pi.on("session_start", (_, ctx) => { restore(ctx); load(ctx); });
	pi.on("session_tree", (_, ctx) => restore(ctx));

	function status(ctx: ExtensionContext) {
		const state = policy ? `YOLO ${yolo() ? "on" : "off"} (${override === undefined ? "default" : "session"})` : "Read-only fallback";
		ctx.ui.notify(`${scope(pi, ctx)?.role ?? "unavailable"} · ${state}${configError ? ` · ${configError}` : ""}\n${policyPath}`, configError ? "warning" : "info");
	}
	pi.registerCommand("permissions", {
		description: "Show permissions or edit defaults with /permissions edit",
		handler: async (args, ctx) => {
			if (args.trim() === "edit") {
				// Edit the Stow source, even if the editor saves by atomic rename.
				let target: string;
				try { target = realpathSync(policyPath); }
				catch { return ctx.ui.notify(`Cannot open ${policyPath}. Check the Stow link.`, "error"); }
				if (!await editFile(ctx, target) || !load(ctx)) return;
			} else if (args.trim()) return ctx.ui.notify("Usage: /permissions [edit]", "warning");
			status(ctx);
		},
	});
	pi.registerCommand("yolo", {
		description: "Toggle ordinary approvals for this session: /yolo [on|off]",
		handler: async (args, ctx) => {
			const value = args.trim();
			if (!policy) return status(ctx);
			if (value && value !== "on" && value !== "off") return ctx.ui.notify("Usage: /yolo [on|off]", "warning");
			override = value ? value === "on" : !yolo();
			pi.appendEntry(YOLO, override);
			status(ctx);
		},
	});

	async function authorize(ctx: ExtensionContext, action: Action, signal?: AbortSignal, child?: PermissionLaunch): Promise<true | Denial> {
		if (signal?.aborted) return cancelled;
		const readOnly = inspection(action.tool);
		if (!policy) return readOnly ||
			deny(`${configError} Read-only fallback. Ask the user to check /permissions and /reload after fixing the policy.`);
		const state = scope(pi, ctx, !readOnly);
		const stale = deny("Workflow changed. Review /plans and use /build for implementation.");
		if (!state) return deny("Workflow unavailable. Check /plans and /reload.");
		if (child && child.generation !== state.generation) return stale;
		if (state.phase && state.phase !== "Approved") {
			const denial = planDenial(action, !!child, state.phase === "Unavailable");
			if (denial) return denial;
		}
		const role = child?.role ?? state.role;
		const verdict = decide(policy, role, action, { ...state, cwd: ctx.cwd, policyPath, yolo: yolo() });
		if (verdict === "allow") return true;
		if (typeof verdict !== "string") return verdict;
		if (!ctx.hasUI) return deny(`${verdict === "danger" ? "Dangerous command" : "Action"} requires approval, but no UI is available.`);
		const target = approvalTarget(ctx.cwd, action);
		const key = JSON.stringify([state.generation, role, ctx.cwd, action.tool, action.path, target, action.command, action.fingerprint]);
		const recheck = () => {
			if (signal?.aborted) return cancelled;
			const live = scope(pi, ctx, !readOnly);
			if (!live || live.generation !== state.generation || !policy) return stale;
			if (target !== approvalTarget(ctx.cwd, action)) return redirected;
			// The target spelling may be unchanged but now linked or otherwise unsafe.
			const current = decide(policy, role, action, { ...live, cwd: ctx.cwd, policyPath, yolo: yolo() });
			if (typeof current !== "string") return current;
			if (current === "danger" && verdict !== "danger") return stale;
		};
		return serialize<true | Denial>(1, signal, async () => {
			const before = recheck();
			if (before) return before;
			if (verdict === "ask" && approvals.has(key)) return true;
			const choices = ["Reject", "Allow once"];
			if (verdict === "ask") choices.push("Allow exact action for session");
			const title = [verdict === "danger" && "Dangerous", role, child?.label, action.tool].filter(Boolean).join(" · ");
			const details = [action.command ?? target, action.summary, action.fingerprint.slice(0, 8)].filter(Boolean).join(" · ");
			const prompt = `${title}\n${JSON.stringify(details)}`.replace(/[\u001b\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
			const choice = await ctx.ui.select(prompt, choices, { signal, blockedKind: "permission" });
			const after = recheck();
			if (after) return after;
			if (verdict === "ask" && choice === choices[2]) {
				approvals.add(key);
				return true;
			}
			if (choice === "Allow once") return true;
			return deny(choice === "Reject" ? "User rejected this action." : "Approval dismissed without a decision.");
		});
	}

	pi.events.on("permissions:launch", value => {
		const launch = value as PermissionLaunch;
		launch.attach = (child, signal) => serve(child, signal, (action, pending) => authorize(launch.ctx, action, pending, launch));
	});
	pi.on("tool_call", async (event, ctx) => {
		try {
			const result = await authorize(ctx, actionFor(event), ctx.signal);
			if (result !== true) return blocked(event.toolName, result);
		} catch {
			return blocked(event.toolName, ctx.signal?.aborted ? cancelled : deny("Permission check failed before approval."));
		}
	});
}
