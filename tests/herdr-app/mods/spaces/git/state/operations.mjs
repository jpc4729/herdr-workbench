#!/usr/bin/env node
// The Git actions of the sidebar and their confirmations, in real scratch repos.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  GitEngine, listOn, agent, answer, app, engineRepos, itemOf, panelOf, refreshSidebar, run, sidebar, storage,
  warningIcon, withStandIn, working,
} from "../../../../support/hosts/spaces.mjs";

const { copyPath } = await import("../../../../../../herdr-app/mods/spaces/list/state/actions.js");
const { placeGroups, repoGroups } = await import("../../../../../../herdr-app/mods/spaces/list/view/menu.js");
const { shownPlace } = await import("../../../../../../herdr-app/mods/spaces/model/places.js");
const { copyWorktree } = await import("../../../../../../herdr-app/mods/spaces/git/state/open.js");
const { placeRow } = await import("../../../../../../herdr-app/mods/spaces/list/view/spaces.js");
const { agentsIn } = await import("../../../../../../herdr-app/mods/spaces/git/state/agents.js");

await test("sidebar copies share Git locks across linked checkouts and release them on failure", () => engineRepos(async ({ a, dir, git, write, engine, cx, view }) => {
  const linked = join(dir, "linked");
  git(a, ["worktree", "add", "-q", "-b", "topic", linked]);
  const other = new GitEngine(() => view, () => {}, () => {}, () => {});
  const { exec } = globalThis.herdrStandIn;
  const writes = [];
  write(a, "local");
  write(linked, "linked");
  await withStandIn("exec", async (cmd, args, opts) => {
    const op = args.find((arg) => ["fetch", "pull", "stash"].includes(arg));
    if (op && !args.includes("list")) {
      writes.push([op, opts.cwd]);
      if (opts.cwd === a && op === "fetch") {
        await other.request("fetch", linked, cx);
        throw new Error("fetch failed");
      }
      if (opts.cwd === a && op === "stash") {
        await other.request("stash", linked, cx);
        await other.request("pull", a, cx);
        throw new Error("stash failed");
      }
    }
    return exec(cmd, args, opts);
  }, async () => {
    for (const op of ["fetch", "stash"]) {
      await engine.request(op, a, cx);
      await cx.settle();
      assert.deepEqual(writes.at(-1), [op, a], "the other copy cannot write while the lock is held");
      await other.request(op, linked, cx);
      await cx.settle();
    }
  });
  assert.deepEqual(writes, [["fetch", a], ["fetch", linked], ["stash", a], ["stash", linked]]);
  assert.deepEqual([engine.net.size, engine.busy.size, engine.stashing.size], [0, 0, 0]);
}));

await test("the worktree menu copies and opens the root from a nested session even while Git is busy", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const root = join(dir, "review folder ");
  git(a, ["worktree", "add", "-q", "-b", "feat/review", root]);
  const nested = join(root, "scripts");
  mkdirSync(nested);
  const [{ place: { path } }] = run([agent("Review", nested, { named: true, branch: "feat/review" })]);
  assert.equal(path, nested);
  refreshSidebar(engine, [path], cx);
  await cx.settle();
  const state = engine.git.get(path);
  const panel = listOn(engine);
  panel.engine.net.set(state.common, { op: "fetch", path });
  const groups = placeGroups(panel, { path, key: path, entries: [] }, state, null, null);
  assert.equal(itemOf(groups, "fetch").busy, true, "a git item takes its gitActions");
  const { exec } = globalThis.herdrStandIn;
  const opened = [];
  const spy = async (command, args, opts) => {
    if (command === "env") return exec(command, args, opts);
    opened.push([command, ...args]);
    return { code: 0 };
  };
  await withStandIn("exec", spy, async () => {
    itemOf(groups, "code").run(cx);
    await cx.settle();
    assert.deepEqual(opened, [["/usr/bin/open", "-a", "Visual Studio Code", root]]);
  });
  const copied = [];
  cx.write_to_clipboard = (text) => copied.push(text);
  for (const id of ["copy-path", "copy-name"]) {
    assert.ok(!itemOf(groups, id).off);
    itemOf(groups, id).run(cx);
    await cx.settle();
  }
  assert.deepEqual(copied, [root, "review folder "]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [["Path copied", root, "success"], ["Name copied", "review folder ", "success"]]);
  await copyWorktree(dir, false, cx);
  await cx.settle();
  assert.deepEqual(copied, [root, "review folder "], "failed lookup leaves the clipboard unchanged");
  assert.deepEqual([app.notes.at(-1).title, app.notes.at(-1).level], ["Cannot copy the path", "error"]);
  const folder = join(dir, "notes");
  copyPath(engine, { path: folder }, cx, true);
  copyPath(engine, { path: folder }, cx);
  await cx.settle();
  assert.deepEqual(copied.slice(2), ["notes", folder], "a folder outside git copies its own path and name");
  panel.engine.net.delete(state.common);
  assert.deepEqual(app.notes.slice(-2).map((n) => n.title), ["Name copied", "Path copied"]);
}));

