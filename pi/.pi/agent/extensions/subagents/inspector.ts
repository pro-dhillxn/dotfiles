import { basename } from "node:path";

const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f\s]+/g, " ").trim();

export function taskTitle(description: string | undefined, task: string) {
	const title =
		clean(description ?? "") ||
		clean(task)
			.replace(/^Task:\s*/i, "")
			.replace(/^You are implementing /i, "Implement ")
			.split(/[.!?]\s+|\s+—\s+|\s+in \//)[0];
	return title.length > 72 ? title.slice(0, 69).replace(/\s+\S*$/, "") + "…" : title || "Untitled task";
}

export function handoffPreview(text: string) {
	for (const line of text.split("\n")) {
		const summary = clean(line)
			.replace(/^(?:#+\s*|[-*]\s+)?(?:\*{0,2}(?:status:\s*)?completed?\b[:.\s*—-]*)?/i, "")
			.replace(/`/g, "").trim();
		if (summary) return summary.slice(0, 160);
	}
	return "";
}

export function toolActivity(tool: string, args: Record<string, unknown> = {}) {
	const path = typeof args.path === "string" ? clean(basename(args.path)) : "";
	switch (tool) {
		case "browser_open":
			return args.query ? "Searching the web" : "Opening page";
		case "browser_read":
			return "Reading browser tab";
		case "browser_act":
			return "Interacting with browser";
		case "read":
			return path ? `Reading ${path}` : "Reading files";
		case "edit":
			return path ? `Editing ${path}` : "Editing files";
		case "write":
			return path ? `Writing ${path}` : "Writing files";
		case "ls":
			return path ? `Listing ${path}` : "Listing files";
		case "grep":
		case "find":
			return "Searching files";
		case "bash": {
			// Never display shell arguments, which can contain credentials.
			const cmd =
				String(args.command ?? "")
					.split(/&&|;|\n/)
					.map((s) => s.trim())
					.find((s) => s && !s.startsWith("cd ")) ?? "";
			if (/\b(pytest|unittest|vitest|jest|test)\b/.test(cmd)) return "Running tests";
			const executable = cmd.match(/^[\w./-]+(?=\s|$)/)?.[0];
			return executable ? `Running ${basename(executable)}` : "Running command";
		}
		default:
			return "Using tool";
	}
}

export type Outcome = "Completed" | "Partial" | "Blocked" | "Failed" | "Cancelled" | "Interrupted";

export function outcome(reason: string, text: string): Outcome {
	if (reason === "aborted") return "Cancelled";
	if (reason === "error") return "Failed";
	if (reason === "length") return "Partial";
	if (reason !== "stop") return "Interrupted";
	const header = text.trimStart().split("\n", 1)[0].replace(/[#*_]/g, "").trim();
	const status = header.match(/^(?:status:\s*)?(completed?|partial|blocked|failed|cancelled)\b/i)?.[1]?.toLowerCase();
	if (status === "blocked") return "Blocked";
	if (status === "failed") return "Failed";
	if (status === "cancelled") return "Cancelled";
	if (status === "partial" || /\b(not yet (started|written)|incomplete|unfinished)\b/i.test(header)) return "Partial";
	return text.trim() ? "Completed" : "Interrupted";
}
