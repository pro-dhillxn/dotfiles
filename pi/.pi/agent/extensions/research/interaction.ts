import { isDeepStrictEqual } from 'node:util';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { createAccess } from './network.ts';
import { singleLine, snapshotRef, type SnapshotRef } from './research.ts';

// Runs in the target frame. Include the enclosing control when the ref is an
// icon or text inside it. Never collect field values or the whole document.
function describe(node: Element, expected: Element) {
	if (node !== expected || !node.isConnected) return null;
	const control = node.closest('a[href],button,input,select,textarea,summary,[role="button"],[role="link"],[role="menuitem"]') || node;
	const doc = control.ownerDocument;
	const labelledBy = control.getAttribute('aria-labelledby')?.split(/\s+/)
		.map(id => doc.getElementById(id)?.textContent).join(' ').trim();
	const text = (el: Element) => ((el as HTMLElement).innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 300);
	const buttonLabel = control instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(control.type) ? control.value : '';
	const name = labelledBy || control.getAttribute('aria-label') || buttonLabel ||
		(control.localName !== 'textarea' && text(control)) || control.getAttribute('title') ||
		control.getAttribute('alt') || control.querySelector('img[alt]')?.getAttribute('alt') || '';
	const group = control.parentElement?.closest('li,article,tr,[role="listitem"],[role="row"],[role="group"],[role="dialog"]') || control.parentElement;
	const context = group && group !== doc.body && group !== doc.documentElement ? text(group) : '';
	const href = control.getAttribute('href');
	const form = control instanceof HTMLButtonElement || control instanceof HTMLInputElement ? control.form : null;
	return {
		frame: doc.URL, role: control.getAttribute('role') || control.localName, enclosing: control !== node,
		checked: control instanceof HTMLInputElement && control.checked,
		name: name.slice(0, 300), context, href: href === null ? '' : new URL(href, doc.baseURI).href,
		form: form && [control.getAttribute('formaction') || form.action, control.getAttribute('formmethod') || form.method],
		state: ['id', 'type', 'disabled', 'aria-disabled', 'aria-pressed', 'aria-checked', 'aria-expanded', 'target']
			.map(key => control.getAttribute(key)),
	};
}

function prompt(target: NonNullable<ReturnType<typeof describe>>, snapshot: SnapshotRef, checkURL: ReturnType<typeof createAccess>['check'], reason?: string) {
	const name = singleLine(target.name || snapshot.name, 160);
	const role = target.enclosing || snapshot.role === 'generic' ? target.role : snapshot.role;
	const lines = [`Target: ${singleLine(role === 'a' ? 'link' : role, 32)} · ${name || '(unlabelled)'}`];
	if (snapshot.name && singleLine(snapshot.name, 160) !== name) {
		lines.push(`Snapshot: ${singleLine(snapshot.role + ' · ' + snapshot.name, 160)}`);
	}
	if (target.context && target.context !== target.name) lines.push(`Context: ${singleLine(target.context, 180)}`);
	if (target.href) {
		try { lines.push(`Link: ${singleLine(checkURL(target.href).href, 200)}`); }
		catch { lines.push('Link: not a public HTTP(S) URL'); }
	}
	if (reason) lines.push(`Agent intent: ${singleLine(reason, 200)}`);
	return lines.join('\n');
}

export async function interact(page, { action, ref, tab, reason }, ctx: ExtensionContext, signal?: AbortSignal, access = createAccess()) {
	const snapshot = snapshotRef(page, ref);
	const hint = snapshot?.name && singleLine(snapshot.name, 80);
	const refresh = `Read a fresh snapshot of tab ${tab}${hint ? ` with find=${JSON.stringify(hint)}` : ''}.`;
	const stale = `stale_ref: cannot resolve ${ref}. No ${action} attempted. ${refresh}`;
	const changed = `target_changed: ${ref} changed. No click attempted. ${refresh}`;
	const options = { timeout: 4000, signal };
	const lookup = { timeout: 1000, signal };
	signal?.throwIfAborted();
	if (!snapshot) throw new Error(stale);
	const url = page.url();
	const locator = page.locator(`aria-ref=${ref}`);
	// Pin the exact DOM node across the human decision. A locator click can
	// re-resolve to a replacement node while waiting for actionability.
	const handle = await locator.elementHandle(lookup).catch(() => undefined);
	try {
		signal?.throwIfAborted();
		if (!handle) throw new Error(stale);
		if (action === 'hover') {
			await handle.hover(options);
			return `hover · tab ${tab}`;
		}
		const read = async () => {
			const target = await locator.evaluate(describe, handle, lookup).catch(() => null);
			signal?.throwIfAborted();
			return page.url() === url ? target : null;
		};
		const before = await read();
		if (!before) throw new Error(stale);
		if (snapshot.href && snapshot.href !== before.href) throw new Error(changed);
		const host = access.check(url).host;
		if (before.href) await access.approveLocal(new URL(before.href), ctx, signal);
		const frame = new URL(before.frame).host;
		const title = `Click on ${host}${frame && frame !== host ? ` (frame: ${frame})` : ''} · tab ${tab}?`;
		const approved = ctx.hasUI && await ctx.ui.confirm(title, prompt(before, snapshot, access.check, reason), { signal });
		signal?.throwIfAborted();
		if (!approved) throw new Error('rejected: click not approved. No click attempted.');
		// Compare full URLs and control state, not the abbreviated prompt.
		if (!isDeepStrictEqual(await read(), before)) throw new Error(changed);
		signal?.throwIfAborted();
		try {
			await handle.click({ ...options, noWaitAfter: true });
		} catch {
			throw new Error(`outcome_unknown: click may have landed on tab ${tab}. Do not retry; inspect the page first.`);
		}
		return `clicked · tab ${tab} · ${ref}. Read the page to verify the effect.`;
	} finally {
		await handle?.dispose().catch(() => {});
	}
}
