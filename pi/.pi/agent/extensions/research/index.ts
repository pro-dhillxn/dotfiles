import { StringEnum, validateToolArguments, type ToolCall } from '@earendil-works/pi-ai';
import type { ExtensionAPI, ExtensionContext, ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { withDialogs } from '../permissions/bridge.ts';
import { createBrowser } from './browser.ts';
import { request, serve, type BrowserLaunch } from './bridge.ts';
import { interact } from './interaction.ts';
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
	if (process.env.PI_IS_SUBAGENT) {
		registerTools(pi, browser, tool => pi.registerTool({
			...tool, execute: (_id, args, signal) => request(tool.name, args, signal),
		}));
		return;
	}
	pi.on('session_start', (_event, ctx) => { ui = ctx.ui; });
	pi.on('session_shutdown', browser.close);

	// Keep approval dialogs and manual verification exclusive across agents.
	let pending = Promise.resolve();
	function enqueue<T>(run: () => Promise<T>, signal?: AbortSignal) {
		// Cancellation while queued must not wait behind another agent's CAPTCHA.
		if (signal?.aborted) return Promise.reject<T>(signal.reason);
		const waiting = Promise.withResolvers<T>();
		const abort = () => waiting.reject(signal?.reason);
		signal?.addEventListener('abort', abort, { once: true });
		const result = pending.then(() => {
			signal?.removeEventListener('abort', abort);
			signal?.throwIfAborted();
			return run();
		});
		pending = result.then(() => {}, () => {});
		result.then(waiting.resolve, waiting.reject);
		return waiting.promise;
	}
	registerTools(pi, browser, tool => pi.registerTool({
		...tool, execute: (id, args, signal, update, ctx) =>
			enqueue(() => tool.execute(id, args, signal, update, withDialogs(pi, ctx)), signal),
	}));
	pi.events.on('research:launch', data => {
		const launch = data as BrowserLaunch;
		launch.attach = (child, signal, cancel) => {
			const scope = browser.scope();
			const tools = new Map<string, ToolDefinition<any, any, any>>();
			registerTools(pi, scope, tool => tools.set(tool.name, tool));
			const parent = withDialogs(pi, launch.ctx);
			const prefix = launch.label.replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
			const ctx: ExtensionToolContext = {
				...parent, abort: cancel,
				ui: {
					...parent.ui,
					confirm: (title, ...args) => parent.ui.confirm(`${prefix}\n${title}`, ...args),
					select: (title, ...args) => parent.ui.select(`${prefix}\n${title}`, ...args),
				},
			};
			return serve(child, signal, (name, args, signal) => enqueue(async () => {
				const tool = tools.get(name);
				if (!tool || !pi.getActiveTools().includes(name)) throw new Error('Browser tool unavailable.');
				const params = validateToolArguments(tool, {
					type: 'toolCall', id: 'browser', name, arguments: args as ToolCall['arguments'],
				});
				return tool.execute('browser', params, signal, undefined, ctx);
			}, signal), scope.dispose);
		};
	});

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
}

function registerTools(pi: ExtensionAPI, browser: ReturnType<ReturnType<typeof createBrowser>['scope']>,
	register: ExtensionAPI['registerTool']) {
	async function readTab(args, ctx: ExtensionContext, signal?: AbortSignal, status?: number) {
		const page = browser.tab(args.tab);
		signal?.throwIfAborted();
		// A challenge can be served with either a successful or an error status.
		if (await page.evaluate(needsVerification)) {
			const stopped = await verify(page, args.tab, browser.isDedicated(), pi, ctx, signal, browser.access.check);
			if (stopped) return message(`Tab ${args.tab}: ${stopped} Do not retry or automate verification.`);
			// The original HTTP status no longer describes the live page. Never replay the request.
		} else if (status && status >= 400) {
			return message(`Tab ${args.tab}: HTTP ${status}. Do not retry challenges or rate limits. Ask the user or use another permitted source.`);
		}
		return { content: await inspect(page, args, signal, browser.access.check), details: undefined };
	}

	register({
		name: 'browser_open', label: 'Open in Pi browser', executionMode: 'sequential',
		description: 'Open a URL or search with query (Google by default). Use fields for JSON or find for focused text on the first call.',
		promptSnippet: 'Browse or search in the selected real browser. No search API needed.',
		promptGuidelines: [
			'Use the research skill and browser_open for current public docs, data and trends. Do not switch browsers, use direct HTTP or hosted search tools without permission.',
			'Use browser_open for local previews (localhost, 127.0.0.1 or [::1]). Pi asks once per origin per session. Never bypass a denial with curl, standalone Playwright or other tools.',
		],
		parameters: Type.Object({
			url: Type.Optional(Type.String({ minLength: 1, maxLength: 4096 })),
			query: Type.Optional(Type.String({ minLength: 1, maxLength: 400, pattern: '\\S' })),
			engine: Type.Optional(StringEnum(['google', 'brave', 'duckduckgo'] as const)),
			tab: Type.Optional(Type.Integer({ minimum: 1, description: 'Reuse an existing Pi tab ID only. Omit to create a new tab (max 8).' })),
			...readOptions,
		}),
		async execute(_id, args, signal, _update, ctx) {
			const { tab, status } = await browser.open(args as Parameters<typeof browser.open>[0], signal, ctx);
			return readTab({ ...args, tab }, ctx, signal, status);
		},
	});

	register({
		name: 'browser_read', label: 'Read Pi tab', executionMode: 'sequential',
		description: 'List Pi tabs if tab omitted. Otherwise inspect live text, JSON fields, a snapshot with interactive refs, or a viewport screenshot without navigating. Use offset to continue.',
		parameters: Type.Object({ tab: Type.Optional(tab), ...readOptions }),
		async execute(_id, args, signal, _update, ctx) {
			if (!args.tab) return message(await browser.list());
			return readTab(args, ctx, signal);
		},
	});

	register({
		name: 'browser_act', label: 'Interact with Pi tab', executionMode: 'sequential',
		description: 'close_all closes only your own Pi tabs, without disconnecting. All other actions need an existing tab. Hover/click require a snapshot ref. Clicks require confirmation.',
		parameters: Type.Object({
			tab: Type.Optional(tab), action: StringEnum(['up', 'down', 'close', 'close_all', 'hover', 'click'] as const),
			ref: Type.Optional(Type.String({ pattern: '^(f[0-9]+)?e[0-9]+$' })),
			reason: Type.Optional(Type.String({ minLength: 1, maxLength: 200, pattern: '\\S', description: 'For clicks, briefly explain your intent to the user.' })),
		}),
		async execute(_id, { tab, action, ref, reason }, signal, _update, ctx: ExtensionContext) {
			signal?.throwIfAborted();
			if (reason && action !== 'click') throw new Error('reason requires a click.');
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
				return message(await interact(page, { tab, action, ref, reason }, ctx, signal, browser.access));
			}
			return message(`${action} · tab ${tab}`);
		},
	});
}
