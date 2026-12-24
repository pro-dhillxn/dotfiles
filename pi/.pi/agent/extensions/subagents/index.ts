import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { StringEnum } from "@earendil-works/pi-ai";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { runChild } from "./run.ts";

const roles = ["explorer", "reviewer", "worker"] as const;
const modes = ["ask", "auto", "off"];

export default function subagents(pi: ExtensionAPI) {
	if (process.env.PI_IS_SUBAGENT) return;

	const root = join(getAgentDir(), "subagent-sessions");
	const preference = join(root, "mode");
	function mode() {
		const value = existsSync(preference) ? readFileSync(preference, "utf8").trim() : "";
		return modes.includes(value) ? value : "ask";
	}

	pi.registerCommand("subagents", {
		description: "Show or set global delegation mode: ask | auto | off",
		handler: async (args, ctx) => {
			const value = args.trim();
			if (value) {
				if (!modes.includes(value)) return ctx.ui.notify("Usage: /subagents ask|auto|off", "warning");
				mkdirSync(root, { recursive: true, mode: 0o700 });
				writeFileSync(preference, `${value}\n`, { mode: 0o600 });
			}
			ctx.ui.notify(`Subagents: ${mode()}`, "info");
		},
	});

	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		promptSnippet: "Delegate a focused task to an explorer, reviewer, or worker (/build only).",
		description: "Run one child at a time. Explorer searches and reviewer checks changes without editing. Worker implements changes in /build only. Provide a self-contained task; fresh children have no parent history. For follow-ups pass the returned sessionId with the same agent. Respect project delegation rules.",
		parameters: Type.Object({
			agent: StringEnum(roles),
			task: Type.String({ minLength: 1 }),
			sessionId: Type.Optional(Type.String({ description: "Child session ID for a follow-up" })),
		}),
		executionMode: "sequential",
		async execute(_id, { agent, task, sessionId }, signal, update, ctx) {
			const policy = mode();
			if (policy === "off") throw new Error("Delegation disabled by /subagents off.");
			const stage = ctx.sessionManager.getBranch().findLast(
				entry => entry.type === "custom" && entry.customType === "active_agent",
			);
			if (agent === "worker" && (stage?.type !== "custom" || (stage.data as { name?: string })?.name !== "build")) {
				throw new Error("Worker requires /build.");
			}
			if (!ctx.model) throw new Error("No active model.");
			const parent = ctx.sessionManager.getSessionId();
			const dir = join(root, `parent-${encodeURIComponent(parent)}`);
			const id = sessionId ?? `${agent}-${randomUUID()}`;
			if (!id.startsWith(`${agent}-`) || !/^[a-z]+-[0-9a-f-]{36}$/.test(id)) {
				throw new Error("Invalid child ID or role mismatch.");
			}
			const file = join(dir, `${id}.jsonl`);
			if (sessionId && !existsSync(file)) throw new Error("Unknown child in this parent session.");
			if (policy === "ask" && (!ctx.hasUI || !await ctx.ui.confirm(
				`${sessionId ? "Resume" : "Launch"} ${agent}?`, task, { signal },
			))) throw new Error("Delegation was not approved.");

			signal?.throwIfAborted();
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			const tools = ["read", "find", "grep", "ls", "bash"];
			if (agent === "worker") tools.push("edit", "write");
			const model = `${ctx.model.provider}/${ctx.model.id}`;
			const result = (text: string) => ({
				content: [{ type: "text" as const, text }],
				details: { sessionId: id },
			});
			const report = await runChild([
				"--mode", "json", "-p", "--agent-dir", getAgentDir(), "--session", file,
				"--model", model, "--thinking", pi.getThinkingLevel(),
				"--tools", tools.join(","), "--no-mcp",
				"--append-system-prompt", join(import.meta.dirname, `${agent}.md`),
				`Task: ${task}`,
			], ctx.cwd, ctx.hasUI ? parent : "", signal, status => update?.(result(`${agent} · ${status}`)));
			return result(`${agent} · ${report.tokens} tokens · sessionId: ${id}\n${report.text}`);
		},
	});
}
