#!/usr/bin/env node
// Drafts and pending writes stay with their checkout across visits and failed commits.
import assert from "node:assert/strict";
import { chmodSync, existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { app, cx, openPanel, repo } from "../../../support/hosts/changes.mjs";
import { find, texts, until } from "../../../support/herdr.mjs";
const { history } = await import("../../../../../herdr-app/mods/changes/data/history.js");

test("a draft follows the checkout into a subfolder and stays out of other checkouts", async () => {
  const { at, root, git, write } = repo(), other = repo();
  write("a", "mine");
  other.write("a", "theirs");
  const { view, type, settle, get } = await openPanel(at);
  const field = () => view.checkout.draft.input.value();
  const visit = async (cwd) => {
    app.panes[0].cwd = app.focused.cwd = cwd;
    view.render(cx);
    assert.equal(field(), "", "no old draft while Git finds the root");
    await settle();
    view.render(cx);
  };
  type("my draft\n\nbody");
  await visit(join(root, "dir"));
  assert.equal(field(), "my draft\n\nbody");
  get("commit").$on_click({}, cx);
  await settle();
  assert.equal(git("log", "-1", "--format=%B").trim(), "my draft\n\nbody");
  assert.equal(field(), "");
  await visit(root);
  assert.equal(field(), "");
  type("unfinished");
  await visit(other.root);
  assert.equal(field(), "");
  view.checkout.draft.input.emit("submit", cx, { secondary: true });
  await settle();
  assert.equal(other.git("log", "-1", "--format=%s"), "first\n");
  type("the other draft");
  await visit(root);
  assert.equal(field(), "", "no history of drafts from earlier checkouts");
});

test("a pending draft survives a quick folder switch and failed lookup, and yields to new input", async () => {
  const { at, root, write } = repo(), hold = Promise.withResolvers(), started = Promise.withResolvers();
  write("other/sub", "text");
  const { view, type, settle } = await openPanel(at);
  const go = (cwd) => { app.panes[0].cwd = app.focused.cwd = cwd; view.render(cx); };
  type("keep the draft");
  app.exec = async (command, args, options) => {
    if (args.includes("--show-toplevel")) {
      if (options.cwd === join(root, "dir")) { started.resolve(); await hold.promise; }
      else return { code: 2, stdout: "", stderr: "connection closed" };
    }
    return at.exec(command, args, options);
  };
  go(join(root, "dir"));
  await started.promise;
  go(join(root, "other"));
  await settle();
  assert.ok(view.checkout.error);
  assert.equal(view.checkout.draft.input.value(), "");
  hold.resolve();
  app.exec = at.exec;
  view.checkout.refresh(cx, true);
  await settle();
  assert.equal(view.checkout.draft.input.value(), "keep the draft");
  go(root);
  type("already typing");
  await settle();
  assert.equal(view.checkout.draft.input.value(), "already typing");
  go(join(root, "dir"));
  type("replace it");
  type("");
  await settle();
  assert.equal(view.checkout.draft.input.value(), "", "a deliberate clear during the read wins too");
});

test("a commit that finishes while away clears only its checkout's saved draft", async () => {
  const { root, at, git, write } = repo(), other = repo(), hold = Promise.withResolvers(), started = Promise.withResolvers();
  write("a", "mine");
  const { view, type, settle, get } = await openPanel(at);
  app.exec = async (command, args, options) => {
    if (args.includes("commit")) {
      started.resolve();
      await hold.promise;
    }
    return at.exec(command, args, options);
  };
  type("same text");
  get("commit").$on_click({}, cx);
  await started.promise;
  app.panes[0].cwd = app.focused.cwd = other.root;
  view.render(cx);
  await settle();
  assert.equal(view.checkout.draft.input.value(), "");
  type("same text");
  hold.resolve();
  await until(() => !view.checkout.writes.running.size, "the commit finishes");
  await settle();
  assert.equal(git("log", "-1", "--format=%s").trim(), "same text");
  assert.equal(view.checkout.draft.input.value(), "same text");
  app.panes[0].cwd = app.focused.cwd = join(root, "dir");
  view.render(cx);
  await settle();
  assert.equal(view.checkout.draft.input.value(), "");
});

for (const away of [true, false]) test("a successful commit keeps its recovery path after a visit to " + (away ? "another checkout" : "another subfolder"), async () => {
  const { root, at, git, write } = repo(), other = repo(), hold = Promise.withResolvers(), started = Promise.withResolvers();
  write("a", "mine");
  write(".git/hooks/pre-commit", `#!/bin/sh
set -e
echo hook > extra
git add extra
unset GIT_INDEX_FILE
echo independent > extra
git add extra
rm extra
`);
  chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  const { view, type, settle, get } = await openPanel(at);
  app.exec = async (command, args, options) => {
    if (args.includes("commit")) {
      started.resolve();
      await hold.promise;
    }
    return at.exec(command, args, options);
  };
  const visit = async (cwd) => {
    app.panes[0].cwd = app.focused.cwd = cwd;
    view.render(cx);
    await until(() => !view.checkout.loading, "new folder");
  };
  type("mine");
  get("commit").$on_click({}, cx);
  await started.promise;
  await visit(away ? other.root : join(root, "dir"));
  hold.resolve();
  await until(() => !view.checkout.writes.running.size, "the commit finishes");
  await settle();
  assert.equal(git("show", "HEAD:extra"), "hook\n");
  assert.equal(git("show", ":extra"), "independent\n");
  if (away) {
    assert.equal(view.checkout.writes.note, null);
    await visit(root);
    await settle();
  }
  assert.equal(view.checkout.draft.input.value(), "");
  assert.match(view.checkout.writes.note, /The commit was made/);
  assert.ok(existsSync(view.checkout.writes.note.match(/separate index is in (.*)\.$/)[1]));
});

test("losing a nested repository cannot stage or commit in its parent with the same unborn branch", async () => {
  const { root, at, git, write } = repo({ empty: true });
  write("parent", "private");
  write("nested/a", "mine");
  git("-C", "nested", "init", "-qb", "main", "--template=");
  const nested = join(root, "nested");
  const { view, type, settle } = await openPanel({ ...at, root: nested });
  type("my draft");
  view.render(cx);
  assert.equal(view.checkout.root, nested);
  renameSync(join(nested, ".git"), join(root, ".git", "saved"));
  view.actions.commit(cx);
  await settle();
  assert.deepEqual([git("rev-list", "--all"), git("ls-files"), view.checkout.draft.input.value()], ["", "", ""]);
  assert.match(view.checkout.writes.note, /Cannot commit/);
  renameSync(join(root, ".git", "saved"), join(nested, ".git"));
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual([view.checkout.root, view.checkout.draft.input.value()], [nested, "my draft"]);
});

test("a slow commit holds only its own checkout, also when the user comes back to it", async () => {
  const { root, git, write, status, at } = repo(), other = repo();
  write("a", "changed");
  write("dir/b", "changed");
  other.write("a", "changed");
  let commits = 0, end, fail = false;
  const slow = { ...at, exec: async (command, args, options) => {
    if (args.includes("commit") && options.cwd === root) {
      commits++;
      await new Promise((resolve) => { end = resolve; });
      if (fail) return { code: 1, stdout: "", stderr: "bad" };
    }
    return at.exec(command, args, options);
  } };
  const { view, settle, key } = await openPanel(slow);
  const button = () => texts(find(view.render(cx), "commit"))[0], loaded = () => until(() => !view.checkout.loading, "the panel reads");
  const visit = async (cwd) => { app.panes[0].cwd = app.focused.cwd = cwd; view.checkout.refresh(cx); await loaded(); };
  const start = async () => { view.checkout.draft.message = "slow"; view.actions.commit(cx); await until(() => end, "the commit"); };
  await start();
  await visit(other.root);
  assert.deepEqual([view.checkout.root, button(), view.checkout.files.map((f) => f.key)], [other.root, "Commit all", ["changes:a"]]);
  key("space");
  await settle();
  assert.deepEqual(other.status(), ["M  a"], "the other checkout does not wait");
  // Another folder of the same checkout is another visit.
  await visit(join(root, "dir"));
  assert.deepEqual([view.checkout.root, button()], [root, "Committing…"]);
  view.checkout.draft.message = "second";
  view.actions.commit(cx);
  key("home");
  key("space");
  assert.equal(find(view.render(cx), "commit").$disabled, true);
  end();
  await settle();
  assert.deepEqual([commits, git("log", "--format=%s").trim(), status(), view.checkout.files, button()], [1, "slow\nfirst", [], [], "Commit all"]);
  // What waits goes on after it, and the later visit shows why it failed.
  write("a", "changed again");
  await visit(root);
  view.checkout.refresh(cx, true);
  await loaded();
  [end, fail] = [null, true];
  await start();
  await visit(other.root);
  await visit(root);
  view.actions.toggleStaged({ group: "changes", path: "a", status: "M", key: "changes:a" }, cx);
  assert.equal(git("diff", "--cached", "--name-only"), "", "the commit that runs has its own index and the stage request still waits");
  end();
  await settle();
  assert.deepEqual([view.checkout.writes.note, status()], ["Cannot commit changes\nbad", ["M  a"]]);
});

test("a commit or an amend that fails while the user is away says so at the next visit, and brings its message back", async () => {
  const { root, git, write, at } = repo(), other = repo();
  write("a", "changed");
  write("dir/b", "changed");
  let end, hold = null;
  const slow = { ...at, exec: async (command, args, options) => {
    if (args.includes("commit") && options.cwd === root) {
      await new Promise((resolve) => { end = resolve; });
      return { code: 1, stdout: "", stderr: "bad" };
    }
    if (hold && args.includes("--numstat")) await hold;
    return at.exec(command, args, options);
  } };
  const { view, settle } = await openPanel(slow), shown = () => [view.checkout.writes.note, view.checkout.draft.input.value()], failed = ["Cannot commit changes\nbad", "fix: mine\n\nbody"];
  const go = (cwd) => { app.panes[0].cwd = app.focused.cwd = cwd; view.checkout.refresh(cx); };
  const visit = async (cwd) => { go(cwd); await settle(); };
  const type = (text) => { view.checkout.draft.input.type(text, cx); };
  const start = async () => { end = null; type(failed[1]); view.actions.commit(cx); await until(() => end, "the commit"); };
  const fail = async () => { end(); await until(() => !view.checkout.writes.running.size, "the commit fails"); };
  await start();
  await visit(other.root);
  await fail();
  assert.deepEqual(shown(), [null, ""], "nothing of it in another checkout");
  await visit(root);
  assert.deepEqual(shown(), failed);
  // It stays until the user acts. A message that the user removes does not come back in this visit.
  await visit(other.root);
  await visit(join(root, "dir"));
  assert.deepEqual(shown(), failed, "another folder of the checkout");
  type("");
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual(shown(), [failed[0], ""]);
  view.pick("changes:a", cx);
  await visit(other.root);
  await visit(root);
  assert.deepEqual(shown(), [null, ""], "seen");
  // The commit fails while the new visit still loads, and the user writes another message.
  for (const typed of ["", "typed"]) {
    await start();
    await visit(other.root);
    let release;
    hold = new Promise((resolve) => { release = resolve; });
    go(root);
    if (typed) type(typed);
    end();
    await until(() => !view.checkout.writes.running.size, "the commit fails");
    assert.deepEqual([view.checkout.root, view.checkout.writes.note], [null, null]);
    hold = null;
    release();
    await settle();
    assert.deepEqual(shown(), [failed[0], typed || failed[1]]);
  }
  // In the same visit, the field stays as the user left it.
  await start();
  type("");
  await fail();
  await settle();
  assert.deepEqual(shown(), [failed[0], ""]);
  // Amend does the same, and a commit that works leaves nothing.
  const [last] = (await history(at, 1)).commits;
  git("add", "-A");
  view.checkout.refresh(cx, true);
  await settle();
  type("better");
  view.actions.amend(last, cx);
  await until(() => app.overlays.length, "a question");
  end = null;
  view.command(app.overlays[0].props.command.name.replace("workbench-changes.", ""), cx);
  await until(() => end, "the amend");
  await visit(other.root);
  await fail();
  await visit(root);
  assert.deepEqual(shown(), ["Cannot amend the last commit\nbad", "better"]);
  app.exec = at.exec;
  view.actions.commit(cx);
  await settle();
  await visit(other.root);
  await visit(root);
  assert.deepEqual([shown(), git("log", "-1", "--format=%s").trim()], [[null, ""], "better"]);
});
