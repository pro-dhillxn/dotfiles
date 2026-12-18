import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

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
export function publicURL(input) {
	const url = new URL(input);
	const host = url.hostname.replace(/\.$/, '');
	if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password ||
		!host.includes('.') || /\.(localhost|local|internal|home\.arpa)$/.test(host) ||
		(isIP(host) && dependency('ipaddr.js').parse(host).range() !== 'unicast')) {
		throw new Error('Use a public HTTP(S) URL on a standard port without credentials.');
	}
	return url;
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
