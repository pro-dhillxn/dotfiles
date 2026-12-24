import assert from "node:assert/strict";
import test from "node:test";
import { isLocal, queue, target, Usage } from "./policy.ts";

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
