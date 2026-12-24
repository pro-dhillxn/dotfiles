import { lstat, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { createAccess, dataDir, debuggerURL, dependency } from './network.ts';
import { singleLine } from './research.ts';

const maxTabs = 8;

const searchURLs = {
	google: 'https://www.google.com/search?q=',
	brave: 'https://search.brave.com/search?q=',
	duckduckgo: 'https://duckduckgo.com/?q=',
};

type Target = { profile: string } | { port: string };
const profileName = /^[a-z0-9][a-z0-9_-]{0,31}$/;

function label(target: Target) {
	return 'port' in target ? `:${target.port}` : target.profile;
}

async function directory(path: string, create: boolean) {
	if (create) await mkdir(path, { mode: 0o700, recursive: true });
	// Do not let a symlink alias another browser's user data directory.
	if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a real directory: ${path}`);
	return path;
}

async function dedicated(root: string, name: string) {
	// Preserve the original profile and its logins without migrating anything.
	const path = name === 'default' ? join(root, 'profile') : join(await directory(join(root, 'profiles'), true), name);
	const profile = await directory(path, true);
	// Keep Brave's real network, extensions, keyring and sandbox defaults.
	// The control pipe is private to this process, not a listening TCP port.
	return dependency('@xmorse/playwright-core').chromium.launchPersistentContext(profile, {
		executablePath: '/usr/bin/brave', headless: false, chromiumSandbox: true,
		viewport: null, acceptDownloads: false, timeout: 15000, ignoreDefaultArgs: true,
		args: [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--class=pi-browser',
			'--no-first-run', '--no-default-browser-check', 'about:blank'],
	});
}

export function createBrowser({ root = dataDir, onActive, limit = Number(process.env.PI_BROWSER_MAX_TABS) }: {
	root?: string; onActive?: (name?: string) => void; limit?: number;
} = {}) {
	let context;
	let selected: Target = { profile: 'default' };
	let allowAutoStart = true;
	let pending = Promise.resolve();
	const globalLimit = Number.isSafeInteger(limit) && limit > 0 ? limit : 16;
	const scopes = new Set<Map<number, any>>();
	const count = () => [...scopes].reduce((sum, tabs) => sum + tabs.size, 0);
	let opening = 0;

	async function profiles() {
		try {
			const path = await directory(join(root, 'profiles'), false);
			const entries = await readdir(path, { withFileTypes: true });
			const names = entries.filter(e => e.isDirectory() && profileName.test(e.name) && e.name !== 'default');
			return ['default', ...names.map(e => e.name).sort()];
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ['default'];
			throw error;
		}
	}

	function userStatus() {
		const mode = 'port' in selected ? 'attached' : 'dedicated Brave';
		return `${mode} ${label(selected)} · ${context ? `${count()} Pi tabs` : 'disconnected'}`;
	}

	async function closeOwned(tabs: Map<number, any>) {
		// Never enumerate the full context: it can contain tabs opened by the user.
		const owned = [...tabs.values()];
		const closed = await Promise.allSettled(owned.map(page => page.close()));
		return closed.filter(result => result.status === 'fulfilled').length;
	}

	// Slash commands and shutdown can overlap even when the agent is idle.
	function change(target?: Target) {
		const result = pending.then(() => target ? connect(target) : disconnect());
		pending = result.catch(() => {}); // Report errors to the caller without blocking the next command.
		return result;
	}

	function start(target: Target = { profile: 'default' }) {
		return change(target);
	}

	async function disconnect() {
		allowAutoStart = false;
		const old = context;
		context = undefined;
		if (!old) return;
		onActive?.();
		if ('port' in selected) await Promise.all([...scopes].map(closeOwned));
		for (const tabs of scopes) tabs.clear();
		if ('profile' in selected) return old.close();
		// For connectOverCDP, Browser.close disconnects the driver, not the remote browser.
		await old.browser().close();
	}

	async function connect(target: Target) {
		if ('profile' in target) {
			if (!profileName.test(target.profile)) throw new Error('Use 1–32 lowercase letters, digits, _ or -, starting with a letter or digit.');
		} else if (!/^[1-9]\d{0,4}$/.test(target.port) || Number(target.port) > 65535) {
			throw new Error('Invalid debug port.');
		}
		if (context && label(target) === label(selected)) return;
		await disconnect();
		selected = target;
		if ('port' in target) {
			const endpoint = await debuggerURL(target.port);
			const browser = await dependency('@xmorse/playwright-core').chromium.connectOverCDP(endpoint, {
				noDefaults: true, timeout: 8000,
			});
			context = browser.contexts()[0];
			if (!context) {
				await browser.close();
				throw new Error('No default browser context on this port.');
			}
		} else {
			context = await dedicated(root, target.profile);
		}
		const current = context;
		current.once('close', () => {
			if (context === current) {
				context = undefined;
				for (const tabs of scopes) tabs.clear();
				onActive?.();
			}
		});
		onActive?.(label(selected));
	}

	function scope() {
		const tabs = new Map<number, any>();
		scopes.add(tabs);
		const access = createAccess();
		let nextId = 1;
		let pendingTabs = 0;
		const status = () => context ? `${tabs.size} Pi tabs` : 'disconnected';
		const closeTabs = () => closeOwned(tabs);
		async function dispose() {
			await closeTabs();
			if (!tabs.size) scopes.delete(tabs);
		}

		function tab(id) {
			const page = tabs.get(id);
			if (!page) throw new Error(`Unknown Pi tab ${id}. Available tabs: ${[...tabs.keys()].join(', ') || 'none'}. Omit tab to create one.`);
			access.check(page.url());
			return page;
		}

		async function open({ url, query, engine, tab: id }: { url?: string; query?: string; engine?: keyof typeof searchURLs; tab?: number },
			signal?: AbortSignal, ctx?: ExtensionContext) {
			if (!!url === !!query) throw new Error('Give either url or query.');
			if (url && engine) throw new Error('Use engine only with query.');
			if (engine && !Object.hasOwn(searchURLs, engine)) throw new Error('Unknown search engine.');
			const target = new URL(query ? searchURLs[engine ?? 'google'] + encodeURIComponent(query) : url!);
			await access.approveLocal(target, ctx, signal);
			access.check(target);
			signal?.throwIfAborted();
			await pending;
			signal?.throwIfAborted();
			if (!context && !allowAutoStart) throw new Error('Disconnected. Ask the user to reconnect the browser.');
			let page = id ? tab(id) : undefined;
			if (!page) {
				if (tabs.size + pendingTabs >= maxTabs) throw new Error(`${maxTabs} Pi tabs open. Reuse a returned tab ID or use browser_act close or close_all.`);
				if (count() + opening >= globalLimit) throw new Error(`Global limit of ${globalLimit} Pi tabs reached. Reuse or close a tab.`);
				opening++;
				pendingTabs++;
				try {
					if (!context) await start();
					signal?.throwIfAborted();
					page = await context.newPage();
					id = nextId++;
					tabs.set(id, page);
					page.once('close', () => tabs.delete(id!));
				} finally {
					opening--;
					pendingTabs--;
				}
			}
			try {
				signal?.throwIfAborted();
				const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 20000, signal });
				access.check(page.url());
				await page.waitForLoadState('load', { timeout: 3000, signal }).catch(() => {});
				signal?.throwIfAborted();
				return { tab: id, status: response?.status() };
			} catch (error) {
				if (!page.isClosed()) await page.close().catch(() => {});
				throw error;
			}
		}

		async function list() {
			if (!context) return status();
			const rows = await Promise.all(Array.from(tabs, async ([id, page]) => {
				try {
					const url = access.check(page.url()).href;
					const title = await page.title().catch(() => '');
					if (!tabs.has(id)) return;
					if (page.url() !== url) return `Tab ${id} · navigating`;
					return `Tab ${id} · ${singleLine(title, 120) || '(untitled)'}\n${singleLine(url, 500)}`;
				} catch {
					return `Tab ${id} · unavailable`;
				}
			}));
			return [`${tabs.size}/${maxTabs} Pi tabs · untrusted page titles and URLs`, ...rows.filter(Boolean)].join('\n');
		}

		return { closeTabs, open, tab, status, list, access, dispose, isDedicated: () => 'profile' in selected };
	}
	return { ...scope(), scope, start, close: () => change(), userStatus, profiles };
}
