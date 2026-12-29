import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { AgentEvent } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, truncateToWidth, visibleWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { Transcript, userText } from "./transcript.ts";
import { contextMeter, type FooterData, footerLayout, footerStats, FooterUsage, parentFooterLayout, row, sessionStats, tokens } from "../shared/footer.ts";
import { handoffPreview, outcome, taskTitle, toolActivity, type Outcome } from "./inspector.ts";

const label = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\s]+/g, " ").trim();
const field = (s: string, width: number) => truncateToWidth(s, width, "…", true);

export class Session {
	file: string;
	role: string;
	task = "";
	status: Outcome = "Interrupted";
	summary = "";
	thinking = "";
	usage = new FooterUsage();
	context?: number;
	modelId = "";
	provider = "";
	private stats?: ReturnType<typeof footerStats>;
	start = 0;
	end = 0;
	entries: Message[] = [];
	stream?: AssistantMessage;
	activity = "";
	constructor(file: string) {
		this.file = file;
		this.role = basename(file).split("-")[0];
	}

	get modelKey() {
		return this.provider && this.modelId ? `${this.provider}/${this.modelId}` : "";
	}

	add(message: Message, keep: boolean) {
		if (!["user", "assistant", "toolResult"].includes(message.role)) return;
		this.usage.add(message);
		this.stats = undefined;
		this.end = message.timestamp;
		if (message.role === "user") {
			if (!this.task) this.task = taskTitle(undefined, userText(message));
			this.start = message.timestamp;
			this.status = "Interrupted";
			this.summary = "";
		} else if (message.role === "assistant") {
			this.modelId = message.model;
			this.provider = message.provider;
			if (message.usage?.totalTokens) this.context = message.usage.totalTokens;
			this.end += message.durationMs ?? 0;
			this.thinking = message.thinkingLevel ?? this.thinking;
			const text = message.content.find((part) => part.type === "text")?.text ?? "";
			this.status = outcome(message.stopReason, text);
			this.summary = this.status === "Completed" ? handoffPreview(text) : "";
		}
		if (keep) this.entries.push(message);
	}

	footer(ctx: ExtensionContext) {
		if (!this.stats) {
			const model = ctx.modelRegistry.find(this.provider, this.modelId);
			this.stats = footerStats(ctx, model, this.usage, this.context, model?.contextWindow, this.modelId || "no model");
		}
		return this.stats;
	}

	load(keep: boolean, before = Infinity) {
		if (!existsSync(this.file)) return;
		for (const line of readFileSync(this.file, "utf8").split("\n")) {
			if (!line) continue;
			try {
				const entry = JSON.parse(line);
				if (entry.type === "session_info" && entry.name) this.task = taskTitle(entry.name, "");
				if (entry.type === "model_change") {
					this.modelId = entry.modelId;
					this.provider = entry.provider;
				}
				if (entry.type === "thinking_level_change") this.thinking = entry.thinkingLevel;
				if (entry.type !== "message") this.usage.add(entry);
				else if (entry.message.timestamp < before) this.add(entry.message, keep);
			} catch {
				/* last line may still be in flight */
			}
		}
	}

	// Standalone usage and summaries may be persisted without a message_end.
	reconcileUsage() {
		const saved = new Session(this.file);
		saved.load(false);
		if (saved.usage.processed > this.usage.processed) {
			this.usage = saved.usage;
			this.stats = undefined;
		}
	}

	event(event: AgentEvent) {
		if (event.type === "message_start" && event.message.role === "assistant") {
			this.stream = { ...event.message, content: [] };
			this.activity = "Generating…";
		} else if (event.type === "message_update" && this.stream) {
			// Pi JSON mode sends deltas, without the SDK's full partial message.
			const e = event.assistantMessageEvent;
			if (e.type === "text_start") this.stream.content.push({ type: "text", text: "" });
			if (e.type === "thinking_start") this.stream.content.push({ type: "thinking", thinking: "" });
			if (e.type === "toolcall_start") this.activity = "Preparing tool…";
			const last = this.stream.content.at(-1);
			if (e.type === "text_delta" && last?.type === "text") {
				this.activity = "Writing response…";
				last.text += e.delta;
			}
			if (e.type === "thinking_delta" && last?.type === "thinking") {
				this.activity = "Thinking…";
				last.thinking += e.delta;
			}
		} else if (event.type === "message_end") {
			this.stream = undefined;
			this.add(event.message as Message, true);
		} else if (event.type === "tool_execution_start") this.activity = toolActivity(event.toolName, event.args);
		else if (event.type === "tool_execution_end") this.activity = "Processing results…";
		else return false;
		return true;
	}

