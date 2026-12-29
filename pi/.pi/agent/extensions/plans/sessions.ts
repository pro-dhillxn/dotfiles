import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getAgentDir, parseSessionEntries, type ExtensionContext, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { restoreFeature } from "./workflow.ts";

export const planEntry = "active_plan";
export const sessionKey = ({ project, name }: { project: string; name: string }) => `${project}/${name}`;
type PlanSession = { path: string; title: string; edited: number; current: boolean; historical: boolean };
type Index = Map<string, PlanSession[]>;

function title(value: string) {
	return value.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 256);
}

function indexSession(index: Index, path: string, id: string, entries: SessionEntry[], liveLeaf?: string | null) {
	// Entries are appended parent first. Inherit each branch's selection, including explicit clears.
	const selection = new Map<string, string | undefined>();
	const links = new Set<string>();
	let leaf: string | undefined;
	let name = "", first = "", edited = 0, last = 0;
	for (const entry of entries) {
		if (!entry || typeof entry.id !== "string" || entry.type == null) continue;
		leaf = entry.id;
		if (typeof entry.timestamp === "string") last = Date.parse(entry.timestamp) || last;
		let key = entry.parentId ? selection.get(entry.parentId) : undefined;
		if (entry.type === "custom" && entry.customType === planEntry) {
			const plan = restoreFeature(entry.data);
			if (entry.data === null) key = undefined;
			else if (plan?.project && plan.name) {
				key = sessionKey(plan);
				links.add(key);
			}
		} else if (entry.type === "session_info") {
			name = typeof entry.name === "string" ? title(entry.name) : "";
		} else if (entry.type === "message") {
			const msg = entry.message;
			if (msg?.role === "user" || msg?.role === "assistant") {
				edited = Math.max(edited, typeof msg.timestamp === "number" ? msg.timestamp : last);
				if (!first && msg.role === "user") {
					const text = typeof msg.content === "string" ? msg.content :
						Array.isArray(msg.content) && msg.content.find(c => c?.type === "text")?.text;
					if (typeof text === "string") first = title(text);
				}
			}
		}
		selection.set(leaf, key);
	}
	const current = liveLeaf !== undefined;
	const active = selection.get((current ? liveLeaf : leaf) ?? "");
	for (const key of links) {
		const rows = index.get(key) ?? [];
		rows.push({ path, title: name || first || title(id.slice(0, 8)), edited: edited || last, current, historical: active !== key });
		index.set(key, rows);
	}
}

export async function planSessions(ctx: ExtensionContext, signal: AbortSignal) {
	const index: Index = new Map();
	const sm = ctx.sessionManager;
	const current = sm.getSessionFile();
	if (current && existsSync(current)) indexSession(index, current, sm.getSessionId(), sm.getEntries(), sm.getLeafId());

	// Pi's default store has one directory per cwd; --session-dir uses a single flat store.
	const dir = sm.getSessionDir();
	const root = join(getAgentDir(), "sessions");
	const defaults = !dir || ("usesDefaultSessionDir" in sm && typeof sm.usesDefaultSessionDir === "function"
		? sm.usesDefaultSessionDir() : dirname(dir) === root);
	// Pi creates the directory only when the first conversation is saved.
	const list = (path: string) => readdir(path, { withFileTypes: true }).catch(error => {
		if (error.code === "ENOENT" || (defaults && path !== root && path !== dir)) return [];
		throw error;
	});
	const dirs = defaults ? (await list(root)).filter(d => d.isDirectory()).map(d => join(root, d.name)) : [dir];
	for (const folder of dirs) {
		signal.throwIfAborted();
		const files = await list(folder);
		for (const file of files) {
			signal.throwIfAborted();
			const path = join(folder, file.name);
			if (!file.isFile() || !file.name.endsWith(".jsonl") || path === current) continue;
			// A single read per file: Pi's listAll omits custom entries and would require a second pass.
			const raw = await readFile(path, { encoding: "utf8", signal }).catch(() => undefined);
			if (!raw?.includes(`"${planEntry}"`)) continue;
			const [header, ...entries] = parseSessionEntries(raw);
			if (header?.type !== "session" || typeof header.id !== "string" || typeof header.cwd !== "string") continue;
			indexSession(index, path, header.id, entries.filter(e => e?.type !== "session"));
		}
	}
	for (const rows of index.values()) rows.sort((a, b) => b.edited - a.edited);
	return index;
}
