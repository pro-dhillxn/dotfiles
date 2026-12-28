import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { Live } from "./viewer.ts";
import { Usage } from "./policy.ts";
import { serve, type PermissionLaunch } from "../permissions/bridge.ts";
import type { BrowserLaunch } from "../research/bridge.ts";

export async function runChild(
	args: string[],
	cwd: string,
	signal: AbortSignal | undefined,
	progress: (status: string) => void,
	live: Live,
	attachPermissions: PermissionLaunch["attach"],
	attachBrowser?: BrowserLaunch["attach"],
) {
	signal?.throwIfAborted();
	progress("starting");
	const child = spawn("pi", args, {
		cwd,
		detached: true,
		stdio: ["ignore", "pipe", "pipe", "ipc"],
		env: {
			...process.env,
			PI_IS_SUBAGENT: "1",
			PI_CHILD_TARGET: live.budget ? String(live.budget) : "",
		},
	});
	let killTimer: NodeJS.Timeout | undefined;
	function cancel() {
		if (killTimer) return;
		const pid = child.pid;
		if (!pid) return;
		// Include shell commands in the child's process group.
		const stop = (sig: NodeJS.Signals) => {
			try {
				process.kill(-pid, sig);
			} catch {
				/* already exited */
			}
		};
		stop("SIGTERM");
		killTimer = setTimeout(() => stop("SIGKILL"), 2000);
	}
	signal?.addEventListener("abort", cancel, { once: true });
	// Deny immediately if the child has the permission hook but the parent doesn't.
	const stopPermissions = attachPermissions?.(child, signal) ?? serve(child, signal, async () => ({ block: true, reason: "Parent permission handler unavailable." }));
	const stopBrowser = attachBrowser?.(child, signal, cancel);
	let last: AssistantMessage | undefined;
	const usage = new Usage();
	let stderr = "";
	child.stderr!.on("data", (chunk) => {
		stderr = (stderr + chunk).slice(-1500);
	});
	const lines = createInterface({ input: child.stdout! });
	lines.on("line", (line) => {
		let event;
		try {
			event = JSON.parse(line);
		} catch {
			return;
		}
		live.event(event);
		if (event.type === "message_end" && event.message?.role === "assistant") {
			last = event.message as AssistantMessage;
			usage.add(last.usage);
		}
		if (event.type === "tool_execution_start")
			progress(`${event.toolName} · ${usage.context} context · ${usage.generated} generated`);
	});
	try {
		const [code] = await once(child, "close");
		signal?.throwIfAborted();
		const text = last?.content
			.filter((c) => c.type === "text")
			.map((c) => c.text)
			.join("\n")
			.trim();
		if (code !== 0 || !text || last?.stopReason !== "stop") {
			throw new Error(last?.errorMessage || stderr.trim() || `Child stopped: ${last?.stopReason ?? code}`);
		}
		return { text, usage };
	} finally {
		clearTimeout(killTimer);
		signal?.removeEventListener("abort", cancel);
		lines.close();
		stopPermissions();
		await stopBrowser?.();
	}
}
