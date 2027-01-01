#!/usr/bin/env node
// The name of a new branch: what Git and the rule of the profile take, and the step that asks for it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { branchError } from "../../../../../herdr-app/shared/git/branch-name.js";
import { app, open, popupTest, root } from "../support/host.mjs";

const { branchRule } = await import("../../../../../herdr-app/shared/git/branch-rule.js");

// A rule such as the one of the README, and the names that it takes.
const RULE = { pattern: "(feat|fix)/[a-z0-9]+(-[a-z0-9]+){1,4}", help: "Use feat or fix, one / and two to five words." };

test("a new branch can have each name that Git takes, but none that means something else", () => {
  const good = [
    "a", "feat", "feat/ui", "fix/login", "feature/dark-mode", "fix/ENG-142-token-refresh", "Feature/ABC-123_new.thing", "user/eng-142/token", "a@b", "é/ü", "日本語", "head", "x.lock.y", "a#b;c$d", "a'b", "refs", "b".repeat(200),
  ];
  const bad = [
    "", " ", "a b", "a\tb", "a\u007fb", "a..b", "a~1", "a^", "a:b", "a?", "a*", "a[b", "a\\b", "/a", "a/", "a//b", ".a", "a/.b", "a.lock", "a.lock/b", "a.", "a@{b", "-a", "HEAD",
  ];
  // Git takes these, but Worktrunk and other commands read them in another way, or no folder can have the name.
  const refused = ["@", "refs/heads/x", "a{b", "a}b", "b".repeat(201), "語".repeat(67)];
  const git = (name) => {
    try { execFileSync("git", ["check-ref-format", "--branch", name], { stdio: "pipe", cwd: tmpdir() }); return true; } catch { return false; }
  };
  for (const name of good) assert.deepEqual([branchError(name), git(name)], [null, true], name);
  for (const name of bad) assert.deepEqual([typeof branchError(name), git(name)], ["string", false], name);
  for (const name of refused) assert.deepEqual([typeof branchError(name), git(name)], ["string", true], name);
  for (const name of [null, undefined, 42, ["a"]]) assert.equal(branchError(name), "Enter a branch name.");
  assert.equal(branchError("a b"), "A branch name has no spaces.");
  assert.equal(branchError("a:b"), "A branch name has no :");
});

await test("the rule of the profile holds for the whole name, and one that Workbench cannot use stops each new branch", async () => {
  const read = (content) => {
    app.read = async (path) => {
      assert.equal(path, `${root}/setup/branches.json`);
      if (content instanceof Error) throw content;
      return content;
    };
    return branchRule();
  };
  assert.equal(await read(null), null);
  const rule = await read(JSON.stringify(RULE));
  assert.deepEqual(rule, RULE, "a dialog gets it as plain data");
  assert.equal(branchError("fix/eng-142-token", rule), null);
  for (const name of ["fix/a", "xfix/a-b", "fix/a-b/c", "other"]) assert.equal(branchError(name, rule), RULE.help, name);
  assert.equal(branchError("fix/a b", rule), "A branch name has no spaces.");
  assert.equal(branchError("b", await read('{"pattern": "a|b", "help": "h"}')), null);
  assert.equal(branchError("ax", await read('{"pattern": "a|b", "help": "h"}')), "h");
  for (const content of [new Error("denied"), "{", "null", "[]", '{"pattern": "a"}', '{"pattern": 1, "help": "h"}']) {
    assert.match(branchError("feat/a-b", await read(content)), /cannot read the rule/, String(content));
  }
  for (const pattern of ["(", "a)(b", "(?P<x>a)"]) {
    assert.match(branchError("a", await read(JSON.stringify({ pattern, help: "h" }))), /not a regular expression/, pattern);
  }
});

await popupTest("a new branch goes on to the accounts only with a free name and folder", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "start-branch-"))), repo = join(dir, "projects/kit/a/main"), reads = [];
  try {
    mkdirSync(join(dir, "projects/kit/a/feat-a-b"), { recursive: true });
    execFileSync("git", ["init", "-qb", "main", repo]);
    const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" });
    git("commit", "-q", "--allow-empty", "-m", "1");
    git("branch", "topic/x");
    /** The step with a rule. `submit` gives why a name cannot be used, else the name that the accounts are for. */
    const opened = async (rule, props = {}) => {
      Object.assign(app, { appHome: join(dir, "herdr-app"), read: async (path) => { reads.push(path); return rule && JSON.stringify(rule); } });
      const ui = open({ repo: "kit/a", path: repo, step: "branch", ...props }), { newBranch } = ui.view.steps, went = [];
      ui.view.steps.newWorktree = (choice) => { went.push(choice.branch); };
      return Object.assign(ui, { newBranch, went, async submit(name) {
        ui.type(name);
        ui.key("enter");
        await ui.settle();
        return newBranch.message ?? went.pop();
      } });
    };
    const free = await opened(null);
    assert.equal(free.view.steps.title(), "a › New worktree");
    assert.equal(await free.submit(" Any.Name/x_1 "), "Any.Name/x_1");
    assert.equal(await free.submit(""), "Enter a branch name.");
    assert.equal(await free.submit("main"), "The branch main already exists. Choose it in the list of branches.");
    assert.equal(await free.submit("topic"), "Git cannot have topic beside the branch topic/x.");
    assert.equal(await free.submit("topic/x/y"), "Git cannot have topic/x/y beside the branch topic/x.");
    assert.equal(await free.submit("topic/y"), "topic/y");
    assert.match(free.text(), /In .*\/projects\/kit\/a\/topic-y/, "it says where the worktree goes");
    assert.equal(await free.submit("feat-a/b"), "The folder feat-a-b already exists beside the other worktrees.");
    assert.equal(free.get("rs-branch-help").$role, "alert");
    if (process.platform === "darwin") assert.match(await free.submit("Feat/A-b"), /The folder Feat-A-b already exists/);
    free.type("");
    assert.match(free.text(), /Any name that Git takes/);
    assert.deepEqual(reads, [join(dir, "setup/branches.json")], "the rule is read once");

    // The answer for a name that changed since does nothing.
    free.type("one");
    free.key("enter");
    free.type("two");
    await free.settle();
    assert.deepEqual([free.went, free.newBranch.message], [[], null]);

    // Nor does the answer for a repo that the user left.
    free.type("topic/z");
    free.key("enter");
    free.view.steps.arrive();
    await free.settle();
    assert.deepEqual(free.went, []);

    const ruled = await opened(RULE);
    assert.equal(await ruled.submit("Any"), RULE.help);
    assert.equal(await ruled.submit("fix/a-c"), "fix/a-c");
    ruled.type("");
    assert.match(ruled.text(), /Use feat or fix, one \/ and two to five words\./);
    const broken = await opened({ pattern: "(", help: "h" });
    assert.match(await broken.submit("fix/a-c"), /not a regular expression/);
    assert.deepEqual(broken.went, []);

    // “Create” in the list fills the name in, and says at once why it cannot be used.
    const list = await opened(RULE, { step: undefined });
    await list.settle();
    list.type("bad");
    list.choose("Create worktree “bad”");
    await list.settle();
    assert.deepEqual([list.view.steps.step, list.newBranch.input.value(), list.newBranch.message, list.went], ["branch", "bad", RULE.help, []]);

    git("branch", "-m", "topic/x", "other");
    rmSync(join(repo, ".git"), { recursive: true });
    assert.match(await (await opened(null)).submit("fine"), /not a git repository/, "a failed check starts nothing");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
