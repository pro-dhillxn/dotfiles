import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getSupportedThinkingLevels, StringEnum } from "@earendil-works/pi-ai";
import {
	getAgentDir,
	getMarkdownTheme,
	type ExtensionAPI,
	type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Markdown, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { runChild } from "./run.ts";
import { browserTools, type BrowserLaunch } from "../research/bridge.ts";
import { Viewer } from "./viewer.ts";
import { taskTitle, type Outcome } from "./inspector.ts";
import { isLocal, queue, target } from "./policy.ts";

const roles = ["explorer", "reviewer", "worker"] as const;
const modes = ["ask", "auto", "off"];

function canWork(ctx: ExtensionContext) {
	const stage = ctx.sessionManager
		.getBranch()
		.findLast((entry) => entry.type === "custom" && entry.customType === "active_agent");
	const name = stage?.type === "custom" ? (stage.data as { name?: string })?.name : null;
	return name == null || name === "build";
}

export default function subagents(pi: ExtensionAPI) {
	if (process.env.PI_IS_SUBAGENT) {
		const budget = Number(process.env.PI_CHILD_TARGET);
		if (!(budget > 0)) return;
		let reminded = false;
		pi.on("turn_end", (event, ctx) => {
			if (!reminded && event.toolResults.length && (ctx.getContextUsage()?.tokens ?? 0) >= budget * 0.85) {
				reminded = true;
				pi.sendMessage(
					{
						customType: "handoff",
						display: false,
						content: `Approaching the ${budget} token context target. Wrap up now with findings, changes, verification and remaining work for the parent.`,
					},
					{ deliverAs: "steer" },
				);
			}
		});
		return;
	}

	const root = join(getAgentDir(), "subagent-sessions");
	const directory = (ctx: ExtensionContext) =>
		join(root, `parent-${encodeURIComponent(ctx.sessionManager.getSessionId())}`);
	const viewer = new Viewer();
	pi.events.on("footer:branch", (branch) => {
		viewer.branch = typeof branch === "string" ? branch : undefined;
	});
	pi.on("ui_prompt_start", (event) => {
		if (event.kind !== "custom") viewer.close?.();
	});
	const cloudFile = join(root, "cloud-limit");
	const cloudLimit = () => {
		const n = existsSync(cloudFile) ? Number(readFileSync(cloudFile, "utf8")) : 3;
		return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 3;
	};
	const schedule = queue();
	const confirm = queue();
	const preference = join(root, "mode");
	function mode() {
		const value = existsSync(preference) ? readFileSync(preference, "utf8").trim() : "";
		return modes.includes(value) ? value : "ask";
	}

	const show = (ctx: ExtensionContext) =>
		viewer.open(
			ctx,
			directory(ctx),
			`${mode()} · ${!ctx.model || isLocal(ctx.model) ? "local" : `cloud ${cloudLimit()}`}`,
			pi.getSettings().compaction?.enabled === false,
		);
	pi.registerShortcut("alt+i", { description: "Inspect subagents", handler: show });
	pi.registerCommand("subagents", {
		description: "Inspect sessions (Alt+I) or set ask|auto|off or cloud 1–5",
		handler: async (args, ctx) => {
			const value = args.trim();
			if (!value) return show(ctx);
			const limit = /^cloud\s+([1-5])$/.exec(value)?.[1];
			if (!limit && !modes.includes(value))
				return ctx.ui.notify("Usage: /subagents [ask|auto|off|cloud 1-5]", "warning");
			mkdirSync(root, { recursive: true, mode: 0o700 });
			writeFileSync(limit ? cloudFile : preference, `${limit ?? value}\n`, { mode: 0o600 });
			ctx.ui.notify(`Subagents: ${mode()} · local 1 · cloud ${cloudLimit()}`, "info");
		},
	});

	// Pi refreshes the tool schema on registration. Rebuild only when the stage or backend changes.
	let registered = "";
	function register(work: boolean, local: boolean) {
		const key = `${work}:${local}`;
		if (key === registered) return;
		registered = key;
		pi.registerTool({
			name: "subagent",
			label: "Subagent",
			promptSnippet: work ? "Delegate exploration, review or implementation." : "Delegate exploration or review only.",
			description: [
				"Explorer searches and reviewer checks changes without editing.",
				work ? "Worker implements changes in the current working directory." : "Plan mode permits inspection only.",
				local
					? "Delegate one task at a time. Read each handoff before assigning the next task."
					: "Only run independent tasks concurrently. Avoid overlapping edits.",
				"Resume unfinished work, fixes and follow-up tests with the same agent and returned sessionId. Give only the next instruction. Start fresh for independent tasks or when a new context is needed. Fresh children need a self-contained task.",
				"Request concise handoffs and file references. Verify results, then continue. Respect project delegation rules.",
			].join(" "),
			parameters: Type.Object({
				agent: StringEnum(work ? roles : roles.slice(0, 2)),
				description: Type.Optional(
					Type.String({ description: "Short task title, 3–7 words, e.g. Implement expression parser." }),
				),
				task: Type.String({ minLength: 1 }),
				sessionId: Type.Optional(
					Type.String({ description: "Reuse this ID for the same task, including partial work and fixes." }),
				),
			}),
			executionMode: local ? "sequential" : "parallel",
			renderCall(args, theme, context) {
				const role = String(args.agent ?? "subagent");
				const task = String(args.task ?? "");
				const title = theme.bold(theme.fg("toolTitle", `${args.sessionId ? "Resume " : ""}${role}`));
				return new Text(
					context.expanded ? `${title}\n${task}` : `${title}  ${taskTitle(args.description, task)}`,
					0,
					0,
				);
			},
			renderResult(result, { expanded, isPartial }, theme, context) {
				const text = result.content
					.filter((c) => c.type === "text")
					.map((c) => c.text)
					.join("\n");
				if (context.isError) return new Text(theme.fg("error", text), 0, 0);
				if (isPartial) return new Text(theme.fg("dim", `${text} · Alt+I to inspect`), 0, 0);
				if (expanded) return new Markdown(text, 0, 0, getMarkdownTheme());
				const [stats, ...lines] = text.split("\n");
				const summary = lines.find((line) => line.trim() && !line.includes("sessionId:"));
				return new Text(theme.fg("dim", stats) + (summary ? `\n${truncateToWidth(summary, 130, "…")}` : ""), 0, 0);
			},
			async execute(_id, { agent, description, task, sessionId }, signal, update, ctx) {
				if (agent !== "worker" && agent !== "explorer" && agent !== "reviewer") throw new Error("Unknown role.");
				if (!ctx.model) throw new Error("No active model.");
				const model = ctx.model;
				const onDevice = isLocal(model);
				return schedule(onDevice ? 1 : cloudLimit(), signal, async () => {
					const policy = mode();
					if (policy === "off") throw new Error("Delegation disabled by /subagents off.");
					if (agent === "worker" && !canWork(ctx)) {
						throw new Error(
							"Worker is unavailable in this Pi mode. Ask the user to switch to Default or Build mode in Pi. Do not create directories.",
						);
					}
					const parent = ctx.sessionManager.getSessionId();
					const dir = directory(ctx);
					const id = sessionId ?? `${agent}-${randomUUID()}`;
					if (!id.startsWith(`${agent}-`) || !/^[a-z]+-[0-9a-f-]{36}$/.test(id)) {
						throw new Error("Invalid child ID or role mismatch.");
					}
					const file = join(dir, `${id}.jsonl`);
					if (sessionId && !existsSync(file)) throw new Error("Unknown child in this parent session.");
					const inherited = pi.getThinkingLevel();
					let thinking = inherited;
					if (policy === "ask") {
						const levels = getSupportedThinkingLevels(model).filter((level) => level !== inherited);
						const title = `${sessionId ? "Resume" : "Launch"} ${agent} · ${model.id}`;
						const inherit = `Inherit (${inherited})`;
						const choice =
							ctx.hasUI &&
							(await confirm(1, signal, () =>
								ctx.ui.select(`${title}\n${task}\n\nApprove with thinking level:`, [inherit, ...levels, "Cancel"], {
									signal,
									blockedKind: "permission",
								}),
							));
						if (choice !== inherit) {
							const selected = levels.find((level) => level === choice);
							if (!selected) throw new Error("Delegation was not approved.");
							thinking = selected;
						}
					}

					signal?.throwIfAborted();
					mkdirSync(dir, { recursive: true, mode: 0o700 });
					const tools = ["read", "find", "grep", "ls", "bash"];
					if (agent === "worker") tools.push("edit", "write");
					const budget = target(agent, onDevice, model.contextWindow);
					const result = (text: string) => ({
						content: [{ type: "text" as const, text }],
						details: { sessionId: id },
					});
					const title = taskTitle(description, task);
					const browser: BrowserLaunch = { ctx, label: `${agent} · ${title}` };
					pi.events.emit("research:launch", browser);
					if (browser.attach) tools.push(...browserTools.filter(name => pi.getActiveTools().includes(name)));
					const live = viewer.start(file, title, thinking, model, budget);
					let failure: Outcome | undefined;
					try {
						const report = await runChild(
							[
								"--mode",
								"json",
								"-p",
								"--agent-dir",
								getAgentDir(),
								"--session",
								file,
								"--name",
								title,
								"--model",
								`${model.provider}/${model.id}`,
								"--thinking",
								thinking,
								"--tools",
								tools.join(","),
								"--no-mcp",
								"--append-system-prompt",
								join(import.meta.dirname, `${agent}.md`),
								"--append-system-prompt",
								"Start the final handoff with Completed:, Partial:, or Blocked: followed by a one-line outcome. Use Partial if assigned work remains.",
								...(budget
									? [
											"--append-system-prompt",
											`Soft context target: ${budget} tokens. Return a concise handoff to the parent when approaching it.`,
										]
									: []),
								`Task: ${task}`,
							],
							ctx.cwd,
							ctx.hasUI ? parent : "",
							signal,
							(status) => update?.(result(`${agent} · ${status}`)),
							live,
							browser.attach,
						);
						const { peak, generated, cached, processed } = report.usage;
						const stats = `${peak} peak context · ${generated} generated · ${processed} processed (${cached} cached)`;
						return result(`${agent} · ${thinking} · ${stats}\nFor follow-ups use sessionId: ${id}\n${report.text}`);
					} catch (error) {
						failure = signal?.aborted ? "Cancelled" : "Failed";
						throw error;
					} finally {
						live.finish(failure);
					}
				});
			},
		});
	}
	register(true, true);
	const refresh = (_event: unknown, ctx: ExtensionContext) => register(canWork(ctx), !ctx.model || isLocal(ctx.model));
	pi.on("session_start", refresh);
	pi.on("before_agent_start", refresh);
}