	elapsed() {
		const seconds = Math.max(0, Math.round(((this.activity ? Date.now() : this.end) - this.start) / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
	}
}

export type Live = { budget?: number; event: (event: AgentEvent) => void; finish: (failure?: Outcome) => void };

function navigation(
	theme: Theme, width: number, hint: string, settings: string,
	parent: ReturnType<typeof sessionStats>, rows: Session[],
) {
	let children = 0, cost = parent.cost;
	for (const s of rows) {
		children += s.usage.processed;
		cost += s.usage.cost;
	}
	const muted = (text: string) => theme.fg("muted", text);
	const processed = parent.processed + children;
	const total = theme.fg("accent", `${tokens(processed)} total`);
	const price = muted(` · est. $${cost.toFixed(2)}`);
	const rate = processed ? muted(` · $${(cost * 1_000_000 / processed).toFixed(2)}/1M`) : "";
	const breakdown = muted(`${tokens(parent.processed)} parent + ${tokens(children)} children · `);
	const short = rows.length ? " ↑↓  Enter Open  Esc Back" : " Esc Back";
	for (const [left, center, right] of [
		[hint, breakdown + total + price + rate, settings],
		[short, breakdown + total + price + rate, settings],
		[hint, total + price + rate, settings],
		[short, total + price + rate, settings],
		[short, total + price + rate, ""],
		[short, total + price, settings],
		[short, total + price, ""],
		[rows.length ? " ↑↓ Enter Esc" : short, total + price, ""],
		[short, total, ""],
	]) {
		const start = visibleWidth(left);
		const end = width - visibleWidth(right) - visibleWidth(center);
		if (end - start < 4) continue;
		const col = Math.floor((start + end) / 2);
		return muted(left) + " ".repeat(col - start) + center + " ".repeat(end - col) + muted(right);
	}
	return muted(short);
}

function inspector(
	ctx: ExtensionContext,
	theme: Theme,
	rows: Session[],
	parent: ReturnType<typeof sessionStats>,
	index: number,
	settings: string,
	width: number,
	total: number,
	preview?: Transcript,
) {
	const active = rows.filter((s) => s.activity).length;
	const completed = rows.filter((s) => !s.activity && s.status === "Completed").length;
	const other = rows.length - active - completed;
	const muted = (text: string) => theme.fg("muted", text);
	const accent = (text: string) => theme.fg("accent", theme.bold(text));
	const history = `${completed} completed${other ? ` · ${other} unresolved` : ""}`;
	const lines: string[] = [];
	const listWidth = preview ? Math.min(78, Math.max(50, Math.floor(width * 0.4))) : width;
	const compact = total < 12;
	const roomy = total >= 18;
	const rowHeight = compact ? 1 : roomy ? 3 : 2;
	const groups = total >= 8 ? Number(active > 0) + Number(rows.length > active) : 0;
	const footerHeight = total >= 8 ? 2 : Math.min(1, total - 1);
	const bodyHeight = total - footerHeight - Number(footerHeight === 2);
	const space = bodyHeight - groups - Number(roomy && groups === 2);
	const capacity = Math.max(1, Math.floor(space / rowHeight));
	const from = Math.max(0, Math.min(index - Math.floor(capacity / 2), rows.length - capacity));
	const visible = rows.slice(from, from + capacity);
	if (!rows.length) lines.push(muted("  No subagents in this conversation."));
	for (const [offset, s] of visible.entries()) {
		const selected = offset + from === index;
		const live = !!s.activity;
		if (groups && (!offset || offset + from === active)) {
			if (offset && roomy) lines.push("");
			lines.push(muted(live ? `  ACTIVE · ${active}` : `  HISTORY · ${history}`));
		}
		const color = live ? "accent" : s.status === "Completed" ? "success" : s.status === "Failed" ? "error" : "warning";
		const icon = live ? "●" : s.status === "Completed" ? "✓" : s.status === "Failed" ? "✗" : "◐";
		const role = s.role[0].toUpperCase() + s.role.slice(1);
		const prefix = (selected ? accent(" › ") : "   ") + theme.fg(color, icon) + " ";
		const name = listWidth < 45 ? "" : theme.bold(field(role, 10));
		const title = prefix + name + s.task;
		const paint = (line: string) => selected ? theme.bg("selectedBg", field(line, listWidth)) : line;
		const state = s.activity || (s.status === "Completed" ? s.summary : s.status);
		const detail = truncateToWidth(state, Math.floor(listWidth * 0.42), "…");
		const right = !roomy && (live || s.status !== "Completed") ? theme.fg(color, detail) : muted(s.elapsed());
		lines.push(paint(row(listWidth, [title, `${right} `])));
		if (!compact) {
			const stats = s.footer(ctx);
			const model = [stats.modelLabel, s.thinking, `${tokens(stats.processed)} processed`].filter(Boolean).join(" · ");
			const context = s.context && !preview ? ` · ${stats.window}` : "";
			const indent = name && listWidth >= 60 ? " ".repeat(15) : "     ";
			lines.push(paint(row(listWidth,
				[muted(indent + model + context), ""],
				[muted(indent + model), ""],
				[muted(`     ${model}`), ""],
			)));
			if (roomy) {
				const summary = theme.fg(!live && s.status === "Completed" ? "text" : color, state);
				lines.push(paint(field(indent + summary, listWidth - 1)));
			}
		}
	}
	// Fill every row so the parent conversation cannot show through the overlay.
	while (lines.length < bodyHeight) lines.push("");
	if (preview) {
		const selected = rows[index];
		const stats = selected.footer(ctx);
		const paneWidth = width - listWidth - 3;
		const divider = theme.fg("borderMuted", "│");
		const header = row(paneWidth, [accent(selected.role) + `  ${selected.task}`, muted(contextMeter(theme, stats).compact)]);
		const content = preview.render(paneWidth, lines.length - 1, selected.entries, selected.stream);
		for (let i = 0; i < lines.length; i++) {
			const text = i === 0 ? header : content[i - 1] ?? "";
			lines[i] = field(lines[i], listWidth) + divider + " " + field(text, paneWidth);
		}
	}
	const open = preview ? "Fullscreen" : "Open";
	const hint = rows.length ? ` ↑↓ Select  Enter ${open}  Tab/⇧Tab Cycle  Esc/← Parent` : " Esc/← Parent";
	const more = rows.length > capacity ? `${index + 1}/${rows.length} · ` : "";
	if (footerHeight === 2) {
		const rule = (joint: string) => theme.fg("borderMuted",
			"─".repeat(listWidth) + (preview ? joint + "─".repeat(width - listWidth - 1) : ""),
		);
		lines.unshift(rule("┬"));
		lines.push(rule("┴"));
	}
	if (footerHeight) lines.push(navigation(theme, width, hint, `${more}${settings} `, parent, rows));
	return {
		lines: lines.slice(0, total).map((line) => field(line, width)),
		capacity,
		previewColumn: preview ? listWidth + 2 : undefined,
	};
}

export class Viewer {
	footerData?: FooterData;
	private active = new Map<string, Session>();
	private failures = new Map<string, Session>();
	private redraw?: (delta?: Session) => void;
	close?: () => void;

	start(
		session: Session,
		task: string,
		thinking: string,
		model: NonNullable<ExtensionContext["model"]>,
		budget?: number,
	): Live {
		const { file } = session;
		if (this.active.has(file)) throw new Error("This child is already running. Wait for its handoff before resuming.");
		if (session.modelKey !== `${model.provider}/${model.id}`) session.context = undefined;
		session.modelId = model.id;
		session.provider = model.provider;
		session.task = label(task);
		session.thinking = thinking;
		session.start = Date.now();
		session.activity = "Starting…";
		session.summary = "";
		this.failures.delete(file);
		this.active.set(file, session);
		this.redraw?.();
		return {
			budget,
			event: (event) => {
				const previous = session.activity;
				if (session.event(event))
					this.redraw?.(event.type === "message_update" && previous === session.activity ? session : undefined);
			},
			finish: (failure) => {
				session.end = Date.now();
				session.activity = "";
				session.stream = undefined;
				if (this.redraw || failure) session.reconcileUsage();
				if (failure) {
					session.status = failure;
					session.summary = "";
					// Keep the outcome even if Pi exited before flushing an abort message.
					// The transcript stays on disk when the inspector is closed.
					this.failures.set(file, Object.assign(new Session(file), session, { entries: [] }));
				}
				this.active.delete(file);
				this.redraw?.();
			},
		};
	}

	async open(ctx: ExtensionContext, dir: string, settings: string) {
		if (this.redraw || ctx.mode !== "tui") return;
		const sessions = new Map<string, Session>();
		for (const name of existsSync(dir) ? readdirSync(dir) : []) {
			if (!name.endsWith(".jsonl")) continue;
			const file = join(dir, name);
			if (this.active.has(file)) continue;
			const session = new Session(file);
			session.load(false);
			sessions.set(file, session);
		}
		for (const [file, session] of this.failures) {
			if (dirname(file) === dir) sessions.set(file, session);
		}
		await ctx.ui.custom<void>(
			(tui, theme, keys, done) => {
				const footer = footerLayout(basename(ctx.cwd) || ctx.cwd);
				const parentFooter = parentFooterLayout(ctx);
				let rows = [...sessions.values()].sort((a, b) => b.end - a.end);
				let index = 0,
					height = 1;
				let fullscreen = false;
				let previewColumn: number | undefined;
				const moveSelection = (step: number) => {
					const next = Math.max(0, Math.min(rows.length - 1, index + step));
					const changed = next !== index;
					index = next;
					return changed;
				};
				let transcript: Transcript | undefined;
				let inspected: Session | undefined;
				const inspect = (s: Session) => {
					if (inspected === s && transcript) return transcript;
					inspected = s;
					const history = new Session(s.file);
					// Live messages are already in memory, including those flushed to disk.
					history.load(true, s.entries.length || s.activity ? s.start : Infinity);
					transcript = new Transcript(tui, ctx.cwd, ctx.ui.getToolsExpanded(), history.entries);
					return transcript;
				};
				let parent: ReturnType<typeof sessionStats> | undefined;
				let lastSecond = 0;
				const refresh = (delta?: Session) => {
					if (delta) {
						// Pi coalesces transcript frames. The list needs only elapsed time while text streams.
						const second = Math.floor(Date.now() / 1000);
						if ((transcript && rows[index] === delta) || second !== lastSecond) tui.requestRender();
						lastSecond = second;
						return;
					}
					const previous = rows[index];
					for (const [file, s] of this.active) {
						if (dirname(file) === dir) sessions.set(file, s);
					}
					rows = [...sessions.values()].sort(
						(a, b) => Number(!!b.activity) - Number(!!a.activity) || (b.activity ? b.start - a.start : b.end - a.end),
					);
					if (previous) index = rows.findIndex((s) => s.file === previous.file);
					tui.requestRender();
				};
				this.close = () => done();
				this.redraw = refresh;
				refresh();
				index = 0;

				return {
					dispose: () => {
						this.redraw = this.close = undefined;
					},
					invalidate: () => transcript?.scroll.invalidate(),
					handleMouse: ({ type, x, wheelDelta }: TuiMouseEvent) => {
						if (type !== "wheel" || !wheelDelta) return;
						// The overlay flattens its transcript to lines, so Pi cannot hit-test the ScrollView.
						if (transcript && (fullscreen || (previewColumn !== undefined && x >= previewColumn))) {
							transcript.scroll.scrollBy(wheelDelta);
							return { handled: true, render: false }; // ScrollView requests a render when it moves.
						}
						return { handled: true, render: moveSelection(Math.sign(wheelDelta)) };
					},
					handleInput: (data) => {
						if (matchesKey(data, Key.left)) return done();
						if (matchesKey(data, Key.escape) || matchesKey(data, "alt+i")) {
							if (!fullscreen) return done();
							fullscreen = false;
						} else if (rows.length && (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab")))) {
							index = (index + (matchesKey(data, Key.tab) ? 1 : -1) + rows.length) % rows.length;
						} else if (!fullscreen && rows[index] && matchesKey(data, Key.enter)) fullscreen = true;
						else if (transcript && keys.matches(data, "app.tools.expand")) transcript.toggleTools();
						else if (transcript && keys.matches(data, "app.thinking.toggle")) transcript.toggleThinking();
						else if (transcript && matchesKey(data, Key.end)) transcript.scroll.scrollToEnd();
						else if (transcript && matchesKey(data, Key.home)) transcript.scroll.scrollToStart();
						else {
							let step = 0;
							if (matchesKey(data, Key.up) || data === "k") step = -1;
							if (matchesKey(data, Key.down) || data === "j") step = 1;
							if (matchesKey(data, Key.pageUp)) step = -height;
							if (matchesKey(data, Key.pageDown)) step = height;
							if (fullscreen && transcript) transcript.scroll.scrollBy(step);
							else moveSelection(step);
						}
						tui.requestRender();
					},
					render: (width) => {
						const total = tui.terminal.rows;
						const s = rows[index];
						if (!fullscreen || !s) {
							if (!parent || parent.leaf !== ctx.sessionManager.getLeafId() || parent.model !== ctx.model) {
								parent = sessionStats(ctx);
							}
							const preview = s && width >= 120 && total >= 14 ? inspect(s) : undefined;
							if (!preview) {
								transcript = undefined;
								inspected = undefined;
							}
							const bottom = total < 5 ? [] : parentFooter(width, theme, parent, this.footerData);
							const list = inspector(ctx, theme, rows, parent, index, settings, width, total - bottom.length, preview);
							height = list.capacity;
							previewColumn = list.previewColumn;
							return [...list.lines, ...bottom.map(line => field(line, width))];
						}
						const lines: string[] = [];
						const muted = (text: string) => theme.fg("dim", text);
						const rule = theme.fg("borderMuted", "─".repeat(width));
						const pad = total >= 16 ? 1 : 0;
						const bottom: string[] = [];
						const role = theme.fg("accent", theme.bold(`${s.role} ${index + 1}/${rows.length}`));
						const color = s.activity ? "accent" : s.status === "Completed" ? "success" : "warning";
						const state =
							theme.fg(color, `● ${truncateToWidth(s.activity || s.status, Math.max(8, width / 3))}`) +
							`  ${s.elapsed()} `;
						const nav = width >= 84 ? " ← Parent   Esc List   Tab/⇧Tab Cycle  /  " : " ← Parent  Esc List  /  ";
						lines.push(row(width, [muted(nav) + role + "  " + muted(s.task), state]));
						const stats = s.footer(ctx);
						bottom.push(
							...footer(width, theme, stats, {
								thinking: stats.model?.reasoning === false ? undefined : s.thinking,
								branch: this.footerData?.data.getGitBranch(),
								changes: this.footerData?.changes,
								statuses: new Map([["agent-switch", s.role]]),
							}),
						);
						if (total >= 7) {
							lines.push(rule);
							bottom.unshift(rule);
						}
						if (pad) {
							lines.push("");
							bottom.unshift("");
						}
						height = Math.max(1, total - lines.length - bottom.length);
						lines.push(...inspect(s).render(width, height, s.entries, s.stream));
						while (lines.length + bottom.length < total) lines.push("");
						return [...lines, ...bottom].slice(0, total).map((line) => field(line, width));
					},
				};
			},
			{ overlay: true, overlayOptions: { width: "100%", maxHeight: "100%" } },
		);
	}
}
