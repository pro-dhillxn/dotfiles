import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export type ChildModel = NonNullable<ExtensionContext["model"]>;
export const modelKey = (model: ChildModel) => `${model.provider}/${model.id}`;

// An empty Pi scope normally means the entire catalogue. Never expand delegation that far.
export function childModels(ctx: ExtensionContext) {
	const models = new Map<string, ChildModel>();
	if (ctx.model) models.set(modelKey(ctx.model), ctx.model);
	if (ctx.scopedModels.length) {
		const available = new Map(ctx.modelRegistry.getAvailable().map((model) => [modelKey(model), model]));
		for (const { model } of ctx.scopedModels) {
			const key = modelKey(model);
			const current = available.get(key);
			if (current) models.set(key, current);
		}
	}
	return models;
}

export function requireModel(models: Map<string, ChildModel>, key: string) {
	const model = models.get(key);
	if (!model) throw new Error(`Child model ${key || "unknown"} unavailable. Specify one of: ${[...models.keys()].join(", ")}`);
	return model;
}

// Pi's normal clamp prefers rounding up. Delegation must only round down.
export const thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export function cappedThinking(supported: ModelThinkingLevel[], parent: ModelThinkingLevel, request = parent) {
	const cap = Math.min(thinkingLevels.indexOf(parent), thinkingLevels.indexOf(request));
	return thinkingLevels.findLast((level, i) => i <= cap && supported.includes(level));
}

export function isLocal(model: { provider: string; baseUrl: string }) {
	if (/^(basalt|local|ollama|lmstudio)(-|$)/i.test(model.provider)) return true;
	try {
		const host = new URL(model.baseUrl).hostname;
		return /^(localhost$|\[::1\]$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host);
	} catch {
		return true;
	}
}

export function target(role: "worker" | "reviewer" | "explorer", local: boolean, window: number) {
	if (role === "worker") return undefined;
	const k = local ? { explorer: 32, reviewer: 48 } : { explorer: 64, reviewer: 64 };
	return Math.min(k[role] * 1024, Math.floor(window * 0.9));
}

export class Usage {
	context = 0;
	peak = 0;
	generated = 0;
	cached = 0;
	processed = 0;

	add(usage: { totalTokens: number; output: number; cacheRead: number }) {
		if (!usage?.totalTokens) return;
		this.context = usage.totalTokens;
		this.peak = Math.max(this.peak, this.context);
		this.generated += usage.output ?? 0;
		this.cached += usage.cacheRead ?? 0;
		this.processed += usage.totalTokens;
	}
}

// Pi can issue a batch of tool calls in parallel. Bound launches and serialize approval dialogs.
export function queue() {
	let active = 0;
	const waiting: Array<() => void> = [];
	return async function schedule<T>(limit: number, signal: AbortSignal | undefined, run: () => Promise<T>) {
		signal?.throwIfAborted();
		if (active >= limit) {
			await new Promise<void>((resolve, reject) => {
				const ready = () => {
					signal?.removeEventListener("abort", abort);
					resolve();
				};
				const abort = () => {
					waiting.splice(waiting.indexOf(ready), 1);
					reject(signal?.reason);
				};
				waiting.push(ready);
				signal?.addEventListener("abort", abort, { once: true });
			});
		} else active++;
		try {
			signal?.throwIfAborted();
			return await run();
		} finally {
			const next = waiting.shift();
			if (next) next();
			else active--;
		}
	};
}
