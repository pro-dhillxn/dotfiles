import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBrowser } from './browser.ts';
import { serve } from './bridge.ts';
import { interact } from './interaction.ts';
import { debuggerURL, dependency, publicURL } from './network.ts';
import { excerpt, extract, inspect } from './research.ts';
import { needsVerification, verify } from './verification.ts';

const url = 'https://docs.example.org/guide';

test('blocks unsafe explicit navigation targets before starting a browser or prompting', async t => {
	const browser = createBrowser();
	const ctx = { hasUI: true, ui: { confirm: t.mock.fn(async () => false) } };
	for (const input of ['file:///etc/passwd', 'chrome://settings', 'ftp://localhost/', 'https://foo.local/',
		'http://foo.localhost/', 'http://127.0.0.2', 'https://[::ffff:127.0.0.1]', 'https://foo:bar@example.org',
		'http://169.254.169.254', 'http://192.168.1.1', 'https://example.org:8080', 'http://user@localhost:8080']) {
		assert.throws(() => publicURL(input), /public HTTP/);
		await assert.rejects(browser.open({ url: input }, undefined, ctx), /public HTTP|credentials/);
	}
	assert.equal(ctx.ui.confirm.mock.callCount(), 0);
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
	await assert.rejects(browser.start({ port: '9222' }), /loopback/);
	await assert.rejects(browser.open({ url }), /Disconnected/);
});

function fakeContext() {
	const context = new EventEmitter();
	context.close = async () => context.emit('close');
	context.newPage = async () => {
		const page = new EventEmitter();
		let current;
		page.goto = async input => { current = input; return { status: () => 200 }; };
		page.waitForLoadState = async () => {};
		page.url = () => current;
		page.title = async () => 'Guide';
		page.close = async () => page.emit('close');
		return page;
	};
	context.pages = () => { throw new Error('No inspecting pre-existing tabs'); };
	return context;
}

async function managedBrowsers(t) {
	const root = await mkdtemp(join(tmpdir(), 'pi-research-'));
	t.after(() => rm(root, { recursive: true, force: true }));
	const launch = t.mock.method(dependency('@xmorse/playwright-core').chromium, 'launchPersistentContext', async () => fakeContext());
	return { root, launch };
}

test('agents share one profile but have independent tab IDs, approvals and cleanup', async t => {
	const { root, launch } = await managedBrowsers(t);
	const parent = createBrowser({ root });
	const worker = parent.scope();
	const explorer = parent.scope();
	assert.equal(launch.mock.callCount(), 0);
	await parent.start({ profile: 'work' });
	const local = 'http://localhost:8787/';
	await parent.open({ url: local }, undefined, { hasUI: true, ui: { confirm: async () => true } });
	await assert.rejects(worker.open({ url: local }), /not approved/);
	await worker.open({ url });
	await worker.open({ url: `${url}/second` });
	await explorer.open({ url: `${url}/other` });
	assert.equal(launch.mock.callCount(), 1);
	assert.equal(parent.tab(1).url(), local);
	assert.equal(worker.tab(1).url(), url);
	assert.equal(explorer.tab(1).url(), `${url}/other`);
	assert.throws(() => explorer.tab(2), /Unknown/);
	await assert.rejects(explorer.open({ url, tab: 2 }), /Unknown/);
	assert.doesNotMatch(await explorer.list(), /second|localhost/);
	assert.equal(await explorer.closeTabs(), 1);
	assert.equal(worker.tab(2).url(), `${url}/second`);
	await worker.dispose();
	assert.throws(() => worker.tab(1), /Unknown/);
	assert.equal(parent.tab(1).url(), local);
	await explorer.dispose();
	await parent.close();
});

test('tab reservations enforce per-agent and global limits and release on exit', async t => {
	const { root } = await managedBrowsers(t);
	const parent = createBrowser({ root, limit: 9 });
	const worker = parent.scope();
	await Promise.all(Array.from({ length: 8 }, () => worker.open({ url })));
	await assert.rejects(worker.open({ url }), /8 Pi tabs/);
	const results = await Promise.allSettled([parent.open({ url }), parent.open({ url })]);
	assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
	assert.match(results.find(r => r.status === 'rejected').reason.message, /Global limit/);
	await worker.open({ url, tab: 1 });
	await worker.dispose();
	await parent.open({ url });
	await parent.close();
});

