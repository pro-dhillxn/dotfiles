import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

// Resolve the same host packages that Pi supplies to extensions without installing a second copy.
const root = process.env.PI_MANAGED_INSTALL_ROOT ?? join(homedir(), ".pi/agent/install");
const current = join(root, "current-version");
const integration = existsSync(current) ? test : test.skip;
if (existsSync(current)) {
	const parentURL = pathToFileURL(join(root, "releases", readFileSync(current, "utf8").trim(), "package.json")).href;
	registerHooks({ resolve(name, context, next) {
		return next(name, name.startsWith("@earendil-works/") || name === "typebox" ? { ...context, parentURL } : context);
	} });
}

const astra = { provider: "cloud", id: "astra", baseUrl: "https://cloud.example", reasoning: true, contextWindow: 200000 };
const basalt = { ...astra, provider: "basalt", id: "qwen4", thinkingLevelMap: { minimal: null, medium: null } };
const models = [astra, basalt, { ...basalt, provider: "local-qwen4" }];
const ctx = {
	model: astra, thinkingLevel: "high", scopedModels: models.map(model => ({ model })),
	modelRegistry: {
		getAvailable: () => models, isUsingOAuth: () => false,
		find: (provider, id) => models.find(m => m.provider === provider && m.id === id),
	},
	sessionManager: { getBranch: () => [], getSessionId: () => "parent" },
};

integration("mixed launches respect separate slots and recheck policy", async () => {
	const { scheduler } = await import("./launch.ts");
	const schedule = scheduler(() => 1);
	const lock = Promise.withResolvers();
	const started = [];
	let mode = "auto";
	const run = model => schedule(ctx, undefined, { model }, "", () => mode, async child => {
		started.push(child.provider);
		await lock.promise;
	});
	const launches = [run("basalt/qwen4"), run("local-qwen4/qwen4"), run("cloud/astra"), run("cloud/astra")];
	assert.deepEqual(started, ["basalt", "cloud"]);
	mode = "ask";
	lock.resolve();
	const results = await Promise.allSettled(launches);
	assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected", "fulfilled", "rejected"]);
	assert.deepEqual(started, ["basalt", "cloud"]);
});

integration("tool passes the effective model, budget and thinking to a mock pi, including after reload", async t => {
	const dir = mkdtempSync(join(tmpdir(), "pi-children-"));
	const { PATH, PI_CODING_AGENT_DIR } = process.env;
	t.after(() => {
		process.env.PATH = PATH;
		if (PI_CODING_AGENT_DIR) process.env.PI_CODING_AGENT_DIR = PI_CODING_AGENT_DIR;
		else delete process.env.PI_CODING_AGENT_DIR;
		rmSync(dir, { recursive: true, force: true });
	});
	process.env.PI_CODING_AGENT_DIR = process.env.PATH = dir;
	writeFileSync(join(dir, "pi"), `#!${process.execPath}
	const arg = flag => process.argv[process.argv.indexOf(flag) + 1];
	const [provider, model] = arg('--model').split('/');
	const text = 'Completed: ' + [provider, model, arg('--thinking'), process.env.PI_CHILD_TARGET, arg('--tools')].join(' ');
	const message = { role: 'assistant', timestamp: Date.now(), provider, model, stopReason: 'stop', content: [{type:'text', text}] };
	require('node:fs').appendFileSync(arg('--session'), JSON.stringify({ type:'message', message }) + '\\n');
	console.log(JSON.stringify({ type:'message_end', message }));`, { mode: 0o700 });
	const { default: subagents } = await import("./index.ts");
	const ui = { notify() {}, select: async () => undefined };
	const context = { ...ctx, cwd: dir, hasUI: true, ui };
	let tool, command, refresh;
	let workflow = { role: "default", generation: 0 };
	function reload() {
		subagents({
			events: { on() {}, emit(name, request) {
				if (name === "permissions:scope") request.result = workflow;
				if (name === "research:launch") request.attach = () => async () => {};
			} }, registerShortcut() {}, registerCommand: (_, c) => command = c,
			getActiveTools: () => ["browser_open", "browser_read"],
			registerTool: definition => tool = definition,
			on: (event, handler) => {
				if (event === "session_start") handler({}, context);
				if (event === "before_agent_start") refresh = handler;
			},
		});
	}
	reload();
	assert.deepEqual(tool.parameters.properties.model.enum, ["cloud/astra", "basalt/qwen4", "local-qwen4/qwen4"]);
	assert.deepEqual(tool.parameters.required, ["agent", "task"]);
	const run = args => tool.execute("id", { agent: "explorer", task: "check", ...args }, undefined, undefined, context);
	await command.handler("auto", context);
	// Changing stages must not replace the provider tool schema or grant Plan worker access.
	const original = tool;
	workflow = { role: "plan", phase: "Draft", generation: 1 };
	refresh({}, context);
	assert.equal(tool, original);
	await assert.rejects(run({ agent: "worker" }), /Worker is unavailable/);
	for (const agent of ["explorer", "reviewer"]) {
		assert.match((await run({ agent })).content[0].text, /read,find,grep,ls,bash,browser_open,browser_read$/);
	}
	workflow = { ...workflow, phase: "Unavailable" };
	assert.match((await run({})).content[0].text, /read,find,grep,ls$/);
	workflow = { role: "default", generation: 2 };
	const first = await run({ model: "basalt/qwen4", thinking: "medium" });
	assert.match(first.content[0].text, /medium → low.*\n.*\nCompleted: basalt qwen4 low 32768/);
	const { sessionId } = first.details;
	reload();
	assert.match((await run({ sessionId })).content[0].text, /Completed: basalt qwen4 high 32768/);
	context.scopedModels = [];
	await assert.rejects(run({ sessionId }), /unavailable/);
	assert.match((await run({ sessionId, model: "cloud/astra", thinking: "max" })).content[0].text, /Completed: cloud astra high 65536/);
	assert.match((await run({ sessionId })).content[0].text, /Completed: cloud astra high/);
	await command.handler("ask", context);
	await assert.rejects(run({}), /not approved/);
	context.hasUI = false;
	await assert.rejects(run({}), /not approved/);
	context.hasUI = true;
	context.scopedModels = ctx.scopedModels;
	context.thinkingLevel = "low";
	const answers = ["Change model", "basalt/qwen4", "high · above parent"];
	ui.select = async (_, options) => {
		const answer = answers.shift();
		assert.ok(options.includes(answer));
		if (!answers.length) assert.ok(!options.includes("medium"));
		return answer;
	};
	assert.match((await run({})).content[0].text, /Completed: basalt qwen4 high 32768/);
	// Even with the same role, reapproval invalidates the queued launch.
	workflow = { role: "build", phase: "Approved", generation: 3 };
	ui.select = async (_, options) => {
		workflow = { ...workflow, generation: 4 };
		return options[0];
	};
	await assert.rejects(run({ agent: "worker" }), /Workflow changed/);
	assert.equal(context.model, astra);
	assert.equal(context.thinkingLevel, "low");
	await command.handler("off", context);
	await assert.rejects(run({}), /disabled/);
});

