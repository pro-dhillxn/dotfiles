import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { planDiff, projectDirectory, validName } from "./documents.ts";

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

integration("Pi loads the commands, restores the branch, patches only the stage and opens exact paths", async t => {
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
		cwd, mode: "tui", isIdle: () => true, sessionManager: { getBranch: () => entries },
		ui: {
			setStatus() {}, notify: msg => notices.push(msg), select: async msg => { notices.push(msg); },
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
	await command("todo");
	assert.match(notices.at(-1), /No active plan/);
	await command("plan");
	assert.match(notices.at(-1), /No plans exist/);
	assert.equal(turn().sections.active_agent, undefined);
	await command("plan", "json-export");
	const plan = join(projectDirectory(cwd), "json-export", "PLAN.md");
	const todo = join(dirname(plan), "TODO.md");
	assert.ok(turn().sections.plan_files.includes(plan));
	await command("build");
	assert.match(notices.at(-1), /No PLAN.md/);
	const write = { toolName: "write", input: { path: plan } };
	assert.equal(emit("tool_call", write), undefined);
	assert.equal(emit("tool_call", { toolName: "edit", input: { path: todo } }).block, true);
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
	assert.match(turn().note, /Confirm the changes/);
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
	ctx.ui.select = async (_, items) => items.find(item => item.includes("Deselect"));
	await command("plans");
	assert.equal(turn().sections.plan_files, undefined);
	await command("build");
	assert.equal(turn().note, undefined);
	assert.equal(existsSync(join(cwd, "PLAN.md")), false);
});
