/**
 * Vim-style prompt editing. Esc, jj or jk enter normal mode; Esc there interrupts Pi.
 * Move: hjkl, 0, $, w, b, e, gg, G. Insert: i, a, I, A, o, O.
 * Edit: x, D, C, dd, cc, dw, cw, diw, ciw, p, u. Ctrl+G opens the external editor.
 * Alt+/ or normal-mode : runs a slash command without submitting the draft.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
	CustomEditor, type ExtensionAPI, type ExtensionContext, getPackageDir, type KeybindingsManager, stripFrontmatter,
} from "@earendil-works/pi-coding-agent";
import {
	type AutocompleteProvider, decodePrintableKey, Editor, type EditorTheme, matchesKey, parseKey,
	type TUI, type TuiMouseEvent,
} from "@earendil-works/pi-tui";

const ESCAPE_CHORD_MS = 250;
const LEFT = "\x1b[D", RIGHT = "\x1b[C", HOME = "\x01", END = "\x05";
const WORD_LEFT = "\x1bb", WORD_RIGHT = "\x1bf";
const DELETE = "\x1b[3~", DELETE_WORD = "\x1b[3;3~", DELETE_END = "\x0b", DELETE_START = "\x15";

// Pi's interactive submit handler sends unrecognized commands (including extra
// arguments to no-argument built-ins) as chat. Only dispatch known, draft-safe forms.
const noArgBuiltins = new Set([
	"settings", "scoped-models", "share", "copy", "session", "changelog", "hotkeys", "trust", "logout",
]);
const argBuiltins = new Set(["model", "thinking", "export", "bug", "name", "login", "compact"]);
const commandScope = new AsyncLocalStorage<ModalEditor>();

class CommandLine extends Editor {
	protected override renderBottomBorder(width: number, hidden: number) {
		const label = " COMMAND ";
		if (width <= label.length) return super.renderBottomBorder(width, hidden);
		return super.renderBottomBorder(width - label.length, hidden) + label;
	}
}

class ModalEditor extends CustomEditor {
	private mode: "normal" | "insert" = "insert";
	private pending = "";
	private pendingJ?: ReturnType<typeof setTimeout>;
	private register?: { text: string; linewise: boolean };
	private commandLine?: CommandLine;
	private completions?: AutocompleteProvider;

	constructor(
		tui: TUI,
		private readonly editorTheme: EditorTheme,
		private readonly kb: KeybindingsManager,
		private readonly pi: ExtensionAPI,
		private readonly ctx: ExtensionContext,
	) {
		super(tui, editorTheme, kb, { embedWorkingStatus: true });
	}

	override setAutocompleteProvider(provider: AutocompleteProvider) {
		this.completions = provider;
		super.setAutocompleteProvider(provider);
	}

	// Use a separate editor so the draft keeps its cursor, undo stack and collapsed pastes.
	private openCommandLine() {
		const line = new CommandLine(this.tui, this.editorTheme, {
			paddingX: this.getPaddingX(), autocompleteMaxVisible: this.getAutocompleteMaxVisible(),
		});
		const provider = this.completions;
		if (provider) {
			const names = new Set([...noArgBuiltins, ...argBuiltins, ...this.pi.getCommands().map(cmd => cmd.name)]);
			line.setAutocompleteProvider({
				async getSuggestions(lines, row, col, options) {
					const result = await provider.getSuggestions(lines, row, col, options);
					if (!result || !/^\/\S*$/.test(lines[row].slice(0, col))) return result;
					const items = result.items.filter(({ value }) => names.has(value));
					return items.length ? { ...result, items } : null;
				},
				applyCompletion: provider.applyCompletion.bind(provider),
			});
		}
		line.onSubmit = text => {
			this.commandLine = undefined;
			commandScope.run(this, () => this.runCommand(text))
				.catch(error => this.ctx.ui.notify(String(error), "error"));
		};
		this.commandLine = line;
		line.handleInput("/");
	}

	private async runCommand(text: string) {
		if (!text || text === "/") return;
		const [, name, args] = /^\/(\S+)(?: (.*))?$/.exec(text) ?? [];
		if (argBuiltins.has(name) || (noArgBuiltins.has(name) && !args)) return this.onSubmit?.(text);
		const command = this.pi.getCommands().find(cmd => cmd.name === name);
		if (!command) return this.ctx.ui.notify("Not a draft command. Use / in the main editor.", "warning");
		if (command.source === "extension") {
			this.pi.sendUserMessage(text, { expandPromptTemplates: true });
			return;
		}

		const path = command.sourceInfo.path;
		const content = stripFrontmatter(readFileSync(path, "utf8"));
		if (command.source === "prompt") {
			// Pi doesn't re-export its template argument parser from the extension API.
			const { expandPromptTemplate } = await import(join(getPackageDir(), "dist/core/prompt-templates.js"));
			this.insertTextAtCursor(expandPromptTemplate(text, [{ name, content }]));
		} else {
			const skill = `<skill name="${name.slice("skill:".length)}" location="${path}">\n` +
				`References are relative to ${dirname(path)}.\n\n${content.trim()}\n</skill>`;
			this.insertTextAtCursor(args ? `${skill}\n\n${args}` : skill);
		}
		this.tui.requestRender();
	}

	override setText(text: string) {
		// Dialogs can restore the same text on close. Don't reset the cursor or paste table.
		if (text && text === this.getExpandedText()) return;
		// Only redirect writes from this command, including after an async picker.
		if (commandScope.getStore() === this) {
			if (text) this.insertTextAtCursor(text);
			return;
		}
		super.setText(text);
	}

	override get capturesViewportInput() {
		return this.commandLine?.capturesViewportInput ?? super.capturesViewportInput;
	}

	override handleMouse(event: TuiMouseEvent) {
		return this.commandLine ? this.commandLine.handleMouse(event) : super.handleMouse(event);
	}

	override render(width: number) {
		if (!this.commandLine) return super.render(width);
		this.commandLine.focused = this.focused;
		return this.commandLine.render(width);
	}

	cancelPendingJ() {
		clearTimeout(this.pendingJ);
		this.pendingJ = undefined;
	}

	// Move by logical lines, not wrapped rows or prompt history. Pi's arrows
	// handle graphemes and collapsed paste markers as single cursor steps.
	private goTo(line: number, col: number) {
		const from = this.getCursor().line;
		const up = from > line;
		for (let i = 0; i < Math.abs(from - line); i++) {
			super.handleInput(up ? HOME : END);
			super.handleInput(up ? LEFT : RIGHT);
		}
		const length = this.getLines()[line].length;
		const distance = Math.abs(this.getCursor().col - col);
		if (Math.min(col, length - col) < distance) super.handleInput(col < length / 2 ? HOME : END);
		const current = this.getCursor().col;
		for (let i = 0; i < Math.abs(current - col) && this.getCursor().col !== col; i++) {
			super.handleInput(current < col ? RIGHT : LEFT);
		}
	}

	private firstNonBlank(line = this.getCursor().line) {
		this.goTo(line, Math.max(0, this.getLines()[line].search(/\S/)));
	}

	private clampNormal() {
		const { line, col } = this.getCursor();
		if (col && col === this.getLines()[line].length) super.handleInput(LEFT);
	}

	private word(key: string) {
		const lines = this.getLines();
		const { line, col } = this.getCursor();
		if (key === "b") {
			if (col) super.handleInput(WORD_LEFT);
			if (col && /\S/.test(lines[line].slice(0, col))) return;
			for (let i = line - 1; i >= 0; i--) {
				super.handleInput(LEFT);
				if (lines[i].length) super.handleInput(WORD_LEFT);
				if (/\S/.test(lines[i])) break;
			}
			return;
		}
		if (key === "e" && col < lines[line].length) super.handleInput(RIGHT);
		if (key === "w" && /\S/.test(lines[line][col] ?? "")) super.handleInput(WORD_RIGHT);
		for (let i = line; i < lines.length; i++) {
			const start = this.getCursor().col;
			const offset = lines[i].slice(start).search(/\S/);
			if (offset >= 0) {
				this.goTo(i, start + offset);
				if (key === "e") {
					super.handleInput(WORD_RIGHT);
					super.handleInput(LEFT);
				}
				return;
			}
			super.handleInput(END);
			if (i + 1 < lines.length) super.handleInput(RIGHT);
		}
		this.clampNormal();
	}

	private cut(command: string) {
		const lines = this.getLines();
		const { line, col } = this.getCursor();
		const text = lines[line];
		const linewise = command === "dd" || command === "cc";
		let start = linewise ? 0 : col;
		let end = text.length;
		let action: string | undefined;
		if (command === "x" && col < end) {
			super.handleInput(RIGHT);
			end = this.getCursor().col;
			action = DELETE;
		} else if (command.endsWith("w") && col < end) {
			const inner = command.endsWith("iw");
			if (/\s/.test(text[col])) {
				if (inner) start = text.slice(0, col).trimEnd().length;
				end -= text.slice(col).trimStart().length;
			} else {
				super.handleInput(WORD_RIGHT);
				end = this.getCursor().col;
				if (inner) {
					super.handleInput(WORD_LEFT);
					start = this.getCursor().col;
				}
				const next = text.length - text.slice(end).trimStart().length;
				if (command === "dw" && next > end) end = next;
				else action = DELETE_WORD;
			}
		}
		if (linewise || end > start) this.register = { text: text.slice(start, end), linewise };
		if (end === text.length && !action) action = DELETE_END;
		const removeLine = command === "dd" && lines.length > 1;
		if (action && !removeLine) {
			this.goTo(line, start);
			if (end > start) super.handleInput(action);
		} else if (this.getText() === this.getExpandedText()) {
			// A whole line or word plus trailing spaces should undo in one step.
			this.goTo(line, col);
			if (removeLine) lines.splice(line, 1);
			else lines[line] = text.slice(0, start) + text.slice(end);
			this.setText(lines.join("\n"));
			this.goTo(Math.min(line, lines.length - 1), start);
		} else {
			// setText clears Pi's paste table. Preserve collapsed pastes instead.
			this.goTo(line, start);
			if (removeLine) {
				if (text) super.handleInput(DELETE_END);
				super.handleInput(line < lines.length - 1 ? DELETE : DELETE_START);
			} else {
				const remaining = text.length - (end - start);
				for (let i = start; i < end && this.getLines()[line].length > remaining; i++) {
					super.handleInput(DELETE);
				}
			}
		}
		if (command === "dd") this.firstNonBlank();
		if (command.startsWith("c") || command === "C") this.mode = "insert";
		else this.clampNormal();
	}

	override handleInput(data: string): void {
		if (this.commandLine) {
			if (this.kb.matches(data, "tui.select.cancel")) {
				this.commandLine.setText("");
				this.commandLine = undefined;
			} else this.commandLine.handleInput(data);
			return;
		}
		// Hold only the first j so an escape chord never enters Pi's undo history.
		if (this.pendingJ) {
			this.cancelPendingJ();
			if (matchesKey(data, "j") || matchesKey(data, "k")) data = "\x1b";
			else super.handleInput("j");
		} else if (this.mode === "insert" && matchesKey(data, "j")) {
			this.pendingJ = setTimeout(() => {
				this.pendingJ = undefined;
				super.handleInput("j");
				this.tui.requestRender();
			}, ESCAPE_CHORD_MS);
			return;
		}

		const prefix = this.pending;
		this.pending = "";
		if (matchesKey(data, "alt+/") || (this.mode === "normal" && (data === ":" || matchesKey(data, "shift+;")))) {
			return this.openCommandLine();
		}
		if (matchesKey(data, "escape")) {
			if (prefix) return;
			if (this.mode === "normal") return super.handleInput(data);
			if (this.isShowingAutocomplete()) super.handleInput(data);
			this.mode = "normal";
			if (this.getCursor().col) super.handleInput(LEFT);
			return;
		}
		if (this.mode === "insert") return super.handleInput(data);

		const printable = decodePrintableKey(data);
		const key = printable && parseKey(data)?.startsWith("shift+") ? printable.toUpperCase() : printable ?? data;
		if (key.length !== 1 || key.charCodeAt(0) < 32 || key === "\x7f") return super.handleInput(data);
		const command = prefix + key;
		const { line, col } = this.getCursor();
		switch (command) {
			case "g": case "c": case "ci": case "d": case "di": this.pending = command; break;
			case "h": if (col) super.handleInput(LEFT); break;
			case "l":
				if (col < this.getLines()[line].length) super.handleInput(RIGHT);
				this.clampNormal();
				break;
			case "j": case "k":
				super.handleInput(key === "j" ? "\x1b[B" : "\x1b[A");
				this.clampNormal();
				break;
			case "0": super.handleInput(HOME); break;
			case "$": super.handleInput(END); this.clampNormal(); break;
			case "w": case "b": case "e": this.word(key); break;
			case "gg": this.firstNonBlank(0); break;
			case "G": this.firstNonBlank(this.getLines().length - 1); break;
			case "i": case "a": case "I": case "A": case "o": case "O":
				if (key === "a" && col < this.getLines()[line].length) super.handleInput(RIGHT);
				if (key === "I") this.firstNonBlank();
				if (key === "A" || key === "o") super.handleInput(END);
				if (key === "O") super.handleInput(HOME);
				if (key === "o" || key === "O") this.insertTextAtCursor("\n");
				if (key === "O") super.handleInput(LEFT);
				this.mode = "insert";
				break;
			case "D": case "C": case "x": case "dd": case "cc": case "cw": case "ciw": case "dw": case "diw":
				this.cut(command);
				break;
			case "p":
				if (!this.register) break;
				if (this.register.linewise) {
					super.handleInput(END);
					this.insertTextAtCursor("\n" + this.register.text);
					this.firstNonBlank();
				} else {
					if (col < this.getLines()[line].length) super.handleInput(RIGHT);
					this.insertTextAtCursor(this.register.text);
					super.handleInput(LEFT);
				}
				break;
			case "u": super.handleInput("\x1f"); this.clampNormal(); break;
		}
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
		let editor: ModalEditor | undefined;
		ctx.ui.setEditorComponent((tui, theme, kb) => {
			editor?.cancelPendingJ();
			editor = new ModalEditor(tui, theme, kb, pi, ctx);
			return editor;
		});
		pi.on("session_shutdown", () => editor?.cancelPendingJ());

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
