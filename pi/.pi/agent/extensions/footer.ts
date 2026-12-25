/** Compact two-line Pi footer. /footer toggles the native layout. */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, sep } from "node:path";
import { getPromptCacheTtlMs } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, ReadonlyFooterDataProvider, SessionEntry, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export function tokens(n: number) {
	if (n < 1000) return String(n);
	const scale = n < 1_000_000 ? 1000 : 1_000_000;
	return `${Number((n / scale).toFixed(n < scale * 10 ? 1 : 0))}${scale === 1000 ? "k" : "M"}`;
}

function cacheDeadline({ model, sessionManager }: ExtensionContext) {
	if (!model) return 0;
	const openai = model.provider === "openai" || model.provider === "openai-codex";
	const ttl = getPromptCacheTtlMs(model, undefined) ?? (openai ? 5 * 60_000 : 0);
	if (!ttl) return 0;

	// Use request start, not the end of a potentially long response. Pi records
	// successful background refreshes separately, without an assistant message.
	for (const entry of sessionManager.getBranch().reverse()) {
		if (entry.type === "compaction") break;
		if (entry.type === "usage" && entry.kind === "cache_warm" && entry.provider === model.provider && entry.model === model.id) {
			return Date.parse(entry.timestamp) + ttl;
		}
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		const msg = entry.message;
		if (msg.provider !== model.provider || msg.model !== model.id) continue;
		const { input, cacheRead, cacheWrite } = msg.usage;
		if (cacheRead || cacheWrite || (openai && input >= 1024)) return msg.timestamp + ttl;
		if (input) break;
	}
	return 0;
}

// Match Pi's session totals, including nested tools and summaries. Cache hits
// describe the most recent prompt, not the cumulative number of tokens read.
export class FooterUsage {
	input = 0;
	output = 0;
	cost = 0;
	processed = 0;
	hitRate?: number;

	add(item: SessionEntry | import("@earendil-works/pi-ai").Message) {
		const source = "type" in item && item.type === "message" ? item.message : item;
		if (!("usage" in source) || !source.usage) return;
		const { usage } = source;
		this.processed += usage.totalTokens ?? 0;
		this.input += usage.input;
		this.output += usage.output;
		this.cost += usage.cost.total;
		if ("role" in source && source.role === "assistant") {
			const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
			this.hitRate = prompt ? Math.round(100 * usage.cacheRead / prompt) : undefined;
		}
	}
}

export function footerStats(ctx: ExtensionContext, model: ExtensionContext["model"], usage: FooterUsage,
	context: number | null | undefined, limit = model?.contextWindow, fallback = "no model") {
	let modelLabel = model?.id ?? fallback;
	if (model && ctx.modelRegistry.getAvailable().some(m => m.id === model.id && m.provider !== model.provider)) {
		const provider = model.provider === `local-${model.id}` ? "local" : model.provider;
		modelLabel += ` (${provider})`;
	}
	const sub = model?.provider === "kimi-coding" || (model && ctx.modelRegistry.isUsingOAuth(model) &&
		ctx.modelRegistry.getProvider(model.provider)?.auth.oauth?.isSubscription);
	return {
		model,
		modelLabel,
		percent: limit && context != null ? 100 * context / limit : undefined,
		window: limit ? `${context == null ? "?" : tokens(context)}/${tokens(limit)}` : context ? tokens(context) : "",
		processed: usage.processed,
		cost: usage.cost,
		input: tokens(usage.input),
		output: tokens(usage.output),
		hitRate: usage.hitRate,
		price: usage.cost || sub ? `$${usage.cost.toFixed(2)}` : "",
		sub,
	};
}

export function sessionStats(ctx: ExtensionContext) {
	const usage = new FooterUsage();
	for (const entry of ctx.sessionManager.getEntries()) usage.add(entry);
	const context = ctx.getContextUsage();
	return {
		...footerStats(ctx, ctx.model, usage, context?.tokens, context?.contextWindow),
		leaf: ctx.sessionManager.getLeafId(),
		name: ctx.sessionManager.getSessionName() ?? "",
		deadline: cacheDeadline(ctx),
	};
}

// Try progressively smaller layouts before clipping either column.
export function row(width: number, ...layouts: [string, string][]) {
	for (const [left, right] of layouts) {
		const gap = width - visibleWidth(left) - visibleWidth(right);
		if (gap >= 2) return left + " ".repeat(gap) + right;
	}
	const [left, right] = layouts[layouts.length - 1];
	const space = width - visibleWidth(right);
	if (space < 3) return truncateToWidth(right, width, "…");
	const clipped = truncateToWidth(left, space - 2, "…");
	return clipped + " ".repeat(space - visibleWidth(clipped)) + right;
}

