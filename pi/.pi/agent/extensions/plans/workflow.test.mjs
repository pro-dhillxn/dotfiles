import assert from "node:assert/strict";
import test from "node:test";
import { draft, restoreFeature, roleFor, transition } from "./workflow.ts";
import { digest } from "../shared/digest.ts";

const text = "Build this\n";
const plan = draft("project", "feature", text);
const approved = transition(plan, "build", text);

test("managed state overrides a conflicting legacy role; approval survives feedback, not re-entry", () => {
	assert.equal(roleFor(null, "build"), "build");
	assert.equal(roleFor(plan, "build"), "plan");
	assert.equal(roleFor(approved, "plan"), "build");
	assert.equal(approved.pending, true);
	const seen = transition(approved, "reviewed", text);
	assert.equal(seen.pending, false);
	assert.equal(seen.approval, digest(text));
	assert.equal(transition(seen, "observe", text), seen);
	assert.deepEqual(restoreFeature(JSON.parse(JSON.stringify(seen))), seen);
	assert.deepEqual(transition(seen, "plan", text), plan);
	assert.equal(restoreFeature({ name: "feature", project: "project", approval: digest(text) }).phase, "Draft");
	assert.equal(restoreFeature(null), null);
});

test("reconciliation keeps the feedback baseline and revocation survives identical replacement", () => {
	for (const changed of [null, "", "   ", "Build this", undefined]) {
		const revoked = transition(approved, "observe", changed);
		assert.equal(revoked.phase, changed === undefined ? "Unavailable" : "Draft");
		assert.equal(revoked.snapshot, text);
		assert.equal(revoked.pending, undefined);
		assert.deepEqual(transition(restoreFeature(revoked), "observe", text), plan);
	}
	for (const invalid of [null, undefined, "", " \t"]) {
		assert.notEqual(transition(plan, "build", invalid).phase, "Approved");
	}
});
