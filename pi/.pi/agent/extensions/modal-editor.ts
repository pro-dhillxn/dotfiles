/**
 * Modal Editor - vim-like modal editing example
 *
 * Usage: pi --extension ./examples/extensions/modal-editor.ts
 *
 * - Escape: insert → normal mode (in normal mode, aborts agent)
 * - i: normal → insert mode
 * - hjkl: navigation in normal mode
 * - ctrl+c, ctrl+d, etc. work in both modes
 */

import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { matchesKey } from "@earendil-works/pi-tui";

// Normal mode key mappings: key -> escape sequence (or null for mode switch)
const NORMAL_KEYS: Record<string, string | null> = {
	h: "\x1b[D", // left
	j: "\x1b[B", // down
	k: "\x1b[A", // up
	l: "\x1b[C", // right
	"0": "\x01", // line start
	$: "\x05", // line end
	x: "\x1b[3~", // delete char
	i: null, // insert mode
	a: null, // append (insert + right)
};

class ModalEditor extends CustomEditor {
	private mode: "normal" | "insert" = "insert";

	override handleInput(data: string): void {
		// Escape toggles to normal mode, or passes through for app handling
		if (matchesKey(data, "escape")) {
			if (this.mode === "insert") {
				this.mode = "normal";
			} else {
				super.handleInput(data); // abort agent, etc.
			}
			return;
		}

		// Insert mode: pass everything through
		if (this.mode === "insert") {
			super.handleInput(data);
			return;
		}

		// Normal mode: check mapped keys
		if (data in NORMAL_KEYS) {
			const seq = NORMAL_KEYS[data];
			if (data === "i") {
				this.mode = "insert";
			} else if (data === "a") {
				this.mode = "insert";
				super.handleInput("\x1b[C"); // move right first
			} else if (seq) {
				super.handleInput(seq);
			}
			return;
		}

		// Pass control sequences (ctrl+c, etc.) to super, ignore printable chars
		if (data.length === 1 && data.charCodeAt(0) >= 32) return;
		super.handleInput(data);
	}

	protected override renderBottomBorder(width: number, hiddenLineCount: number): string {
		const label = this.mode === "normal" ? " NORMAL " : " INSERT ";
		if (width <= label.length) return super.renderBottomBorder(width, hiddenLineCount);
		return super.renderBottomBorder(width - label.length, hiddenLineCount) + label;
	}
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setEditorComponent((tui, theme, kb) => new ModalEditor(tui, theme, kb, { embedWorkingStatus: true }));

		// Let Pi manage the spinner, retries, and compaction. Only change the
		// working message when the activity changes, not on every token.
		let activity: string | undefined;
		const tools = new Map<string, string>();
		function show(message?: string) {
			if (activity === message) return;
			activity = message;
			ctx.ui.setWorkingMessage(message);
		}
		function showTools() {
			if (tools.size === 0) show();
			else if (tools.size === 1) show(`Running ${tools.values().next().value}`);
			else show(`Running ${tools.size} tools`);
		}

		pi.on("turn_start", () => show("Waiting for model"));
		pi.on("message_update", ({ assistantMessageEvent: event }) => {
			if (event.type === "thinking_delta") show("Thinking");
			if (event.type === "text_delta") show("Responding");
			if (event.type === "toolcall_start") show("Preparing tool");
		});
		pi.on("tool_execution_start", ({ toolCallId, toolName, parentToolCallId }) => {
			if (parentToolCallId) return;
			tools.set(toolCallId, toolName);
			showTools();
		});
		pi.on("tool_execution_end", ({ toolCallId }) => {
			if (tools.delete(toolCallId)) showTools();
		});
		pi.on("agent_end", () => {
			tools.clear();
			show();
		});
	});
}
