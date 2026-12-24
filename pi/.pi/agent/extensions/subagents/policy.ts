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
		if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
		else active++;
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
