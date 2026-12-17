/** Event-driven task indicators, desktop alerts and /changes. TUI only. */
import { release } from "node:os";
import { basename, relative, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const SHORT_TASK_MS = 10_000;
const clean = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

// tmux may outlive the WSL shell that supplied the environment variables.
const isWSL = process.platform === "linux" && Boolean(
	process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP || /microsoft/i.test(release()),
);

function windowsToast(title: string, body: string) {
	// Encode only the data, not the command. Keep arbitrary session names out of
	// PowerShell syntax and use XML text nodes rather than interpolating markup.
	const data = Buffer.from(JSON.stringify([title, body]), "utf8").toString("base64");
	return `
$ErrorActionPreference = 'Stop'
$lines = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
$manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
$xml = $manager::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$nodes = $xml.GetElementsByTagName('text')
foreach ($i in 0,1) { [void]$nodes.Item($i).AppendChild($xml.CreateTextNode($lines[$i])) }
# The stock template carries no <audio> node; pin one so the toast always chimes.
# Schema order requires audio after visual, which appending to the root satisfies.
# Swap the event for Notification.IM / .Mail / .Reminder to change the sound.
$audio = $xml.CreateElement('audio')
$audio.SetAttribute('src', 'ms-winsoundevent:Notification.Default')
[void]$xml.GetElementsByTagName('toast').Item(0).AppendChild($audio)
$toast = [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType=WindowsRuntime]::new($xml)
$manager::CreateToastNotifier('Pi').Show($toast)`;
}

function startTask() {
	return { start: Date.now(), tools: 0, cost: 0, failed: false, files: new Set<string>() };
}

function summarize(task: ReturnType<typeof startTask>, elapsed: number) {
	const seconds = Math.round(elapsed / 1000);
	const duration = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
	const count = (n: number, noun: string) => n ? `${n} ${noun}${n === 1 ? "" : "s"}` : "";
	return [count(task.files.size, "file"), count(task.tools, "tool call"), duration,
		task.cost ? `$${task.cost.toFixed(2)}` : ""].filter(Boolean).join(" · ");
}

export default function (pi: ExtensionAPI) {
	const pane = process.env.TMUX_PANE;
	let task: ReturnType<typeof startTask> | undefined;
	let last = "";
	let prompt: ReturnType<typeof setTimeout> | undefined;
	let pending = Promise.resolve();
	let revision = 0;

	// Serialize prompt open/close and shutdown so a late write can't leave a stale marker.
	function mark(symbol: string) {
		revision++;
		if (!pane) return;
		const args = symbol ? ["-p", "-t", pane, "@pi_state", `${symbol} `] : ["-pu", "-t", pane, "@pi_state"];
		pending = pending.then(async () => {
			await pi.exec("tmux", ["set-option", ...args], { timeout: 1000 });
		}).catch(() => {});
	}

	async function alert(ctx: ExtensionContext, body: string) {
		const current = revision;
		const label = clean(ctx.sessionManager.getSessionName() || basename(ctx.cwd)).slice(0, 80);
		const title = `Pi · ${label}`;
		try {
			if (pane) {
				const clients = await pi.exec("tmux", ["list-clients", "-F", "#{pane_id} #{client_flags}"], { timeout: 1000 });
				if (clients.code !== 0 || current !== revision) return;
				for (const line of clients.stdout.split("\n")) {
					const [active, flags] = line.split(" ");
					if (active === pane && flags?.split(",").includes("focused")) return;
				}
			}
			if (isWSL) {
				await pi.exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", windowsToast(title, body)], { timeout: 5000 });
			} else if (pane) {
				await pi.exec("notify-send", ["-a", "Pi", "-t", "6000", "--", title, body], { timeout: 2000 });
			} else {
				// Outside tmux let the terminal apply its notification policy (OSC 777).
				process.stdout.write(`\x1b]777;notify;${title.replaceAll(";", " ")};${body}\x07`);
			}
		} catch { /* Desktop integration is optional. */ }
	}

	pi.on("agent_start", (_event, ctx) => {
		if (ctx.mode !== "tui" || task) return; // Retries and queued follow-ups share one task.
		task = startTask();
		mark("●");
	});
	pi.on("ui_prompt_start", (event, ctx) => {
		if (!task) return;
		mark("?");
		const permission = /permission|dangerous command/i.test(event.title ?? "");
		// Never forward command text, prompts or assistant output to the desktop.
		prompt = setTimeout(() => void alert(ctx, permission ? "Permission required" : "Waiting for your input"), 1000);
	});
	pi.on("ui_prompt_end", () => {
		if (!task) return;
		clearTimeout(prompt);
		mark("●");
	});
	pi.on("message_end", ({ message }) => {
		if (!task || message.role !== "assistant") return;
		task.cost += message.usage.cost.total;
		task.failed = message.stopReason === "error";
	});
	pi.on("tool_execution_end", () => {
		if (task) task.tools++;
	});
	pi.on("tool_result", (event, ctx) => {
		if (!task || event.isError || (event.toolName !== "edit" && event.toolName !== "write")) return;
		const path = event.input.path;
		if (typeof path === "string") task.files.add(relative(ctx.cwd, resolve(ctx.cwd, path)));
	});
	pi.on("agent_settled", (event, ctx) => {
		if (!task) return;
		clearTimeout(prompt);
		const done = task;
		task = undefined;
		const elapsed = Date.now() - done.start;
		const status = event.aborted ? "Stopped" : done.failed ? "Failed" : "Done";
		const summary = `${status} · ${summarize(done, elapsed)}`;
		last = [summary, ...Array.from(done.files, clean)].join("\n");
		mark(event.aborted ? "" : done.failed ? "!" : "✓");
		if (done.files.size || (done.tools && elapsed >= SHORT_TASK_MS)) ctx.ui.notify(summary);
		if (!event.aborted && (done.failed || elapsed >= SHORT_TASK_MS)) void alert(ctx, summary);
	});
	pi.registerCommand("changes", {
		description: "Last task summary and paths touched by successful edit/write calls",
		handler: async (_args, ctx) => ctx.ui.notify(last || "No completed task since loading Pi."),
	});
	pi.on("session_shutdown", async (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		clearTimeout(prompt);
		mark("");
		await pending;
	});
}