export function contextMeter(theme: Theme, { percent, window }: ReturnType<typeof footerStats>) {
	const value = percent ?? 0;
	const color = value > 90 ? "error" : value > 70 ? "warning" : percent == null ? "muted" : "accent";
	const filled = Math.max(0, Math.min(10, Math.round(value / 10)));
	const bar = theme.fg(color, "█".repeat(filled)) + theme.fg("dim", "░".repeat(10 - filled));
	const label = theme.fg(color, percent == null ? "?%" : `${Math.round(percent)}%`);
	const compact = window ? `${theme.fg("muted", window)} ${label}` : label;
	return { full: `${bar} ${compact}`, compact, short: label };
}

type Changes = { added: number; removed: number };
export type FooterData = { data: ReadonlyFooterDataProvider; changes?: Changes };

export function footerLayout(cwd: string) {
	const home = homedir();
	const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
	const path = clean(cwd === home || cwd.startsWith(home + sep) ? "~" + cwd.slice(home.length) : cwd);
	const base = basename(path) || path;
	return (width: number, theme: Theme, cached: ReturnType<typeof footerStats>, options: {
		thinking?: string; branch?: string | null; changes?: Changes; name?: string; deadline?: number;
		statuses: ReadonlyMap<string, string>;
	}) => {
		const muted = (s: string) => theme.fg("muted", s);
		const dim = (s: string) => theme.fg("dim", s);
		const join = (...parts: string[]) => parts.filter(Boolean).join(dim(" · "));
		const { input, output, hitRate } = cached;
		const { thinking, branch, statuses, changes, name = "", deadline } = options;
		const totals = theme.fg("success", "↑") + theme.fg("text", input) + " " +
			theme.fg("success", "↓") + theme.fg("text", output);
		const cache = hitRate == null ? "" : theme.fg("text", `${hitRate}%`) + dim(" cached");
		const cacheState = !deadline ? "" : deadline <= Date.now() ? dim("cache ") + theme.fg("error", "idle")
			: dim("warm ") + theme.bold(`~${new Date(deadline).toTimeString().slice(0, 5)}`);
		const price = cached.price ? theme.bold(cached.price) + (cached.sub ? dim(" (sub)") : "") : "";
		const agent = statuses.get("agent-switch");
		const stage = agent ? theme.bold(theme.fg("accent", clean(agent))) : "";
		const git = branch ? theme.fg("success", `   ${clean(branch)}`) : "";
		const diff = (changes?.added ? theme.fg("success", ` +${changes.added}`) : "") +
			(changes?.removed ? theme.fg("error", ` -${changes.removed}`) : "");
		const folder = join(stage, theme.fg("text", base));
		const extras = [...statuses]
			.filter(([key]) => !["agent-switch", "token-rate", "token-latency"].includes(key))
			.map(([, text]) => text.replace(/[\r\n\t]/g, " "));
		const id = theme.bold(theme.fg("accent", clean(cached.modelLabel)));
		const modelText = thinking ? join(id, theme.fg("accent", thinking)) : id;
		const location = join(stage, theme.fg("text", path)) + git + diff;
		const top = row(width,
			[join(location, clean(name), ...extras), modelText],
			[join(folder + git + diff, clean(name), ...extras), modelText],
			[location, modelText],
			[folder + git + diff, modelText],
			[folder + git, modelText],
			[folder + git, id],
			[folder, id],
		);
		const metric = (key: string) => {
			const text = statuses.get(key) ?? "";
			const space = text.indexOf(" ");
			return space < 0 ? (text && muted(text)) : muted(text.slice(0, space)) + dim(text.slice(space));
		};
		const rate = metric("token-rate");
		const timing = join(metric("token-latency"), rate);
		const meter = contextMeter(theme, cached);
		const right = (text: string, bar = meter.full) => text ? `${text}  ${bar}` : bar;
		const details = right(timing);
		const bottom = row(width,
			[join(totals, cache, cacheState, price), details],
			[join(totals, cacheState || cache, price), details],
			[join(totals, price), details],
			[totals, details],
			[totals, right(rate)],
			[totals, right(rate, meter.compact)],
			[totals, meter.compact],
			[totals, meter.short],
		);
		return [top, bottom];
	};
}

export function parentFooterLayout(ctx: ExtensionContext) {
	const layout = footerLayout(ctx.sessionManager.getCwd());
	return (width: number, theme: Theme, cached: ReturnType<typeof sessionStats>, footer?: FooterData) =>
		layout(width, theme, cached, {
			thinking: cached.model?.reasoning ? ctx.thinkingLevel ?? "off" : undefined,
			branch: footer?.data.getGitBranch(), changes: footer?.changes,
			statuses: footer?.data.getExtensionStatuses() ?? new Map(),
			name: cached.name, deadline: cached.deadline,
		});
}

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
