import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createBrowser } from './browser.ts';
import { debuggerURL, dependency, publicURL } from './network.ts';
import { excerpt, extract, inspect } from './research.ts';
import { needsVerification, verify } from './verification.ts';

const url = 'https://docs.example.org/guide';

test('blocks unsafe explicit navigation targets before starting a browser', async () => {
	const browser = createBrowser();
	for (const input of ['file:///etc/passwd', 'chrome://settings', 'http://localhost/', 'https://foo.local/',
		'http://127.1', 'http://0x7f000001', 'https://[::ffff:127.0.0.1]', 'https://foo:bar@example.org',
		'http://169.254.169.254', 'http://192.168.1.1', 'https://example.org:8080']) {
		assert.throws(() => publicURL(input), /public HTTP/);
		await assert.rejects(browser.open({ url: input }), /public HTTP/);
	}
	await assert.rejects(browser.open({ url, query: 'test' }), /either/);
	await assert.rejects(browser.open({ url, engine: 'google' }), /only with query/);
	await assert.rejects(browser.open({ query: 'test', engine: 'other' }), /Unknown search engine/);
	assert.match(browser.status(), /disconnected/);
});

test('CDP discovery never follows redirects or untrusted websocket endpoints', async t => {
	const mock = t.mock.method(globalThis, 'fetch', async (target, options) => {
		assert.equal(target, 'http://127.0.0.1:9222/json/version');
		assert.equal(options.redirect, 'error');
		return Response.json({ webSocketDebuggerUrl: 'ws://other.example.org:9222/devtools/browser/1' });
	});
	await assert.rejects(debuggerURL('example.org:9222'), /PORT/);
	await assert.rejects(debuggerURL('65536'), /PORT/);
	assert.equal(mock.mock.callCount(), 0);
	const browser = createBrowser();
	await assert.rejects(browser.start('9222'), /loopback/);
	await assert.rejects(browser.open({ url }), /Disconnected/);
});

test('attachment reuses only owned tabs, never navigates existing tabs and fails closed', async t => {
	const endpoint = 'ws://127.0.0.1:9222/devtools/browser/1';
	t.mock.method(globalThis, 'fetch', async () => Response.json({ webSocketDebuggerUrl: endpoint }));
	const context = new EventEmitter();
	context.newPage = async () => {
		const page = new EventEmitter();
		let current;
		page.goto = async input => { current = input; return { status: () => 200 }; };
		page.waitForLoadState = async () => {};
		page.url = () => current;
		page.close = async () => page.emit('close');
		return page;
	};
	context.pages = () => { throw new Error('No inspecting pre-existing tabs'); };
	const disconnect = t.mock.fn();
	context.browser = () => ({ close: disconnect });
	t.mock.method(dependency('@xmorse/playwright-core').chromium, 'connectOverCDP', async (ws, options) => {
		assert.equal(ws, endpoint);
		assert.equal(options.noDefaults, true);
		return { contexts: () => [context] };
	});
	const browser = createBrowser();
	await browser.start('9222');
	assert.throws(() => browser.tab(1), /Unknown/);
	const { tab } = await browser.open({ query: 'a & b' });
	assert.equal(browser.tab(tab).url(), 'https://www.google.com/search?q=a%20%26%20b');
	await browser.open({ query: 'C++ #1', engine: 'google', tab });
	assert.equal(browser.tab(tab).url(), 'https://www.google.com/search?q=C%2B%2B%20%231');
	await browser.open({ query: 'a & b', engine: 'brave', tab });
	assert.equal(browser.tab(tab).url(), 'https://search.brave.com/search?q=a%20%26%20b');
	await browser.open({ query: 'a & b', engine: 'duckduckgo', tab });
	assert.equal(browser.tab(tab).url(), 'https://duckduckgo.com/?q=a%20%26%20b');
	await browser.open({ url, tab });
	assert.equal(browser.tab(tab).url(), url);
	await assert.rejects(browser.open({ url, tab: 2 }), /Omit tab/);
	const second = await browser.open({ url });
	assert.notEqual(tab, second.tab);
	assert.equal(await browser.closeTabs(), 2);
	assert.equal(await browser.closeTabs(), 0);
	assert.equal(disconnect.mock.callCount(), 0);
	assert.match(browser.status(), /0 Pi tabs/);
	assert.throws(() => browser.tab(second.tab), /Unknown/);
	await browser.open({ url });
	await browser.close();
	assert.equal(disconnect.mock.callCount(), 1);
	assert.throws(() => browser.tab(tab), /Unknown/);
	await assert.rejects(browser.open({ url }), /Disconnected/);
});

