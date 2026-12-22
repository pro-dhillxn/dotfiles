import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { publicURL } from './network.ts';

// Runs in the tab. A status code, a mention in search results, or a background
// CAPTCHA script alone isn't evidence that the user needs to do anything.
export function needsVerification(doc = document) {
	if (doc.contentType !== 'text/html' || !doc.body) return false;
	const text = doc.body.innerText.trim();
	if (text.length > 4000) return false;
	const prompt = `${doc.title.trim()}\n${text}`.replaceAll('’', "'");
	if (/^(?:captcha|human verification)$/i.test(doc.title.trim())) return true;
	if (/^(?:please )?(?:verify|confirm|prove) (?:that )?you(?: are|'re) (?:a human|human|not a (?:robot|bot))\b/im.test(prompt)) return true;
	if (/^are you a (?:robot|human)\?|^(?:please )?(?:solve|complete) (?:the |this )?(?:following )?captcha\b/im.test(prompt)) return true;
	if (/complete (?:the following|this) challenge [^.?!]*\bhuman\b/i.test(text)) return true;
	const widget = doc.querySelector('form#challenge-form, form[action*="/captcha"], iframe[title*="captcha" i], iframe[src*="challenges.cloudflare.com/"]');
	return !!widget?.getClientRects().length;
}

// Check and toggle in one compositor call. Never interpolate browser content,
// open an empty workspace, displace another scratchpad, or undo a manual hide.
const reveal = `
	local win = hl.get_window("class:^pi-browser$")
	local ws = win and win.workspace
	if not ws or ws.name ~= "special:pi" or ws.visible or hl.get_active_special_workspace() then return end
	hl.dispatch(hl.dsp.workspace.toggle_special("pi"))
	return "shown"`;
const restore = `
	local ws = hl.get_active_special_workspace()
	if ws and ws.name == "special:pi" then hl.dispatch(hl.dsp.workspace.toggle_special("pi")) end`;

export async function verify(page, tab: number, dedicated: boolean, pi: ExtensionAPI, ctx: ExtensionContext, signal?: AbortSignal, checkURL = publicURL) {
	signal?.throwIfAborted();
	const host = checkURL(page.url()).host;
	if (!ctx.hasUI) return 'Human verification required. Ask the user to solve it manually.';
	const hint = dedicated ? ' Use Super+Shift+S to return to Pi if covered.' : '';
	const approved = await ctx.ui.confirm(`Show tab ${tab} for verification on ${host}?`,
		`Solve the CAPTCHA, then select Continue in Pi.${hint} Choose No to skip.`, { signal });
	signal?.throwIfAborted();
	if (!approved) return 'Verification skipped.';
	if (page.isClosed() || checkURL(page.url()).host !== host) return 'Tab closed or site changed before verification.';

	const workspace = (script: string) => pi.exec('hyprctl', ['repl', script], { timeout: 2000 })
		.then(result => result.code === 0 && result.stdout.trim() === 'shown').catch(() => false);
	const shown = dedicated && await workspace(reveal);
	try {
		signal?.throwIfAborted();
		await page.bringToFront();
		const manual = dedicated && !shown ? ' Super+Shift+S toggles the Pi browser.' : '';
		const choice = await ctx.ui.select(`Finish verification on ${host}, then continue here.${manual}`,
			['Continue', 'Skip', 'Cancel research'], { signal });
		signal?.throwIfAborted();
		if (choice !== 'Continue') {
			if (choice !== 'Skip') ctx.abort();
			return 'Verification skipped.';
		}
		if (page.isClosed()) return 'Verification tab closed.';
		checkURL(page.url());
		if (await page.evaluate(needsVerification)) return 'Verification is still pending.';
	} finally {
		if (shown) await workspace(restore);
	}
}
