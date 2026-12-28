import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { withDialogs } from "./bridge.ts";

const install = process.env.PI_MANAGED_INSTALL_ROOT ?? join(homedir(), ".pi/agent/install");
const current = join(install, "current-version");
const integration = existsSync(current) ? test : test.skip;
const source = resolve(import.meta.dirname, "../..");
const defaults = readFileSync(join(source, "permissions.json"), "utf8");

async function setup(t, config = defaults, child = false) {
	const dir = mkdtempSync(join(tmpdir(), "pi-permissions-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const cwd = join(dir, "repo"), file = join(cwd, "permissions.json"), editor = join(dir, "test editor");
	mkdirSync(cwd);
	writeFileSync(file, config);
	writeFileSync(editor, '#!/bin/sh\n[ "$1" = "$PWD/permissions.json" ] || exit 1\ncat edited > "$1"\n', { mode: 0o700 });
	symlinkSync(file, join(dir, "permissions.json"));
	symlinkSync(join(source, "agents"), join(dir, "agents"));
	for (const [key, value] of Object.entries({ PI_CODING_AGENT_DIR: dir, EDITOR: editor, XDG_STATE_HOME: dir, PI_IS_SUBAGENT: child ? "1" : "" })) {
		const previous = process.env[key];
		t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
		process.env[key] = value;
	}
	const core = join(install, "releases", readFileSync(current, "utf8").trim(), "node_modules/@earendil-works/pi-coding-agent/dist/core");
	const { loadExtensions } = await import(join(core, "extensions/loader.js"));
	const { createEventBus } = await import(join(core, "event-bus.js"));
	const bus = createEventBus();
	const { extensions, errors, runtime } = await loadExtensions([
		join(source, "extensions/agent-switch.ts"), join(import.meta.dirname, "index.ts"),
	], cwd, bus);
	assert.deepEqual(errors, []);
	const [stages, permissions] = extensions;
	assert.ok(!permissions.handlers.has("before_agent_start"));
	assert.equal(permissions.tools.size, 0);
	const entries = [], notices = [], prompts = [], answers = [];
	runtime.appendEntry = (customType, data) => entries.push({ type: "custom", customType, data });
	const ctx = {
		cwd, mode: "tui", hasUI: true, isIdle: () => true, sessionManager: { getBranch: () => entries },
		ui: {
			setStatus() {}, notify: message => notices.push(message),
			custom: make => new Promise(done => make({ stop() {}, start() {}, requestRender() {} }, {}, {}, done)),
			select: async (title, options, opts) => {
				prompts.push({ title, options, opts });
				return answers.shift();
			},
		},
	};
	const emit = async name => {
		for (const ext of extensions) for (const handler of ext.handlers.get(name) ?? []) await handler({}, ctx);
	};
	await emit("session_start");
	const command = (name, args = "") => (permissions.commands.get(name) ?? stages.commands.get(name)).handler(args, ctx);
	const check = (toolName, input = {}) => permissions.handlers.get("tool_call")[0]({ toolName, input, parentToolCallId: "nested" }, ctx);
	const call = async (toolName, input) => !(await check(toolName, input))?.block;
	const edit = async text => { writeFileSync(join(cwd, "edited"), text); await command("permissions", "edit"); };
	return { ctx, entries, notices, prompts, answers, emit, command, check, call, edit, file, bus, permissions };
}

integration("nested calls, active branch, exact session approvals and dangerous commands", async t => {
	const { notices, prompts, answers, call, command, entries, emit, ctx, file } = await setup(t);
	await command("permissions");
	assert.match(notices.at(-1), /default · YOLO on .*permissions.json/s);
	const write = content => call("write", { path: "src", content });
	assert.equal(await write("foo"), true);
	assert.equal(await call("write", { path: file, content: "override" }), false);
	const start = entries.length;
	await command("yolo", "off");
	answers.push("Allow exact action for session");
	assert.equal(await write("foo"), true);
	assert.equal(await write("foo"), true);
	assert.equal(prompts.length, 1);
	assert.equal(await write("bar"), false);
	await emit("session_tree");
	assert.equal(await write("foo"), false);
	entries.length = start;
	await emit("session_tree");
	assert.equal(await write("foo"), true);
	const risky = () => call("bash", { command: "ls; sudo example" });
	answers.push("Allow once", "Reject");
	assert.equal(await risky(), true);
	assert.equal(await risky(), false);
	assert.deepEqual(prompts.at(-1).options, ["Reject", "Allow once"]);
	ctx.hasUI = false;
	assert.equal(await risky(), false);
	ctx.hasUI = true;
	await command("plan", "example");
	const { project, name } = entries.findLast(e => e.customType === "active_plan").data;
	assert.equal(await call("write", { path: join(project, name, "PLAN.md") }), true);
	assert.equal(await write("foo"), false);
	answers.push("Allow once");
	assert.equal(await risky(), false);
	assert.equal(answers.length, 1);
});

integration("invalid startup blocks mutations, editor follows Stow and reloads valid changes only", async t => {
	const { call, notices, edit, command, answers } = await setup(t, "{");
	assert.match(notices.at(-1), /Read-only fallback/);
	assert.equal(await call("read"), true);
	assert.equal(await call("bash", { command: "ls" }), false);
	await edit(defaults);
	assert.match(notices.at(-1), /YOLO on/);
	await command("yolo");
	const write = () => call("write", { path: "src" });
	answers.push("Allow exact action for session");
	assert.equal(await write(), true);
	await edit("{}");
	assert.match(notices.at(-1), /Keeping last valid/);
	assert.equal(await write(), false);
	assert.equal(await call("bash", { command: "ls" }), true);
	await edit(JSON.stringify({ ...JSON.parse(defaults), bash: { ls: "deny" } }));
	await command("yolo", "on");
	assert.equal(await call("bash", { command: "ls" }), false);
});

integration("denials distinguish unavailable config, explicit policy, rejection and missing UI without echoing payloads", async t => {
	const { check, ctx, file, emit, answers, edit } = await setup(t, "{");
	assert.match((await check("codemode")).reason, /Invalid permissions.json.*Read-only fallback/);
	unlinkSync(file);
	await emit("session_start");
	assert.match((await check("bash", { command: "ls" })).reason, /Missing permissions.json.*reload/);
	writeFileSync(file, defaults);
	await edit(defaults);
	assert.match((await check("powershell")).reason, /tools.powershell/);
	assert.match((await check("write", { path: file })).reason, /protected/);
	assert.match((await check("bash", { command: "pwsh test" })).reason, /deny rule: pwsh/);
	const command = { command: "sudo confidential" };
	answers.push("Reject");
	const result = await check("bash", command);
	assert.equal(result.block, true);
	assert.match(result.reason, /User rejected/);
	assert.doesNotMatch(result.reason, /confidential/);
	assert.match((await check("bash", command)).reason, /dismissed/);
	ctx.hasUI = false;
	assert.match((await check("bash", command)).reason, /no UI/);
});

integration("exact approvals never follow redirected links or race an editor save", async t => {
	const { call, command, ctx, prompts, answers } = await setup(t);
	await command("yolo", "off");
	const link = join(ctx.cwd, "redirect");
	const dest = join(ctx.cwd, "first"), second = join(ctx.cwd, "second");
	writeFileSync(dest, "");
	writeFileSync(second, "");
	const write = () => call("write", { path: link, content: "example" });
	symlinkSync(dest, link);
	answers.push("Allow exact action for session");
	assert.equal(await write(), true);
	assert.match(prompts.at(-1).title, /write 7 bytes/);
	unlinkSync(link);
	symlinkSync(second, link);
	assert.equal(await write(), false);
	const wait = Promise.withResolvers();
	answers.push(wait.promise);
	const result = write();
	unlinkSync(link);
	symlinkSync(dest, link);
	wait.resolve("Allow once");
	assert.equal(await result, false);
});

integration("parent serializes child dialogs, rejects cancellation and trusts launch roles", async t => {
	const { bus, ctx, prompts, answers, command } = await setup(t);
	function connect(role) {
		const child = new EventEmitter();
		child.connected = true;
		child.send = msg => child.emit("reply", msg.allowed);
		const launch = { role, ctx, label: "Verify export" };
		bus.emit("permissions:launch", launch);
		t.after(launch.attach(child));
		return async id => {
			const response = once(child, "reply");
			child.emit("message", { permissionRequest: id, tool: "bash", role: "build", command: "sudo test", fingerprint: id });
			return (await response)[0];
		};
	}
	assert.equal(await connect("reviewer")("1"), false);
	const first = connect("worker"), second = connect("worker");
	const wait = Promise.withResolvers();
	answers.push(wait.promise, "Allow once");
	const pending = [first("1"), second("2")];
	ctx.ui.confirm = t.mock.fn(async () => true);
	const browser = withDialogs({ events: bus }, ctx).ui.confirm("Browser approval", "Allow?");
	assert.equal(prompts.length, 1);
	assert.match(prompts[0].title, /worker · Verify export/);
	assert.equal(ctx.ui.confirm.mock.callCount(), 0);
	wait.resolve(undefined);
	assert.deepEqual(await Promise.all(pending), [false, true]);
	assert.equal(await browser, true);
	assert.equal(ctx.ui.confirm.mock.callCount(), 1);
	assert.equal(prompts.length, 2);
	await command("yolo", "off");
	assert.equal(await second("3"), false);
});

integration("headless child cannot change policy or grant itself access without IPC", async t => {
	const { permissions, call } = await setup(t, defaults, true);
	assert.equal(permissions.commands.size, 0);
	assert.equal(await call("read", { path: "PLAN.md" }), false);
});
