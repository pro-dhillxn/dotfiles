import { StringEnum } from '@earendil-works/pi-ai';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { createBrowser } from './browser.ts';
import { inspect } from './research.ts';
import { needsVerification, verify } from './verification.ts';

const tab = Type.Integer({ minimum: 1 });
const readOptions = {
	view: Type.Optional(StringEnum(['text', 'snapshot', 'screenshot'] as const)),
	fields: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 120 }), {
		minItems: 1, maxItems: 20, description: 'For JSON documents only: dotted paths, e.g. ["stargazers_count", "license.spdx_id", "assets.0.name"].',
	})),
	find: Type.Optional(Type.String({ minLength: 1, maxLength: 200, description: 'Search the entire extracted page before truncation, ignoring case.' })),
	offset: Type.Optional(Type.Integer({ minimum: 0 })),
	limit: Type.Optional(Type.Integer({ minimum: 256, maximum: 16000, description: 'Characters to return. Default 8000, or 3000 with find.' })),
};
function message(text: string) {
	return { content: [{ type: 'text' as const, text }], details: undefined };
}

export default function (pi: ExtensionAPI) {
	let ui: ExtensionContext['ui'] | undefined;
	const browser = createBrowser({
		onActive: name => ui?.setStatus('browser', name ? `browser ${name}` : undefined),
	});
	pi.on('session_start', (_event, ctx) => { ui = ctx.ui; });
	pi.on('session_shutdown', browser.close);

	async function readTab(args, ctx: ExtensionContext, signal?: AbortSignal, status?: number) {
		const page = browser.tab(args.tab);
		signal?.throwIfAborted();
		// A challenge can be served with either a successful or an error status.
		if (await page.evaluate(needsVerification)) {
			const stopped = await verify(page, args.tab, browser.isDedicated(), pi, ctx, signal);
			if (stopped) return message(`Tab ${args.tab}: ${stopped} Do not retry or automate verification.`);
			// The original HTTP status no longer describes the live page. Never replay the request.
		} else if (status && status >= 400) {
			return message(`Tab ${args.tab}: HTTP ${status}. Do not retry challenges or rate limits. Ask the user or use another permitted source.`);
		}
		return { content: await inspect(page, args, signal), details: undefined };
	}

	const usage = 'status | profiles | use NAME | dedicated | attach PORT | close';
	pi.registerCommand('browser', {
		description: `Pi browser: ${usage}`,
		async getArgumentCompletions(prefix) {
			const choices = prefix.startsWith('use ')
				? (await browser.profiles()).map(name => `use ${name}`)
				: ['status', 'profiles', 'use ', 'dedicated', 'attach ', 'close'];
			const matches = choices.filter(value => value.startsWith(prefix));
			return matches.length ? matches.map(value => ({ value, label: value })) : null;
		},
		async handler(args, ctx) {
			const command = args.trim();
			try {
				if (command === 'profiles') {
					return ctx.ui.notify(`${browser.userStatus()}\nProfiles: ${(await browser.profiles()).join(', ')}`, 'info');
				}
				if (!command || command === 'status') return ctx.ui.notify(browser.userStatus(), 'info');
				if (!ctx.isIdle()) return ctx.ui.notify('Wait for Pi to finish before switching browsers.', 'warning');
				if (command === 'dedicated') await browser.start();
				else if (command.startsWith('use ')) await browser.start({ profile: command.slice(4).trim() });
				else if (command === 'close') await browser.close();
				else if (command.startsWith('attach ')) await browser.start({ port: command.slice(7).trim() });
				else throw new Error(`Usage: /browser [${usage}]`);
				ctx.ui.notify(browser.userStatus(), 'info');
			} catch (error) {
				ctx.ui.notify(String(error), 'error');
			}
		},
	});

	pi.registerTool({
		name: 'browser_open', label: 'Open in Pi browser', executionMode: 'sequential',
		description: 'Open a URL or search with query (Google by default). Use fields for JSON or find for focused text on the first call.',
		promptSnippet: 'Browse or search in the selected real browser. No search API needed.',
		promptGuidelines: ['Use the research skill and browser_open for current public docs, data and trends. Do not switch browsers, use direct HTTP or hosted search tools without permission.'],
		parameters: Type.Object({
			url: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
			query: Type.Optional(Type.String({ minLength: 1, maxLength: 400, pattern: '\\S' })),
			engine: Type.Optional(StringEnum(['google', 'brave', 'duckduckgo'] as const)),
			tab: Type.Optional(Type.Integer({ minimum: 1, description: 'Reuse an existing Pi tab ID only. Omit to create a new tab (max 8).' })),
			...readOptions,
		}),
		async execute(_id, args, signal, _update, ctx) {
			const { tab, status } = await browser.open(args, signal);
			return readTab({ ...args, tab }, ctx, signal, status);
		},
	});

	pi.registerTool({
		name: 'browser_read', label: 'Read Pi tab', executionMode: 'sequential',
		description: 'List Pi tabs if tab omitted. Otherwise inspect live text, JSON fields, a snapshot with interactive refs, or a viewport screenshot without navigating. Use offset to continue.',
		parameters: Type.Object({ tab: Type.Optional(tab), ...readOptions }),
		async execute(_id, args, signal, _update, ctx) {
			if (!args.tab) return message(browser.list());
			return readTab(args, ctx, signal);
		},
	});

	pi.registerTool({
		name: 'browser_act', label: 'Interact with Pi tab', executionMode: 'sequential',
		description: 'close_all closes only Pi-created tabs, without disconnecting. All other actions need an existing tab. Hover/click require a snapshot ref. Clicks require confirmation.',
		parameters: Type.Object({
			tab: Type.Optional(tab), action: StringEnum(['up', 'down', 'close', 'close_all', 'hover', 'click'] as const),
			ref: Type.Optional(Type.String({ pattern: '^(f[0-9]+)?e[0-9]+$' })),
		}),
		async execute(_id, { tab, action, ref }, signal, _update, ctx: ExtensionContext) {
			signal?.throwIfAborted();
			if (action === 'close_all') {
				if (tab || ref) throw new Error('Use close_all without tab or ref.');
				return message(`Closed ${await browser.closeTabs()} Pi tabs. ${browser.status()}`);
			}
			if (!tab) throw new Error(`${action} requires an existing tab ID.`);
			const page = browser.tab(tab);
			if (action === 'close') await page.close();
			else if (action === 'up' || action === 'down') {
				await page.mouse.wheel(0, action === 'up' ? -600 : 600);
			} else {
				if (!ref) throw new Error('Provide a ref from browser_read with view="snapshot".');
				const element = page.locator(`aria-ref=${ref}`);
				const options = { timeout: 4000, signal };
				if (action === 'hover') await element.hover(options);
				else {
					// Taking a second ARIA snapshot here invalidates the user's original ref.
					const label = await element.evaluate((node: Element) => {
						const name = node.getAttribute('aria-label') || node.textContent || node.getAttribute('title') || '';
						return `${node.tagName}: ${name.trim().slice(0, 180)}`;
					}, undefined, options);
					if (!ctx.hasUI || !await ctx.ui.confirm(`Click on ${new URL(page.url()).host}?`, label.replace(/[\p{Cc}\p{Cf}]/gu, ' '), { signal })) {
						throw new Error('Click not approved.');
					}
					await element.click(options);
				}
			}
			return message(`${action} · tab ${tab}`);
		},
	});
}
