import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const root = process.env.PI_MANAGED_INSTALL_ROOT ?? join(homedir(), ".pi/agent/install");
const current = join(root, "current-version");
const integration = existsSync(current) ? test : test.skip;
let tool;
if (existsSync(current)) {
	const core = join(root, "releases", readFileSync(current, "utf8").trim(), "node_modules/@earendil-works/pi-coding-agent/dist/core");
	const { loadExtensions } = await import(join(core, "extensions/loader.js"));
	const { extensions, errors } = await loadExtensions([join(import.meta.dirname, "../questionnaire.ts")], process.cwd());
	assert.deepEqual(errors, []);
	tool = extensions[0].tools.get("questionnaire").definition;
}

const theme = { fg: (_, text) => text, bold: text => text };
const question = { id: "choice", prompt: "Pick one", options: [{ value: "a", label: "First" }] };
const render = result => tool.renderResult(result, {}, theme, { isError: result.isError }).render(100).join("\n").trim();
function ask(questions, keys, mode = "tui") {
	const ui = { custom(make) {
		assert.ok(keys, "invalid input must not open a prompt");
		let result;
		const dialog = make({ requestRender() {} }, theme, {}, value => { result = value; });
		for (const key of keys) dialog.handleInput(key);
		assert.ok(result, "prompt did not finish");
		return result;
	} };
	return tool.execute("test", { questions }, undefined, undefined, { mode, ui });
}

integration("invalid and non-interactive questionnaires show the error instead of cancellation", async () => {
	for (const [questions, reason, mode] of [
		[[], /No questions/], [[{ ...question, id: " " }], /nonblank/],
		[[question, { ...question, id: " choice " }], /unique/],
		[[{ ...question, options: [], allowOther: false }], /free-text/],
		[[question], /UI not available/, "json"],
	]) {
		const result = await ask(questions, undefined, mode);
		assert.equal(result.isError, true);
		assert.match(render(result), reason);
		assert.equal(render(result), result.content[0].text);
	}
});

integration("options, free-text-only questions and Escape remain distinct", async () => {
	const choice = await ask([question], ["\r"]);
	assert.equal(choice.details.answers[0].value, "a");
	const free = await ask([{ ...question, options: [] }], ["\r", "y", "e", "s", "\r"]);
	assert.equal(free.details.answers[0].value, "yes");
	assert.match(render(free), /wrote.*yes/);
	const cancel = await ask([question], ["\x1b"]);
	assert.ok(!cancel.isError && cancel.details.cancelled);
	assert.equal(render(cancel), "Cancelled");
});
