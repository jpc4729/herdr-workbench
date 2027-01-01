#!/usr/bin/env node
// A commit sees the same branch, files and index as its preview.
import assert from "node:assert/strict";
import { chmodSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { app, cx, env, openPanel, repo } from "../../../support/hosts/changes.mjs";
import { find, text, until } from "../../../support/herdr.mjs";
const { history } = await import("../../../../../herdr-app/mods/changes/data/history.js");

test("the staged selection includes paths beyond the first thousand rows", async () => {
  const { at, git, write } = repo();
  for (let i = 0; i < 1001; i++) write("file" + i, "x");
  git("add", "-A");
  const { view, type, settle } = await openPanel(at);
  type("bulk");
  assert.equal(view.checkout.totals.staged, 1001);
  view.actions.commit(cx);
  await settle();
  assert.equal(git("log", "-1", "--format=%s").trim(), "bulk", view.checkout.writes.note);
});

test("a click on Commit during a refresh waits for the end of it, and the button goes off at once", async () => {
  const { at, git, write } = repo();
  write("a", "mine");
  const { view, type, settle, get } = await openPanel(at);
  type("my draft");
  const button = get("commit");
  view.checkout.refresh(cx, true); // it draws nothing when it starts
  app.redraws = 0;
  button.$on_click({}, cx);
  assert.deepEqual([view.checkout.loading, get("commit").$disabled, app.redraws], [true, true, 1]);
  await until(() => !view.checkout.draft.message, "the commit");
  await settle();
  assert.equal(git("log", "-1", "--format=%s").trim(), "my draft");
});

test("a question that Git does not let it ask says why", async () => {
  const { at, write } = repo();
  write("a", "mine");
  let broken = false;
  const { view, get } = await openPanel({ ...at, exec: (...call) => broken ? Promise.resolve({ code: 128, stdout: "", stderr: "fatal: bad object" }) : at.exec(...call) });
  broken = true;
  view.actions.discard(view.checkout.fileOf("changes:a"), cx);
  assert.equal(get("changes-note"), undefined);
  await until(() => view.checkout.writes.note, "the reason");
  assert.match(text(get("changes-note")), /^Cannot discard the changes in “a”.*bad object/);
});

for (const during of ["branch verification", "a pending refresh", "a pending preview", "a pending redraw", "the first draw"]) test("a commit stops if the index changes during " + during, async () => {
  const { at, git, write } = repo();
  write("selected", "yes");
  git("add", "selected");
  const { view, type, settle } = await openPanel(at);
  type("selected");
  if (during === "branch verification") {
    at.before = (args) => {
      if (!args.includes("symbolic-ref")) return;
      at.before = null;
      write("unwanted", "extra");
      git("add", "unwanted");
    };
    view.actions.commit(cx);
  } else {
    if (during !== "the first draw") view.render(cx);
    git("reset", "--quiet", "--", ".");
    write("unwanted", "extra");
    const preview = Promise.withResolvers();
    if (during === "a pending preview") app.read = async path => path.endsWith("/selected") ? preview.promise : "";
    view.checkout.refresh(cx, true);
    if (during === "a pending preview") await until(() => view.checkout.group() === "changes", "new selection");
    if (during === "a pending redraw") await settle();
    if (during !== "the first draw") assert.equal(view.checkout.drawn.files[0].group, "staged");
    if (during === "a pending redraw") view.actions.commit(cx);
    else view.actions.commitWhenLoaded(cx);
    preview.resolve("yes");
  }
  await settle();
  await until(() => view.checkout.writes.note || !view.checkout.draft.message, "the commit decision");
  assert.equal(git("log", "-1", "--format=%s").trim(), "first");
  assert.equal(view.checkout.draft.message, "selected");
  assert.match(view.checkout.writes.note, /again/);
});

test("Cmd+Enter during a redraw commits only the version in the preview", async () => {
  const { at, git, write } = repo();
  write("a", "A\n");
  git("add", "a");
  const { view, type, settle } = await openPanel(at);
  type("my draft");
  view.render(cx);
  assert.ok(view.checkout.preview.lines.includes("+A"));
  write("a", "B\n");
  git("add", "a");
  const hold = Promise.withResolvers(), started = Promise.withResolvers();
  app.exec = async (command, args, options) => {
    if (args.includes("--cached") && args.includes("--no-ext-diff")) {
      started.resolve();
      await hold.promise;
    }
    return at.exec(command, args, options);
  };
  view.checkout.refresh(cx, true);
  await started.promise;
  cx.notify(); // a draw for another reason
  view.render(cx);
  assert.ok(view.checkout.preview.lines.includes("+A"));
  view.checkout.draft.input.emit("submit", cx, { secondary: true });
  hold.resolve();
  await until(() => view.checkout.writes.note || !view.checkout.draft.message, "the commit decision");
  await settle();
  assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.checkout.draft.message], ["first", "my draft"]);
  assert.match(view.checkout.writes.note, /again/);
  view.render(cx);
  assert.ok(view.checkout.preview.lines.includes("+B"));
  view.checkout.draft.input.emit("submit", cx, { secondary: true });
  await settle();
  assert.deepEqual([git("show", "HEAD:a"), view.checkout.draft.message], ["B\n", ""]);
});