await test("a click or Enter on a checkout or folder row folds it, and a steady held press copies its path with the toast", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const root = join(dir, "review");
  git(a, ["worktree", "add", "-q", "-b", "feat/review", root]);
  const folder = join(dir, "notes");
  mkdirSync(folder);
  const places = run([
    agent("Primary", a, { named: true }), agent("Review", root, { named: true, branch: "feat/review" }), agent("Notes", folder, { named: true, branch: null }),
  ]).map((item) => item.place);
  assert.deepEqual(places.map((x) => x.path), [a, root, folder]);
  refreshSidebar(engine, [root, folder], cx);
  await cx.settle();
  assert.equal(engine.git.get(folder), null, "the notes folder is outside git");
  storage.clear();
  app.notes = [];
  const panel = panelOf();
  Object.assign(panel, { folded: new Set() });
  panel.host.engine = engine;
  const copied = [];
  // The timers of a press, which run when the test says so, unless cancelled.
  const timers = [];
  Object.assign(cx, {
    write_to_clipboard: (text) => copied.push(text), stop_propagation() {},
    timer: { after: (ms, fn) => { const task = { ms, fn, cancel() { task.off = true; } }; timers.push(task); return task; } },
  });
  const elapse = () => timers.splice(0).filter((task) => !task.off).forEach((task) => task.fn(cx));
  const press = (row, at = { x: 10, y: 10 }) => row.presses.left.forEach((handler) => handler({ position: at }, cx));
  for (const x of places) {
    panel.focus.handles.set(x.id, { is_focused: () => true, focus() {} });
    const row = () => placeRow(panel, x, 0, null, {});
    assert.equal(row().tip.split("\n").at(-1), "Hold to copy path", "the tooltip says what a held press does");
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folds.folded.has(x.key), true, "a click folds it");
    row().keyDown({ keystroke: "enter" }, cx);
    assert.equal(panel.folds.folded.has(x.key), false, "Enter unfolds it");
    // A press released before HOLD_MS, also outside the row with the pointer back over it, copies nothing.
    press(row());
    panel.drag.windowUp({ local_position: { x: 300, y: 10 }, bounds: { width: 240, height: 600 } }, cx);
    panel.hovered = x.id;
    elapse();
    // A press that moves more than HOLD_SLOP is no hold either.
    press(row());
    panel.drag.windowMove({ position: { x: 15, y: 10 }, pressed_button: "left" }, cx);
    elapse();
    assert.deepEqual(copied, [], "a short or moving press copies nothing");
    // A steady press copies its path, also with jitter under HOLD_SLOP and
    // while GPUI says the row is not hovered, and the click that ends it does not fold.
    panel.hovered = null;
    press(row());
    panel.drag.windowMove({ position: { x: 12, y: 11 }, pressed_button: "left" }, cx);
    assert.deepEqual(timers.filter((task) => !task.off).map((task) => task.ms).filter((ms) => ms > 0), [500]);
    elapse();
    await cx.settle();
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folds.folded.has(x.key), false, "the click that ends a hold does not fold it");
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folds.folded.has(x.key), true, "the next click folds it again");
    row().click({ click_count: 1 }, cx);
    copied.splice(0).forEach((path) => app.notes.push({ copied: path }));
  }
  assert.deepEqual(app.notes.filter((n) => n.copied).map((n) => n.copied), [a, root, folder]);
  assert.deepEqual(app.notes.filter((n) => n.title).map((n) => [n.title, n.body, n.level]), [a, root, folder].map((path) => ["Path copied", path, "success"]));
}));

await test("a git action that is off warns with its menu label and reason", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  await engine.request("pop", a, cx);
  await engine.request("push", a, cx);
  commit(b, "2");
  git(b, ["push", "-q"]);
  git(a, ["fetch", "-q"]);
  commit(a, "3");
  await engine.request("push", a, cx);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [
    ["Cannot pop stash in a: no stash", undefined, "warning"],
    ["Cannot push in a: nothing to push", undefined, "warning"],
    ["Cannot push in a: pull first", "Pull first: origin/main has 1 commit this branch lacks", "warning"],
  ]);
}));

