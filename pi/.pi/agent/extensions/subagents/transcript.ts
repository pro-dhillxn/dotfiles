import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import {
	AssistantMessageComponent,
	ToolExecutionComponent,
	UserMessageComponent,
	createReadToolDefinition,
	createWriteToolDefinition,
	createEditToolDefinition,
	createBashToolDefinition,
	createFindToolDefinition,
	createGrepToolDefinition,
	createLsToolDefinition,
	type ToolRenderers,
} from "@earendil-works/pi-coding-agent";
import { Container, ScrollView, type TUI } from "@earendil-works/pi-tui";

export function userText(message: Extract<Message, { role: "user" }>) {
	return typeof message.content === "string"
		? message.content
		: message.content
				.filter((part) => part.type === "text")
				.map((part) => part.text)
				.join("\n");
}

// Render only. Opening a child must never switch the parent session or execute a tool.
export class Transcript {
	private chat = new Container();
	readonly scroll = new ScrollView(this.chat, { follow: "end", scrollbar: "hidden" });
	private tools = new Map<string, ToolExecutionComponent>();
	private renderers: Record<string, ToolRenderers>;
	private expanded: boolean;
	private hidden = false;
	private tui: TUI;
	private cwd: string;
	private partial?: AssistantMessageComponent;
	private count = 0;

	constructor(tui: TUI, cwd: string, expanded: boolean, history: Message[]) {
		this.tui = tui;
		this.cwd = cwd;
		this.expanded = expanded;
		// Pi's heterogeneous renderer registry erases each tool's argument schema.
		this.renderers = {
			read: createReadToolDefinition(cwd),
			write: createWriteToolDefinition(cwd),
			edit: createEditToolDefinition(cwd),
			bash: createBashToolDefinition(cwd),
			grep: createGrepToolDefinition(cwd),
			find: createFindToolDefinition(cwd),
			ls: createLsToolDefinition(cwd),
		} as Record<string, ToolRenderers>;
		for (const message of history) this.add(message);
	}

	private add(message: Message) {
		if (message.role === "user") {
			this.chat.addChild(new UserMessageComponent(userText(message)));
		} else if (message.role === "assistant") {
			this.chat.addChild(new AssistantMessageComponent(message, this.hidden));
			for (const call of message.content) {
				if (call.type !== "toolCall") continue;
				const tool = new ToolExecutionComponent(
					call.name,
					call.id,
					call.arguments,
					{ showImages: false },
					// Pi uses a collapsible preview for empty renderers, but dumps raw output for undefined.
					this.renderers[call.name] ?? {},
					this.tui,
					this.cwd,
				);
				tool.setExpanded(this.expanded);
				tool.setArgsComplete();
				this.tools.set(call.id, tool);
				this.chat.addChild(tool);
			}
		} else if (message.role === "toolResult") {
			this.tools.get(message.toolCallId)?.updateResult(message);
		}
	}

	toggleTools() {
		this.expanded = !this.expanded;
		for (const tool of this.tools.values()) tool.setExpanded(this.expanded);
	}

	toggleThinking() {
		this.hidden = !this.hidden;
		for (const child of this.chat.children) {
			if (child instanceof AssistantMessageComponent) child.setHideThinkingBlock(this.hidden);
		}
	}

	render(width: number, height: number, entries: Message[], stream?: AssistantMessage) {
		if (this.partial && (!stream || this.count < entries.length)) {
			this.chat.removeChild(this.partial);
			this.partial = undefined;
		}
		while (this.count < entries.length) this.add(entries[this.count++]);
		if (stream) {
			if (!this.partial) {
				this.partial = new AssistantMessageComponent(undefined, this.hidden);
				this.chat.addChild(this.partial);
			}
			this.partial.updateContent(stream, true);
		}
		const lines = this.scroll.render(width);
		this.scroll.updateLayout(lines.length, height, () => this.tui.requestRender());
		return lines.slice(this.scroll.scrollTop, this.scroll.scrollTop + height);
	}
}
