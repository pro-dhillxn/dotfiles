import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { AgentEvent } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, truncateToWidth } from "@earendil-works/pi-tui";
import { Transcript, userText } from "./transcript.ts";
import { footerLayout, footerStats, FooterUsage, row, tokens } from "../footer.ts";

const label = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\s]+/g, " ").trim();
const field = (s: string, width: number) => truncateToWidth(s, width, "…", true);

class Session {
	file: string;
	role: string;
	task = "";
	status = "interrupted";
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

	add(message: Message, keep: boolean) {
		if (!["user", "assistant", "toolResult"].includes(message.role)) return;
		this.end = message.timestamp;
		if (message.role === "user") {
			this.task = label(userText(message).replace(/^Task: /, ""));
			this.start = message.timestamp;
			this.status = "interrupted";
		} else if (message.role === "assistant") {
			this.modelId = message.model;
			this.provider = message.provider;
			if (message.usage?.totalTokens) {
				this.usage.add(message.usage);
				this.context = message.usage.totalTokens;
			}
			this.stats = undefined;
			this.end += message.durationMs ?? 0;
			this.thinking = message.thinkingLevel ?? this.thinking;
			this.status =
				message.stopReason === "stop" ? "done" : message.stopReason === "toolUse" ? "interrupted" : message.stopReason;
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
				if (entry.type === "model_change") {
					this.modelId = entry.modelId;
					this.provider = entry.provider;
				}
				if (entry.type === "thinking_level_change") this.thinking = entry.thinkingLevel;
				if (entry.type === "message" && entry.message.timestamp < before) this.add(entry.message, keep);
			} catch {
				/* last line may still be in flight */
			}
		}
	}

	event(event: AgentEvent) {
		if (event.type === "message_start" && event.message.role === "assistant") {
			this.stream = { ...event.message, content: [] };
			this.activity = "generating";
		} else if (event.type === "message_update" && this.stream) {
			// Pi JSON mode sends deltas, without the SDK's full partial message.
			const e = event.assistantMessageEvent;
			if (e.type === "text_start") this.stream.content.push({ type: "text", text: "" });
			if (e.type === "thinking_start") this.stream.content.push({ type: "thinking", thinking: "" });
			if (e.type === "toolcall_start") this.activity = "calling tool";
			const last = this.stream.content.at(-1);
			if (e.type === "text_delta" && last?.type === "text") {
				this.activity = "writing";
				last.text += e.delta;
			}
			if (e.type === "thinking_delta" && last?.type === "thinking") {
				this.activity = "thinking";
				last.thinking += e.delta;
			}
		} else if (event.type === "message_end") {
			this.stream = undefined;
			this.add(event.message as Message, true);
		} else if (event.type === "tool_execution_start") this.activity = event.toolName;
		else return false;
		return true;
	}

	elapsed() {
		const seconds = Math.max(0, Math.round(((this.activity ? Date.now() : this.end) - this.start) / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
	}
}

export type Live = { budget?: number; event: (event: AgentEvent) => void; finish: () => void };

export class Viewer {
	branch?: string;
	private active = new Map<string, Session>();
	private redraw?: () => void;
	close?: () => void;

	start(file: string, task: string, thinking: string, model: NonNullable<ExtensionContext["model"]>, budget?: number): Live {
		if (this.active.has(file)) throw new Error("This child is already running. Wait for its handoff before resuming.");
		const session = new Session(file);
		session.load(false);
		session.modelId = model.id;
		session.provider = model.provider;
		session.task = label(task);
		session.thinking = thinking;
		session.start = Date.now();
		session.activity = "starting";
		this.active.set(file, session);
		this.redraw?.();
		return {
			budget,
			event: (event) => {
				if (session.event(event)) this.redraw?.();
			},
			finish: () => {
				session.end = Date.now();
				session.activity = "";
				session.stream = undefined;
				this.active.delete(file);
				this.redraw?.();
			},
		};
	}

	async open(ctx: ExtensionContext, dir: string, settings: string, jump = false, manual = false) {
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
		await ctx.ui.custom<void>(
			(tui, theme, keys, done) => {
				const footer = footerLayout(basename(ctx.cwd) || ctx.cwd);
				let rows = [...sessions.values()].sort((a, b) => b.end - a.end);
				let index = 0,
					height = 1;
				let transcript: Transcript | undefined;
				const inspect = (s: Session) => {
					index = rows.indexOf(s);
					const history = new Session(s.file);
					// Live messages are already in memory, including those flushed to disk.
					history.load(true, s.entries.length || s.activity ? s.start : Infinity);
					transcript = new Transcript(tui, ctx.cwd, ctx.ui.getToolsExpanded(), history.entries);
				};
				const refresh = () => {
					for (const [file, s] of this.active) {
						if (dirname(file) !== dir || sessions.get(file) === s) continue;
						const previous = rows[index];
						sessions.set(file, s);
						rows = [s, ...rows.filter((row) => row.file !== file)];
						if (transcript && previous?.file === file) inspect(s);
						else if (transcript && previous) index = rows.indexOf(previous);
					}
					tui.requestRender();
				};
				this.close = () => done();
				this.redraw = refresh;
				refresh();
				if (jump && rows[0]?.activity) inspect(rows[0]);

				return {
					dispose: () => {
						this.redraw = this.close = undefined;
					},
					invalidate: () => transcript?.scroll.invalidate(),
					handleInput: (data) => {
						if (matchesKey(data, "alt+s") || matchesKey(data, Key.left)) return done();
						if (matchesKey(data, Key.escape)) {
							if (!transcript) return done();
							transcript = undefined;
						} else if (rows.length && (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab")))) {
							inspect(rows[(index + (matchesKey(data, Key.tab) ? 1 : -1) + rows.length) % rows.length]);
						} else if (!transcript && rows[index] && matchesKey(data, Key.enter)) inspect(rows[index]);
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
							if (transcript) transcript.scroll.scrollBy(step);
							else index = Math.max(0, Math.min(rows.length - 1, index + step));
						}
						tui.requestRender();
					},
					render: (width) => {
						const total = tui.terminal.rows;
						const lines: string[] = [];
						const s = rows[index];
						const muted = (text: string) => theme.fg("dim", text);
						const rule = theme.fg("borderMuted", "─".repeat(width));
						const pad = total >= 16 ? 1 : 0;
						const bottom: string[] = [];
						if (transcript && s) {
							const role = theme.fg("accent", theme.bold(`${s.role} ${index + 1}/${rows.length}`));
							const color = s.activity ? "accent" : s.status === "done" ? "success" : "warning";
							const state = theme.fg(color, `● ${s.activity || s.status}`) + `  ${s.elapsed()} `;
							lines.push(row(width, [muted(" ← Parent  /  ") + role + "  " + muted(s.task), state]));
							const stats = s.footer(ctx);
							bottom.push(...footer(width, theme, stats, {
								thinking: stats.model?.reasoning === false ? undefined : s.thinking,
								branch: this.branch, manual, statuses: new Map([["agent-switch", s.role]]),
							}));
						} else {
							lines.push(" " + theme.fg("accent", theme.bold(`Subagents · ${rows.length}`)) + muted(`   ${settings}`));
							bottom.push(muted(" ↑↓ Select   Enter Open   Tab/Shift+Tab Cycle   ← Parent"));
						}
						if (total >= 7) {
							lines.push(rule);
							bottom.unshift(rule);
						}
						if (pad) {
							lines.push("");
							bottom.unshift("");
						}
						height = Math.max(1, total - lines.length - bottom.length);
						if (transcript && s) {
							lines.push(...transcript.render(width, height, s.entries, s.stream));
						} else {
							if (!rows.length) lines.push(" No child sessions in this conversation.");
							const from = Math.max(0, index - height + 1);
							rows.slice(from, from + height).forEach((row, i) => {
								const info =
									field(row.role, 10) +
									field(row.activity || row.status, 13) +
									field(row.elapsed(), 7) +
									field(`${row.context ? tokens(row.context) : "?"} ctx`, 12);
								const selected = from + i === index;
								lines.push((selected ? theme.fg("accent", `› ${info}`) : muted(`  ${info}`)) + row.task);
							});
						}
						while (lines.length + bottom.length < total) lines.push("");
						return [...lines, ...bottom].slice(0, total).map(line => field(line, width));
					},
				};
			},
			{ overlay: true, overlayOptions: { width: "100%", maxHeight: "100%" } },
		);
	}
}
