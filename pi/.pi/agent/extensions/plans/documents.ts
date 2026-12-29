import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { diff } from "node:util";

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

export const statuses = ["Started", "Verify", "Approved", "Draft", "Unavailable", "Done"] as const;
export type PlanStatus = typeof statuses[number];
type Progress = { status: PlanStatus; checked: number; total: number };
export type PlanRow = Progress & { project: string; name: string; edited: number; ino: number; dev: number };

const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

function isProject(project: string) {
	return stat(dirname(project))?.isDirectory() && stat(project)?.isDirectory();
}

export function featureDirectory(project: string, name: string, expected?: PlanRow) {
	if (!validName(name) || !isProject(project)) return;
	const dir = join(project, name);
	const info = stat(dir);
	if (!info?.isDirectory()) return;
	if (expected && (expected.project !== project || expected.name !== name ||
		expected.ino !== info.ino || expected.dev !== info.dev)) return;
	return dir;
}

function checkName(name: string) {
	if (!validName(name)) throw new Error("Use a feature name like json-export (letters, numbers, dots, underscores and hyphens).");
}

export function renameFeature(project: string, row: PlanRow, name: string) {
	checkName(name);
	const source = featureDirectory(project, row.name, row);
	if (!source) throw new Error("Feature directory changed.");
	const target = join(project, name);
	if (stat(target)) throw new Error(`A feature or file named "${name}" already exists.`);
	renameSync(source, target);
}

export function ensureFeature(project: string, name: string) {
	checkName(name);
	mkdirSync(dirname(project), { recursive: true, mode: 0o700 });
	if (!stat(dirname(project))?.isDirectory()) throw new Error("Not a plans directory");
	mkdirSync(project, { recursive: true, mode: 0o700 });
	if (!isProject(project)) throw new Error("Not a project directory");
	mkdirSync(join(project, name), { recursive: true, mode: 0o700 });
	if (!featureDirectory(project, name)) throw new Error("Not a feature directory");
}

function byEdit(a: PlanRow, b: PlanRow) {
	return b.edited - a.edited || a.name.localeCompare(b.name) || a.project.localeCompare(b.project);
}

export function projectPlans(project: string, active?: { name: string; approval: string }): PlanRow[] {
	if (!isProject(project)) return [];
	const rows: PlanRow[] = [];
	for (const entry of readdirSync(project, { withFileTypes: true })) {
		if (!entry.isDirectory() || !validName(entry.name)) continue;
		const dir = join(project, entry.name);
		const info = stat(dir);
		if (!info?.isDirectory()) continue;
		const row: PlanRow = { project, name: entry.name, edited: info.mtimeMs, ino: info.ino, dev: info.dev,
			status: "Unavailable", checked: 0, total: 0 };
		try {
			const plan = stat(join(dir, "PLAN.md")), todo = stat(join(dir, "TODO.md"));
			const times = [plan, todo].flatMap(doc => doc?.isFile() ? [doc.mtimeMs] : []);
			if (times.length) row.edited = Math.max(...times);
			const list = todo ? readChecklist(join(dir, "TODO.md")) : undefined;
			row.checked = list?.checked ?? 0;
			row.total = list?.total ?? 0;
			row.status = planStatus(dir, list, active?.name === entry.name ? active.approval : undefined);
		} catch { /* One unsafe or unreadable feature shouldn't hide its siblings. */ }
		rows.push(row);
	}
	return rows.sort(byEdit);
}

export function allPlans(project: string, local: PlanRow[]) {
	const root = dirname(project);
	if (!stat(root)?.isDirectory()) return local;
	const rows = [...local];
	for (const entry of readdirSync(root, { withFileTypes: true })) {
		if (!entry.isDirectory() || !/^[\p{L}\p{N}._-]+-[a-f0-9]{12}$/u.test(entry.name)) continue;
		const other = join(root, entry.name);
		if (other !== project) rows.push(...projectPlans(other));
	}
	return rows.sort(byEdit);
}

