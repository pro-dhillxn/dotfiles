import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ScrollView, stripTerminalSequences, Text, truncateToWidth } from "@earendil-works/pi-tui";

export function showSnapshot(ctx: ExtensionContext, name: string, snapshot: string) {
	if (ctx.mode !== "tui") return ctx.ui.notify("Open the saved snapshot in interactive Pi.", "warning");
	// Display the session copy as plain text, never terminal commands or an editable file.
	const text = stripTerminalSequences(snapshot).replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
	return ctx.ui.custom<void>((tui, theme, kb, done) => {
		const scroll = new ScrollView(new Text(text.trim() ? text : "(empty plan)", 0, 0), { scrollbar: "hidden" });
		return {
			capturesViewportInput: true,
			invalidate() { scroll.invalidate(); },
			render(width) {
				const lines = scroll.render(width);
				const height = Math.max(1, tui.terminal.rows - 6);
				scroll.updateLayout(lines.length, height, () => tui.requestRender());
				const top = scroll.scrollTop;
				const title = theme.fg("warning", `Read-only snapshot · ${name}/PLAN.md`);
				const hint = theme.fg("muted", `Esc Close  ↑↓ Scroll  PgUp/PgDn  ${top + 1}–${Math.min(top + height, lines.length)}/${lines.length}`);
				return [truncateToWidth(title, width), ...lines.slice(top, top + height), truncateToWidth(hint, width)];
			},
			handleInput(data) {
				if (kb.matches(data, "tui.select.cancel")) return done();
				if (kb.matches(data, "tui.select.up")) scroll.scrollBy(-1);
				else if (kb.matches(data, "tui.select.down")) scroll.scrollBy(1);
				else if (kb.matches(data, "tui.select.pageUp")) scroll.scrollBy(-scroll.viewportHeight);
				else if (kb.matches(data, "tui.select.pageDown")) scroll.scrollBy(scroll.viewportHeight);
			},
		};
	}, { blocked: { kind: "question", message: `View ${name} snapshot` } });
}