test('browser IPC rejects unknown operations and aborts work before cleanup', async () => {
	const child = new EventEmitter();
	child.connected = true;
	const replies = [];
	child.send = data => replies.push(data);
	const events = [];
	const cleanup = serve(child, undefined, (name, args, signal) => new Promise(resolve => {
		events.push(name);
		signal.addEventListener('abort', () => { events.push('abort'); resolve('cancelled'); });
	}), async () => { events.push('cleanup'); });
	child.emit('message', { browserRequest: 1, name: 'attach' });
	assert.match(replies[0].error, /Invalid/);
	child.emit('message', { browserRequest: 2, name: 'browser_act' });
	await Promise.resolve();
	child.emit('disconnect');
	await cleanup();
	assert.deepEqual(events, ['browser_act', 'abort', 'cleanup']);
	assert.equal(replies.length, 1);
	assert.equal(child.listenerCount('message'), 0);
});

test('loopback approval is per origin and session, before launch and shared across tabs and views', async t => {
	const { root, launch } = await managedBrowsers(t);
	const browser = createBrowser({ root });
	const prompts = [];
	const ctx = { hasUI: true, ui: { confirm: async title => {
		if (!prompts.length) assert.equal(launch.mock.callCount(), 0);
		prompts.push(title);
		return true;
	} } };
	const open = url => browser.open({ url }, undefined, ctx);
	const origin = 'http://127.0.0.1:8787';
	const { tab } = await open(`${origin}/?private`);
	await open(`${origin}/api/state`);
	const page = browser.tab(tab);
	page.screenshot = async () => Buffer.from('image');
	page.ariaSnapshotJSON = async () => [{ role: 'link', url: `${origin}/next` }, { role: 'link', url: 'http://localhost:8787/' }];
	const read = view => inspect(page, { tab, view }, undefined, browser.access.check);
	assert.equal((await read('screenshot'))[1].type, 'image');
	const [snapshot] = await read('snapshot');
	assert.ok(snapshot.text.includes(`${origin}/next`));
	assert.doesNotMatch(snapshot.text, /localhost/);
	assert.ok((await browser.list()).includes(`${origin}/api/state`));
	assert.deepEqual(prompts, [`Allow browser access to ${origin} for this session?`]);
	for (const other of ['http://127.0.0.1:8788', 'https://127.0.0.1:8787', 'http://localhost:8787', 'http://[::1]:8787']) {
		await open(other);
		assert.ok(prompts.at(-1).includes(other));
	}
	await browser.close();
	await assert.rejects(createBrowser({ root }).open({ url: origin }), /not approved/);
});

test('no UI, denial and cancellation never grant loopback access or launch a browser', async t => {
	const { root, launch } = await managedBrowsers(t);
	const browser = createBrowser({ root });
	for (const url of ['http://localhost/', 'http://127.1', 'http://0x7f000001', 'https://[::1]']) {
		assert.throws(() => publicURL(url), /public HTTP/);
		await assert.rejects(browser.open({ url }, undefined, { hasUI: false }), /not approved/);
	}
	const args = { url: 'http://localhost:8787' };
	const ctx = { hasUI: true, ui: { confirm: async () => false } };
	await assert.rejects(browser.open(args, undefined, ctx), /not approved.*curl.*Playwright/);
	const controller = new AbortController();
	ctx.ui.confirm = async () => { controller.abort(); return true; };
	await assert.rejects(browser.open(args, controller.signal, ctx), /abort/i);
	await assert.rejects(browser.open(args), /not approved/);
	assert.equal(launch.mock.callCount(), 0);
});

test('a redirect to an unapproved local port cannot expose the tab or trigger approval', async t => {
	const { root } = await managedBrowsers(t);
	const browser = createBrowser({ root });
	const { tab } = await browser.open({ url });
	const page = browser.tab(tab);
	page.isClosed = () => false;
	page.goto = async () => { page.url = () => 'http://localhost:9999/private'; };
	const ctx = { hasUI: true, ui: { confirm: t.mock.fn(async () => true) } };
	await assert.rejects(browser.open({ url, tab }, undefined, ctx), /request access to http:\/\/localhost:9999/);
	assert.throws(() => browser.tab(tab), /Unknown/);
	assert.equal(ctx.ui.confirm.mock.callCount(), 0);
});

