/** Per-response timing and generation speed. No timers: update on stream events only. */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const UPDATE_MS = 200;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

export default function (pi: ExtensionAPI) {
	let requestStart: number | undefined;
	let firstDelta: number | undefined;
	let lastUpdate = 0;
	let chars = 0;

	function reset(ctx: ExtensionContext) {
		requestStart = firstDelta = undefined;
		chars = 0;
		ctx.ui.setStatus("token-latency", undefined);
		ctx.ui.setStatus("token-rate", undefined);
	}

	pi.on("turn_start", (_event, ctx) => reset(ctx));
	pi.on("session_tree", (_event, ctx) => reset(ctx));
	pi.on("before_provider_request", () => {
		requestStart = performance.now();
	});

	function showRate(ctx: ExtensionContext, now: number, output: number) {
		// One buffered chunk isn't enough to measure generation speed.
		if (firstDelta === undefined || now - firstDelta < 50 || !chars) return;
		const rate = ((output || chars / 4) * 1000) / (now - firstDelta);
		ctx.ui.setStatus("token-rate", `${output ? "" : "~"}${rate.toFixed(1)} tok/s`);
	}

	pi.on("message_update", ({ assistantMessageEvent: event }, ctx) => {
		if (!("delta" in event) || !event.delta) return;
		const now = performance.now();
		chars += event.delta.length;
		if (firstDelta === undefined) {
			firstDelta = lastUpdate = now;
			if (requestStart !== undefined) ctx.ui.setStatus("token-latency", `${seconds(now - requestStart)} TTFT`);
		}
		if (now - lastUpdate < UPDATE_MS) return;
		lastUpdate = now;
		showRate(ctx, now, event.partial.usage.output);
	});

	pi.on("message_end", ({ message }, ctx) => {
		if (message.role !== "assistant") return;
		if (message.stopReason === "aborted" || message.stopReason === "error") return reset(ctx);
		const now = performance.now();
		if (requestStart !== undefined) ctx.ui.setStatus("token-latency", seconds(now - requestStart));
		showRate(ctx, now, message.usage.output);
	});
}
