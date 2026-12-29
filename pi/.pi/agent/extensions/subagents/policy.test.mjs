import assert from "node:assert/strict";
import test from "node:test";
import { queue } from "../shared/queue.ts";
import { cappedThinking, childModels, isLocal, requireModel, target, Usage } from "./policy.ts";

test("auto never rounds up past the request or the parent", () => {
	const levels = ["off", "low", "high"];
	assert.equal(cappedThinking(levels, "medium"), "low");
	assert.equal(cappedThinking(levels, "high", "low"), "low");
	assert.equal(cappedThinking(levels, "high", "high"), "high");
	assert.equal(cappedThinking(levels, "low", "max"), "low");
	assert.equal(cappedThinking(levels, "off", "high"), "off");
	assert.equal(cappedThinking(levels, "high", "minimal"), "off");
	assert.equal(cappedThinking(["off"], "max"), "off");
	assert.equal(cappedThinking(["low", "high"], "high", "minimal"), undefined);
});

test("choices are exact available scoped models plus the current parent", () => {
	const parent = { provider: "cloud", id: "astra" };
	const basalt = { provider: "basalt", id: "qwen4" };
	const local = { provider: "local-qwen4", id: "qwen4" };
	const ctx = { model: parent, scopedModels: [], modelRegistry: { getAvailable: () => [parent, basalt, local] } };
	assert.deepEqual([...childModels(ctx).keys()], ["cloud/astra"]);
	ctx.scopedModels = [{ model: basalt }, { model: { provider: "missing", id: "qwen4" } }];
	const allowed = childModels(ctx);
	assert.equal(requireModel(allowed, "basalt/qwen4"), basalt);
	for (const key of ["", "qwen4", "missing/qwen4", "local-qwen4/qwen4", "basalt/qwen4:high"]) {
		assert.throws(() => requireModel(allowed, key), /Specify one of/);
	}
});

test("cancelling a queued launch does not wait for the active child", async () => {
	const schedule = queue();
	const controller = new AbortController();
	const lock = Promise.withResolvers();
	const active = schedule(1, undefined, () => lock.promise);
	const waiting = schedule(1, controller.signal, () => assert.fail("cancelled child launched"));
	controller.abort();
	await assert.rejects(waiting, { name: "AbortError" });
	lock.resolve();
	await active;
});

test("local backends and soft targets", () => {
	for (const provider of ["basalt", "basalt-unc", "local-qwen4", "ollama"]) {
		assert.equal(isLocal({ provider, baseUrl: "https://gpu.example" }), true);
	}
	assert.equal(isLocal({ provider: "custom", baseUrl: "http://127.0.0.1:8080/v1" }), true);
	assert.equal(isLocal({ provider: "custom", baseUrl: "https://api.example" }), false);
	assert.equal(target("worker", true, 196608), undefined);
	assert.equal(target("worker", false, 196608), undefined);
	assert.equal(target("explorer", true, 196608), 32768);
	assert.equal(target("reviewer", false, 10000), 9000);
});

test("cached turns do not inflate the current or peak context", () => {
	const totals = new Usage();
	totals.add({ totalTokens: 3000, output: 1000, cacheRead: 0 });
	totals.add({ totalTokens: 4000, output: 500, cacheRead: 3000 });
	totals.add({ totalTokens: 2000, output: 100, cacheRead: 0 });
	assert.deepEqual({ ...totals }, { context: 2000, peak: 4000, generated: 1600, cached: 3000, processed: 9000 });
});

test("launch limits survive failed and cancelled work", async () => {
	for (const limit of [1, 3, 5]) {
		const schedule = queue();
		let active = 0,
			peak = 0;
		const results = await Promise.allSettled(
			Array.from({ length: 12 }, (_, i) =>
				schedule(limit, i === 7 ? AbortSignal.abort() : undefined, async () => {
					peak = Math.max(peak, ++active);
					await new Promise((resolve) => setImmediate(resolve));
					active--;
					if (i === 2) throw new Error("failed");
					return i;
				}),
			),
		);
		assert.equal(peak, limit);
		assert.equal(results.filter((result) => result.status === "rejected").length, 2);
		assert.equal(results[7].reason.name, "AbortError");
		assert.equal(results.at(-1).value, 11);
	}
});