test('managed profiles keep the legacy default, isolate sessions and hide names from tools', async t => {
	const { root, launch } = await managedBrowsers(t);
	const active = [];
	const browser = createBrowser({ root, onActive: name => active.push(name) });
	const other = createBrowser({ root });
	assert.deepEqual(await browser.profiles(), ['default']);
	assert.equal(launch.mock.callCount(), 0);
	const first = await browser.open({ url });
	assert.equal(launch.mock.calls[0].arguments[0], join(root, 'profile'));
	await browser.start({ profile: 'jobs' });
	assert.throws(() => browser.tab(first.tab), /Unknown/);
	const [path, options] = launch.mock.calls[1].arguments;
	assert.equal(path, join(root, 'profiles', 'jobs'));
	assert.equal((await stat(path)).mode & 0o777, 0o700);
	assert.ok(options.args.includes(`--user-data-dir=${path}`));
	assert.ok(options.args.includes('--remote-debugging-pipe'));
	const second = await browser.open({ url, profile: 'ignored' });
	assert.notEqual(first.tab, second.tab);
	await browser.start({ profile: 'jobs' });
	assert.equal(launch.mock.callCount(), 2);
	assert.match(browser.userStatus(), /jobs.*1 Pi tabs/);
	assert.doesNotMatch(await browser.list(), /jobs/);
	assert.doesNotMatch(browser.status(), /jobs/);
	await other.start({ profile: 'dev-2' });
	assert.deepEqual(await browser.profiles(), ['default', 'dev-2', 'jobs']);
	assert.equal(browser.tab(second.tab).url(), url);
	await browser.close();
	assert.deepEqual(active, ['default', undefined, 'jobs', undefined]);
	await assert.rejects(browser.open({ url }), /Disconnected/);
	await browser.start({ profile: 'jobs' });
	assert.equal(launch.mock.calls[3].arguments[0], path);
	await browser.start();
	assert.equal(launch.mock.calls[4].arguments[0], join(root, 'profile'));
	assert.match(other.userStatus(), /dev-2/);
});

test('overlapping switches and shutdown close each managed context in order', async t => {
	const { root, launch } = await managedBrowsers(t);
	const events = [];
	launch.mock.mockImplementation(async path => {
		const context = fakeContext();
		events.push(`open ${path}`);
		context.once('close', () => events.push(`close ${path}`));
		return context;
	});
	const browser = createBrowser({ root });
	await Promise.all([browser.start({ profile: 'one' }), browser.start({ profile: 'two' }), browser.close()]);
	assert.deepEqual(events, ['one', 'two'].flatMap(name => {
		const path = join(root, 'profiles', name);
		return [`open ${path}`, `close ${path}`];
	}));
	await assert.rejects(browser.open({ url }), /Disconnected/);
});

test('invalid names cannot switch profiles; links, launch failures and disconnects never fall back', async t => {
	const { root, launch } = await managedBrowsers(t);
	const browser = createBrowser({ root });
	await browser.start({ profile: 'work' });
	for (const profile of ['', '.', '..', '../work', 'a/b', '/tmp', 'two words', '-bad', ':9222', 'a'.repeat(33)]) {
		await assert.rejects(browser.start({ profile }), /lowercase/);
	}
	assert.match(browser.userStatus(), /work.*0 Pi tabs/);
	const { tab } = await browser.open({ url });
	(await launch.mock.calls[0].result).emit('close');
	assert.throws(() => browser.tab(tab), /Unknown/);
	await assert.rejects(browser.open({ url }), /Disconnected/);
	await symlink('work', join(root, 'profiles', 'alias'));
	await mkdir(join(root, 'profiles', 'default'));
	assert.deepEqual(await browser.profiles(), ['default', 'work']);
	await assert.rejects(browser.start({ profile: 'alias' }), /real directory/);
	assert.equal(launch.mock.callCount(), 1);
	launch.mock.mockImplementationOnce(async () => { throw new Error('Profile busy'); });
	await assert.rejects(browser.start({ profile: 'jobs' }), /busy/);
	assert.match(browser.userStatus(), /jobs.*disconnected/);
	await assert.rejects(browser.open({ url }), /Disconnected/);
	assert.equal(launch.mock.callCount(), 2);
});

