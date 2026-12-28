import { basename } from "node:path";
import { getSelectListTheme, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Input, Key, matchesKey, SelectList, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { allPlans, projectPlans, type PlanRow } from "./documents.ts";

type Position = { query: string; index: number; renamed?: string };
type Choice = { kind: "select" | "lookup"; row: PlanRow } | { kind: "create" } | { kind: "clear" }
	| { kind: "trash" | "rename"; row: PlanRow; position: Position };
type Item = { label: string; value: string; choice: Choice };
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

export async function choosePlan(ctx: ExtensionContext, project: string, current: string | null, resume?: Position) {
	const local = projectPlans(project);
	let global: PlanRow[] | undefined;
	const duplicates = new Set<string>();
	let all = false;

	function rowsForScope() {
		if (!all) return local;
		if (!global) {
			global = allPlans(project, local);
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
		let ownerWidth = 0;
		for (const row of rows) {
			const here = row.project === project;
			const owner = all ? projectLabel(row.project) : "";
			if (!row.name.toLowerCase().includes(query) && !owner.toLowerCase().includes(query)) continue;
			if (all) ownerWidth = Math.max(ownerWidth, visibleWidth(owner));
			const value = all ? `${row.name} · ${owner}` : row.name;
			const label = here && row.name === current ? `${row.name} · Active` : row.name;
			plans.push({ label, value, choice: { kind: here ? "select" : "lookup", row } });
		}
		if (!all && !query) {
			actions.push({ label: "+ New feature", value: "+", choice: { kind: "create" } });
			if (current) actions.push({ label: "− Clear active plan", value: "−", choice: { kind: "clear" } });
		}
		return { plans, actions, total: rows.length, query, ownerWidth };
	}

	if (ctx.mode !== "tui") {
		const { plans, actions } = items("");
		const options = [...plans, ...actions];
		const selected = await ctx.ui.select(local.length ? "Project plans" : "No plans exist for this project", options.map(i => i.label));
		return options.find(i => i.label === selected)?.choice;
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
			const active = row.project === project && row.name === current;
			const time = width >= 24 ? dim(age(row.edited).padStart(6)) : "";
			const badge = active ? theme.fg("success", width >= 40 ? "  ● Active" : " ●") : "";
			const ownerWidth = Math.min(view.ownerWidth, Math.floor(width / 3));
			const owner = all ? dim("  " + fit(highlight(projectLabel(row.project, ownerWidth)), ownerWidth)) : "";
			const title = fit(highlight(row.name), width - 2 - visibleWidth(badge + owner + time));
			const line = (focused ? accent("❯ ") + theme.bold(title) : "  " + title) + badge + owner + time;
			return focused ? theme.bg("selectedBg", line) : line;
		}

		function render(width: number) {
			const { plans, actions, query, total } = view;
			const item = selected();
			const inner = Math.max(1, Math.min(width, 96) - 4);
			const title = inner >= 15 ? " Feature plans " : " Plans ";
			const rule = border("─".repeat(inner));
			const count = dim(query ? `${plans.length}/${total}` : `${total}`);
			const tabWidth = inner - visibleWidth(count) - 1;
			const here = tabWidth >= 26 ? truncateToWidth(projectName(project), tabWidth - 17, "…") : "Here";
			const tabs = (all ? dim : accent)(here) + dim("  /  ") + (all ? accent : dim)(tabWidth >= 26 ? "All projects" : "All");
			const lines = [fit(tabs, tabWidth) + " " + count, ...input.render(inner), rule];
			const index = item && "row" in item.choice ? plans.indexOf(item) : plans.length;
			const start = Math.max(0, Math.min(index - pageSize / 2, plans.length - pageSize));
			for (const plan of plans.slice(start, start + pageSize)) {
				if ("row" in plan.choice) lines.push(planLine(plan.choice.row, plan === item, inner));
			}
			if (!plans.length) lines.push(dim(query ? "  No matching plans" : "  No plans yet"));
			if (actions.length) {
				const buttons = actions.map(a => a === item ? theme.bg("selectedBg", accent(`❯ ${a.label} `)) : dim(`  ${a.label} `));
				const strip = buttons.join("  ");
				lines.push(rule, ...(visibleWidth(strip) > inner ? buttons : [strip]));
			}
			const kind = item?.choice.kind;
			const verb = kind === "lookup" ? "Show path" : kind === "create" ? "Create" : kind === "clear" ? "Clear active plan" : "Select";
			const hint = (key: string, label: string) => theme.fg("accent", key) + dim(` ${label}`);
			const hints = [hint("Tab", "Scope")];
			if (kind) hints.push(hint("↵", verb));
			if (!all && kind === "select") hints.push(hint("Ctrl+R", "Rename"), hint("Ctrl+X", "Trash"));
			if (plans.length + actions.length > 1) hints.push(hint("↑↓", "Navigate"));
			hints.push(hint("Esc", "Close"));
			while (hints.length > 1 && visibleWidth(hints.join("  ")) > inner) hints.pop();
			return [border("╭─") + accent(title) + border("─".repeat(Math.max(0, inner + 1 - title.length)) + "╮"),
				...lines.map(line => border("│ ") + fit(line, inner) + border(" │")),
				border("╰" + "─".repeat(inner + 2) + "╯"), "  " + hints.join("  ")].map(line => truncateToWidth(line, width));
		}

		return {
			capturesViewportInput: true,
			get focused() { return input.focused; },
			set focused(value) { input.focused = value; },
			invalidate() { input.invalidate(); view.list.invalidate(); },
			render,
			handleInput(data) {
				const item = selected();
				const choice = item?.choice;
				if (kb.matches(data, "tui.select.cancel")) return done(undefined);
				if (kb.matches(data, "tui.select.confirm")) {
					if (choice) done(choice);
					return;
				}
				const rename = matchesKey(data, Key.ctrl("r"));
				if (rename || matchesKey(data, Key.ctrl("x"))) {
					if (!all && item && choice?.kind === "select") {
						const position = { query: input.getValue(), index: view.plans.indexOf(item) };
						done({ kind: rename ? "rename" : "trash", row: choice.row, position });
					}
					return;
				}
				if (matchesKey(data, Key.tab)) {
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
