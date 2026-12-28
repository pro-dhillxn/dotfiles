import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { diff } from "node:util";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export const validName = (name: string) => /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,79}$/u.test(name);

export function projectDirectory(cwd: string) {
	const start = realpathSync(cwd);
	let root = start;
	while (!existsSync(join(root, ".git"))) {
		if (dirname(root) === root) {
			root = start;
			break;
		}
		root = dirname(root);
	}
	const state = process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
	const label = basename(root).replace(/[^\p{L}\p{N}._-]/gu, "-") || "project";
	return join(state, "pi", "plans", `${label}-${digest(root).slice(0, 12)}`);
}

export async function choosePlan(ctx: ExtensionContext, root: string, current: string | null, name: string) {
	const create = "+ New feature";
	const clear = "— Deselect";
	if (!name) {
		const names = existsSync(root) ? readdirSync(root, { withFileTypes: true })
			.filter(entry => entry.isDirectory() && validName(entry.name)).map(entry => entry.name).sort() : [];
		const heading = current ? `Active feature: ${current}` : names.length ? "No active plan selected" : "No plans exist for this project";
		const selected = await ctx.ui.select(heading, [...names, create, ...(current ? [clear] : [])]);
		if (!selected) return;
		if (selected === clear) return null;
		name = selected === create ? (await ctx.ui.input("Feature name", "e.g. json-export"))?.trim() ?? "" : selected;
		if (!name) return;
	}
	if (!validName(name)) {
		ctx.ui.notify("Use a feature name like json-export (letters, numbers, dots, underscores and hyphens).", "warning");
		return;
	}
	const dir = join(root, name);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (!lstatSync(dir).isDirectory()) throw new Error("Not a feature directory");
	return name;
}

// Don't follow links or copy unbounded documents into session history.
export function readPlan(file: string) {
	const stat = lstatSync(file, { throwIfNoEntry: false });
	if (!stat) return null;
	if (!stat.isFile() || stat.size > 64 * 1024) throw new Error("Expected a regular PLAN.md up to 64 KiB");
	return readFileSync(file, "utf8");
}

export function planDiff(previous: string, current: string) {
	const before = previous.split("\n"), after = current.split("\n");
	const fallback = "Large change. Reread PLAN.md.";
	if (before.length + after.length > 2000) return fallback;
	const chunks: string[] = [];
	let line = 1;
	const removed: string[] = [], added: string[] = [];
	function flush() {
		if (!removed.length && !added.length) return;
		let col = 0;
		if (removed.length && added.length) {
			while (col < removed[0].length && removed[0][col] === added[0][col]) col++;
		}
		chunks.push(`PLAN.md:${line}:${col + 1}`, ...removed.map(s => `- ${s}`), ...added.map(s => `+ ${s}`));
		line += added.length;
		removed.length = added.length = 0;
	}
	// util.diff marks lines unique to the first argument with +1.
	for (const [op, text] of diff(after, before)) {
		if (op === 1) added.push(text);
		else if (op === -1) removed.push(text);
		else {
			flush();
			line++;
		}
	}
	flush();
	const summary = chunks.join("\n");
	return summary.length > 2400 ? fallback : summary;
}
