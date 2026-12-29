import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { allPlans, ensureFeature, planDiff, projectDirectory, projectPlans, validName } from "./documents.ts";

const install = process.env.PI_MANAGED_INSTALL_ROOT ?? join(homedir(), ".pi/agent/install");
const version = join(install, "current-version");
const integration = existsSync(version) ? test : test.skip;

function temporary(t) {
	const dir = mkdtempSync(join(tmpdir(), "pi-plans-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

test("worktrees and same-named projects stay separate; nested folders share a plan", t => {
	const dir = temporary(t);
	const first = join(dir, "a", "repo"), second = join(dir, "b", "repo");
	mkdirSync(join(first, ".git"), { recursive: true });
	mkdirSync(join(first, "src"));
	mkdirSync(second, { recursive: true });
	writeFileSync(join(second, ".git"), "gitdir: elsewhere");
	assert.equal(projectDirectory(first), projectDirectory(join(first, "src")));
	assert.notEqual(projectDirectory(first), projectDirectory(second));
	for (const name of ["", ".", "..", "../test", "/abc", "abc/xyz", "a\nb"]) assert.equal(validName(name), false);
});

test("plan feedback uses current positions and bounds the injected diff", () => {
	assert.equal(planDiff("a\nstore: sqlite\nb\nc", "extra\na\nstore: json\nb"),
		"PLAN.md:1:1\n+ extra\nPLAN.md:3:8\n- store: sqlite\n+ store: json\nPLAN.md:5:1\n- c");
	assert.match(planDiff("old", "x".repeat(3000)), /Reread/);
});

test("recent document edits rank plans; empty folders, ties and links are handled across projects", t => {
	const root = temporary(t);
	const a = join(root, "repo-aaaaaaaaaaaa"), b = join(root, "repo-bbbbbbbbbbbb");
	function doc(project, name, file, time) {
		ensureFeature(project, name);
		const path = join(project, name, file);
		writeFileSync(path, "");
		utimesSync(path, time, time);
	}
	doc(a, "z", "PLAN.md", 1);
	doc(a, "z", "TODO.md", 5);
	doc(a, "b", "PLAN.md", 3);
	doc(a, "a", "PLAN.md", 3);
	doc(b, "a", "PLAN.md", 3);
	ensureFeature(a, "empty");
	symlinkSync(join(a, "z", "TODO.md"), join(a, "a", "TODO.md"));
	utimesSync(join(a, "empty"), 4, 4);
	symlinkSync(b, join(a, "linked"));
	symlinkSync(b, join(root, "link-cccccccccccc"));
	mkdirSync(join(root, "invalid", "unrelated"), { recursive: true });
	const rows = projectPlans(a);
	assert.deepEqual(rows.map(r => r.name), ["z", "empty", "a", "b"]);
	assert.deepEqual(allPlans(a, rows).map(r => [r.project, r.name]),
		[[a, "z"], [a, "empty"], [a, "a"], [b, "a"], [a, "b"]]);
	assert.throws(() => ensureFeature(join(root, "link-cccccccccccc"), "new"));
	assert.equal(existsSync(join(b, "new")), false);
});

async function setup(t) {
	const cwd = temporary(t);
	const agentDir = resolve(import.meta.dirname, "../..");
	const core = join(install, "releases", readFileSync(version, "utf8").trim(), "node_modules/@earendil-works/pi-coding-agent/dist/core");
	const env = { PI_CODING_AGENT_DIR: agentDir, XDG_STATE_HOME: join(cwd, "state files"), EDITOR: join(cwd, "mock editor") };
	for (const [key, value] of Object.entries(env)) {
		const previous = process.env[key];
		t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
		process.env[key] = value;
	}
	writeFileSync(env.EDITOR, '#!/bin/sh\nprintf "feedback\\n" >> "$1"\n', { mode: 0o700 });
	const { loadExtensions } = await import(join(core, "extensions/loader.js"));
	const { buildSystemPromptSections, diffSystemPromptSections } = await import(join(core, "system-prompt.js"));
	const { extensions, errors, runtime } = await loadExtensions([join(agentDir, "extensions/agent-switch.ts")], cwd);
	assert.deepEqual(errors, []);
	const [extension] = extensions;
	const entries = [], notices = [], terminal = [];
	runtime.appendEntry = (customType, data) => entries.push({ type: "custom", customType, data });
	const ctx = {
		cwd, mode: "tui", hasUI: true, isIdle: () => true, sessionManager: { getBranch: () => entries },
		ui: {
			setStatus() {}, confirm: async () => true, notify: msg => notices.push(msg), select: async msg => { notices.push(msg); },
			custom: make => new Promise(done => make({ stop: () => terminal.push("stop"), start: () => terminal.push("start"), requestRender() {} }, {}, {}, done)),
		},
	};
	const emit = (name, event = {}) => extension.handlers.get(name)[0](event, ctx);
	const command = (name, args = "") => extension.commands.get(name).handler(args, ctx);
	function turn() {
		const options = { sections: {}, cwd };
		const result = emit("before_agent_start", { messageType: "user", systemPromptOptions: options });
		assert.equal(result?.systemPrompt, undefined);
		return { sections: buildSystemPromptSections(options), note: result?.message?.content };
	}
	emit("session_start");
	return { cwd, core, ctx, entries, terminal, notices, command, emit, turn, diffSystemPromptSections };
}

integration("Pi loads the commands, restores the branch, patches only the stage and opens exact paths", async t => {
	const { cwd, ctx, entries, terminal, notices, command, emit, turn, diffSystemPromptSections } = await setup(t);
	await command("todo");
	assert.match(notices.at(-1), /No active plan/);
	ctx.mode = "rpc";
	await command("plan");
	assert.match(notices.at(-1), /No plans exist/);
	ctx.mode = "tui";
	assert.equal(turn().sections.active_agent, undefined);
	await command("plan", "json-export");
	const plan = join(projectDirectory(cwd), "json-export", "PLAN.md");
	const todo = join(dirname(plan), "TODO.md");
	assert.ok(turn().sections.plan_files.includes(plan));
	await command("build");
	assert.match(notices.at(-1), /No PLAN.md/);
	const write = { toolName: "write", input: { path: plan } };
	// Standalone loader: without permissions the managed fallback blocks all mutations.
	assert.match(emit("tool_call", write).reason, /Permission handler unavailable/);
	writeFileSync(plan, "design\n");
	emit("tool_result", write);
	const planning = turn();
	assert.equal(planning.note, undefined);
	await command("plan", "open");
	assert.match(turn().note, /PLAN.md:2:1\n\+ feedback/);
	assert.equal(turn().note, undefined);
	await command("build");
	emit("session_start");
	const building = turn();
	assert.match(building.note, /approved/);
	assert.equal(turn().note, undefined);
	assert.deepEqual(Object.keys(diffSystemPromptSections(planning.sections, building.sections)), ["active_agent"]);
	writeFileSync(todo, "step\n");
	await command("todo");
	assert.equal(readFileSync(todo, "utf8"), "step\nfeedback\n");
	assert.deepEqual(terminal, ["stop", "start", "stop", "start"]);
	await command("build");
	writeFileSync(plan, "revised\n");
	assert.match(turn().note, /run \/build/);
	const fork = entries.length;
	await command("plans", "other");
	assert.match(turn().sections.plan_files, /other\/PLAN.md/);
	entries.length = fork;
	emit("session_tree");
	assert.equal(turn().sections.plan_files, planning.sections.plan_files);
	const link = join(dirname(dirname(plan)), "linked");
	symlinkSync(cwd, link);
	await command("plans", "linked");
	assert.match(notices.at(-1), /Not a feature directory/);
	assert.equal(turn().sections.plan_files, planning.sections.plan_files);
	ctx.mode = "rpc";
	ctx.ui.select = async (_, items) => items.find(item => item.includes("Clear active plan"));
	await command("plans");
	assert.equal(turn().sections.plan_files, undefined);
	await command("build");
	assert.equal(turn().note, undefined);
	assert.equal(existsSync(join(cwd, "PLAN.md")), false);
});

integration("editing in Build revokes immediately, preserves external feedback, and ignores unchanged saves", async t => {
	const { command, cwd, emit, entries, turn } = await setup(t);
	await command("plans", "editor");
	const plan = join(projectDirectory(cwd), "editor", "PLAN.md");
	const result = { toolName: "write", input: { path: plan } };
	const phase = () => entries.findLast(e => e.customType === "active_plan").data.phase;
	writeFileSync(plan, "original\n");
	emit("tool_result", result);
	await command("build");
	writeFileSync(plan, "original\n");
	emit("tool_result", result);
	assert.equal(phase(), "Approved");
	await command("plan", "open");
	assert.equal(phase(), "Draft");
	const { note } = turn();
	assert.match(note, /\+ feedback/);
	assert.doesNotMatch(note, /User approved/);
	assert.equal(turn().note, undefined);
	await command("build");
	writeFileSync(plan, "agent edit");
	emit("tool_result", result);
	assert.equal(phase(), "Draft");
	assert.equal(turn().note, undefined);
});

integration("Plan → Build → Plan between prompts adds no model context or pending approval", async t => {
	const { cwd, core, entries, command, turn, diffSystemPromptSections } = await setup(t);
	const { sessionEntryToContextMessages } = await import(join(core, "session-manager.js"));
	const project = projectDirectory(cwd);
	ensureFeature(project, "example");
	writeFileSync(join(project, "example", "PLAN.md"), "design");
	await command("plan", "example");
	const before = turn();
	const start = entries.length;
	await command("build");
	assert.ok(entries.findLast(e => e.customType === "active_plan").data.approval);
	await command("plan");
	assert.deepEqual(entries.slice(start).flatMap(sessionEntryToContextMessages), []);
	const after = turn();
	assert.equal(diffSystemPromptSections(before.sections, after.sections), undefined);
	assert.equal(after.note, undefined);
});

async function picker(t) {
	const app = await setup(t);
	const { core, ctx, command, notices, cwd } = app;
	const oldPath = process.env.PATH;
	t.after(() => { process.env.PATH = oldPath; });
	process.env.PATH = cwd; // Never allow the real gio in picker tests.
	const { initTheme, theme } = await import(join(core, "../modes/interactive/theme/theme.js"));
	const { getKeybindings, stripTerminalSequences, visibleWidth } = await import(join(core, "../../../pi-tui/dist/index.js"));
	initTheme("dark");
	async function pick(keys, action = "plans", args = "") {
		let finished = false, failure, nextKey = 0;
		ctx.ui.custom = async make => {
			finished = false;
			let result, ui, rendered;
			try {
				ui = make({ terminal: { rows: 16 }, requestRender() { rendered?.(); } }, theme, getKeybindings(), choice => {
					finished = true;
					result = choice;
				});
				ui.focused = true;
				ui.invalidate();
				while (!finished && nextKey < keys.length) {
					const key = keys[nextKey++];
					if (key === "waitForRender") await new Promise(resolve => { rendered = resolve; });
					else if (typeof key === "function") {
						const raw = ui.render(90).join("\n");
						key(stripTerminalSequences(raw), raw, width => ui.render(width).map(stripTerminalSequences));
					} else ui.handleInput(key);
					assert.ok(ui.render(20).every(line => visibleWidth(line) <= 20));
				}
			} catch (error) { failure = error; }
			finally { ui?.dispose?.(); }
			return result;
		};
		await command(action, args);
		if (failure) throw failure;
		assert.equal(nextKey, keys.length, "picker closed early");
		assert.ok(finished, notices.at(-1) ?? "picker never closed");
	}
	return { ...app, pick, theme, project: projectDirectory(cwd) };
}

integration("picker keeps the query, scans other projects only on Tab and never selects foreign results", async t => {
	const { ctx, command, project, pick, notices, entries, emit, turn } = await picker(t);
	ctx.ui.input = async () => "local-task";
	await pick(["\r"], "plan");
	assert.match(turn().sections.active_agent, /^plan$/m);
	assert.match(turn().sections.plan_files, /local-task/);
	const before = entries.length;
	const other = join(dirname(project), "repo-123456789012");
	await pick(["A", "S", "K", screen => {
		assert.match(screen, /● local-task +󰏫 Draft/);
		ensureFeature(other, "other-task");
	}, "\t", screen => {
		assert.match(screen, /All projects/);
		assert.match(screen, /other-task +repo /);
		assert.doesNotMatch(screen, /repo-123456789012/);
		ensureFeature(other, "later-task");
	}, "\t", screen => assert.doesNotMatch(screen, /other-task/), "\t", screen => {
		assert.doesNotMatch(screen, /later-task/);
		assert.match(screen, /ASK/);
	}, "\x12", "\x18", "\x1b"]);
	await pick(["x", "\r", screen => assert.match(screen, /No matching plans/), "\x1b"]);
	assert.equal(existsSync(join(project, "x")), false);
	await pick(["r", "e", "p", "o", "\t", "\x18", "\r"]);
	assert.ok(notices.at(-1).includes(join(other, "later-task")));
	assert.equal(entries.length, before);
	assert.match(turn().sections.plan_files, /local-task/);
	assert.match(turn().sections.active_agent, /^plan$/m);
	await pick(["\x1b[A", "\r"]);
	assert.equal(turn().sections.plan_files, undefined);
	await command("agent", "none");
	await pick(["\t", ..."repo", "\r"], "plan");
	assert.equal(turn().sections.active_agent, undefined);
	assert.equal(turn().sections.plan_files, undefined);
	await pick(["\t", ..."local-task", "\r"], "plan");
	assert.match(turn().sections.plan_files, /local-task/);
	assert.match(turn().sections.active_agent, /^plan$/m);
});

const right = "\x1b[C", left = "\x1b[D", down = "\x1b[B", esc = "\x1b";

function savedSession(dir, id, entries) {
	mkdirSync(dir, { recursive: true });
	const file = join(dir, `${id}.jsonl`);
	const header = { type: "session", version: 3, id, cwd: dir };
	writeFileSync(file, [header, ...entries].map(entry => JSON.stringify(entry)).join("\n") + "\n{truncated");
	return file;
}

const link = (id, parentId, project, name) => ({ type: "custom", customType: "active_plan", id, parentId, data: name ? { project, name } : null });

integration("session history uses exact feature links, the saved branch and live leaf; browsing preserves search and approval", async t => {
	const { ctx, cwd, project, command, entries, pick } = await picker(t);
	await command("plan", "export");
	writeFileSync(join(project, "export/PLAN.md"), "design");
	await command("build");
	const before = structuredClone(entries);
	const dir = join(cwd, "custom");
	const live = [link("a", null, project, "export"), link("b", "a", project, "other"),
		{ type: "session_info", name: "My live session", id: "c", parentId: "b", timestamp: new Date().toISOString() }];
	const current = savedSession(dir, "current", []);
	let scans = 0;
	ctx.sessionManager = { getSessionFile: () => current, getSessionId: () => "current", getLeafId: () => "a",
		getEntries: () => live, getSessionDir: () => { scans++; return dir; } };
	const switched = [];
	ctx.switchSession = path => { switched.push(path); return { cancelled: true }; };
	const match = link("a", null, project, "export");
	savedSession(dir, "branched", [match, link("b", "a", project, "export"), link("c", "b", project, "other"),
		{ type: "message", id: "d", parentId: "b", message: { role: "user", content: [{ type: "text", text: "First\nmessage" }], timestamp: 9000 } }]);
	savedSession(dir, "cleared-123", [match, link("b", "a", project)]);
	savedSession(dir, "renamed", [link("a", null, project, "old-export")]);
	savedSession(dir, "foreign", [link("a", null, project + "-2", "export")]);
	savedSession(dir, "invalid", [null, { ...match, data: "export" }]);
	let screenBefore;
	await pick([..."exp", left, right, s => { assert.equal(scans, 0); screenBefore = s; }, right,
		s => assert.match(s, /Loading sessions/), "waitForRender", s => {
			assert.match(s, /● +now +My live session[\s\S]*First message[\s\S]*Historical · cleared-/);
			assert.equal(s.match(/First message/g).length, 1);
			assert.doesNotMatch(s, /Historical · (First|My)|foreign|renamed|invalid/);
		}, left, s => assert.equal(s, screenBefore), right, "waitForRender", "\r"]);
	assert.equal(scans, 1);
	assert.deepEqual(switched, []);
	assert.deepEqual(entries, before);
});

integration("All projects resumes only the selected session and handles back, cancellation and a missing file", async t => {
	const { ctx, cwd, project, pick, notices, entries } = await picker(t);
	const other = join(dirname(project), "repo-123456789012");
	ensureFeature(other, "export");
	ensureFeature(project, "export");
	const root = join(cwd, "agent", "sessions");
	process.env.PI_CODING_AGENT_DIR = dirname(root);
	const here = join(root, "--here--"), there = join(root, "--there--");
	ctx.sessionManager = { getSessionDir: () => here, getSessionFile: () => undefined };
	savedSession(here, "local", [link("a", null, project, "export")]);
	const match = link("a", null, other, "export");
	savedSession(there, "first", [match, { type: "session_info", id: "b", parentId: "a", name: "Most recent", timestamp: new Date().toISOString() }]);
	const target = savedSession(there, "older", [match, link("b", "a", other, "different")]);
	const switched = [];
	ctx.switchSession = path => { switched.push(path); return { cancelled: true }; };
	let previous;
	const keys = ["\t", ..."repo", "\x06", s => { previous = s; }, right, "waitForRender", s => {
		assert.match(s, /Most recent[\s\S]*Historical · older/);
		assert.doesNotMatch(s, /local/);
	}, esc, s => assert.equal(s, previous), right, "waitForRender", down];
	await pick([...keys, "\r"]);
	await pick([...keys, () => { ctx.isIdle = () => false; }, "\r"]);
	assert.match(notices.at(-1), /busy/);
	ctx.isIdle = () => true;
	await pick([...keys, () => rmSync(target), "\r"]);
	assert.match(notices.at(-1), /no longer available/);
	assert.deepEqual(switched, [target]);
	assert.deepEqual(entries, []);
});

integration("session lookup handles errors, empty results and backing out during load", async t => {
	const { ctx, cwd, project, pick } = await picker(t);
	ensureFeature(project, "empty");
	const dir = join(cwd, "custom");
	ctx.sessionManager = { getSessionDir: () => dir, getSessionFile: () => undefined };
	writeFileSync(dir, "not a directory");
	await pick([right, "waitForRender", s => assert.match(s, /Cannot read/), left, () => rmSync(dir),
		right, left, right, "waitForRender", s => assert.match(s, /No saved sessions/), "\r", esc, esc]);
});

integration("reselecting the current picker row preserves approval; explicit /plan NAME revokes it", async t => {
	const { command, pick, project, entries, turn } = await picker(t);
	await command("plans", "same");
	writeFileSync(join(project, "same", "PLAN.md"), "reviewed");
	await command("build");
	const length = entries.length;
	await pick(["\r"]);
	assert.equal(entries.length, length);
	assert.match(turn().sections.active_agent, /^build$/m);
	await command("plan", "same");
	assert.match(turn().sections.active_agent, /^plan$/m);
});

integration("picker groups lifecycle states, pins active, filters and expands completed work", async t => {
	const { command, pick, project, entries, ctx, cwd } = await picker(t);
	Object.assign(ctx.sessionManager, { getSessionFile: () => undefined, getSessionDir: () => cwd });
	for (const [name, tasks] of [["shipped", "x"], ["review", "x"], ["working", "x "], ["waiting", " "]]) {
		await command("plans", name);
		writeFileSync(join(project, name, "PLAN.md"), "design");
		await command("build");
		writeFileSync(join(project, name, "TODO.md"), [...tasks].map(mark => `- [${mark}] task`).join("\n"));
		if (name === "shipped") await command("done");
	}
	await command("plans", "idea");
	const down = "\x1b[B", filter = "\x06";
	await pick([(screen, _, render) => {
		assert.match(screen, /Started 1.*Verify 1.*Approved 1.*Draft 1.*Done 1/);
		assert.match(screen, /❯ ● idea.*Draft[^]*working.*Started.*━━━━━━────── +1\/2[^]*review.*Verify.*1\/1[^]*waiting.*Approved.*0\/1/);
		assert.match(screen, /Completed \(1\)/);
		assert.doesNotMatch(screen, /shipped/);
		assert.match(render(56).join("\n"), /working.*Started +1\/2/);
	}, down, down, down, down, screen => assert.match(screen, /↵ Expand/), "\r", screen => {
		assert.match(screen, /shipped.*Done.*1\/1/);
		assert.match(screen, /↵ Collapse/);
	}, down, right, "waitForRender", esc, screen => assert.match(screen, /❯ +shipped.*Done/), "\x1b[A",
	"\r", screen => assert.doesNotMatch(screen, /shipped/), filter, screen => {
		assert.match(screen, /1\/5/);
		assert.match(screen, /❯ +working/);
		assert.doesNotMatch(screen, /shipped|idea|waiting|review/);
	}, filter, filter, filter, filter, screen => {
		assert.match(screen, /❯ +shipped/);
		assert.doesNotMatch(screen, /Completed/);
	}, filter, ..."ship", screen => assert.match(screen, /❯ +shipped.*Done/), "\r"]);
	assert.equal(entries.at(-1).data.phase, "Draft");
	await pick([screen => assert.match(screen, /❯ ● shipped.*Done/), "\x1b"]);
	await command("plan");
	assert.equal(projectPlans(project).find(row => row.name === "shipped").status, "Draft");
});

integration("only verified completion sticks, and only for the exact plan and checklist", async t => {
	const { ctx, cwd, command } = await setup(t);
	const project = projectDirectory(cwd);
	await command("plans", "feature");
	const dir = join(project, "feature");
	const status = () => projectPlans(project)[0].status;
	writeFileSync(join(dir, "PLAN.md"), "design");
	writeFileSync(join(dir, "TODO.md"), "- [x] legacy");
	assert.equal(status(), "Verify");
	await command("build");
	ctx.ui.confirm = async () => false;
	await command("done");
	assert.equal(status(), "Verify");
	ctx.ui.confirm = async () => true;
	await command("done");
	assert.equal(status(), "Done");
	writeFileSync(join(dir, "TODO.md"), "- [x] revised");
	assert.equal(status(), "Verify");
	writeFileSync(join(dir, "TODO.md"), "- [x] revised\n- [ ] more");
	assert.equal(status(), "Started");
	writeFileSync(join(dir, "PLAN.md"), "different");
	assert.equal(status(), "Draft");
});

integration("unsafe picker metadata is isolated and never followed or overwritten", async t => {
	const { cwd, command, notices } = await setup(t);
	const project = projectDirectory(cwd);
	await command("plans", "linked");
	const dir = join(project, "linked");
	writeFileSync(join(dir, "PLAN.md"), "original");
	symlinkSync(join(dir, "PLAN.md"), join(dir, "state.json"));
	await command("build");
	assert.ok(notices.some(message => message.includes("Could not save picker status")));
	assert.equal(readFileSync(join(dir, "PLAN.md"), "utf8"), "original");
	ensureFeature(project, "sibling");
	const rows = projectPlans(project);
	assert.equal(rows.find(row => row.name === "linked").status, "Unavailable");
	assert.equal(rows.find(row => row.name === "sibling").status, "Draft");
});

integration("picker aligns edit ages and active state, highlights matches and adapts action hints", async t => {
	const { pick, project, command, theme } = await picker(t);
	await command("plans", "json-export");
	const now = Date.now() / 1000;
	for (const [name, minutes] of [["json-export", 2], ["日本語", 180], ["long-".repeat(15), 1440], ["docs", 20160]]) {
		ensureFeature(project, name);
		utimesSync(join(project, name), now, now - minutes * 60);
	}
	await pick([(screen, raw, render) => {
		assert.match(screen, /Feature plans/);
		assert.match(screen, /❯ ● json-export +󰏫 Draft +─ +2m │/);
		assert.match(screen, /日本語 +󰏫 Draft +─ +3h │/);
		assert.match(screen, /long-.*1d │/);
		assert.match(screen, /docs +󰏫 Draft +─ +2w │/);
		assert.match(screen, /Ctrl\+R Rename/);
		assert.match(screen, /Ctrl\+X Trash/);
		assert.ok(raw.includes(theme.getBgAnsi("selectedBg")));
		for (const width of [20, 32, 48, 68, 90, 96, 120, 200]) {
			const lines = render(width);
			const expected = Math.min(width, 96);
			assert.equal(lines[0].length, expected);
			assert.equal(lines.at(-2).length, expected);
			assert.ok(lines[0].endsWith("╮") && lines.at(-2).endsWith("╯"));
			assert.ok(lines.slice(1, -2).every(line => line.endsWith("│")));
			assert.doesNotMatch(lines.at(-1), /\.\.\./);
		}
	}, "\x1b[A", (screen, _, render) => {
		assert.match(screen, /❯ − Clear active plan/);
		assert.match(screen, /↵ Clear active plan/);
		assert.match(render(36).join("\n"), /❯ − Clear active plan/);
		assert.doesNotMatch(screen, /Trash/);
	}, ..."PORT", (screen, raw) => {
		assert.match(screen, /1\/4/);
		assert.ok(raw.includes(theme.fg("warning", theme.bold("port"))));
		assert.doesNotMatch(screen, /New feature|Clear active plan/);
	}, "z", screen => {
		assert.match(screen, /0\/4/);
		assert.doesNotMatch(screen, /Trash|↵|Navigate/);
	}, "\x1b"]);
});

integration("global picker distinguishes duplicate project names and scrolls to the last plan", async t => {
	const { pick, project } = await picker(t);
	for (const name of ["repo-aaaaaaaaaaaa", "repo-bbbbbbbbbbbb"]) {
		ensureFeature(join(dirname(project), name), "common");
	}
	for (let i = 0; i < 12; i++) ensureFeature(project, "feature-" + i);
	await pick(["\t", ..."repo", (screen, _, render) => {
		const narrow = render(32).join("\n");
		assert.match(narrow, /aaaa/);
		assert.match(narrow, /bbbb/);
		assert.match(screen, /2\/14/);
		assert.match(screen, /repo-aaaaaaaaaaaa/);
		assert.match(screen, /repo-bbbbbbbbbbbb/);
		assert.match(screen, /↵ Show path/);
		assert.doesNotMatch(screen, /Trash/);
	}, "\x1b"]);
	await pick(["\x1b[A", "\x1b[A", screen => {
		assert.match(screen, /❯ feature-/);
		assert.match(screen, /New feature/);
	}, "\x1b"]);
});

integration("stale selection and replaced Trash targets are refused; restore blocks on links and absent features", async t => {
	const { ctx, project, pick, notices, command, turn, emit } = await picker(t);
	const dir = join(project, "stale");
	ensureFeature(project, "stale");
	await pick([() => renameSync(dir, dir + "-old"), "\r"]);
	assert.match(notices.at(-1), /directory changed/);
	assert.equal(existsSync(dir), false);
	await command("plans", "target");
	const target = join(project, "target");
	ctx.ui.confirm = async () => {
		renameSync(target, target + "-old");
		mkdirSync(target);
		return true;
	};
	await pick(["t", "a", "r", "\x18", "\x1b"]);
	assert.match(notices.at(-1), /directory changed/);
	assert.ok(existsSync(target));
	rmSync(target, { recursive: true });
	emit("session_tree");
	assert.match(turn().sections.plan_files, /unavailable/);
	symlinkSync(dir + "-old", target);
	emit("session_start");
	assert.match(turn().sections.plan_files, /unavailable/);
});

integration("rename follows the active folder, keeping approval only for unchanged plans", async t => {
	const { command, ctx, entries, project, pick, turn, emit, notices } = await picker(t);
	let status;
	ctx.ui.setStatus = (_, value) => { status = value; };
	await command("plans", "auth");
	const dir = join(project, "auth");
	for (const file of ["PLAN.md", "TODO.md", "notes"]) writeFileSync(join(dir, file), file);
	await command("build");
	await pick([..."AUTH", "\x12", screen => assert.match(screen, /Rename: auth/), ..."orize", "\r", screen => {
		assert.match(screen, /AUTH/);
		assert.match(screen, /❯ ● authorize + Approved/);
	}, "\x1b"]);
	assert.equal(status, "BUILD · authorize · Approved");
	assert.equal(existsSync(dir), false);
	for (const file of ["PLAN.md", "TODO.md", "notes"]) assert.equal(readFileSync(join(project, "authorize", file), "utf8"), file);
	emit("session_start");
	const build = turn();
	assert.match(build.note, /User approved/);
	assert.match(build.sections.plan_files, /authorize\/TODO.md/);
	assert.match(build.sections.active_agent, /^build$/m);

	ensureFeature(project, "other");
	const count = entries.length;
	await pick([..."other", "\x12", "\x15", ..."docs", "\r", screen => assert.match(screen, /❯ +docs/), "\x1b"]);
	assert.equal(entries.length, count);
	assert.ok(existsSync(join(project, "docs")));
	await pick([..."authorize", "\x12", () => writeFileSync(join(project, "authorize", "PLAN.md"), "edited"), "d", "\r", "\x1b"]);
	assert.equal(status, "PLAN · authorized · Draft");
	assert.ok(notices.some(msg => msg.includes("PLAN.md changed")));
	assert.match(turn().note, /\+ edited/);
});

integration("rename cancels safely and refuses invalid, occupied, linked and stale targets", async t => {
	const { command, entries, project, pick, notices } = await picker(t);
	await command("plans", "old");
	ensureFeature(project, "taken");
	symlinkSync(join(project, "missing"), join(project, "link"));
	const count = entries.length;
	await pick([..."old", "\x12", "x", "\x1b", "\x12", "\r", "\x1b"]);
	for (const name of ["../bad", "taken", "link"]) {
		await pick([..."old", "\x12", "\x15", ...name, "\r", "\x1b"]);
		assert.match(notices.at(-1), name === "../bad" ? /Use a feature name/ : /already exists/);
	}
	const old = join(project, "old");
	await pick([..."old", "\x12", () => {
		renameSync(old, old + "-moved");
		mkdirSync(old);
	}, "x", "\r", "\x1b"]);
	assert.match(notices.at(-1), /directory changed/);
	assert.ok(existsSync(old));
	assert.equal(existsSync(old + "x"), false);
	assert.equal(entries.length, count);
});

integration("an old branch can scroll its read-only snapshot without restoring files or approval", async t => {
	const { command, ctx, project, pick, entries, notices, emit, turn } = await picker(t);
	let status;
	ctx.ui.setStatus = (_, value) => { status = value; };
	const dir = join(project, "old");
	ensureFeature(project, "old");
	const plan = "Original\x1b[2J\n" + Array.from({ length: 18 }, (_, i) => "step " + i).join("\n");
	writeFileSync(join(dir, "PLAN.md"), plan);
	await command("plans", "old");
	await command("build");
	const branch = entries.length;
	await pick(["\x12", ..."-v2", "\r", "\x1b"]);
	writeFileSync(join(project, "old-v2", "PLAN.md"), "new version");
	entries.length = branch;
	emit("session_tree");
	assert.equal(status, "PLAN · old · Unavailable");
	assert.match(notices.at(-1), /"old".*renamed or deleted.*\/plan open/);
	assert.match(turn().sections.plan_files, /unavailable/);
	const count = entries.length;
	await pick([(screen, raw) => {
		assert.match(screen, /Read-only snapshot · old\/PLAN.md/);
		assert.match(screen, /Original/);
		assert.doesNotMatch(raw, /\x1b\[2J|new version|step 17/);
	}, "x", "\x1b[6~", screen => assert.match(screen, /step 17/), "\x1b"], "plan", "open");
	assert.equal(entries.length, count);
	assert.equal(entries.at(-1).data.approval, undefined);
	assert.equal(existsSync(dir), false);
	await command("todo");
	assert.match(notices.at(-1), /TODO.md is unavailable/);
	await command("plans", "old-v2");
	assert.equal(status, "PLAN · old-v2 · Draft");
	await command("plans", "empty");
	rmSync(join(project, "empty"), { recursive: true });
	await command("plan", "open");
	assert.match(notices.at(-1), /No PLAN.md snapshot saved/);
});

function mockTrash(cwd) {
	writeFileSync(join(cwd, "gio"), '#!/bin/sh\n[ "$#" = 3 ] && [ "$1" = trash ] && [ "$2" = -- ] && /usr/bin/mv "$3" "$0-${3##*/}"\n', { mode: 0o700 });
}

integration("Trash refreshes the picker and preserves search and position across removals", async t => {
	const { ctx, cwd, project, pick, turn } = await picker(t);
	for (const name of ["task-a", "task-b", "task-c", "other"]) {
		ensureFeature(project, name);
		utimesSync(join(project, name), 1, 1);
	}
	mockTrash(cwd);
	ctx.ui.confirm = async () => true;
	await pick([..."TASK", "\x1b[B", "\x18", screen => {
		assert.match(screen, /TASK/);
		assert.match(screen, /2\/3/);
		assert.doesNotMatch(screen, /task-b|other/);
		assert.match(screen, /❯ task-c/);
	}, "\x18", screen => {
		assert.match(screen, /❯ task-a/);
		assert.match(screen, /1\/2/);
	}, "\r"]);
	assert.match(turn().sections.plan_files, /task-a\/PLAN.md/);
	assert.match(turn().sections.active_agent, /^plan$/m);
});

integration("Trash only leaves the managed workflow after successfully removing the active feature", async t => {
	const { ctx, cwd, project, pick, entries, command, notices, turn } = await picker(t);
	await command("plans", "active");
	const dir = join(project, "active");
	writeFileSync(join(dir, "PLAN.md"), "approved");
	await command("build");
	ensureFeature(project, "other");
	const before = entries.length;
	const gio = join(cwd, "gio");
	ctx.ui.confirm = async title => { assert.match(title, /active/); return false; };
	await pick(["a", "\x18", screen => assert.match(screen, /❯ ● active + Approved/), "\x1b"]);
	assert.match(notices.at(-1), /Approved/);
	ctx.ui.confirm = async () => true;
	await pick(["a", "\x18", "\x1b"]);
	assert.match(notices.at(-1), /ENOENT/);
	writeFileSync(gio, '#!/bin/sh\necho "Trash unavailable" >&2\nexit 1\n', { mode: 0o700 });
	await pick(["a", "\x18", screen => assert.match(screen, /❯ ● active + Approved/), "\x1b"]);
	assert.match(notices.at(-1), /Trash unavailable/);
	mockTrash(cwd);
	await pick(["o", "\x18", screen => assert.match(screen, /No matching plans/), "\x1b"]);
	assert.ok(existsSync(join(cwd, "gio-other")));
	assert.equal(entries.length, before);
	assert.ok(entries.findLast(e => e.customType === "active_plan").data.approval);
	assert.ok(existsSync(dir));
	await pick(["\x18", screen => {
		assert.match(screen, /No plans yet/);
		assert.doesNotMatch(screen, /Active|Clear active plan/);
	}, "\x1b"]);
	assert.ok(existsSync(join(cwd, "gio-active")));
	assert.equal(entries.at(-1).data, null);
	assert.equal(turn().sections.plan_files, undefined);
	assert.equal(turn().sections.active_agent, undefined);
	assert.equal(turn().note, undefined);
});
