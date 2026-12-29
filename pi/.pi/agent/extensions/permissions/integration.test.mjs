import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { scope, withDialogs } from "./bridge.ts";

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
	const entries = [], notices = [], prompts = [], answers = [], statuses = [];
	runtime.appendEntry = (customType, data) => entries.push({ type: "custom", customType, data });
	const ctx = {
		cwd, mode: "tui", hasUI: true, isIdle: () => true, sessionManager: { getBranch: () => entries },
		ui: {
			setStatus(key, value) { if (key === "agent-switch") statuses.push(value); }, notify: message => notices.push(message),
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
	const { ExtensionRunner } = await import(join(core, "extensions/runner.js"));
	const runner = new ExtensionRunner(extensions, runtime, cwd, ctx.sessionManager, {});
	runner.createContext = () => ({ ...ctx });
	const check = (toolName, input = {}) => runner.emitToolCall({ type: "tool_call", toolName, input, toolCallId: "direct" });
	const call = async (toolName, input) => !(await check(toolName, input))?.block;
	const edit = async text => { writeFileSync(join(cwd, "edited"), text); await command("permissions", "edit"); };
	function turn(messageType = "user") {
		const sections = {};
		const review = stages.handlers.get("before_agent_start")[0]({ messageType, prompt: "Implement now", systemPromptOptions: { sections } }, ctx);
		return { ...sections, note: review?.message.content };
	}
	const live = () => scope({ events: bus }, ctx);
	return { ctx, entries, notices, prompts, answers, emit, command, check, call, edit, file, bus, permissions,
		statuses, live, turn, extensions, runner, core };
}

integration("active branch, exact session approvals and dangerous commands", async t => {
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
	const count = prompts.length;
	answers.push("Allow once", "Reject");
	assert.equal(await risky(), true);
	assert.equal(await risky(), false);
	assert.equal(prompts.length, count + 2);
	for (const prompt of prompts.slice(count)) assert.deepEqual(prompt.options, ["Reject", "Allow once"]);
	ctx.hasUI = false;
	assert.equal(await risky(), false);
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
	await setImmediate(); // Let the runner reach the permission dialog.
	assert.equal(prompts.length, 3);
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
		const launch = { role, ctx, label: "Verify export", generation: scope({ events: bus }, ctx).generation };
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

integration("selection gates actual direct calls in either hook order, even with YOLO or a cached grant", async t => {
	const { command, call, answers, statuses, live, turn, extensions, ctx, notices } = await setup(t);
	const write = { path: "src", content: "implementation" };
	await command("yolo", "off");
	answers.push("Allow exact action for session");
	assert.ok(await call("write", write));
	await command("plans", "example");
	const { plan, todo } = live();
	assert.equal(statuses.at(-1), "PLAN · example · Draft");
	assert.ok(notices.at(-1).includes(plan));
	assert.ok(!existsSync(plan) && !existsSync(todo));
	assert.match(turn().active_agent, /^plan$/m);
	for (const yolo of ["off", "on"]) {
		await command("yolo", yolo);
		for (const [name, args] of [
			["write", write], ["edit", { path: todo }], ["write", { path: todo }], ["edit", { path: "../other" }],
			["bash", { command: "ls | pwsh" }], ["subagent", { agent: "worker" }],
			["subagent", { agent: "worker", sessionId: "worker-existing" }],
		]) assert.equal(await call(name, args), false, name);
		assert.ok(await call("write", { path: plan, content: "draft" }));
		assert.ok(await call("bash", { command: "git log | head" }));
		for (const name of ["codemode", "browser_open", "browser_read", "browser_act", "questionnaire"]) {
			assert.ok(await call(name), name);
		}
		assert.equal(await call("unknown"), yolo === "on");
		assert.ok(await call("subagent", { agent: "explorer" }));
		extensions.reverse();
	}
	writeFileSync(plan, "draft");
	await command("agent", "build");
	assert.equal(live().phase, "Draft");
	ctx.isIdle = () => false;
	await command("build");
	await command("plans", "other");
	assert.equal(live().phase, "Draft");
	assert.equal(live().plan, plan);
});

integration("a real nested tool dispatch cannot reuse Build after an external edit", async t => {
	const { command, live, core, runner, statuses, turn } = await setup(t);
	await command("plans", "nested");
	const { plan, todo } = live();
	writeFileSync(plan, "old");
	await command("build");
	turn();
	const { AgentSession } = await import(join(core, "agent-session.js"));
	// Use Pi's actual nested runner, validation and hooks. No model or real shell.
	const execute = t.mock.fn(async () => ({ content: [], details: {} }));
	const tools = ["bash", "write"].map(name => ({ name, execute, parameters: {
		type: "object", properties: { [name === "bash" ? "command" : "path"]: { type: "string" } },
	} }));
	const session = Object.assign(Object.create(AgentSession.prototype), {
		_extensionRunner: runner, _getCallableTools: () => tools, _emit() {},
		agent: { state: { messages: [{ role: "assistant" }], tools } },
		settingsManager: { getImageAutoResize: () => false }, _limitsModel: () => undefined,
	});
	runner.executeToolFn = session._executeNestedToolCall.bind(session);
	const wrapper = runner.createToolContext("wrapper");
	const write = () => wrapper.executeTool("write", { path: todo });
	assert.equal((await write()).isError, false);
	writeFileSync(plan, "new");
	const result = await write();
	assert.match(result.result.content[0].text, /Plan can edit only/);
	assert.equal((await wrapper.executeTool("bash", { command: "git log | head" })).isError, false);
	assert.equal((await wrapper.executeTool("bash", { command: "sudo test" })).isError, true);
	assert.equal(execute.mock.callCount(), 2);
	assert.equal(statuses.at(-1), "PLAN · nested · Draft");
	assert.match(turn().note, /\+ new/);
	assert.equal(turn().note, undefined);
});

integration("approval notices are separate from branch authorization, including legacy records and repair", async t => {
	const { command, entries, turn, emit, live, call, statuses } = await setup(t);
	await command("plans", "feature");
	const { plan, todo } = live();
	const saved = entries.findLast(e => e.customType === "active_plan").data;
	for (const invalid of [null, " \n", "x".repeat(65537)]) {
		if (invalid !== null) writeFileSync(plan, invalid);
		await command("build");
		assert.equal(live().phase, invalid?.length > 65536 ? "Unavailable" : "Draft");
	}
	writeFileSync(plan, "approved text");
	await command("build");
	const generation = live().generation;
	assert.equal(turn("custom").note, undefined);
	assert.match(turn().note, /User approved/);
	assert.equal(turn().note, undefined);
	writeFileSync(plan, "approved text");
	writeFileSync(todo, "- [ ] verify");
	assert.equal(live().generation, generation);
	const leaf = entries.length;
	await command("plans", "second");
	writeFileSync(live().plan, "approved text");
	assert.equal(live().phase, "Draft");
	entries.length = leaf;
	await emit("session_tree");
	assert.equal(statuses.at(-1), "BUILD · feature · Approved");
	assert.equal(turn().note, undefined);
	assert.ok(await call("write", { path: "src" }));
	assert.equal(readFileSync(todo, "utf8"), "- [ ] verify");
	const dir = join(plan, "..");
	renameSync(dir, dir + "-old");
	assert.equal(await call("bash", { command: "pwd" }), false);
	assert.equal(live().phase, "Unavailable");
	for (const name of ["codemode", "browser_open", "unknown"]) assert.equal(await call(name), false);
	assert.ok(await call("read", { path: "src" }));
	renameSync(dir + "-old", dir);
	await emit("session_start");
	assert.equal(live().phase, "Draft");
	await command("build");
	unlinkSync(plan);
	assert.equal(await call("write", { path: "src" }), false);
	assert.match(turn().note, /removed/);
	writeFileSync(plan, "approved text");
	entries.push({ type: "custom", customType: "active_agent", data: { name: "build" } },
		{ type: "custom", customType: "active_plan", data: { project: saved.project, name: saved.name, approval: "legacy" } });
	await emit("session_tree");
	assert.equal(live().role, "plan");
	assert.equal(await call("write", { path: "src" }), false);
});

integration("queued and pending approvals cannot survive an observed edit or an identical reapproval", async t => {
	const { command, live, answers, prompts, call } = await setup(t);
	await command("plans", "queue");
	const plan = live().plan;
	writeFileSync(plan, "original");
	await command("yolo", "off");
	const ask = () => call("custom", { key: 1 });
	for (const replace of [false, true]) {
		await command("build");
		const wait = Promise.withResolvers();
		answers.push(wait.promise);
		const count = prompts.length;
		const pending = [ask(), ask()];
		await setImmediate();
		assert.equal(prompts.length, count + 1);
		if (replace) {
			await command("plan");
			await command("build");
		} else writeFileSync(plan, "changed");
		wait.resolve("Allow exact action for session");
		assert.deepEqual(await Promise.all(pending), [false, false]);
		assert.equal(prompts.length, count + 1);
		assert.equal(live().phase, replace ? "Approved" : "Draft");
		assert.equal(await ask(), false);
	}
});

integration("children inherit the managed ceiling and an old worker stays stale after reapproval", async t => {
	const { command, live, bus, ctx, emit, answers, prompts } = await setup(t);
	function launch(role) {
		const child = new EventEmitter();
		child.connected = true;
		child.send = msg => child.emit("reply", msg.allowed);
		const launch = { role, ctx, label: "check", generation: live().generation };
		bus.emit("permissions:launch", launch);
		t.after(launch.attach(child));
		return async (tool, command = "git log | head", path = "src") => {
			const response = once(child, "reply");
			child.emit("message", { permissionRequest: "id", tool, command, path, fingerprint: tool });
			return (await response)[0];
		};
	}
	await command("plans", "delegate");
	await command("yolo", "off");
	for (const role of ["explorer", "reviewer"]) {
		const child = launch(role);
		assert.ok(await child("grep"));
		assert.ok(await child("bash"));
		assert.equal(await child("bash", "pwsh"), false);
		assert.equal(await child("write"), false);
		assert.equal(await child("edit", undefined, live().plan), false);
		answers.push("Allow once", "Reject");
		assert.ok(await child("bash", "sudo test"));
		assert.equal(await child("bash", "sudo test"), false);
		assert.deepEqual(prompts.at(-1).options, ["Reject", "Allow once"]);
	}
	writeFileSync(live().plan, "design");
	const wait = Promise.withResolvers();
	answers.push(wait.promise);
	const pending = launch("explorer")("bash", "sudo test");
	await setImmediate();
	assert.equal(prompts.length, 5);
	await command("build");
	wait.resolve("Allow once");
	assert.equal(await pending, false);
	const worker = launch("worker");
	for (const yolo of ["off", "on"]) {
		await command("yolo", yolo);
		assert.equal(await worker("write", undefined, live().todo), false);
		assert.equal(await worker("edit", undefined, live().plan), false);
		assert.ok(await worker("write"));
	}
	assert.equal(prompts.length, 5);
	await command("agent", "plan");
	assert.equal(await worker("write"), false);
	await command("build");
	assert.equal(await worker("write"), false);
	const next = launch("worker");
	assert.ok(await next("write"));
	await emit("session_shutdown");
	assert.equal(await next("write"), false);
});

integration("completion rechecks documents and confirmation; clearing and reopening do not restore approval", async t => {
	const { command, ctx, live, emit, turn, statuses } = await setup(t);
	await command("plans", "close");
	const { plan, todo } = live();
	writeFileSync(plan, "design");
	await command("build");
	const confirm = t.mock.fn(async () => true);
	ctx.ui.confirm = confirm;
	for (const invalid of [null, "", "~~~\n- [x] example\n~~~", "- [x] one\n  - [ ] two", "x".repeat(65537)]) {
		if (invalid !== null) writeFileSync(todo, invalid);
		await command("done");
	}
	unlinkSync(todo);
	symlinkSync(plan, todo);
	await command("done");
	unlinkSync(todo);
	writeFileSync(todo, "- [X] verified");
	ctx.hasUI = false;
	await command("done");
	await command("agent", "none");
	assert.equal(confirm.mock.callCount(), 0);
	assert.equal(live().phase, "Approved");
	ctx.hasUI = true;
	ctx.ui.confirm = async () => false;
	await command("done");
	await command("agent", "none");
	assert.equal(live().phase, "Approved");
	for (const file of [todo, plan]) {
		ctx.ui.confirm = async (_, details) => {
			assert.match(details, /1\/1/);
			writeFileSync(file, readFileSync(file, "utf8") + "\n");
			return true;
		};
		await command("done");
		assert.equal(live().phase, file === todo ? "Approved" : "Draft");
	}
	await command("build");
	ctx.ui.confirm = confirm;
	await command("done");
	assert.equal(statuses.at(-1), undefined);
	await emit("session_tree");
	assert.equal(turn().plan_files, undefined);
	assert.equal(live().role, "default");
	assert.ok(existsSync(todo) && existsSync(plan));
	await command("plans", "close");
	assert.equal(live().phase, "Draft");
	await command("agent", "none");
	assert.ok(existsSync(todo) && existsSync(plan));
	await command("build");
	assert.equal(live().role, "build");
	assert.equal(live().phase, undefined);
});

integration("missing or failed workflow provider does not fall back to YOLO", async t => {
	const { bus, call } = await setup(t);
	bus.clear();
	assert.equal(await call("bash", { command: "pwd" }), false);
	const log = t.mock.method(console, "error", () => {});
	bus.on("permissions:scope", () => { throw new Error("unavailable"); });
	assert.equal(await call("write", { path: "src" }), false);
	assert.equal(log.mock.callCount(), 1);
});

integration("headless child cannot change policy or grant itself access without IPC", async t => {
	const { permissions, call } = await setup(t, defaults, true);
	assert.equal(permissions.commands.size, 0);
	assert.equal(await call("read", { path: "PLAN.md" }), false);
});