integration("Ctrl+O expands and collapses browser output in a fullscreen subagent", async t => {
	const { Session, Viewer } = await import("./viewer.ts");
	const { matchesKey } = await import("@earendil-works/pi-tui");
	const { initTheme } = await import("@earendil-works/pi-coding-agent");
	initTheme("dark", false);
	const theme = { fg: (_, s) => s, bg: (_, s) => s, bold: s => s };
	const dir = mkdtempSync(join(tmpdir(), "pi-overlay-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const viewer = new Viewer();
	const live = viewer.start(new Session(join(dir, "explorer-test.jsonl")), "Check page", "low", astra);
	const call = { type: "toolCall", name: "browser_open", id: "page", arguments: { url: "https://example.org" } };
	const text = "page line\n".repeat(20) + "end of page";
	live.event({ type: "message_end", message: { role: "assistant", content: [call], stopReason: "toolUse", timestamp: Date.now() } });
	live.event({ type: "message_end", message: { role: "toolResult", toolCallId: call.id, toolName: call.name,
		content: [{ type: "text", text }], timestamp: Date.now() } });
	const tui = { terminal: { rows: 40 }, requestRender() {} };
	const keys = { matches: (data, action) => action === "app.tools.expand" && matchesKey(data, "ctrl+o") };
	let overlay;
	await viewer.open({
		...ctx, mode: "tui", cwd: dir, sessionManager: { ...ctx.sessionManager, getCwd: () => dir },
		ui: { getToolsExpanded: () => false, custom: make => {
			overlay = make(tui, theme, keys, () => overlay.dispose());
		} },
	}, dir, "auto");
	overlay.handleInput("\r");
	const render = () => overlay.render(100).join("\n");
	assert.match(render(), /page line/);
	assert.doesNotMatch(render(), /end of page/);
	overlay.handleInput("\x0f");
	assert.match(render(), /end of page/);
	overlay.handleInput("\x0f");
	assert.doesNotMatch(render(), /end of page/);
});

integration("mouse wheel scrolls the hovered subagent pane without scrolling the parent", async t => {
	const { Viewer } = await import("./viewer.ts");
	const { TuiAltScreen } = await import("@earendil-works/pi-tui");
	const { initTheme } = await import("@earendil-works/pi-coding-agent");
	initTheme("dark", false);
	const dir = mkdtempSync(join(tmpdir(), "pi-overlay-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	for (const [role, title, timestamp] of [["explorer", "First child", 2], ["reviewer", "Second child", 1]]) {
		const message = { role: "user", timestamp, content: `${"child line\n".repeat(60)}end of ${role}` };
		const entries = [{ type: "session_info", name: title }, { type: "message", message }];
		writeFileSync(join(dir, `${role}-test.jsonl`), entries.map(entry => JSON.stringify(entry)).join("\n"));
	}
	let input;
	const terminal = { columns: 160, rows: 20, start: onInput => { input = onInput; },
		write() {}, hideCursor() {}, showCursor() {}, stop() {} };
	const tui = new TuiAltScreen(terminal, false, undefined, { wheelScrollLines: 3 });
	tui.addChild({ render: () => Array(60).fill("parent line"), invalidate() {} });
	tui.start();
	t.after(() => tui.stop({ preserveScreen: true }));
	const theme = { fg: (_, s) => s, bg: (_, s) => s, bold: s => s };
	const viewer = new Viewer();
	await viewer.open({
		...ctx, mode: "tui", cwd: dir, getContextUsage: () => undefined,
		sessionManager: { ...ctx.sessionManager, getCwd: () => dir, getLeafId: () => null, getEntries: () => [], getSessionName: () => undefined },
		ui: { getToolsExpanded: () => false, custom: (make, { overlayOptions }) => {
			const overlay = make(tui, theme, { matches: () => false }, () => {
				handle.hide();
				overlay.dispose();
			});
			const handle = tui.showOverlay(overlay, overlayOptions);
		} },
	}, dir, "auto");
	const frame = () => {
		tui.renderNow();
		return tui.getScreenLines().join("\n");
	};
	const wheel = (direction, column) => input(`\x1b[<${direction === "up" ? 64 : 65};${column};6M`);
	assert.match(frame(), /end of explorer/);
	assert.doesNotMatch(frame(), /\/1M|NaN|Infinity/);
	const parentTop = tui.viewportTop;
	wheel("up", 90);
	const preview = frame();
	assert.match(preview, /explorer +First child/);
	assert.doesNotMatch(preview, /end of explorer/);
	assert.equal(tui.viewportTop, parentTop);
	wheel("down", 90);
	assert.match(frame(), /end of explorer/);

	wheel("down", 10);
	assert.match(frame(), /end of reviewer/);
	input("\r");
	assert.match(frame(), /Esc List/);
	wheel("up", 10);
	assert.doesNotMatch(frame(), /end of reviewer/);
	wheel("down", 10);
	assert.match(frame(), /end of reviewer/);

	input("\x1b");
	terminal.columns = 100;
	frame();
	wheel("up", 90);
	assert.match(frame(), /› . Explorer +First child/);
	assert.equal(tui.viewportTop, parentTop);
});

integration("overlay totals survive streaming, completion, resume and incomplete failure logs", async t => {
	const { Session, Viewer } = await import("./viewer.ts");
	const { visibleWidth } = await import("@earendil-works/pi-tui");
	const { initTheme } = await import("@earendil-works/pi-coding-agent");
	initTheme("dark", false);
	const dir = mkdtempSync(join(tmpdir(), "pi-overlay-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "explorer-test.jsonl");
	const usage = n => ({ totalTokens: n, input: 1, output: 1, cacheRead: n - 2, cacheWrite: 0, cost: { total: n / 100 } });
	const assistant = n => ({ role: "assistant", provider: "cloud", model: "astra", content: [{ type: "text", text: "Completed: ok" }],
		timestamp: Date.now(), stopReason: "stop", usage: usage(n) });
	const append = entry => appendFileSync(file, JSON.stringify(entry) + "\n");
	let overlay, leaf = 1;
	const getEntries = t.mock.fn(() => [{ type: "message", message: assistant(100) }, { type: "usage", usage: usage(10 * leaf) }]);
	const tui = { terminal: { rows: 18 }, requestRender() {} };
	const theme = { fg: (_, s) => s, bg: (_, s) => s, bold: s => s };
	const context = {
		...ctx, mode: "tui", cwd: dir, getContextUsage: () => ({ tokens: 99, contextWindow: 200000 }),
		sessionManager: { ...ctx.sessionManager, getCwd: () => dir, getLeafId: () => leaf, getEntries, getSessionName: () => "project" },
		ui: { getToolsExpanded: () => false, custom: make => {
			overlay = make(tui, theme, { matches: () => false }, () => overlay.dispose());
		} },
	};
	const viewer = new Viewer();
	viewer.footerData = {
		data: { getGitBranch: () => "main", getExtensionStatuses: () => new Map([["agent-switch", "Build"]]) },
		changes: { added: 12, removed: 3 },
	};
	const render = () => overlay.render(100).join("\n");
	const wide = () => overlay.render(160).join("\n");
	const totals = (parent, children) => {
		const bar = overlay.render(160).at(-3);
		assert.ok(bar.includes(`${parent} parent + ${children} children · ${parent + children} total · est. $${((parent + children) / 100).toFixed(2)}`), bar);
	};
	await viewer.open(context, dir, "auto");
	assert.match(render(), /^─{100}\n +No subagents/);
	assert.match(overlay.render(160).at(-2), /Build .*main \+12 -3 · project +astra · high/);
	assert.doesNotMatch(wide(), /auto-compact off/);
	assert.match(overlay.render(160).at(-1), /↑2 ↓2 .*\$1\.10 .*99\/200k 0%/);
	assert.doesNotMatch(wide(), /│/);
	totals(110, 0);
	const live = viewer.start(new Session(file), "Check status", "low", astra);
	assert.match(wide(), /│ explorer +Check status/);
	live.event({ type: "message_start", message: assistant(0) });
	live.event({ type: "message_update", assistantMessageEvent: { type: "text_start" } });
	live.event({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "streaming preview" } });
	assert.match(wide(), /│ .*streaming preview/);
	const message = assistant(40);
	live.event({ type: "message_end", message });
	append({ type: "message", message });
	append({ type: "compaction", usage: usage(15) });
	assert.match(wide(), /^─+┬─+\n +ACTIVE · 1/);
	totals(110, 40);
	assert.equal(getEntries.mock.callCount(), 1);
	live.finish();
	assert.match(wide(), /^─+┬─+\n +HISTORY · 1 completed/);
	const split = overlay.render(160);
	const divider = split[1].indexOf("│");
	assert.equal(split[0].indexOf("┬"), divider);
	assert.equal(split.at(-4).indexOf("┴"), divider);
	totals(110, 55);
	assert.doesNotMatch(wide(), /streaming preview/);
	assert.match(wide(), /│ .*Completed: ok/);
	assert.match(wide(), /Enter Fullscreen/);
	assert.doesNotMatch(render(), /│|Completed/);
	overlay.handleInput("\x1b");
	await viewer.open(context, dir, "auto");
	assert.match(render(), /55 processed/);
	const resumed = new Session(file);
	resumed.load(false);
	const next = viewer.start(resumed, "Resumed", "high", astra);
	next.event({ type: "message_end", message: assistant(30) });
	const other = viewer.start(new Session(join(dir, "reviewer-b.jsonl")), "Other", "low", astra);
	other.event({ type: "message_end", message: assistant(20) });
	other.finish("Failed");
	leaf++;
	totals(120, 105);
	assert.match(overlay.render(80).at(-3), /225 total · est. \$2\.25/);
	assert.match(overlay.render(160).at(-1), /\$1\.20/);
	for (const rows of [3, 5, 7, 8, 11, 12, 18, 30]) {
		tui.terminal.rows = rows;
		for (const width of [24, 48, 80, 160]) {
			const lines = overlay.render(width);
			assert.equal(lines.length, rows);
			assert.ok(lines.every(line => visibleWidth(line) === width));
			assert.match(lines.join("\n"), /› ●/);
		}
	}
	assert.match(wide(), /│ explorer +Resumed/);
	overlay.handleInput("j");
	assert.match(wide(), /│ reviewer +Other/);
	overlay.handleInput("\r");
	assert.match(wide(), /Esc List/);
	assert.doesNotMatch(wide(), /│|Build|est\. \$/);
	assert.match(overlay.render(160).at(-2), /reviewer .*astra · low/);
	overlay.handleInput("\x1b");
	assert.match(wide(), /│ reviewer +Other/);
	overlay.handleInput("k");
	assert.match(wide(), /│ explorer +Resumed/);
	next.finish("Cancelled");
	overlay.handleInput("\t");
	assert.match(render(), /› ✗/);
	overlay.handleInput("\x1b[Z");
	assert.match(render(), /› ◐/);
	overlay.handleInput("\r");
	assert.match(render(), /Esc List/);
	overlay.handleInput("\x1b");
	totals(120, 105);
	overlay.handleInput("\x1b[D");
	await viewer.open(context, dir, "auto");
	totals(120, 105);

	// Use exact combined usage, not the rounded 2.9M label or the parent rate alone.
	getEntries.mock.mockImplementation(() => [{ type: "usage", usage: { ...usage(2_866_895), cost: { total: 1.70 } } }]);
	leaf++;
	assert.match(overlay.render(160).at(-3), /2\.9M total · est\. \$2\.75 · \$0\.96\/1M/);
});