test('rendered text preserves code, links, README and bounded continuation', () => {
	const html = `<html><body><nav>Menu</nav><main>Files<article class="markdown-body"><h1>Guide</h1>
		<pre><code>const x = 1</code></pre><a href="/ref#test">Reference</a><p>${'a'.repeat(9000)} needle</p></article></main></body></html>`;
	const text = extract(html, 'https://github.com/openai/codex');
	assert.match(text, /```\nconst x = 1/);
	assert.match(text, /https:\/\/github.com\/ref#test/);
	assert.doesNotMatch(text, /Menu|Files/);
	assert.match(excerpt(text, {}), /continue with offset 8000/);
	assert.match(excerpt(text, { offset: 8000 }), /needle/);
	assert.match(excerpt(text, { find: 'NEEDLE' }), /needle/);
	assert.match(excerpt(text, { find: 'NEEDLE', limit: 256 }), /needle/);
	assert.match(excerpt(text, { limit: 16000 }), /needle/);
});

test('search links use explicit public destinations, never guesses from labels or lookalike URLs', () => {
	const destination = `${url}?lang=en&path=a%2Fb#start`;
	const encoded = encodeURIComponent(destination);
	const link = href => extract(`<html><body><a href="${href}">Source</a></body></html>`, 'https://www.google.com/search?q=test');
	for (const href of [`/url?sa=t&url=${encoded}`, `/url?q=${encoded}`, `https://duckduckgo.com/l/?uddg=${encoded}`]) {
		assert.equal(link(href), `[Source](${destination})`);
	}
	for (const href of [`https://www.google.com.example.org/url?q=${encoded}`, `https://www.google.com/search?q=${encoded}`, `${url}?url=${encoded}`]) {
		assert.equal(link(href), `[Source](${href})`);
	}
	assert.equal(link('/url?q=http%3A%2F%2F127.0.0.1'), 'Source');
	assert.equal(link('/url?url=javascript%3Aalert%281%29'), 'Source');
});

test('Google search cleanup preserves prose, code, links and useful controls', () => {
	const html = `<html><body><main><span>[Highlight start]</span>Result<span>[Highlight end]</span>
		<button>Copy code</button><span>Use code with caution.</span><button>Show more</button>
		<p>Use code with caution. Why?</p><code>[Highlight start]</code><a href="/ref"><span>Copy code</span></a>
		</main></body></html>`;
	const text = extract(html, 'https://www.google.com/search?q=test');
	assert.match(text, /Result/);
	assert.match(text, /Show more/);
	assert.match(text, /Use code with caution\. Why\?/);
	assert.match(text, /`\[Highlight start\]`/);
	assert.match(text, /\[Copy code\]\(https:\/\/www.google.com\/ref\)/);
	assert.doesNotMatch(text, /Highlight end/);
	assert.equal(text.match(/Copy code/g).length, 1);
	assert.equal(text.match(/Use code with caution/g).length, 1);
	assert.match(extract(html, url), /Highlight end/);
});

test('JSON text keeps literal keys and respects find limits beyond the first excerpt', async () => {
	const raw = JSON.stringify({ before: 'x'.repeat(16000), tag_name: 'v1', after: 'y'.repeat(18000) });
	const find = 'tag_name';
	const start = raw.indexOf(find) - 600;
	for (const type of ['application/json', 'application/vnd.api+json']) {
		const page = {
			url: () => url, title: async () => 'API', evaluate: async () => type,
			locator: () => ({ innerText: async () => raw }),
			content: async () => `<html><body><pre>${raw}</pre></body></html>`,
		};
		for (const [options, offset, length] of [[{}, 0, 8000], [{ find }, start, 3000], [{ find, limit: 16000 }, start, 16000]]) {
			const [result] = await inspect(page, { tab: 1, ...options });
			assert.equal(result.text.split('\n\n')[1], raw.slice(offset, offset + length));
		}
	}
});

test('JSON fields reduce large API pages without leaking unrelated data or evaluating paths', async () => {
	const raw = JSON.stringify({ assets: [{ name: 'cli' }], license: { spdx_id: 'MIT' },
		body: 'unwanted'.repeat(14000), archived: false, watchers: 0, mirror: null });
	const page = { url: () => url, title: async () => 'API', locator: () => ({ innerText: async () => raw }) };
	const fields = ['assets.0.name', 'license.spdx_id', 'archived', 'watchers', 'mirror', 'constructor', 'license.other'];
	const [result] = await inspect(page, { tab: 3, fields });
	assert.match(result.text, /"assets.0.name":"cli","license.spdx_id":"MIT","archived":false,"watchers":0,"mirror":null/);
	assert.match(result.text, /Missing fields: constructor, license.other/);
	assert.doesNotMatch(result.text, /unwanted/);
	assert.ok(result.text.length < 400);
	page.locator = () => ({ innerText: async () => '<html>not JSON</html>' });
	await assert.rejects(inspect(page, { tab: 3, fields }), /Tab 3: Expected a JSON/);
	await assert.rejects(inspect(page, { tab: 3, fields, view: 'screenshot' }), /fields requires text/);
});

test('verification needs a challenge, not a rate limit, search result or hidden widget', () => {
	const check = (innerText, visible = false) => needsVerification({
		contentType: 'text/html', title: 'Search', body: { innerText },
		querySelector: () => ({ getClientRects: () => visible ? [{}] : [] }),
	});
	assert.ok(check('Please verify that you are a human.'));
	assert.ok(check('Please complete the following challenge to confirm this search was made by a human.'));
	assert.ok(check('Security check', true));
	assert.ok(!check('Too many requests. Try again later.'));
	assert.ok(!check('Results for CAPTCHA\nHow to verify you are human'));
	assert.ok(!needsVerification({ contentType: 'application/json' }));
});

test('manual verification asks before focus, rechecks once and restores only a workspace Pi revealed', async () => {
	const events = [];
	let approved = false, shown = true, pending = false, choice = 'Continue';
	const page = {
		url: () => url, isClosed: () => false, bringToFront: async () => events.push('focus'),
		evaluate: async () => { events.push('check'); return pending; },
	};
	const pi = { exec: async (command, [mode, script]) => {
		assert.equal(command, 'hyprctl');
		assert.equal(mode, 'repl');
		events.push(script.includes('return "shown"') ? 'reveal' : 'restore');
		return { code: 0, stdout: shown ? 'shown\n' : '' };
	} };
	const ctx = { hasUI: true, abort: () => events.push('abort'), ui: {
		confirm: async () => { events.push('confirm'); return approved; },
		select: async () => { events.push('wait'); return choice; },
	} };
	const run = (dedicated = true) => verify(page, 1, dedicated, pi, ctx);
	assert.match(await verify(page, 1, true, pi, { hasUI: false }), /manually/);
	assert.match(await run(), /skipped/);
	assert.deepEqual(events.splice(0), ['confirm']);
	approved = true;
	assert.equal(await run(), undefined);
	assert.deepEqual(events.splice(0), ['confirm', 'reveal', 'focus', 'wait', 'check', 'restore']);
	shown = false;
	pending = true;
	assert.match(await run(), /pending/);
	assert.deepEqual(events.splice(0), ['confirm', 'reveal', 'focus', 'wait', 'check']);
	choice = 'Skip';
	assert.match(await run(false), /skipped/);
	assert.deepEqual(events.splice(0), ['confirm', 'focus', 'wait']);
	shown = true;
	choice = 'Cancel research';
	await run();
	assert.deepEqual(events, ['confirm', 'reveal', 'focus', 'wait', 'abort', 'restore']);
});

test('snapshot and screenshot use the live page, not a second fetch', async () => {
	const page = { url: () => url, title: async () => 'Guide', ariaSnapshot: async () => 'button [ref=e2]', screenshot: async () => Buffer.from('image') };
	const snapshot = await inspect(page, { tab: 1, view: 'snapshot' });
	assert.match(snapshot[0].text, /ref=e2/);
	const shot = await inspect(page, { tab: 1, view: 'screenshot' });
	assert.equal(shot[1].type, 'image');
	assert.equal(shot[1].mimeType, 'image/jpeg');
	await assert.rejects(inspect(page, { tab: 1 }, AbortSignal.abort()), /abort/i);
});
