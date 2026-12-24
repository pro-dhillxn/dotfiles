import type { ChildProcess } from 'node:child_process';
import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';

export const browserTools = ['browser_open', 'browser_read', 'browser_act'];
export type BrowserLaunch = {
	ctx: ExtensionToolContext;
	label: string;
	attach?: (child: ChildProcess, signal: AbortSignal | undefined, cancel: () => void) => () => Promise<void>;
};

// Pi runs browser tools sequentially. Listen only while a request is outstanding
// so the IPC channel cannot keep a finished worker alive.
let sequence = 0;
export function request(name: string, args: unknown, signal?: AbortSignal) {
	return new Promise<any>((resolve, reject) => {
		if (!process.send || !process.connected) return reject(new Error('Parent browser unavailable.'));
		signal?.throwIfAborted();
		const id = ++sequence;
		function cleanup() {
			process.off('message', receive);
			process.off('disconnect', disconnected);
			signal?.removeEventListener('abort', abort);
		}
		function disconnected() {
			cleanup();
			reject(new Error('Parent browser disconnected.'));
		}
		function abort() {
			cleanup();
			reject(signal?.reason);
			if (process.connected) process.send?.({ browserCancel: id }, () => {});
		}
		function receive(reply: any) {
			if (reply?.browserReply !== id) return;
			cleanup();
			if (reply.error) reject(new Error(reply.error));
			else resolve(reply.result);
		}
		process.on('message', receive);
		process.once('disconnect', disconnected);
		signal?.addEventListener('abort', abort, { once: true });
		process.send({ browserRequest: id, name, args }, error => { if (error) disconnected(); });
	});
}

export function serve(child: ChildProcess, signal: AbortSignal | undefined,
	execute: (name: string, args: unknown, signal: AbortSignal) => Promise<unknown>,
	dispose: () => Promise<void>) {
	let current: { id: number; controller: AbortController } | undefined;
	let pending = Promise.resolve();
	let closed = false;
	function stop() {
		closed = true;
		current?.controller.abort();
	}
	function receive(msg: any) {
		if (closed) return;
		if (current && msg?.browserCancel === current.id) return current.controller.abort();
		const id = msg?.browserRequest;
		if (!Number.isSafeInteger(id)) return;
		const reply = (data: object) => {
			if (!closed && child.connected) child.send({ browserReply: id, ...data }, () => {});
		};
		if (current || !browserTools.includes(msg.name)) return reply({ error: 'Invalid or overlapping browser request.' });
		const controller = new AbortController();
		current = { id, controller };
		pending = Promise.resolve().then(() => execute(msg.name, msg.args, controller.signal))
			.then(result => reply({ result }), error => reply({ error: String(error) }))
			.finally(() => { current = undefined; });
	}
	child.on('message', receive);
	child.once('disconnect', stop);
	signal?.addEventListener('abort', stop, { once: true });
	return async () => {
		stop();
		child.off('message', receive);
		child.off('disconnect', stop);
		signal?.removeEventListener('abort', stop);
		await pending;
		await dispose();
	};
}