await test("a selected worker uses its own checkout for commands and warnings", () => engineRepos(async ({ a, b, engine }) => {
  const worker = agent("Worker", b, { status: "blocked", active: true });
  const buildView = () => sidebar([worker, agent("Lead", a)], [{ address: "Worker-t0", parent: "Lead-t0", state: "live" }]);
  const { items, shown } = buildView();
  const agents = (path) => agentsIn(engine.git, items, path, join(path, ".git"));
  assert.deepEqual([shownPlace(items, shown)?.path, (await agents(a)).length, (await agents(b)).length], [b, 0, 1]);
  worker.s.machine = "remote";
  const remote = buildView();
  assert.equal(shownPlace(remote.items, remote.shown), null);
  const background = sidebar([agent("Lead", a)], [
    { address: "bg", parent: "Lead-t0", state: "live", status: "working", cwd: b },
  ]);
  assert.equal((await agentsIn(engine.git, background.items, b, join(b, ".git"))).length, 1);
}));

await test("a menu never shows another checkout's Stash and Pop facts", () => engineRepos(async ({ a, b, write, engine, cx }) => {
  const panel = panelOf();
  panel.host.engine = engine;
  write(a, "2");
  panel.openMenu("place-a", cx, { path: a });
  await cx.settle();
  assert.equal(panel.stash.known.dirty, true);
  panel.closeMenu(cx);
  panel.openMenu("place-b", cx, null);
  assert.equal(panel.stash.known, null, "a menu opened before its checkout's first read shows no facts");
  panel.openMenu("place-b", cx, { path: b });
  await cx.settle();
  assert.equal(panel.stash.known.dirty, false);
}));

await test("a Pop click checks the stash shown before the menu facts refreshed", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "mine");
  git(a, ["stash", "push"]);
  const panel = panelOf();
  panel.host.engine = engine;
  const [{ place }] = run([agent("Review", a, { named: true })]);
  panel.openMenu(place.id, cx, { path: a });
  await cx.settle();
  const pop = itemOf(placeGroups(panel, place, engine.git.get(a), null, null), "pop");
  write(a, "theirs");
  git(a, ["stash", "push"]);
  panel.stash.load(a, cx);
  await cx.settle();
  pop.run(cx);
  await cx.settle();
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").length, 2);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await test("a Push click cannot use a new upstream learned since the menu was drawn", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  const base = git(a, ["rev-parse", "HEAD"]);
  git(a, ["push", "-q", "origin", "main:refs/heads/other"]);
  commit(a, "local");
  engine.refreshGit([a], cx);
  await cx.settle();
  const panel = panelOf();
  panel.host.engine = engine;
  const [{ place }] = run([agent("Review", a, { named: true })]);
  panel.openMenu(place.id, cx, { path: a });
  await cx.settle();
  const push = itemOf(placeGroups(panel, place, engine.git.get(a), null, null), "push");
  assert.match(push.about, /origin\/main/);
  git(a, ["branch", "--set-upstream-to=origin/other", "main"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  assert.equal(engine.git.get(a).upstream, "origin/other");
  push.run(cx);
  await cx.settle();
  for (const branch of ["main", "other"]) assert.equal(git(join(dir, "remote.git"), ["rev-parse", branch]), base);
  assert.match(app.notes.at(-1).body, /upstream changed/);
}));

await test("Push targets the displayed upstream even with a different pushRemote", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  git(dir, ["clone", "-q", "--bare", "remote.git", "other.git"]);
  git(a, ["remote", "add", "other", join(dir, "other.git")]);
  git(a, ["config", "branch.main.pushRemote", "other"]);
  const base = git(a, ["rev-parse", "HEAD"]);
  commit(a, "local");
  await engine.request("push", a, cx);
  await cx.settle();
  assert.equal(git(join(dir, "other.git"), ["rev-parse", "main"]), base);
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "main"]), git(a, ["rev-parse", "HEAD"]));
}));

await test("Sync leaves matching branches other than the shown one alone", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  git(a, ["config", "push.default", "matching"]);
  git(a, ["push", "-q", "origin", "main:refs/heads/private"]);
  const base = git(a, ["rev-parse", "HEAD"]);
  commit(a, "private");
  git(a, ["branch", "private"]);
  commit(a, "local");
  await engine.request("sync", a, cx);
  await cx.settle();
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "private"]), base);
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "main"]), git(a, ["rev-parse", "HEAD"]));
}));

