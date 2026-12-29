import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { decide, parsePolicy } from "./policy.ts";

const defaults = parsePolicy(readFileSync(new URL("../../permissions.json", import.meta.url), "utf8"));
const parse = value => parsePolicy(JSON.stringify(value));
const bash = command => ({ tool: "bash", command });
const write = path => ({ tool: "write", path });
const edit = path => ({ tool: "edit", path });

function fixture(t, policy = defaults) {
	const root = mkdtempSync(join(tmpdir(), "pi-policy-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const cwd = join(root, "repo"), outside = join(root, "repo-other");
	mkdirSync(cwd);
	mkdirSync(outside);
	const policyPath = join(outside, "permissions.json");
	const plan = join(outside, "PLAN.md"), todo = join(outside, "TODO.md");
	const check = (role, action, yolo = false, extra = {}) => {
		const result = decide(policy, role, { fingerprint: "exact", ...action }, { cwd, policyPath, plan, todo, yolo, ...extra });
		if (result.block) {
			assert.ok(result.reason);
			return "deny";
		}
		return result;
	};
	return { check, cwd, outside, policyPath, plan, todo };
}

test("strict JSON, mandatory base rules and sparse, known roles only", () => {
	assert.equal(defaults.yolo, true);
	const base = { yolo: false, tools: {}, bash: {}, externalWrite: "ask" };
	assert.deepEqual(parse(base), { ...base, roles: {} });
	assert.throws(() => parsePolicy("{ /* not JSON */ }"));
	assert.throws(() => parsePolicy('{"yolo":true,"tools":{"write":"deny","wr\\u0069te":"allow"},"bash":{},"externalWrite":"ask"}'), /Duplicate/);
	for (const value of [null, [], {}, true, "allow"]) assert.throws(() => parse(value));
	for (const patch of [
		{ yolo: "true" }, { yolo: undefined }, { tools: undefined }, { tools: null }, { tools: [] },
		{ tools: { read: true } }, { tools: { "": "deny" } }, { tools: { "*": "allow" } },
		{ bash: undefined }, { bash: "allow" }, { bash: { ls: "danger" } }, { bash: { "ls*": "allow" } },
		{ bash: { "ls && echo": "allow" } }, { bash: { " git status": "allow" } },
		{ externalWrite: undefined }, { externalWrite: "permit" }, { externalWrites: "deny" },
		{ roles: null }, { roles: [] }, { roles: { admin: {} } }, { roles: { worker: [] } },
		{ roles: { plan: { yolo: true } } }, { roles: { explorer: { tools: { read: "yes" } } } },
		{ roles: { reviewer: { bash: null } } }, { roles: { default: { externalWrite: 1 } } },
	]) assert.throws(() => parse({ ...base, ...patch }), JSON.stringify(patch));
	assert.throws(() => parsePolicy('{"yolo":true,"tools":{"__proto__":"allow"},"bash":{},"externalWrite":"ask"}'));
});

test("only ordinary asks follow the active session's YOLO flag", t => {
	const { check } = fixture(t);
	for (const role of ["default", "build", "plan", "worker", "explorer", "reviewer"]) {
		for (const tool of ["read", "ls", "grep", "find", "browser_open", "browser_read", "browser_act", "subagent"]) {
			assert.equal(check(role, { tool }), "allow");
		}
		for (const tool of ["future_tool", "constructor", "toString"]) {
			assert.equal(check(role, { tool }), "ask");
			assert.equal(check(role, { tool }, true), "allow");
		}
		assert.equal(check(role, { tool: "powershell" }, true), "deny");
		assert.equal(check(role, bash("npm test")), ["build", "worker"].includes(role) ? "allow" : "ask");
		assert.equal(check(role, bash("npm test"), true), "allow");
		for (const action of [write("src/new"), edit("src/file")]) {
			assert.equal(check(role, action), ({ default: "ask", worker: "allow", build: "allow" })[role] ?? "deny");
			assert.equal(check(role, action, true), ["default", "build", "worker"].includes(role) ? "allow" : "deny");
		}
	}
	for (const action of [bash(undefined), bash("   "), edit(undefined), write(""), write("bad\0file"), write("file://remote/foo")]) {
		assert.equal(check("worker", action, true), "deny");
	}
});

test("deny beats role, shell allow, danger and YOLO; overrides are sparse", t => {
	const policy = parse({ ...defaults, tools: { ...defaults.tools, write: "deny" }, externalWrite: "deny",
		bash: { ...defaults.bash, "git push": "deny", sudo: "deny" }, roles: {
			build: { tools: { edit: "allow", write: "allow", bash: "allow" }, externalWrite: "allow",
				bash: { "git push": "allow", "git diff": "ask", "git diff --stat": "allow", pwd: "deny" } },
			default: { tools: { bash: "deny" } }, worker: { tools: { edit: "deny" } },
		} });
	const { check } = fixture(t, policy);
	for (const action of [write("x"), edit("../x"), bash("pwd"), bash("git push --force"), bash("ls; git push"), bash('git -C "my repo" push'),
		bash("/usr/bin/sudo echo hi"), bash("ls && pwsh.exe -c exit")]) assert.equal(check("build", action, true), "deny");
	assert.equal(check("default", bash("ls"), true), "deny");
	assert.equal(check("worker", edit("x"), true), "deny");
	assert.equal(check("build", bash("git diff")), "ask");
	assert.equal(check("build", bash("pwd-safe && git diff")), "ask");
	assert.equal(check("build", bash("git diff --stat src")), "allow");
	assert.equal(check("build", { tool: "read" }), "allow");
});

test("configured external write denies survive repo flags, role overrides and YOLO", t => {
	const bashRules = { ...defaults.bash, "git push": "deny", "gh pr merge": "deny",
		"gh issue comment": "deny", "gh release create": "deny" };
	const { check } = fixture(t, parse({ ...defaults, bash: bashRules }));
	for (const role of ["default", "build", "plan", "worker", "explorer", "reviewer"]) {
		const context = { phase: role === "plan" ? "Draft" : "Approved" };
		for (const yolo of [false, true]) {
			for (const command of ["git push", 'git -C "my repo" push -f', "gh pr merge 42",
				"gh -R owner/repo pr merge 42", "gh issue --repo owner/repo comment 1",
				"ls && /usr/bin/gh --repo=owner/repo release create v1", "gh -Rowner/repo issue comment 2"]) {
				assert.equal(check(role, bash(command), yolo, context), "deny", command);
			}
			for (const command of ["git status", "gh -R owner/repo pr view 42", "gh issue list", "gh release view v1"]) {
				assert.equal(check(role, bash(command), yolo, context), check(role, bash(command.startsWith("git") ? "git log" : "gh help"), yolo, context));
			}
		}
	}
});

test("only whole command words with simple arguments can grant inspection access", t => {
	const { check } = fixture(t);
	for (const command of ["ls -la", "pwd", " git\tstatus --short ", "git diff --stat", "git log -1", "git stash list"]) {
		assert.equal(check("default", bash(command)), "allow", command);
	}
	for (const command of ["lsblk", "git statusx", "git branch new", "git -c core.pager=tool log", "git diff --output=file", "rg --pre=filter foo",
		"ls; touch x", "ls && touch x", "ls || true", "ls | tee file", "ls\ntouch x", "ls & touch x", "ls >file",
		"cat <(touch x)", "ls $(touch x)", "ls `touch x`", "ls ${x}"]) {
		assert.equal(check("default", bash(command)), "ask", command);
	}
});

test("Draft changes only the Bash default, preserving explicit tool and command policies", t => {
	const draft = { phase: "Draft" };
	const { check } = fixture(t, parse({ ...defaults, roles: {
		plan: { bash: { "git log": "ask", sudo: "deny" } },
		explorer: { tools: { bash: "deny" } }, reviewer: { tools: { bash: "ask" } },
	} }));
	assert.equal(check("plan", bash("node --version"), false, draft), "allow");
	assert.equal(check("plan", bash("git log | head"), false, draft), "ask");
	assert.equal(check("plan", bash("sudo test"), true, draft), "deny");
	assert.equal(check("explorer", bash("pwd"), true, draft), "deny");
	assert.equal(check("reviewer", bash("node --version"), false, draft), "ask");
	assert.equal(check("reviewer", bash("node --version"), false, { phase: "Approved" }), "ask");
	const blocked = fixture(t, parse({ ...defaults, tools: { ...defaults.tools, bash: "deny" } }));
	assert.equal(blocked.check("plan", bash("pwd"), true, draft), "deny");
});

test("destructive Bash requires fresh approval in Draft but stays blocked for other inspecting roles", t => {
	// Exercise the danger fallback even when the user's policy explicitly denies pushes.
	const bashRules = { ...defaults.bash };
	delete bashRules["git push"];
	const { check } = fixture(t, parse({ ...defaults, bash: bashRules }));
	for (const command of [
		"ls -la && sudo apt install test", "echo x|doas sh", "env /usr/bin/pkexec foo", "sh -c 'su root'",
		"ls;rm -fr dir", "echo $(/bin/rm --recursive foo)", "echo `rm -f file`", "xargs -0 rm -r", "find . -delete", "git -C; rm -rf dir",
		"chmod -R 777 dir", "chmod 0666 file", "chmod a+w file", "chmod 4755 file", "chown -R root:root .", "echo hi\ngit reset --hard HEAD~",
		"git -C repo clean -fdx", 'git -C "my repo" reset --hard', "git -C 'other repo' clean -fd", "git push origin main --force-with-lease", "git push -f origin main", "git push origin :old",
		"git branch -D topic", "git branch -d topic", 'bash -c "git -C repo reset --hard"', "git checkout -- path", "git restore .", "git stash drop", "git stash clear", "git rm file",
		"printf x > permissions.json",
	]) {
		for (const yolo of [true, false]) {
			for (const role of ["default", "build", "worker"]) assert.equal(check(role, bash(command), yolo), "danger", command);
			for (const role of ["plan", "explorer", "reviewer"]) {
				assert.equal(check(role, bash(command), yolo), "deny", command);
				assert.equal(check(role, bash(command), yolo, { phase: "Draft" }), "danger", command);
			}
		}
	}
});

test("only the active documents are in scope outside cwd; plan may write just its selected file", t => {
	const { check, plan, todo, outside } = fixture(t);
	for (const path of [plan, todo]) {
		assert.equal(check("build", write(path)), "allow");
		assert.equal(check("worker", edit(path)), "deny");
		assert.equal(check("default", edit(path)), "ask");
		for (const role of ["explorer", "reviewer"]) assert.equal(check(role, write(path), true), "deny");
	}
	assert.equal(check("plan", write(plan)), "allow");
	assert.equal(check("plan", edit(plan), true, { plan: undefined }), "deny");
	for (const path of [todo, "PLAN.md", join(outside, "other", "PLAN.md")]) assert.equal(check("plan", write(path), true), "deny");
	for (const path of ["../repo-other/src/new", join(outside, "file"), pathToFileURL(join(outside, "file")).href]) {
		assert.equal(check("build", write(path)), "ask");
		assert.equal(check("worker", write(path), true), "allow");
	}
});

test("only the parent may change active tracking files, including aliases and not-yet-created files", t => {
	const { check, cwd, outside, plan, todo } = fixture(t);
	symlinkSync(outside, join(cwd, "active"));
	for (const path of [plan, todo]) {
		const name = path === plan ? "PLAN.md" : "TODO.md";
		const targets = [path, pathToFileURL(path).href, join("active", name)];
		for (const exists of [false, true]) {
			if (exists) {
				writeFileSync(path, "tracking");
				symlinkSync(path, join(cwd, "link-" + name));
				linkSync(path, join(cwd, "hard-" + name));
				targets.push("link-" + name, "hard-" + name);
			}
			for (const yolo of [true, false]) {
				for (const target of targets) {
					for (const action of [write(target), edit(target)]) {
						assert.equal(check("worker", action, yolo, { phase: "Approved" }), "deny", target);
					}
				}
				assert.equal(check("worker", write(name), yolo), "allow");
			}
		}
	}
	assert.equal(check("worker", edit("hard-TODO.md"), true, { todo: undefined }), "deny");
	assert.equal(check("worker", write(todo), true, { plan: undefined, todo: undefined }), "allow");
});

test("a role can change the external check but cannot weaken a tool rule", t => {
	const { check } = fixture(t, parse({ ...defaults, roles: {
		default: { externalWrite: "allow" }, worker: { externalWrite: "allow", tools: { write: "allow" } },
		build: { externalWrite: "deny", tools: { write: "allow" } },
	} }));
	assert.equal(check("default", write("../x")), "ask");
	assert.equal(check("worker", write("../x")), "allow");
	assert.equal(check("build", write("../x"), true), "deny");
});

test("resolve existing ancestors, reject broken links and never bless a linked plan", t => {
	const { check, cwd, outside, plan } = fixture(t);
	symlinkSync(outside, join(cwd, "out"));
	symlinkSync(cwd, join(outside, "in"));
	symlinkSync("broken-target", join(cwd, "broken"));
	symlinkSync("loop", join(cwd, "loop"));
	assert.equal(check("build", write("out/new/deep/file")), "ask");
	assert.equal(check("build", write("out/in/file")), "allow");
	symlinkSync(outside, join(cwd, "with space"));
	assert.equal(check("build", edit("with\u00a0space/file"), true), "deny");
	assert.equal(check("build", write("new/file"), false, { cwd: join(outside, "in") }), "allow");
	for (const path of ["broken", "broken/file", "loop"]) assert.equal(check("build", write(path), true), "deny");
	writeFileSync(join(outside, "other"), "");
	symlinkSync("other", plan);
	assert.equal(check("plan", edit(plan), true), "deny");
	assert.equal(check("plan", edit(join(outside, "other")), true), "deny");
	assert.equal(check("build", edit(plan)), "ask");
});

test("the deployed policy, Stow source, file URL, symlink and hardlink aliases are protected", t => {
	const { check, cwd, policyPath } = fixture(t);
	const source = join(cwd, "permissions.json");
	assert.equal(check("build", write(policyPath), true), "deny");
	writeFileSync(source, "{}");
	symlinkSync(source, policyPath);
	symlinkSync(policyPath, join(cwd, "alias"));
	linkSync(source, join(cwd, "hard"));
	for (const path of [source, "permissions.json", pathToFileURL(source).href, policyPath, "alias", "hard"]) {
		assert.equal(check("build", write(path), true), "deny");
		assert.equal(check("default", edit(path)), "deny");
		assert.equal(check("plan", write(path), true, { plan: path }), "deny");
	}
});
