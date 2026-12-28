import assert from "node:assert/strict";
import { EventEmitter, getEventListeners } from "node:events";
import test from "node:test";
import * as browser from "../research/bridge.ts";
import { request, serve } from "./bridge.ts";

const action = { tool: "bash", command: "pwd", fingerprint: "first" };

function channel(t) {
	const child = new EventEmitter();
	const listeners = () => ["message", "disconnect"].map(name => process.listenerCount(name));
	const before = listeners();
	const original = Object.getOwnPropertyDescriptors(process);
	process.connected = child.connected = true;
	process.send = message => child.emit("message", message);
	child.send = message => process.emit("message", message);
	t.after(() => {
		for (const key of ["connected", "send"]) {
			if (original[key]) Object.defineProperty(process, key, original[key]);
			else delete process[key];
		}
		assert.deepEqual(listeners(), before);
		assert.deepEqual(child.eventNames(), []);
	});
	return child;
}

test("concurrent calls match out-of-order approvals and coexist with browser IPC", async t => {
	const child = channel(t);
	const first = Promise.withResolvers();
	const seen = [];
	const stop = serve(child, undefined, async input => {
		seen.push(input);
		return input.fingerprint === "first" ? first.promise : true;
	});
	const stopBrowser = browser.serve(child, undefined, async () => "page", async () => {});
	const wire = t.mock.fn();
	child.once("message", wire);
	const pending = request({ ...action, role: "worker", content: "private" });
	assert.deepEqual(Object.keys(wire.mock.calls[0].arguments[0]).sort(), ["command", "fingerprint", "path", "permissionRequest", "summary", "tool"]);
	const page = browser.request("browser_read", {});
	assert.equal(await request({ tool: "read", path: "a", fingerprint: "second" }), true);
	assert.equal(await page, "page");
	first.resolve({ block: true, reason: "User rejected this action." });
	assert.deepEqual(await pending, { block: true, reason: "User rejected this action." });
	assert.deepEqual(seen, [{ ...action, path: undefined, summary: undefined }, { tool: "read", path: "a", fingerprint: "second", command: undefined, summary: undefined }]);
	stop();
	await stopBrowser();
});

test("children without browser access use separate parent roles even with identical request IDs", async t => {
	const replies = [];
	for (const role of ["reviewer", "worker"]) {
		const child = new EventEmitter();
		child.connected = true;
		child.send = message => replies.push([role, message.allowed]);
		t.after(serve(child, undefined, async input => role === "worker" && !("role" in input)));
		child.emit("message", { permissionRequest: "same", ...action, role: "worker" });
	}
	await Promise.resolve();
	assert.deepEqual(replies, [["reviewer", false], ["worker", true]]);
});

test("abort and timeout cancel only their own decisions; parent abort denies the rest", async t => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const child = channel(t);
	const parent = new AbortController();
	const caller = new AbortController();
	const signals = [];
	const stop = serve(child, parent.signal, (_, signal) => {
		signals.push(signal);
		return new Promise(() => {});
	});
	const cancelled = request(action, caller.signal);
	const silent = request(action);
	caller.abort();
	assert.match((await cancelled).reason, /cancelled/);
	assert.deepEqual(signals.map(s => s.aborted), [true, false]);
	t.mock.timers.tick(120_000);
	assert.match((await silent).reason, /timed out/);
	assert.equal(signals[1].aborted, true);
	const last = request(action);
	parent.abort();
	assert.match((await last).reason, /Parent cancelled/);
	assert.equal(signals[2].aborted, true);
	stop();
});

for (const event of ["disconnect", "close"]) {
	test(`${event} aborts pending decisions, releases listeners and ignores late approvals`, async t => {
		const child = channel(t);
		const decision = Promise.withResolvers();
		const parent = new AbortController();
		const signals = [];
		child.send = t.mock.fn();
		serve(child, parent.signal, (_, signal) => {
			signals.push(signal);
			return decision.promise;
		});
		const results = Promise.all([request(action), request(action)]);
		child.emit(event);
		process.emit("disconnect");
		decision.resolve(true);
		for (const result of await results) assert.match(result.reason, /disconnected/);
		assert.deepEqual(signals.map(s => s.aborted), [true, true]);
		assert.equal(getEventListeners(parent.signal, "abort").length, 0);
		assert.equal(child.send.mock.callCount(), 0);
	});
}

test("errors, invalid decisions, failed sends and unavailable IPC fail closed", async t => {
	const child = channel(t);
	const stop = serve(child, undefined, async input => {
		if (input.command === "pwd") throw new Error("decision failed");
		return input.command || true;
	});
	assert.match((await request(action)).reason, /check failed/);
	assert.match((await request({ ...action, command: "true" })).reason, /did not grant/);
	assert.match((await request({ ...action, fingerprint: null })).reason, /Invalid/);
	assert.match((await request(action, AbortSignal.abort())).reason, /cancelled/);
	const send = child.send;
	child.send = (_, callback) => { child.send = send; callback(new Error("reply failed")); };
	assert.match((await request({ ...action, command: "" })).reason, /delivery failed/);
	process.send = (_, callback) => callback(new Error("broken pipe"));
	assert.match((await request(action)).reason, /Could not send/);
	process.send = () => { throw new Error("closed"); };
	assert.match((await request(action)).reason, /Could not send/);
	process.connected = false;
	assert.match((await request(action)).reason, /No parent/);
	stop();
});
