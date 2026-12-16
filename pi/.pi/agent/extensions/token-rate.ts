/**
 * Token rate status line.
 *
 * Shows output tokens/sec in the footer while the model is streaming.
 * Uses the provider-reported usage.output when it updates during the stream
 * (e.g. Anthropic); otherwise falls back to a ~chars/4 estimate, prefixed
 * with "~" so it's clear the number is approximate.
 *
 * Timing anchors:
 * - before_provider_request marks when the HTTP request was sent (prefill start).
 * - The first stream delta marks generation start (prefill done).
 * - message_end closes the response.
 *
 * On message_end the footer shows a brief final readout:
 *   in ~107 → out 64.6 tok/s
 * where "in" is prompt-processing speed (prompt tokens / prefill time) and
 * "out" is exact generation speed (usage.output / generation time). The last
 * readout stays visible until the next response.
 *
 * Note: when the prompt is largely prompt-cache/KV-cache hits, prefill is
 * near-instant and the "in" figure reads very high — same convention as
 * llama.cpp's own prompt_per_second.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS_ID = "token-rate";
const UPDATE_INTERVAL_MS = 200;
const CHARS_PER_TOKEN = 4;
const MIN_PREFILL_SEC = 0.05; // below this, the prompt-rate estimate is noise

export default function (pi: ExtensionAPI) {
	let requestStartMs = 0; // from before_provider_request
	let streamStartMs = 0; // anchor for the current assistant message
	let firstDeltaMs = 0; // generation start (first token arrived)
	let estimatedTokens = 0;
	let reportedTokens = 0;
	let lastRenderMs = 0;

	function render(ctx: ExtensionContext, tokens: number, elapsedSec: number, approximate: boolean) {
		if (elapsedSec <= 0 || tokens <= 0) return;
		const rate = tokens / elapsedSec;
		const text = ctx.ui.theme.fg("dim", `${approximate ? "~" : ""}${rate.toFixed(1)} tok/s`);
		ctx.ui.setStatus(STATUS_ID, text);
	}

	pi.on("before_provider_request", async () => {
		requestStartMs = Date.now();
	});

	pi.on("message_update", async (event, ctx) => {
		const evt = event.assistantMessageEvent;

		// First update of a new assistant message: anchor the window.
		if (!streamStartMs) {
			streamStartMs = requestStartMs || Date.now();
			firstDeltaMs = 0;
			estimatedTokens = 0;
			reportedTokens = 0;
			lastRenderMs = 0;
		}

		switch (evt.type) {
			case "text_delta":
			case "thinking_delta":
			case "toolcall_delta":
				if (!firstDeltaMs) firstDeltaMs = Date.now();
				estimatedTokens += evt.delta.length / CHARS_PER_TOKEN;
				break;
		}

		// Providers that report usage incrementally during streaming (e.g. Anthropic)
		// give an exact token count via partial.usage.output.
		const reported = evt.partial?.usage?.output ?? 0;
		if (reported > 0) reportedTokens = reported;

		const now = Date.now();
		if (now - lastRenderMs < UPDATE_INTERVAL_MS) return;
		lastRenderMs = now;

		// Live rate measures generation only (from first token), not prefill.
		const genStartMs = firstDeltaMs || streamStartMs;
		const elapsedSec = (now - genStartMs) / 1000;
		if (reportedTokens > 0) {
			render(ctx, reportedTokens, elapsedSec, false);
		} else {
			render(ctx, estimatedTokens, elapsedSec, true);
		}
	});

	pi.on("message_end", async (event, ctx) => {
		if (event.message.role !== "assistant" || !streamStartMs) return;

		const usage = event.message.usage;
		const endMs = Date.now();

		if (usage && usage.output > 0) {
			const genStartMs = firstDeltaMs || streamStartMs;
			const genSec = (endMs - genStartMs) / 1000;
			const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite;
			const prefillSec = firstDeltaMs ? (firstDeltaMs - streamStartMs) / 1000 : 0;

			if (genSec > 0) {
				const genRate = usage.output / genSec;
				const theme = ctx.ui.theme;
				let text: string;
				if (prefillSec >= MIN_PREFILL_SEC && promptTokens > 0) {
					const promptRate = promptTokens / prefillSec;
					text = theme.fg("dim", `in ~${promptRate.toFixed(0)} \u2192 out ${genRate.toFixed(1)} tok/s`);
				} else {
					text = theme.fg("dim", `out ${genRate.toFixed(1)} tok/s`);
				}
				ctx.ui.setStatus(STATUS_ID, text);
			}
		}

		streamStartMs = 0;
		firstDeltaMs = 0;
	});
}