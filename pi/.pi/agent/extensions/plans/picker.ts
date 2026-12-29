import { basename } from "node:path";
import { getSelectListTheme, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Input, Key, matchesKey, SelectList, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { allPlans, projectPlans, statuses, type PlanRow, type PlanStatus } from "./documents.ts";
import { planSessions, sessionKey } from "./sessions.ts";
import type { Feature } from "./workflow.ts";

const badges = {
	Started: ["󰔟", "warning"], Verify: ["󰄬", "accent"], Approved: ["", "mdLink"],
	Draft: ["󰏫", "muted"], Unavailable: ["", "error"], Done: ["", "success"],
} as const;

type Position = { query: string; index: number; renamed?: string; filter?: PlanStatus; expanded: boolean };
type Choice = { kind: "select" | "lookup"; row: PlanRow } | { kind: "create" } | { kind: "clear" }
	| { kind: "trash" | "rename"; row: PlanRow; position: Position } | { kind: "resume"; path: string };
type Item = { label: string; value: string; choice: Choice | { kind: "toggle" } };
const pageSize = 8;
const projectName = (path: string) => basename(path).replace(/-[a-f0-9]{12}$/, "");

function age(edited: number) {
	const minutes = Math.floor((Date.now() - edited) / 60000);
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
	if (minutes < 10080) return `${Math.floor(minutes / 1440)}d`;
	return `${Math.floor(minutes / 10080)}w`;
}

function fit(text: string, width: number) {
	const clipped = truncateToWidth(text, Math.max(0, width), "…");
	return clipped + " ".repeat(Math.max(0, width - visibleWidth(clipped)));
}

export function promptRename(ctx: ExtensionContext, name: string) {
	return ctx.ui.custom<string | undefined>((_, theme, _kb, done) => {
		const input = new Input({ prompt: theme.fg("accent", "Rename: ") });
		input.setValue(name);
		input.onSubmit = value => done(value.trim());
		input.onEscape = () => done(undefined);
		return input;
	}, { blocked: { kind: "question", message: `Rename ${name}` } });
}

export async function choosePlan(ctx: ExtensionContext, project: string, current: Feature | null, resume?: Position) {
	const active = (row: PlanRow) => row.project === project && row.name === current?.name;
	// Stable sort keeps the document edit order within each status.
	const rank = (row: PlanRow) => active(row) ? -1 : statuses.indexOf(row.status);
	const byStatus = (a: PlanRow, b: PlanRow) => rank(a) - rank(b);
	const local = projectPlans(project, current?.phase === "Approved" ? current : undefined).sort(byStatus);
	let filter = resume?.filter;
	let expanded = resume?.expanded ?? false;
	let global: PlanRow[] | undefined;
	const duplicates = new Set<string>();
	let all = false;

	function rowsForScope() {
		if (!all) return local;
		if (!global) {
			global = allPlans(project, local).sort(byStatus);
			const seen = new Set<string>();
			for (const path of new Set([project, ...global.map(row => row.project)])) {
				const name = projectName(path);
				if (seen.has(name)) duplicates.add(name);
				seen.add(name);
			}
		}
		return global;
	}

	function projectLabel(path: string, width = Infinity) {
		const name = projectName(path);
		if (!duplicates.has(name)) return name;
		const key = basename(path);
		if (visibleWidth(key) <= width) return key;
		// Preserve a distinguishing part of the hash even in a narrow column.
		const hash = key.slice(-12, -8);
		return width <= 5 ? hash : truncateToWidth(name, width - 5, "…") + "·" + hash;
	}

	function items(query: string) {
		const rows = rowsForScope();
		const plans: Item[] = [], actions: Item[] = [];
		const counts = new Map<PlanStatus, number>();
		const groupDone = ctx.mode === "tui" && !query && !filter;
		const completed: Item[] = [];
		let ownerWidth = 0;
		for (const row of rows) {
			counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
			if (filter && row.status !== filter) continue;
			const here = row.project === project;
			const owner = all ? projectLabel(row.project) : "";
			if (!row.name.toLowerCase().includes(query) && !owner.toLowerCase().includes(query)) continue;
			if (all) ownerWidth = Math.max(ownerWidth, visibleWidth(owner));
			const value = all ? `${row.name} · ${owner}` : row.name;
			const label = [row.name, active(row) ? "Active" : "", row.status, row.total ? `${row.checked}/${row.total}` : ""].filter(Boolean).join(" · ");
			const group = groupDone && row.status === "Done" && !active(row) ? completed : plans;
			group.push({ label, value, choice: { kind: here ? "select" : "lookup", row } });
		}
		if (completed.length) {
			const label = `${expanded ? "" : ""} Completed (${completed.length})`;
			plans.push({ label, value: "", choice: { kind: "toggle" } });
			if (expanded) plans.push(...completed);
		}
		if (!all && !query && !filter) {
			actions.push({ label: "+ New feature", value: "+", choice: { kind: "create" } });
			if (current) actions.push({ label: "− Clear active plan", value: "−", choice: { kind: "clear" } });
		}
		return { plans, actions, total: rows.length, query, ownerWidth, counts };
	}

	if (ctx.mode !== "tui") {
		const { plans, actions } = items("");
		const options = [...plans, ...actions];
		const selected = await ctx.ui.select(local.length ? "Project plans" : "No plans exist for this project", options.map(i => i.label));
		const choice = options.find(i => i.label === selected)?.choice;
		return choice?.kind === "toggle" ? undefined : choice;
	}

	return ctx.ui.custom<Choice | undefined>((tui, theme, kb, done) => {
		const dim = (text: string) => theme.fg("muted", text);
		const accent = (text: string) => theme.fg("accent", theme.bold(text));
		const border = (text: string) => theme.fg("borderMuted", text);
		const input = new Input({ prompt: "  ", placeholder: "Search plans…", placeholderStyle: dim });
		// Keep Pi's navigation order, but pin the action strip below the scrolling rows.
		function makeList() {
			const data = items(input.getValue().toLowerCase());
			const list = new SelectList([...data.plans, ...data.actions], pageSize, getSelectListTheme());
			return { ...data, list };
		}
		// Keep the search unless it would hide the renamed row.
		if (resume && (!resume.renamed || resume.renamed.toLowerCase().includes(resume.query.toLowerCase()))) {
			input.setValue(resume.query);
		}
		let view = makeList();
		if (resume && view.plans.length) {
			const renamed = view.plans.findIndex(item => item.value === resume.renamed);
			view.list.setSelectedIndex(renamed >= 0 ? renamed : Math.min(resume.index, view.plans.length - 1));
		}
		const selected = () => view.list.getSelectedItem() as Item | null;

		function highlight(text: string) {
			const { query } = view;
			const start = text.toLowerCase().indexOf(query);
			if (!query || start < 0) return text;
			return text.slice(0, start) + theme.fg("warning", theme.bold(text.slice(start, start + query.length))) + text.slice(start + query.length);
		}

		function planLine(row: PlanRow, focused: boolean, width: number) {
			const [icon, color] = badges[row.status];
			const marker = active(row) ? theme.fg("success", "● ") : current ? "  " : "";
			const ownerWidth = Math.min(view.ownerWidth, Math.floor(width / 3), Math.max(5, width - 42));
			const owner = all ? dim("  " + fit(highlight(projectLabel(row.project, ownerWidth)), ownerWidth)) : "";
			const room = width - visibleWidth(owner);
			const time = room >= 38 ? dim(age(row.edited).padStart(6)) : "";
			const badge = theme.fg(color, room >= 30 ? fit(icon + " " + row.status, 14) : icon);
			let progress = "";
			if (room >= 44) {
				const count = row.total ? `${row.checked}/${row.total}` : "─";
				progress = dim(count.padStart(7));
				if (room >= 68) {
					const filled = row.total ? Math.round(12 * row.checked / row.total) : 0;
					const bar = theme.fg(color, "━".repeat(filled)) + border("─".repeat(12 - filled));
					progress = (row.total ? bar : " ".repeat(12)) + progress;
				}
			}
			const suffix = owner + "  " + badge + progress + time;
			const title = fit(highlight(row.name), width - 2 - visibleWidth(marker + suffix));
			const line = (focused ? accent("❯ ") : "  ") + marker + (focused ? theme.bold(title) : title) + suffix;
			return focused ? theme.bg("selectedBg", line) : line;
		}

		function summary(width: number) {
			const present = statuses.filter(s => view.counts.has(s));
			function labels(compact: boolean) {
				return present.map(s => {
					const [icon, color] = badges[s];
					const label = icon + (compact ? "" : " " + s) + " " + view.counts.get(s);
					return filter === s ? theme.bg("selectedBg", theme.bold(theme.fg(color, label))) : theme.fg(color, label);
				}).join("   ");
			}
			const full = labels(false);
			if (visibleWidth(full) <= width && (!filter || view.counts.has(filter))) return full;
			if (filter) return accent(filter) + dim(" " + (view.counts.get(filter) ?? 0));
			return labels(true);
		}

		const scan = new AbortController();
		let sessions: ReturnType<typeof planSessions> | undefined;
		type Detail = { row: PlanRow; list?: SelectList; message: string };
		let detail: Detail | undefined;

		async function showSessions(row: PlanRow) {
			const page: Detail = { row, message: "Loading sessions…" };
			detail = page;
			tui.requestRender();
			try {
				const index = await (sessions ??= planSessions(ctx, scan.signal));
				if (scan.signal.aborted || detail !== page) return;
				const rows = index.get(sessionKey(row)) ?? [];
				page.message = "No saved sessions for this feature";
				if (rows.length) page.list = new SelectList(rows.map(s => ({
					value: s.path,
					label: `${s.current ? "●" : " "} ${age(s.edited).padStart(4)}  ${s.historical ? "Historical · " : ""}${s.title}`,
				})), pageSize, getSelectListTheme());
			} catch {
				if (scan.signal.aborted || detail !== page) return;
				sessions = undefined;
				page.message = "Cannot read session directory";
			}
			tui.requestRender();
		}

		const hint = (key: string, label: string) => theme.fg("accent", key) + dim(` ${label}`);
		function render(width: number) {
			const inner = Math.max(1, Math.min(width, 96) - 4);
			function frame(title: string, lines: string[], hints: string[]) {
				while (hints.length > 1 && visibleWidth(hints.join("  ")) > inner) hints.pop();
				return [border("╭─") + accent(title) + border("─".repeat(Math.max(0, inner + 1 - title.length)) + "╮"),
					...lines.map(line => border("│ ") + fit(line, inner) + border(" │")),
					border("╰" + "─".repeat(inner + 2) + "╯"), "  " + hints.join("  ")].map(line => truncateToWidth(line, width));
			}
			if (detail) {
				const { row, list, message } = detail;
				const hints = [hint("←/Esc", "Back")];
				if (list) hints.push(hint("↵", list.getSelectedItem()?.value === ctx.sessionManager.getSessionFile() ? "Current" : "Resume"), hint("↑↓", "Navigate"));
				return frame(" Sessions ", [accent(row.name) + dim(` · ${projectLabel(row.project)}`), border("─".repeat(inner)),
					...(list?.render(inner) ?? [dim(message)])], hints);
			}
			const { plans, actions, query, total } = view;
			const item = selected();
			const title = inner >= 15 ? " Feature plans " : " Plans ";
			const rule = border("─".repeat(inner));
			const count = dim(query || filter ? `${plans.length}/${total}` : `${total}`);
			const tabWidth = inner - visibleWidth(count) - 1;
			const here = tabWidth >= 26 ? truncateToWidth(projectName(project), tabWidth - 17, "…") : "Here";
			const tabs = (all ? dim : accent)(here) + dim("  /  ") + (all ? accent : dim)(tabWidth >= 26 ? "All projects" : "All");
			const lines = [fit(tabs, tabWidth) + " " + count];
			if (total || filter) lines.push(summary(inner));
			lines.push(...input.render(inner), rule);
			const index = item && (item.choice.kind === "toggle" || "row" in item.choice) ? plans.indexOf(item) : plans.length;
			const start = Math.max(0, Math.min(index - pageSize / 2, plans.length - pageSize));
			for (const plan of plans.slice(start, start + pageSize)) {
				if ("row" in plan.choice) lines.push(planLine(plan.choice.row, plan === item, inner));
				else lines.push(plan === item ? theme.bg("selectedBg", accent(fit("❯ " + plan.label, inner))) : dim("  " + plan.label));
			}
			if (!plans.length) lines.push(dim(query || filter ? "  No matching plans" : "  No plans yet"));
			if (actions.length) {
				const buttons = actions.map(a => a === item ? theme.bg("selectedBg", accent(`❯ ${a.label} `)) : dim(`  ${a.label} `));
				const strip = buttons.join("  ");
				lines.push(rule, ...(visibleWidth(strip) > inner ? buttons : [strip]));
			}
			const kind = item?.choice.kind;
			const verb = kind === "toggle" ? (expanded ? "Collapse" : "Expand") : kind === "lookup" ? "Show path" : kind === "create" ? "Create" : kind === "clear" ? "Clear active plan" : "Select";
			const hints = [hint("Tab", "Scope")];
			if (kind) hints.push(hint("↵", verb));
			if (kind === "select" || kind === "lookup") hints.push(hint("→", "Sessions"));
			if (total || filter) hints.push(hint("Ctrl+F", "Filter"));
			if (!all && kind === "select") hints.push(hint("Ctrl+R", "Rename"), hint("Ctrl+X", "Trash"));
			if (plans.length + actions.length > 1) hints.push(hint("↑↓", "Navigate"));
			hints.push(hint("Esc", "Close"));
			return frame(title, lines, hints);
		}

		return {
			capturesViewportInput: true,
			get focused() { return input.focused; },
			set focused(value) { input.focused = value; },
			invalidate() { input.invalidate(); view.list.invalidate(); detail?.list?.invalidate(); },
			dispose() { scan.abort(); },
			render,
			handleInput(data) {
				if (detail) {
					if (matchesKey(data, Key.left) || kb.matches(data, "tui.select.cancel")) detail = undefined;
					else if (kb.matches(data, "tui.select.confirm")) {
						const path = detail.list?.getSelectedItem()?.value;
						if (path) return done(path === ctx.sessionManager.getSessionFile() ? undefined : { kind: "resume", path });
					} else detail.list?.handleInput(data);
					tui.requestRender();
					return;
				}
				const item = selected();
				const choice = item?.choice;
				// Pi Input has no public cursor getter. Leave → to the editor inside a query.
				if (matchesKey(data, Key.right) && input["cursor"] === input.getValue().length &&
					(choice?.kind === "select" || choice?.kind === "lookup")) return void showSessions(choice.row);
				if (kb.matches(data, "tui.select.cancel")) return done(undefined);
				if (kb.matches(data, "tui.select.confirm")) {
					if (choice?.kind === "toggle") {
						const index = view.plans.findIndex(plan => plan.choice === choice);
						expanded = !expanded;
						view = makeList();
						view.list.setSelectedIndex(index);
						tui.requestRender();
					} else if (choice) done(choice);
					return;
				}
				const rename = matchesKey(data, Key.ctrl("r"));
				if (rename || matchesKey(data, Key.ctrl("x"))) {
					if (!all && item && choice?.kind === "select") {
						const position = { query: input.getValue(), index: view.plans.indexOf(item), filter, expanded };
						done({ kind: rename ? "rename" : "trash", row: choice.row, position });
					}
					return;
				}
				if (matchesKey(data, Key.ctrl("f"))) {
					const options = statuses.filter(s => view.counts.has(s));
					filter = filter && !view.counts.has(filter) ? undefined : options[filter ? options.indexOf(filter) + 1 : 0];
					view = makeList();
				} else if (matchesKey(data, Key.tab)) {
					all = !all;
					try { view = makeList(); }
					catch (error) {
						all = false;
						ctx.ui.notify(`Cannot list projects: ${error}`, "error");
					}
				} else if (kb.matches(data, "tui.select.up") || kb.matches(data, "tui.select.down") ||
					kb.matches(data, "tui.select.pageUp") || kb.matches(data, "tui.select.pageDown")) {
					view.list.handleInput(data);
				} else {
					const before = input.getValue();
					input.handleInput(data);
					if (input.getValue() !== before) view = makeList();
				}
				tui.requestRender();
			},
		};
	}, { blocked: { kind: "question", message: "Choose a feature plan" } });
}
