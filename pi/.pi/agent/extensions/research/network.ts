import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

export const dataDir = join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'pi-research');
const load = createRequire(join(dataDir, 'package.json'));
export function dependency(name) {
	try {
		return load(name);
	} catch (error) {
		throw new Error(`Cannot load ${name}. Run sh ~/.pi/agent/extensions/research/install.sh (${error.message})`);
	}
}

// This is an input guard, not a firewall. Don't resolve names outside the
// browser: doing so could bypass the user's chosen VPN or proxy.
export function publicURL(input: string | URL) {
	const url = input instanceof URL ? input : new URL(input);
	const host = url.hostname.replace(/\.$/, '');
	if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password ||
		!host.includes('.') || /\.(localhost|local|internal|home\.arpa)$/.test(host) ||
		(isIP(host) && dependency('ipaddr.js').parse(host).range() !== 'unicast')) {
		throw new Error('Use a public HTTP(S) URL on a standard port without credentials.');
	}
	return url;
}

// One instance per Pi runtime. Only explicit opens and link clicks can prompt;
// redirects, tab listings and extracted links must never grant access.
export function createAccess() {
	const approved = new Set<string>();
	const local = (url: URL) => ['http:', 'https:'].includes(url.protocol) &&
		['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

	function check(input: string | URL) {
		const url = input instanceof URL ? input : new URL(input);
		if (!local(url) || url.username || url.password) return publicURL(url);
		if (!approved.has(url.origin)) throw new Error(`Use browser_open to request access to ${url.origin} first.`);
		return url;
	}

	async function approveLocal(url: URL, ctx?: ExtensionContext, signal?: AbortSignal) {
		if (!local(url)) return;
		if (url.username || url.password) throw new Error('Local URLs cannot contain credentials.');
		if (approved.has(url.origin)) return;
		signal?.throwIfAborted();
		const ok = ctx?.hasUI && await ctx.ui.confirm(`Allow browser access to ${url.origin} for this session?`,
			'Pi can read all paths on this origin. Clicks still require confirmation.', { signal });
		signal?.throwIfAborted();
		if (!ok) throw new Error(`Access to ${url.origin} not approved. Do not retry or bypass with curl, standalone Playwright or other tools.`);
		approved.add(url.origin);
	}

	return { check, approveLocal };
}

// Only the user's /browser command can select a debug port. Never follow an
// HTTP redirect or a debugger URL pointing outside the selected loopback port.
export async function debuggerURL(port) {
	if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error('Usage: /browser attach PORT');
	const host = `127.0.0.1:${port}`;
	const response = await fetch(`http://${host}/json/version`, { redirect: 'error', signal: AbortSignal.timeout(3000) });
	if (!response.ok) throw new Error(`CDP discovery failed: HTTP ${response.status}`);
	const { webSocketDebuggerUrl } = await response.json();
	const url = new URL(webSocketDebuggerUrl);
	if (url.protocol !== 'ws:' || url.host !== host || url.username || url.password || !url.pathname.startsWith('/devtools/browser/')) {
		throw new Error('Expected a browser debugger on the selected loopback port.');
	}
	return url.href;
}