test('attachment reuses only owned tabs, never navigates existing tabs and fails closed', async t => {
	const endpoint = 'ws://127.0.0.1:9222/devtools/browser/1';
	t.mock.method(globalThis, 'fetch', async () => Response.json({ webSocketDebuggerUrl: endpoint }));
	const context = fakeContext();
	const disconnect = t.mock.fn();
	context.browser = () => ({ close: disconnect });
	t.mock.method(dependency('@xmorse/playwright-core').chromium, 'connectOverCDP', async (ws, options) => {
		assert.equal(ws, endpoint);
		assert.equal(options.noDefaults, true);
		return { contexts: () => [context] };
	});
	const browser = createBrowser();
	await browser.start({ port: '9222' });
	assert.match(browser.userStatus(), /attached :9222/);
	assert.doesNotMatch(await browser.list(), /9222/);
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
	browser.tab(tab).title = async () => 'Guide\n\u202eTab 99';
	browser.tab(second.tab).title = async () => { throw new Error('navigating'); };
	const list = await browser.list();
	assert.match(list, /2\/8 Pi tabs/);
	assert.match(list, /Tab 1 · Guide Tab 99\nhttps:\/\/docs.example.org\/guide/);
	assert.match(list, /Tab 2 · \(untitled\)/);
	assert.throws(() => browser.tab(4), /Available tabs: 1, 2\. Omit tab/);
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

test('snapshots retain states and resolve only public links against each document base', async t => {
	const bases = t.mock.fn(selector => ({ evaluate: async () => selector.includes('f1e') ? 'https://frame.example.org/sub/' : 'https://example.org/base/' }));
	const page = { url: () => url, title: async () => 'Links', locator: bases, ariaSnapshotJSON: async () => [
		{ role: 'list', children: [
			{ role: 'link', name: 'Card', url: 'one?a=1', ref: 'e2' },
			{ role: 'link', name: 'Two', url: '/two', ref: 'e3' },
			{ role: 'iframe', children: [{ role: 'link', name: 'Frame', url: 'info', ref: 'f1e4' }] },
			{ role: 'button', ref: 'e5', name: 'Open', expanded: false, children: ['Details'] },
			...['javascript:alert(1)', 'http://127.0.0.1/', 'https://me:secret@example.org/'].map(url => ({ role: 'link', url })),
		] },
	] };
	const [result] = await inspect(page, { tab: 1, view: 'snapshot', find: 'Card' });
	assert.match(result.text, /Card" \[ref=e2\] \/url: https:\/\/example.org\/base\/one\?a=1/);
	assert.match(result.text, /https:\/\/example.org\/two/);
	assert.match(result.text, /https:\/\/frame.example.org\/sub\/info/);
	assert.match(result.text, /\[expanded=false\]\n +- text: "Details"/);
	assert.doesNotMatch(result.text, /javascript:|127.0.0.1|secret/);
	assert.equal(bases.mock.callCount(), 2);
});

async function clickFixture(t, href = url) {
	const { access } = createBrowser();
	const target = { role: 'a', name: 'Engineer\n\u202eRole', context: 'Acme · Remote', frame: 'https://frame.example.org/', href };
	const handle = { click: t.mock.fn(async () => {}), dispose: t.mock.fn(async () => {}), hover: t.mock.fn(async () => {}) };
	const locator = { elementHandle: async () => handle, evaluate: t.mock.fn(async (_fn, node) => {
		assert.equal(node, handle);
		return { ...target };
	}) };
	const page = { url: () => url, title: async () => 'Jobs', locator: () => locator,
		ariaSnapshotJSON: t.mock.fn(async () => [{ role: 'link', name: 'Engineer Role', ref: 'f1e2', url: href }]) };
	await inspect(page, { tab: 3, view: 'snapshot' });
	const ctx = { hasUI: true, ui: { confirm: t.mock.fn(async () => true) } };
	const run = (action = 'click', signal) => interact(page, { action, tab: 3, ref: 'f1e2', reason: 'Read details\nonly' }, ctx, signal, access);
	return { run, page, ctx, locator, target, handle };
}

test('click approval separates live context from intent, rechecks once and clicks the pinned node', async t => {
	const { run, page, ctx, locator, handle } = await clickFixture(t);
	assert.match(await run(), /^clicked/);
	const [title, message] = ctx.ui.confirm.mock.calls[0].arguments;
	assert.match(title, /docs.example.org.*frame.example.org.*tab 3/);
	assert.match(message, /link.*Engineer Role/);
	assert.match(message, /Context: Acme · Remote/);
	assert.match(message, /Link: https:\/\/docs.example.org\/guide/);
	assert.match(message, /Agent intent: Read details only/);
	assert.doesNotMatch(message, /\u202e/);
	assert.equal(page.ariaSnapshotJSON.mock.callCount(), 1);
	assert.equal(locator.evaluate.mock.callCount(), 2);
	assert.equal(handle.click.mock.callCount(), 1);
	assert.equal(handle.dispose.mock.callCount(), 1);
	assert.match(await run('hover'), /hover/);
	assert.equal(ctx.ui.confirm.mock.callCount(), 1);
});

test('local link approval never substitutes for click confirmation', async t => {
	const { run, ctx, handle } = await clickFixture(t, 'http://localhost:8787/details');
	const confirm = ctx.ui.confirm.mock;
	const answers = [false, true, false, true];
	confirm.mockImplementation(async () => answers.shift());
	await assert.rejects(run(), /not approved/);
	await assert.rejects(run(), /click not approved/);
	assert.equal(handle.click.mock.callCount(), 0);
	assert.match(await run(), /^clicked/);
	assert.deepEqual(confirm.calls.map(call => call.arguments[0].split(' ')[0]), ['Allow', 'Allow', 'Click', 'Click']);
	assert.match(confirm.calls[3].arguments[1], /Link: http:\/\/localhost:8787\/details/);
});

test('ref timeouts before dispatch are stale, not click failures; failed clicks are never retried', async t => {
	const { run, ctx, locator, handle } = await clickFixture(t);
	const timeout = async () => { throw new Error('timeout'); };
	locator.evaluate.mock.mockImplementationOnce(timeout);
	await assert.rejects(run(), /stale_ref:.*No click attempted.*find="Engineer Role"/);
	assert.equal(ctx.ui.confirm.mock.callCount(), 0);
	assert.equal(handle.click.mock.callCount(), 0);
	handle.click.mock.mockImplementationOnce(timeout);
	await assert.rejects(run(), /outcome_unknown:.*Do not retry/);
	assert.equal(handle.click.mock.callCount(), 1);
	assert.equal(handle.dispose.mock.callCount(), 2);
});

test('denied, unavailable, aborted or changed approvals do not dispatch clicks', async t => {
	const { run, ctx, page, target, handle } = await clickFixture(t);
	ctx.hasUI = false;
	await assert.rejects(run(), /rejected/);
	ctx.hasUI = true;
	ctx.ui.confirm.mock.mockImplementationOnce(async () => false);
	await assert.rejects(run(), /rejected/);
	const controller = new AbortController();
	ctx.ui.confirm.mock.mockImplementationOnce(async () => { controller.abort(); return true; });
	await assert.rejects(run('click', controller.signal), /abort/i);
	ctx.ui.confirm.mock.mockImplementationOnce(async () => { target.name = 'Apply'; return true; });
	await assert.rejects(run(), /target_changed/);
	ctx.ui.confirm.mock.mockImplementationOnce(async () => { page.url = () => url + '/new'; return true; });
	await assert.rejects(run(), /target_changed/);
	target.href = 'https://other.example.org';
	await assert.rejects(run(), /target_changed/);
	assert.equal(handle.click.mock.callCount(), 0);
});

test('snapshot and screenshot use the live page, not a second fetch', async () => {
	const page = { url: () => url, title: async () => 'Guide', ariaSnapshotJSON: async () => [{ role: 'button', ref: 'e2' }], screenshot: async () => Buffer.from('image') };
	const snapshot = await inspect(page, { tab: 1, view: 'snapshot' });
	assert.match(snapshot[0].text, /ref=e2/);
	const shot = await inspect(page, { tab: 1, view: 'screenshot' });
	assert.equal(shot[1].type, 'image');
	assert.equal(shot[1].mimeType, 'image/jpeg');
	await assert.rejects(inspect(page, { tab: 1 }, AbortSignal.abort()), /abort/i);
});
