import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext, ExtensionToolContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { Feature } from "../plans/workflow.ts";
import type { queue } from "../subagents/policy.ts";
import { deny, type Action, type Denial, type Role } from "./policy.ts";

type Decision = true | Denial;

export type Scope = {
	role: Role;
	generation: number;
	phase?: Feature["phase"];
	plan?: string;
	todo?: string;
};

export type ScopeRequest = { ctx: ExtensionContext; check: boolean; result?: Scope };

// The event bus catches listener errors. No response is not an unmanaged session.
export function scope(pi: ExtensionAPI, ctx: ExtensionContext, check = true) {
	const request: ScopeRequest = { ctx, check };
	pi.events.emit("permissions:scope", request);
	return request.result;
}

export type PermissionLaunch = {
	generation: number;
	ctx: ExtensionToolContext;
	role: "explorer" | "reviewer" | "worker";
	label: string;
	attach?: (child: ChildProcess, signal: AbortSignal | undefined) => () => void;
};

// Serialize only the dialogs, not browser work or child launches. Each caller
// still supplies its own questions and checks, independent of YOLO.
export function withDialogs(pi: ExtensionAPI, ctx: ExtensionToolContext): ExtensionToolContext {
	const shared: { queue?: ReturnType<typeof queue> } = {};
	pi.events.emit("permissions:dialogs", shared);
	const schedule = shared.queue;
	if (!schedule) return ctx;
	const ui: ExtensionUIContext = {
		...ctx.ui,
		select: (...args) => schedule(1, args[2]?.signal, () => ctx.ui.select(...args)),
		confirm: (...args) => schedule(1, args[2]?.signal, () => ctx.ui.confirm(...args)),
	};
	return { ...ctx, ui };
}

function send(peer: Pick<NodeJS.Process, "connected" | "send">, message: object, failed = () => {}) {
	if (!peer.connected || !peer.send) return failed();
	try {
		// A false return can just mean backpressure. Use the delivery callback.
		peer.send(message, (error) => { if (error) failed(); });
	} catch {
		failed();
	}
}

// Only keep the child's IPC channel referenced while there are outstanding calls.
const waiting = new Map<string, (result: Decision) => void>();
function receive(reply: any) {
	const finish = waiting.get(reply?.permissionReply);
	if (!finish) return;
	if (process.connected && reply.allowed === true) return finish(true);
	finish(deny(typeof reply.reason === "string" ? reply.reason : "Parent did not grant permission."));
}
function disconnected() {
	for (const finish of waiting.values()) finish(deny("Parent disconnected during permission check."));
}

export function request({ tool, command, path, fingerprint, summary }: Action, signal?: AbortSignal): Promise<Decision> {
	return new Promise<Decision>((resolve) => {
		if (signal?.aborted) return resolve(deny("Permission request cancelled."));
		if (!process.connected || !process.send) return resolve(deny("No parent permission channel."));
		const id = randomUUID();
		const timer = setTimeout(cancel, 120_000);
		function finish(result: Decision) {
			if (!waiting.delete(id)) return;
			clearTimeout(timer);
			signal?.removeEventListener("abort", cancel);
			if (!waiting.size) {
				process.off("message", receive);
				process.off("disconnect", disconnected);
			}
			resolve(result);
		}
		function cancel() {
			finish(deny(signal?.aborted ? "Permission request cancelled." : "Parent approval timed out after 120 seconds."));
			send(process, { permissionCancel: id });
		}
		if (!waiting.size) {
			process.on("message", receive);
			process.once("disconnect", disconnected);
		}
		waiting.set(id, finish);
		signal?.addEventListener("abort", cancel, { once: true });
		send(process, { permissionRequest: id, tool, command, path, fingerprint, summary }, () => finish(deny("Could not send permission request to parent.")));
	});
}

export function serve(
	child: ChildProcess,
	signal: AbortSignal | undefined,
	decide: (action: Action, signal: AbortSignal) => Promise<Decision>,
) {
	const pending = new Map<string, AbortController>();
	function reply(id: string, result: Decision) {
		const reason = result === true ? undefined : result?.reason;
		send(child, { permissionReply: id, allowed: result === true, reason }, () =>
			send(child, { permissionReply: id, allowed: false, reason: "Parent approval delivery failed." }));
	}
	function cancel(id: string) {
		pending.get(id)?.abort();
		pending.delete(id);
	}
	async function handle(message: any) {
		if (typeof message?.permissionCancel === "string") return cancel(message.permissionCancel);
		const id = message?.permissionRequest;
		if (typeof id !== "string") return;
		const { tool, command, path, fingerprint, summary } = message;
		if (pending.has(id) || typeof tool !== "string" || typeof fingerprint !== "string" ||
			(summary !== undefined && (typeof summary !== "string" || summary.length > 200)) ||
			(command !== undefined && typeof command !== "string") || (path !== undefined && typeof path !== "string")) {
			cancel(id);
			return reply(id, deny("Invalid or duplicate permission request."));
		}
		const controller = new AbortController();
		pending.set(id, controller);
		let result: Decision;
		try {
			result = await decide({ tool, command, path, fingerprint, summary }, controller.signal);
		} catch { result = deny("Parent permission check failed."); }
		if (controller.signal.aborted) return;
		pending.delete(id);
		reply(id, result);
	}
	function cleanup() {
		child.off("message", handle);
		child.off("disconnect", cleanup);
		child.off("close", cleanup);
		signal?.removeEventListener("abort", stop);
		for (const controller of pending.values()) controller.abort();
		pending.clear();
	}
	function stop() {
		for (const id of pending.keys()) reply(id, deny("Parent cancelled the permission request."));
		cleanup();
	}
	if (child.connected && !signal?.aborted) {
		child.on("message", handle);
		child.once("disconnect", cleanup);
		child.once("close", cleanup);
		signal?.addEventListener("abort", stop, { once: true });
	}
	return stop;
}
