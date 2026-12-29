/** Compact two-line Pi footer. /footer toggles the native layout. */
import { execFile } from "node:child_process";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { parentFooterLayout, sessionStats, type FooterData } from "./shared/footer.ts";

function install(pi: ExtensionAPI, ctx: ExtensionContext) {
	const layout = parentFooterLayout(ctx);
	ctx.ui.setFooter((tui, theme, data) => {
		let cached: ReturnType<typeof sessionStats> | undefined;
		let expiry: ReturnType<typeof setTimeout> | undefined;
		const footer: FooterData = { data };
		pi.events.emit("footer:data", footer);
		// One net diff against HEAD includes staged and unstaged changes without double-counting.
		let timer: ReturnType<typeof setTimeout> | undefined;
		let running = false, pending = false, disposed = false;
		function refresh() {
			if (running) { pending = true; return; }
			if (!data.getGitBranch()) return;
			running = true;
			execFile("git", ["diff", "--shortstat", "--no-ext-diff", "--no-textconv", "HEAD", "--"], {
				cwd: ctx.cwd, env: { ...process.env, LC_ALL: "C" }, timeout: 3000,
			}, (error, text) => {
				if (disposed) return;
				running = false;
				footer.changes = error ? undefined : {
					added: Number(text.match(/(\d+) insertion/)?.[1] ?? 0),
					removed: Number(text.match(/(\d+) deletion/)?.[1] ?? 0),
				};
				tui.requestRender();
				if (pending) { pending = false; refresh(); }
			});
		}
		function schedule() {
			clearTimeout(timer);
			timer = setTimeout(refresh, 200);
		}
		const unsubscribe = data.onBranchChange(() => {
			footer.changes = undefined;
			schedule();
			tui.requestRender();
		});
		const offTool = pi.on("tool_execution_end", ({ toolName }) => {
			if (["edit", "write", "bash", "subagent"].includes(toolName)) schedule();
		});
		let lastLeaf = ctx.sessionManager.getLeafId();
		refresh();
		return {
			dispose() {
				disposed = true;
				clearTimeout(timer);
				clearTimeout(expiry);
				offTool();
				unsubscribe();
				pi.events.emit("footer:data", undefined);
			},
			invalidate() { cached = undefined; },
			render(width) {
				if (!cached || cached.leaf !== ctx.sessionManager.getLeafId() || cached.model !== ctx.model) {
					cached = sessionStats(ctx);
					if (lastLeaf !== cached.leaf) {
						lastLeaf = cached.leaf;
						// Direct ! commands are recorded as messages, not tool executions.
						const entry = ctx.sessionManager.getLeafEntry();
						if (entry?.type === "message" && ["bashExecution", "user"].includes(entry.message.role)) schedule();
					}
					clearTimeout(expiry);
					const remaining = cached.deadline - Date.now();
					if (remaining > 0) expiry = setTimeout(() => tui.requestRender(), remaining);
				}
				return layout(width, theme, cached, footer);
			},
		};
	});
}

export default function (pi: ExtensionAPI) {
	let enabled = true;
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode === "tui") install(pi, ctx);
	});
	pi.registerCommand("footer", {
		description: "Toggle compact / native footer",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return;
			enabled = !enabled;
			if (enabled) install(pi, ctx);
			else ctx.ui.setFooter(undefined);
		},
	});
}