export const documentLimit = 64 * 1024;

// Don't follow links or copy unbounded documents into session history.
function readDocument(file: string): string | null {
	const info = lstatSync(file, { throwIfNoEntry: false });
	if (!info) return null;
	if (!info.isFile() || info.size > documentLimit) throw new Error("Expected a regular file up to 64 KiB");
	if (info.nlink > 1) throw new Error("Expected an unshared regular file");
	// A replacement or growth between stat and read must not turn this into an unbounded read.
	const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const opened = fstatSync(fd);
		if (opened.dev !== info.dev || opened.ino !== info.ino || opened.nlink !== 1) throw new Error("Document replaced");
		const bytes = Buffer.alloc(info.size);
		if (readSync(fd, bytes) !== bytes.length || fstatSync(fd).size !== bytes.length) throw new Error("Document size changed");
		// Reject malformed UTF-8, retaining any BOM so the digest covers the original bytes.
		try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
		catch { throw new Error("Expected a valid UTF-8 document"); }
	} finally { closeSync(fd); }
}

export { readDocument as readPlan };

// Shared picker history only. Build authorization always comes from the session branch.
type History = { status: "Approved" | "Draft" | "Done"; plan: string; todo?: string };

function history(file: string): History | undefined {
	const text = readDocument(file);
	if (text === null) return;
	const data = JSON.parse(text);
	if (data?.version !== 1 || !["Draft", "Approved", "Done"].includes(data.status) ||
		typeof data.plan !== "string" || (data.status === "Done" && typeof data.todo !== "string")) {
		throw new Error("Unrecognized plan state.json");
	}
	return data;
}

export function recordStatus(project: string, name: string, entry: History) {
	const dir = featureDirectory(project, name);
	if (!dir) throw new Error("Missing feature directory");
	const file = join(dir, "state.json");
	history(file); // Don't overwrite an unrelated file or a link.
	const temp = join(dir, `.state-${randomUUID()}.tmp`);
	try {
		writeFileSync(temp, JSON.stringify({ version: 1, ...entry, updatedAt: Date.now() }) + "\n", { flag: "wx", mode: 0o600 });
		renameSync(temp, file);
	} finally { rmSync(temp, { force: true }); }
}

function planStatus(dir: string, list?: ReturnType<typeof readChecklist>, approval?: string): PlanStatus {
	const saved = history(join(dir, "state.json"));
	const plan = readDocument(join(dir, "PLAN.md"));
	if (!plan?.trim()) return saved && saved.status !== "Draft" ? "Unavailable" : "Draft";
	const hash = digest(plan);
	const approved = approval === hash || (saved?.plan === hash && saved.status !== "Draft");
	// Legacy plans can show checklist progress, but not inferred approval or completion.
	if (saved && !approved) return "Draft";
	if (!list?.checked) return approved ? "Approved" : "Draft";
	if (list.checked < list.total) return "Started";
	return saved?.status === "Done" && saved.plan === hash && saved.todo === list.digest ? "Done" : "Verify";
}

// Count line-start list tasks outside code fences.
export function readChecklist(file: string) {
	const text = readDocument(file);
	if (text === null) throw new Error("Missing TODO.md checklist");
	let total = 0, checked = 0;
	let fence = "";
	for (const line of text.split(/\r\n?|\n/)) {
		const edge = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
		if (edge) {
			const [, marks, rest] = edge;
			if (!fence) {
				// A backtick fence's info string may not contain backticks.
				if (marks[0] !== "`" || !rest.includes("`")) fence = marks;
			} else if (marks[0] === fence[0] && marks.length >= fence.length && !rest.trim()) {
				fence = "";
			}
			continue;
		}
		if (fence) continue;
		const task = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[([ xX])\]/.exec(line);
		if (task) {
			total++;
			if (task[1] !== " ") checked++;
		}
	}
	return { total, checked, digest: digest(text) };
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
