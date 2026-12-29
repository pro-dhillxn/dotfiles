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