test("a staged preview that saw a different blob cannot authorize a commit after the index changed back", async () => {
  const { at, git, write } = repo();
  const select = (letter) => { write("a", letter + "\n"); git("add", "a"); };
  select("A");
  const { watchFolder } = globalThis.fakeHerdr;
  globalThis.fakeHerdr.watchFolder = () => Object.assign(Promise.reject(Error("watch limit")), { cancel() {} });
  try {
    const { view, type, settle } = await openPanel(at);
    assert.equal(view.checkout.context.watch, null);
    type("my draft");
    app.exec = async (command, args, options) => {
      if (!args.includes("--cached") || !args.includes("--no-ext-diff")) return at.exec(command, args, options);
      select("B");
      try { return await at.exec(command, args, options); }
      finally { select("A"); app.exec = at.exec; }
    };
    view.checkout.refresh(cx, true);
    await settle();
    view.render(cx);
    assert.ok(view.checkout.preview.lines.includes("+B"));
    assert.equal(git("show", ":a"), "A\n");
    view.checkout.draft.input.emit("submit", cx, { secondary: true });
    await settle();
    assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.checkout.draft.message], ["first", "my draft"]);
    assert.match(view.checkout.writes.note, /again/);
    view.render(cx);
    assert.ok(view.checkout.preview.lines.includes("+A"));
    view.checkout.draft.input.emit("submit", cx, { secondary: true });
    await settle();
    assert.equal(git("show", "HEAD:a"), "A\n");
  } finally { globalThis.fakeHerdr.watchFolder = watchFolder; }
});

for (const during of ["the nested repository check", "the last branch check", "the commit command"]) test("Commit all refuses another process's staged copy during " + during, async () => {
  const { root, at, git, write } = repo();
  write("a", "mine");
  const { view, type, settle } = await openPanel(at);
  type("my draft");
  view.render(cx);
  let added = false;
  if (during === "the last branch check") {
    // The last check and git commit run in the same shell.
    write(".git/bin/git", `#!/bin/sh
set -e
PATH=\${PATH#*:}
if [ "$2" = symbolic-ref ]; then
  printf %s 'only copy' > other
  git add other
  rm other
fi
exec git "$@"
`);
    chmodSync(join(root, ".git/bin/git"), 0o755);
    app.exec = (command, args, options) => added && args.includes("commit")
      ? at.exec("env", [`PATH=${root}/.git/bin:${env.PATH}`, command, ...args], options)
      : at.exec(command, args, options);
  }
  at.before = (args) => {
    if (args.includes("add") && args.includes("-A")) added = true;
    if (during === "the nested repository check" ? !args.includes("--others") : during !== "the commit command" || !added || !args.includes("commit")) return;
    at.before = null;
    write("other", "only copy");
    git("add", "other");
    rmSync(join(root, "other"));
  };
  view.actions.commit(cx);
  await settle();
  assert.equal(existsSync(join(root, "other")), false);
  assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.checkout.draft.message], ["first", "my draft"]);
  assert.equal(git("diff", "--cached", "--name-only"), "other\n");
  assert.equal(git("show", ":other"), "only copy");
  assert.match(view.checkout.writes.note, /again/);
});

test("Amend stays on the branch shown when its question opened", async () => {
  const { git, at } = repo();
  git("branch", "other");
  const { view, type, settle } = await openPanel(at), [last] = (await history(at, 1)).commits;
  type("better");
  view.actions.amend(last, cx);
  await until(() => app.overlays.length, "a question");
  git("symbolic-ref", "HEAD", "refs/heads/other");
  view.command(app.overlays[0].props.command.name.replace("workbench-changes.", ""), cx);
  await settle();
  assert.equal(git("log", "--all", "--format=%s"), "first\n");
  assert.match(view.checkout.writes.note, /branch changed/);
  assert.equal(view.checkout.draft.input.value(), "better");
});

test("a merge that keeps all of this side has no change, and needs its commit", async () => {
  const { git, write, at } = repo();
  git("switch", "-qc", "side");
  write("a", "side");
  git("commit", "-qam", "side");
  git("switch", "-q", "main");
  git("merge", "-q", "--no-commit", "-s", "ours", "side");
  const { view, settle } = await openPanel(at), button = () => find(view.render(cx), "commit");
  view.checkout.draft.input.type("merge", cx);
  assert.deepEqual([view.checkout.files, button().$disabled], [[], false]);
  button().$on_click({}, cx);
  await settle();
  assert.deepEqual([git("log", "-1", "--format=%s %p").trim().split(" ").length, view.checkout.writes.note], [3, null]);
  view.checkout.draft.input.type("more", cx);
  assert.equal(button().$disabled, true, "the merge is done");
});
