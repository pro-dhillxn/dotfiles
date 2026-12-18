import { copyToClipboard, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Marked, replaceControlCharacters, type Token, truncateToWidth } from "@earendil-works/pi-tui";

function lastReply(ctx: ExtensionContext) {
	for (const entry of ctx.sessionManager.getBranch().reverse()) {
		if (entry.type !== "message" || entry.message.role !== "assistant") continue;
		const { content, stopReason } = entry.message;
		const text = content.filter(part => part.type === "text").map(part => part.text).join("");
		if (text.trim() || stopReason === "stop") return text;
	}
}

function copyBlocks(tokens: Token[]): string[] {
	const blocks: string[] = [];
	for (const token of tokens) {
		if (token.type === "list") {
			for (const item of token.items) blocks.push(...copyBlocks(item.tokens));
		} else if (token.type === "blockquote") {
			// Prefer the examples inside a quoted explanation over the whole explanation.
			const nested = copyBlocks(token.tokens ?? []);
			if (nested.length) blocks.push(...nested);
			else if (token.text.trim()) blocks.push(token.text);
		} else if (token.type === "code" && !token.codeBlockStyle && token.text.trim()) {
			blocks.push(token.text);
		}
	}
	return blocks;
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("smartcopy", {
		description: "Copy a quote or fenced block from the last reply, or the whole reply if none",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") return;
			const reply = lastReply(ctx);
			if (!reply?.trim()) return ctx.ui.notify("No assistant reply to copy.", "warning");

			const blocks = copyBlocks(new Marked().lexer(reply));
			let text = blocks[0] ?? reply;
			if (blocks.length > 1) {
				const width = Math.min(process.stdout.columns || 80, 100) - 4;
				const options = blocks.map((block, i) => {
					const preview = replaceControlCharacters(block).replace(/\s+/g, " ").trim();
					return truncateToWidth(`${i + 1}. ${preview}`, width, "…");
				});
				options.push("Entire reply");
				const choice = await ctx.ui.select("Copy to clipboard", options);
				if (choice === undefined) return;
				text = blocks[options.indexOf(choice)] ?? reply;
			}

			try {
				await copyToClipboard(text);
				ctx.ui.notify(text === reply ? "Copied entire reply." : "Copied block.");
			} catch (error) {
				ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
			}
		},
	});
}
