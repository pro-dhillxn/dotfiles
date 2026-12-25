import assert from "node:assert/strict";
import test from "node:test";
import { handoffPreview, outcome, taskTitle, toolActivity } from "./inspector.ts";

test("handoff previews skip status-only lines and strip terminal controls", () => {
	assert.equal(handoffPreview("**Completed:**\n\n- Fixed `parser.ts`\nMore detail"), "Fixed parser.ts");
	assert.equal(handoffPreview("Completed: 12 tests passed"), "12 tests passed");
	assert.equal(handoffPreview("Completed."), "");
	assert.equal(handoffPreview("/tmp/project"), "/tmp/project");
	assert.doesNotMatch(handoffPreview("\x1b[31mfoo"), /\x1b/);
});

test("short names take precedence over prompts and old sessions get a fallback", () => {
	assert.equal(taskTitle("Build\n  expression parser", "Long prompt"), "Build expression parser");
	assert.equal(
		taskTitle(undefined, "Task: You are implementing Phase 2 in /tmp/parser. Read PLAN.md."),
		"Implement Phase 2",
	);
	assert.ok(taskTitle(undefined, "task ".repeat(100)).length <= 72);
});

test("tool activity hides paths and shell arguments", () => {
	assert.equal(toolActivity("edit", { path: "/tmp/parser/lexer.py" }), "Editing lexer.py");
	assert.equal(toolActivity("bash", { command: "cd /tmp && python -m unittest" }), "Running tests");
	assert.equal(
		toolActivity("bash", { command: "curl -H 'Authorization: secret' https://example.org" }),
		"Running curl",
	);
	assert.equal(toolActivity("bash", { command: "TOKEN=secret command" }), "Running command");
});

test("execution errors override the handoff and incomplete work stays visible", () => {
	assert.equal(outcome("aborted", "Completed: tests passed"), "Cancelled");
	assert.equal(outcome("error", ""), "Failed");
	assert.equal(outcome("length", "Truncated"), "Partial");
	assert.equal(outcome("stop", "**Status:** Blocked: missing file"), "Blocked");
	assert.equal(outcome("stop", "## Handoff — implementation NOT yet started"), "Partial");
	assert.equal(outcome("stop", "Partial: tests pending"), "Partial");
	assert.equal(outcome("stop", "Completed: tests passed"), "Completed");
	assert.equal(outcome("toolUse", ""), "Interrupted");
});