await test("Pop keeps a replacement stash from the same branch made after its prompt", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  view.items = [working(a)];
  write(a, "mine");
  git(a, ["stash", "push"]);
  await engine.request("pop", a, cx);
  write(a, "theirs");
  git(a, ["stash", "push"]);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").length, 2);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await test("a changed upstream cancels the pending pull", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  commit(b, "other");
  git(b, ["push", "-q", "origin", "main:refs/heads/other"]);
  git(a, ["fetch", "-q", "origin"]);
  git(a, ["branch", "--set-upstream-to=origin/other"]);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  assert.match(app.notes[0].body, /changed/);
  assert.equal(app.notes[0].icon, warningIcon, "a warning shows its icon, not the gray working dot");
}));

await test("a pull asks first while an agent works in the checkout, and its confirm runs it", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  const { mod, props: { title, detail, lines, verb, destructive } } = app.overlays[0];
  assert.deepEqual({ mod, title, detail, lines, verb, destructive }, {
    mod: "workbench-confirm",
    title: "Pull into main while 1 agent is open there?",
    detail: "Merges new commits from origin/main into ~/a.",
    lines: ["Claude Code, “Fix”, is working"],
    verb: "Pull anyway",
    destructive: false,
  });
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(readFileSync(join(a, "f"), "utf8"), "2\n");
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.deepEqual(app.notes.filter((n) => n.level !== "success"), [], "the same answer again is ignored, with no toast");
}));

await test("a confirm answered after its window runs nothing and says so", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  const now = Date.now;
  Date.now = () => now() + 61_000;
  try {
    engine.gitCommand(answer(app.overlays[0]), cx);
    await cx.settle();
  } finally {
    Date.now = now;
  }
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  assert.deepEqual(app.notes.map((n) => [n.title, n.level, n.icon]), [["Confirmation expired. Nothing ran.", "warning", warningIcon]]);
}));

await test("Abort merge always asks first with a destructive named verb, and its confirm aborts", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  commit(a, "mine");
  assert.throws(() => git(a, ["pull", "-q"]), "the pull stops on a conflict");
  await engine.request("abort", a, cx);
  const { mod, props: { title, detail, lines, verb, destructive } } = app.overlays[0];
  assert.deepEqual({ mod, title, detail, lines, verb, destructive }, {
    mod: "workbench-confirm",
    title: "Abort the merge in a?",
    detail: "Puts ~/a back as it was before the merge and drops the conflict fixes made so far.",
    lines: [],
    verb: "Abort merge",
    destructive: true,
  });
  assert.equal(existsSync(join(a, ".git/MERGE_HEAD")), true, "nothing runs before the answer");
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(existsSync(join(a, ".git/MERGE_HEAD")), false);
  assert.equal(readFileSync(join(a, "f"), "utf8"), "mine\n");
}));

await test("Copy repo path copies the main worktree, never a linked one", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const linked = join(dir, "feat");
  git(a, ["worktree", "add", "-q", "-b", "feat", linked]);
  const panel = listOn(engine);
  const copied = [];
  cx.write_to_clipboard = (text) => copied.push(text);
  itemOf(repoGroups(panel, { key: "kit/a", label: "a", path: linked }, false), "copy-path").run(cx);
  await cx.settle();
  assert.deepEqual(copied, [a]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [["Repo path copied", a, "success"]]);
}));

await test("an answer to a confirm that a newer one replaced runs nothing and says so", () => engineRepos(async ({ a, b, git, commit, write, engine, cx, view }) => {
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  write(a, "mine");
  await engine.request("stash", a, cx);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(readFileSync(join(a, "f"), "utf8"), "mine\n", "neither the pull nor the stash ran");
  assert.deepEqual(app.notes.map((n) => [n.title, n.level, n.icon]), [["Confirmation expired. Nothing ran.", "warning", warningIcon]]);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").filter(Boolean).length, 1, "the newer confirm still runs");
}));

await test("another sidebar copy stays quiet on an answer to a confirm it did not open", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const other = new GitEngine(() => view, () => {}, () => {}, (spec) => app.overlays.push(spec));
  view.items = [working(a)];
  write(a, "theirs");
  await other.request("stash", a, cx);
  write(a, "mine");
  await engine.request("stash", a, cx);
  other.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(app.notes, [], "the copy with its own open confirm says nothing");
  assert.equal(git(a, ["stash", "list"]).trim(), "", "and runs nothing");
}));
