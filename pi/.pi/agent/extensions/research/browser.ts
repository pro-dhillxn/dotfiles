import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir, debuggerURL, dependency, publicURL } from './network.ts';

const searchURLs = {
	google: 'https://www.google.com/search?q=',
	brave: 'https://search.brave.com/search?q=',
	duckduckgo: 'https://duckduckgo.com/?q=',
};

async function dedicated() {
	const profile = join(dataDir, 'profile');
	await mkdir(profile, { mode: 0o700, recursive: true });
	// Keep Brave's real network, extensions, keyring and sandbox defaults.
	// The control pipe is private to this process, not a listening TCP port.
	return dependency('@xmorse/playwright-core').chromium.launchPersistentContext(profile, {
		executablePath: '/usr/bin/brave', headless: false, chromiumSandbox: true,
		viewport: null, acceptDownloads: false, timeout: 15000, ignoreDefaultArgs: true,
		args: [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--class=pi-browser',
			'--no-first-run', '--no-default-browser-check', 'about:blank'],
	});
}

export function createBrowser() {
	let context;
	let attachedPort;
	let nextId = 1;
	const tabs = new Map();

	function status() {
		const target = attachedPort ? `attached :${attachedPort}` : 'dedicated Brave';
		return `${target} · ${context ? `${tabs.size} Pi tabs` : 'disconnected'}`;
	}

	async function closeTabs() {
		// Never enumerate the full context: it can contain tabs opened by the user.
		const owned = [...tabs.values()];
		const closed = await Promise.allSettled(owned.map(page => page.close()));
		return closed.filter(result => result.status === 'fulfilled').length;
	}

	async function close() {
		const old = context;
		context = undefined;
		if (!old) return;
		if (!attachedPort) {
			tabs.clear();
			return old.close();
		}
		await closeTabs();
		tabs.clear();
		// For connectOverCDP, Browser.close disconnects the driver, not the remote browser.
		await old.browser().close();
	}

	async function start(port?: string) {
		if (context && port === attachedPort) return;
		if (port && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)) throw new Error('Invalid debug port.');
		await close();
		attachedPort = port;
		if (port) {
			const endpoint = await debuggerURL(port);
			const browser = await dependency('@xmorse/playwright-core').chromium.connectOverCDP(endpoint, {
				noDefaults: true, timeout: 8000,
			});
			context = browser.contexts()[0];
			if (!context) {
				await browser.close();
				throw new Error('No default browser context on this port.');
			}
		} else {
			context = await dedicated();
		}
		const current = context;
		current.once('close', () => {
			if (context === current) {
				context = undefined;
				tabs.clear();
			}
		});
	}

	function tab(id) {
		const page = tabs.get(id);
		if (!page) throw new Error(`Unknown Pi tab ${id}. Omit tab to create one; browser_read with no arguments lists existing IDs.`);
		publicURL(page.url());
		return page;
	}

	async function open({ url, query, engine, tab: id }: { url?: string; query?: string; engine?: keyof typeof searchURLs; tab?: number }, signal?: AbortSignal) {
		if (!!url === !!query) throw new Error('Give either url or query.');
		if (url && engine) throw new Error('Use engine only with query.');
		if (engine && !Object.hasOwn(searchURLs, engine)) throw new Error('Unknown search engine.');
		const target = publicURL(query ? searchURLs[engine ?? 'google'] + encodeURIComponent(query) : url);
		signal?.throwIfAborted();
		if (!context && attachedPort) throw new Error('Disconnected. Use /browser attach PORT or /browser dedicated.');
		let page = id ? tab(id) : undefined;
		if (!page) {
			if (tabs.size >= 8) throw new Error('Eight Pi tabs open. Reuse a returned tab ID or use browser_act close or close_all.');
			if (!context) await start();
			signal?.throwIfAborted();
			page = await context.newPage();
			id = nextId++;
			tabs.set(id, page);
			page.once('close', () => tabs.delete(id));
		}
		try {
			const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 20000, signal });
			publicURL(page.url());
			await page.waitForLoadState('load', { timeout: 3000, signal }).catch(() => {});
			signal?.throwIfAborted();
			return { tab: id, status: response?.status() };
		} catch (error) {
			if (!page.isClosed()) await page.close().catch(() => {});
			throw error;
		}
	}

	function list() {
		return [status(), ...Array.from(tabs, ([id, page]) => `Tab ${id}: ${page.url().slice(0, 500)}`)].join('\n');
	}

	return { start, close, closeTabs, open, tab, status, list, isDedicated: () => !attachedPort };
}
