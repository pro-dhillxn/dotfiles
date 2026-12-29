import { lstatSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Feature } from "../plans/workflow.ts";

const roles = ["default", "plan", "build", "worker", "explorer", "reviewer"] as const;
export type Role = typeof roles[number];
export type Action = { tool: string; command?: string; path?: string; fingerprint: string; summary?: string; agent?: string };
type Context = { cwd: string; policyPath: string; phase?: Feature["phase"]; plan?: string; todo?: string; yolo: boolean };
export const deny = (reason: string) => ({ block: true as const, reason });
export type Denial = ReturnType<typeof deny>;
type Verdict = "allow" | "ask" | "danger" | Denial;
type Rule = "allow" | "ask" | "deny";
type Rules = { tools: Record<string, Rule>; bash: Record<string, Rule>; externalWrite: Rule };
export type Policy = Rules & { yolo: boolean; roles: Partial<Record<Role, Partial<Rules>>> };

function object(value: unknown, name: string, keys?: readonly string[]): asserts value is Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name}: expected an object`);
	if (keys) for (const key of Object.keys(value)) {
		if (!keys.includes(key)) throw new Error(`Unknown ${name}.${key}`);
	}
}

function rule(value: unknown, name: string) {
	if (value !== "allow" && value !== "ask" && value !== "deny") throw new Error(`${name}: expected allow, ask or deny`);
}

function checkRules(value: Record<string, unknown>, name: string, sparse: boolean) {
	for (const section of ["tools", "bash"]) {
		if (sparse && !Object.hasOwn(value, section)) continue;
		const map = value[section];
		object(map, `${name}.${section}`);
		const pattern = section === "tools" ? /^[\w.-]+$/ : /^[\w.+-]+(?: [\w.+-]+)*$/;
		for (const [key, setting] of Object.entries(map)) {
			if (!pattern.test(key) || key === "__proto__") throw new Error(`Invalid ${name}.${section} key: ${key}`);
			rule(setting, `${name}.${section}.${key}`);
		}
	}
	if (!sparse || Object.hasOwn(value, "externalWrite")) rule(value.externalWrite, `${name}.externalWrite`);
}

export function parsePolicy(text: string): Policy {
	// JSON.parse silently drops earlier duplicate rules, including explicit denies.
	let members = 0;
	const policy = JSON.parse(text, (key, value) => {
		if (key) members++;
		return value;
	});
	const sections = ["tools", "bash", "externalWrite"];
	object(policy, "policy", ["yolo", "roles", ...sections]);
	if (typeof policy.yolo !== "boolean") throw new Error("policy.yolo: expected a boolean");
	checkRules(policy, "policy", false);
	if (!Object.hasOwn(policy, "roles")) policy.roles = {};
	object(policy.roles, "roles", roles);
	for (const [role, rules] of Object.entries(policy.roles)) {
		object(rules, `roles.${role}`, sections);
		checkRules(rules, `roles.${role}`, true);
	}
	if (members !== (text.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length ?? 0)) throw new Error("Duplicate policy key");
	return policy as Policy;
}

// Pi resolves ~ and file URLs before normalizing relative paths against the tool cwd.
export function absolute(cwd: string, path: string) {
	if (path === "~" || path.startsWith("~/")) return join(homedir(), path.slice(2));
	return resolve(cwd, path.startsWith("file://") ? fileURLToPath(path) : path);
}

// Include the nearest existing ancestor for new files. A dangling link is an
// existing entry whose realpath fails, not permission to assume a local target.
function canonical(path: string) {
	let parent = path;
	while (!lstatSync(parent, { throwIfNoEntry: false })) {
		if (dirname(parent) === parent) throw new Error("Unresolved root");
		parent = dirname(parent);
	}
	return resolve(realpathSync.native(parent), relative(parent, path));
}

// Resolve again after a queued prompt: a link may have changed while waiting.
export function approvalTarget(cwd: string, action: Action) {
	return action.path ? canonical(absolute(cwd, action.path)) : undefined;
}

function writeScope(path: string, editing: boolean, role: Role, ctx: Context) {
	const requested = absolute(ctx.cwd, path);
	const target = canonical(requested);
	const policy = canonical(absolute(ctx.cwd, ctx.policyPath));
	const protectedPolicy = "The permission policy is protected. Only the user can change it via /permissions edit.";
	if (target === policy) return deny(protectedPolicy);
	const file = statSync(target, { throwIfNoEntry: false });
	// On a miss Pi's edit tool may try alternate Unicode spellings. Require the
	// actual spelling rather than approving an unresolved alias of a different file.
	if (editing && !file) {
		const variants = /['\u00a0\u2000-\u200a\u202f\u205f\u3000]| (AM|PM)\./;
		if (variants.test(requested) || requested !== requested.normalize("NFD")) return deny("Cannot verify the exact spelling of this edit target.");
	}
	if (file && file.nlink > 1) {
		const config = statSync(policy, { throwIfNoEntry: false });
		if (config && file.dev === config.dev && file.ino === config.ino) return deny(protectedPolicy);
	}
	// Compare existing files by identity (including aliases), new files by resolved path.
	// An unsafe TODO is withheld from write exceptions, but still belongs to the parent.
	if (role === "worker" && ctx.plan) {
		const protectedDocument = (path: string) => {
			const doc = absolute(ctx.cwd, path);
			if (!file) return target === join(canonical(dirname(doc)), basename(doc));
			const info = statSync(doc, { throwIfNoEntry: false });
			return info && info.dev === file.dev && info.ino === file.ino;
		};
		if (protectedDocument(ctx.plan) || protectedDocument(ctx.todo ?? join(dirname(ctx.plan), "TODO.md"))) {
			return deny("Only the parent can edit the active PLAN.md and TODO.md.");
		}
	}
	// A linked document must not grant an exception for whatever it points at.
	const unlinked = requested === target && (!file || file.nlink === 1);
	const document = (name?: string) => unlinked && name && requested === absolute(ctx.cwd, name);
	if (role === "plan") return document(ctx.plan) ? "local" : deny("Plan can edit only the selected feature's regular PLAN.md.");
	if (document(ctx.plan) || document(ctx.todo)) return "local";
	const rel = relative(realpathSync.native(ctx.cwd), target);
	return rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? "external" : "local";
}

// Conservative signals, not a shell parser or isolation boundary. Scan the full
// input (including wrappers, substitutions and later commands) for hard stops.
function dangerous(command: string) {
	return /(?:^|[ /])(?:sudo|sudoedit|doas|pkexec|su|runuser|rm|rmdir|unlink|shred|wipefs|mkfs[.\w]*|chown|chgrp)(?: |$)/i.test(command)
		|| /(?:^|[ /])(?:find .*-delete\b|dd .*\bof=|truncate )/.test(command)
		|| /(?:^|[ /])chmod (?:\S+ )*(?:-\w*R\w*|--recursive|[0-7]?[0-7]{2}[2367]|[2-7][0-7]{3}|\S*[+=][a-z]*[ws]\S*)(?: |$)/.test(command)
		|| /(?:^|[ /])git (?:clean|restore|rm|stash (?:clear|drop)|worktree remove)\b/.test(command)
		|| /(?:^|[ /])git reset .*--hard\b/.test(command)
		|| /(?:^|[ /])git (?:push|branch|tag|checkout|switch) (?:\S+ )*(?:--force\S*|--delete|--mirror|--discard-changes|-\w*[fDMB]\w*|[+:]\S+)(?: |$)/.test(command)
		|| /(?:^|[ /])git (?:push|branch|tag) (?:\S+ )*-d\b/.test(command)
		|| /(?:^|[ /])git checkout (?:\S+ )*(?:--|\.)(?: |$)/.test(command);
}

function shell(policy: Policy, overrides: Partial<Rules>, raw: string, fallback: "allow" | "ask", ctx: Context): Verdict {
	const normalize = (s: string) => s.replace(/["'\\]/g, "").replace(/[\s;&|()`<>]+/g, " ").trim();
	const command = raw.replace(/\\\r?\n/g, "");
	const tokens = normalize(command);
	// Scan the original too: quoted strings can contain nested shell commands.
	const stripFlags = (s: string) => s
		.replace(/\bgit (?:(?:-[Cc]|--git-dir|--work-tree) \S+ |-\S+ )+/g, "git ")
		.replace(/\bgh ((?:pr |issue |release )?)(?:(?:-R|--repo) |--repo=|-R)\S+ /g, "gh $1");
	let scan = ` ${tokens} `;
	if (tokens.includes("git -") || /\bgh (?:pr |issue |release )?-/.test(tokens)) {
		const grouped = command.replace(/"(?:\\.|[^"\\])*"|'[^']*'|\\ /g, word => word.replace(/\s/g, "_"));
		scan += `${stripFlags(tokens)} ${stripFlags(normalize(grouped))} `;
	}
	// Only the literal, simple command can grant access. Never use the more
	// permissive normalization above to approve wrappers or Git config flags.
	const simple = !/[\r\n;&|()`<>$\\"'{}]/.test(raw) && !/--(?:output|pre|ext-diff|open-files-in-pager)\b/.test(raw);
	const words = raw.trim().replace(/[ \t]+/g, " ") + " ";
	let result = fallback, length = 0;
	for (const [key, setting] of Object.entries({ ...policy.bash, ...overrides.bash })) {
		if (setting === "deny" || policy.bash[key] === "deny" || (!simple && setting === "ask")) {
			if (!scan.includes(` ${key} `) && !scan.includes(`/${key} `)) continue;
			if (setting === "deny" || policy.bash[key] === "deny") return deny(`Explicit Bash deny rule: ${key}.`);
			result = "ask";
		} else if (simple && key.length > length && words.startsWith(`${key} `)) {
			result = setting;
			length = key.length;
		}
	}
	if (dangerous(scan) || scan.includes(basename(ctx.policyPath))) return "danger";
	return result;
}

export const inspection = (tool: string) => ["read", "find", "grep", "ls"].includes(tool);

// An upper bound on the ordinary policy, including when a child has its own role.
export function planDenial({ tool, agent }: Action, child: boolean, unavailable: boolean) {
	if (tool === "subagent") {
		if (!child && (agent === "explorer" || agent === "reviewer")) return;
		return deny("Plan permits only explorer and reviewer launches. Approve with /build to use workers.");
	}
	if (unavailable && !inspection(tool) && (child || tool !== "questionnaire")) {
		return deny("Plan unavailable. Repair it or select or clear a feature with /plans.");
	}
	// Parent edits still go through writeScope as role plan.
	if (child && (tool === "write" || tool === "edit")) return deny("Plan delegates cannot edit files.");
}

export function decide(policy: Policy, role: Role, action: Action, context: Context): Verdict {
	const { tool, command, path } = action;
	const overrides = policy.roles[role] ?? {};
	const base = Object.hasOwn(policy.tools, tool) ? policy.tools[tool] : "ask";
	let result: Rule | Verdict = overrides.tools && Object.hasOwn(overrides.tools, tool) ? overrides.tools[tool] : base;
	if (base === "deny" || result === "deny") return deny(`Explicit deny in ${base === "deny" ? "" : `roles.${role}.`}tools.${tool}.`);
	if (tool === "write" || tool === "edit") {
		if (!path) return deny("Missing file path.");
		if (role === "explorer" || role === "reviewer") return deny(`${role} is read-only.`);
		try {
			const scope = writeScope(path, tool === "edit", role, context);
			if (typeof scope !== "string") return scope;
			if (scope === "external") {
				const external = overrides.externalWrite ?? policy.externalWrite;
				if (policy.externalWrite === "deny" || external === "deny") return deny("externalWrite denies writes outside the working directory.");
				if (external === "ask") result = "ask";
			}
		} catch {
			return deny("Cannot safely resolve the file or policy path. Check for broken links.");
		}
	} else if (tool === "bash") {
		if (!command?.trim()) return deny("Missing Bash command.");
		// Only managed Draft changes the Bash default, including for its delegates.
		const draft = context.phase === "Draft";
		if (draft && !overrides.tools?.bash) result = "allow";
		result = shell(policy, overrides, command, result, context);
		if (!draft && result === "danger" && (role === "plan" || role === "explorer" || role === "reviewer")) return deny(`Dangerous commands are blocked for ${role}.`);
	}
	return result === "ask" && context.yolo ? "allow" : result;
}
