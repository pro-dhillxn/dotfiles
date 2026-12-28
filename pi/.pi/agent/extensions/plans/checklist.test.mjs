import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readChecklist, readPlan } from "./documents.ts";

const emptyDigest = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

function temporary(t) {
	const dir = mkdtempSync(join(tmpdir(), "pi-checklist-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

function write(t, text) {
	const file = join(temporary(t), "TODO.md");
	writeFileSync(file, text);
	return file;
}

test("readChecklist counts list tasks with common markers, cases and nesting", t => {
	const file = write(t, [
		"# Plan",
		"",
		"- [ ] top",
		"  - [x] nested",
		"    - [X] deeper",
		"* [ ] star",
		"+ [x] plus",
		"1. [ ] ordered",
		"10) [X] ordered paren",
		"\t- [ ] tab indent",
		"",
		"- plain item",
		"[ ] no list marker",
		"note - [ ] inline mention",
		"- [] empty brackets",
		"- [xy] two chars",
	].join("\n"));
	assert.deepEqual(readChecklist(file), {
		total: 8,
		checked: 4,
		digest: sha256(readFileSync(file)),
	});
});

test("readChecklist ignores tasks inside backtick and tilde fences", t => {
	const file = write(t, [
		"```",
		"- [ ] fake",
		"- [x] fake too",
		"```",
		"real task",
		"- [ ] counted",
		"~~~",
		"  - [ ] hidden",
		"~~~",
		"- [x] counted",
		"```js",
		"- [ ] still fenced",
		"```",
		"1. [ ] counted",
		"```",
		"- [ ] never closed",
		"- [x] also ignored",
	].join("\n"));
	assert.deepEqual(readChecklist(file), { total: 3, checked: 1, digest: sha256(readFileSync(file)) });
});

test("readChecklist fence edges: longer closers, info strings, indented fences and backtick info", t => {
	const edges = write(t, [
		"  ```",
		"- [ ] hidden",
		"```js",
		"- [ ] hidden",
		"`````",
		"- [ ] visible",
		"~~~",
		"- [ ] hidden",
		"~~~ extra",
		"- [ ] hidden",
		"~~~~",
		"- [x] visible",
	].join("\n"));
	assert.deepEqual(readChecklist(edges), { total: 2, checked: 1, digest: sha256(readFileSync(edges)) });
	const info = write(t, ["```a`b", "- [ ] counted", "```"].join("\n"));
	assert.deepEqual(readChecklist(info), { total: 1, checked: 0, digest: sha256(readFileSync(info)) });
});

test("readChecklist keeps the BOM in the digest and matches raw file bytes", t => {
	const dir = temporary(t);
	const bom = join(dir, "TODO.md");
	writeFileSync(bom, "\uFEFF- [ ] first\n- [x] second\n");
	const result = readChecklist(bom);
	assert.deepEqual([result.total, result.checked], [2, 1]);
	assert.equal(result.digest, sha256(readFileSync(bom)));
	assert.notEqual(result.digest, sha256("- [ ] first\n- [x] second\n"));
	assert.ok(readPlan(bom).startsWith("\uFEFF"));
});

test("readChecklist reports empty checklists and multibyte UTF-8 content", t => {
	const dir = temporary(t);
	const empty = join(dir, "empty.md");
	writeFileSync(empty, "");
	assert.deepEqual(readChecklist(empty), { total: 0, checked: 0, digest: emptyDigest });
	const utf8 = join(dir, "utf8.md");
	writeFileSync(utf8, "- [ ] café ✓\n");
	assert.deepEqual(readChecklist(utf8), { total: 1, checked: 0, digest: sha256(readFileSync(utf8)) });
});

test("readChecklist counts CRLF checklists", t => {
	const file = join(temporary(t), "TODO.md");
	writeFileSync(file, "- [x] done\r\n- [ ] open\r\n~~~\r\n- [ ] example\r\n~~~\r\n");
	assert.deepEqual(readChecklist(file), { total: 2, checked: 1, digest: sha256(readFileSync(file)) });
});

test("readChecklist throws on missing or unsafe paths while readPlan stays null-safe", t => {
	const dir = temporary(t);
	const missing = join(dir, "TODO.md");
	assert.throws(() => readChecklist(missing), /Missing/);
	assert.equal(readPlan(missing), null);
	const folder = join(dir, "folder.md");
	mkdirSync(folder);
	assert.throws(() => readChecklist(folder));
	assert.throws(() => readPlan(folder));
	const target = join(dir, "real.md");
	writeFileSync(target, "- [ ] ok\n");
	const link = join(dir, "link.md");
	symlinkSync(target, link);
	assert.throws(() => readChecklist(link), /regular file/);
	assert.throws(() => readPlan(link), /regular file/);
});

test("readChecklist rejects hardlinks but accepts them once unshared", t => {
	const dir = temporary(t);
	const real = join(dir, "TODO.md");
	writeFileSync(real, "- [ ] task\n");
	const twin = join(dir, "twin.md");
	linkSync(real, twin);
	assert.throws(() => readChecklist(twin), /unshared/);
	assert.throws(() => readPlan(twin), /unshared/);
	rmSync(real);
	assert.equal(readPlan(twin), "- [ ] task\n");
	assert.deepEqual(readChecklist(twin), { total: 1, checked: 0, digest: sha256(readFileSync(twin)) });
});

test("readChecklist bounds both documents at 64 KiB", t => {
	const dir = temporary(t);
	const line = "- [ ] one\n";
	const exact = join(dir, "exact.md");
	writeFileSync(exact, line + "x".repeat(64 * 1024 - line.length));
	assert.equal(readChecklist(exact).total, 1);
	assert.equal(readPlan(exact).length, 64 * 1024);
	const over = join(dir, "over.md");
	writeFileSync(over, line + "x".repeat(64 * 1024));
	assert.throws(() => readChecklist(over), /64 KiB/);
	assert.throws(() => readPlan(over), /64 KiB/);
});

test("readChecklist rejects invalid UTF-8", t => {
	const dir = temporary(t);
	const bad = join(dir, "bad.md");
	writeFileSync(bad, Buffer.from([0x2d, 0x20, 0x5b, 0x78, 0x5d, 0x20, 0x6f, 0x6b, 0xff, 0x0a]));
	assert.throws(() => readChecklist(bad), /UTF-8/);
	assert.throws(() => readPlan(bad), /UTF-8/);
	const truncated = join(dir, "truncated.md");
	writeFileSync(truncated, Buffer.from([0x61, 0xe2, 0x82]));
	assert.throws(() => readChecklist(truncated), /UTF-8/);
});

test("readChecklist propagates unreadable errors", t => {
	const dir = temporary(t);
	const file = join(dir, "TODO.md");
	writeFileSync(file, "- [ ] task\n");
	if (process.getuid?.() === 0) return t.skip("root can read mode 000");
	chmodSync(file, 0);
	try {
		assert.throws(() => readChecklist(file), /EACCES/);
		assert.throws(() => readPlan(file), /EACCES/);
	} finally {
		chmodSync(file, 0o644);
	}
});
