#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// A fake window for the panel and the tab of a diff, and real repositories for
// what they do in Git.
const app = globalThis.changesApp = {};
const host = `
  const app = globalThis.changesApp;
  export class View {}
  const element = () => {
    const node = { kids: [] };
    const self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else if (key !== "hover") node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element(), h_flex = div, v_flex = div, svg = div, Popup = { new: div }, Button = { new: (id) => div().id(id) }, Textarea = { new: div }, Scrollbar = { vertical: (id) => div().bar(id) };
  // As in Herdr, a row of a virtual list cannot have a handler.
  export const v_virtual_list = (id, count, height, key, render) => {
    const { start, end } = { start: 0, end: count, ...(id === "changes-files" && app.screen) }, rows = render({ start, end }), keys = Array.from({ length: count }, (_, i) => key(i));
    const all = (node) => [node, ...(node.kids ?? []).filter((kid) => kid?.kids).flatMap(all)];
    if (new Set(keys).size !== count || rows.length !== end - start || rows.flatMap(all).some((el) => Object.keys(el).some((name) => name.startsWith("$on_")))) throw Error("bad list");
    return div().id(id).height(height).keys(keys).children(rows);
  };
  export const TextareaState = { new: () => {
    let value = "";
    return {
      at: 0, on(event, fn) { if (event !== "focus") this[event] = fn; }, set_auto_grow() {}, focus() { app.keyboard = "field"; }, value: () => value,
      set_value(text) { value = text; this.at = text.length; }, selected_range() { return { start: this.at, end: this.at }; }, set_selected_range({ start }) { this.at = start; },
    };
  } };
  export const ScrollHandle = { new: () => ({ scroll_to_item(at) { this.at = at; }, offset: () => ({ x: 0, y: app.scrolled ?? 0 }), viewport_size: () => ({ width: 300, height: app.height ?? 90 }) }) }, VirtualListScrollHandle = ScrollHandle;
  export const theme = () => ({}), props = () => app.props ?? { bare: true }, settings = () => ({}), window = () => ({ active: app.active });
  export const layout = () => { app.reads++; return app.layout; };
  export const run = (name, args) => app.runs.push([name, args]), shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; }, checking = () => false;
  export const nextCommand = () => new Promise(() => {}), openOverlay = (spec) => app.dialogs.push(spec), terminals = () => app.terminals, home = () => "/home", notify = null;
  export const spaces = () => app.spaces, panes = () => app.panes, focused = () => app.focused;
  export const exec = (...args) => app.exec(...args), readTextFile = async (path) => app.read?.(path) ?? "", writeTextFile = (...args) => app.write(...args);
  export const watchFolder = () => Object.assign(new Promise((resolve) => { app.change = resolve; }), { cancel() {} });
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Changes } = await import("../../herdr-app/mods/repo-changes/main.js");
const { CommitError, READ, amend, commit, commitDiff, discard, fileDiff, history, messages, planDiscard, stage, stageAll, stagedNow, toggleChange, discardChange, undo, unstage, unstageAll } = await import("../../herdr-app/mods/repo-changes/git.js");
const { changeEnd, changeStarts, diffRows, sideRows } = await import("../../herdr-app/mods/repo-changes/diff.js");
const { bodyOf } = await import("../../herdr-app/mods/repo-changes/patch.js");
const { splitStatus } = await import("../../herdr-app/shared/tree.js");

const cx = {
  notify() { app.redraws++; }, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))), timer: { every() {}, after() {} },
  focus_handle: () => ({ focus() { app.keyboard = "list"; }, is_focused: () => app.keyboard === "list" }),
  bind_keys(keys) { app.bound = keys; }, propagate() { app.propagated = true; }, stop_propagation() {},
  spawn(fn) {
    let done = false;
    Promise.resolve(fn(cx)).finally(() => { done = true; });
    return { is_done: () => done };
  },
};
Object.assign(app, {
  commands: [], active: true, layout: null, reads: 0, redraws: 0, runs: [], shared: {}, dialogs: [], terminals: [],
  exec: async (command, args, { cwd }) => {
    app.commands.push([cwd, ...args]);
    return { code: 0, stdout: args.includes("--show-toplevel") ? `${cwd}\n` : args.includes("status") ? " M a\0" : "", stderr: "" };
  },
  spaces: [{ id: "s1", active: true, machine: null, folder: "/main", tabs: [{ id: "t1", active: true }, { id: "t2" }] }],
  panes: [{ pane: "p1", terminal: "a1", tab: "t1", cwd: "/worktree", focused: true }, { pane: "e1", mod: "workbench-editor", tab: "t2", cwd: null }],
});
const focus = (pane) => { app.focused = { space: "s1", tab: pane.tab, pane: pane.pane, terminal: pane.terminal ?? null, cwd: pane.cwd }; };
const view = new Changes();
async function refresh() {
  view.refresh(cx);
  for (let i = 0; i < 400 && view.loading; i++) await cx.sleep(5);
  assert.equal(view.loading, false);
}

focus(app.panes[0]);
view.init({}, cx);
await refresh();
assert.equal(view.root, "/worktree");
view.message = "fix: my commit";
focus(app.panes[1]);
await refresh();
assert.deepEqual([view.root, view.message], ["/worktree", "fix: my commit"], "a file's tab keeps the repository and the message");
view.commit(cx);
for (let i = 0; i < 400 && view.busy; i++) await cx.sleep(5);
const commits = app.commands.filter(([, ...args]) => args.includes("commit"));
assert.deepEqual(commits.map(([cwd]) => cwd), ["/worktree"], "the commit goes where the panel says");

// Git prints one extra newline. Spaces and newlines in the checkout name stay.
for (const folder of ["/worktree ", "/worktree\n"]) {
  app.panes[0].cwd = folder;
  focus(app.panes[0]);
  await refresh();
  assert.equal(view.root, folder);
  view.message = "keep the exact checkout";
  const from = app.commands.length;
  view.commit(cx);
  for (let i = 0; i < 400 && (view.busy || view.loading); i++) await cx.sleep(5);
  assert.deepEqual(app.commands.slice(from).map((args) => args.filter((arg) => !READ.includes(arg))).slice(0, 6), [[folder, "diff", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", "--ignore-submodules=none"], [folder, "diff", "--name-only", "--no-renames", "--diff-filter=A", "-z"], [folder, "ls-files", "--unmerged", "-z"], [folder, "ls-files", "--others", "--exclude-standard", "-z"], [folder, "add.ignoreErrors=false", "add", "-A"], [folder, "commit", "-m", "keep the exact checkout"]]);
}

// The letters are those of Files.
const { exec } = app;
app.exec = async (command, args, options) => args.includes("status")
  ? { code: 0, stdout: "UU both\0?? new\0A  added\0AM staged\0 D gone\0 M edited\0", stderr: "" } : exec(command, args, options);
globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
view.context.dirtyAt = Date.now() + 1;
await refresh();
// What is staged comes first, and a file can be in both groups.
assert.deepEqual(view.files.map((f) => `${f.key} ${f.status}`), ["staged:added A", "staged:staged A", "changes:both !", "changes:new U", "changes:staged M", "changes:gone D", "changes:edited M"]);
assert.deepEqual([splitStatus("D "), splitStatus("RM"), splitStatus(" A"), splitStatus("DU")], [{ staged: "D", changes: null }, { staged: "M", changes: "M" }, { staged: null, changes: "A" }, { staged: null, changes: "!" }]);
/** Runs `fn` on a clock that only `pass` moves, with the sleeps, the timers and `app.wait`. Use one for each panel, else the older one runs too. */
async function onClock(fn) {
  const { now } = Date, { sleep, timer } = cx, ticks = [];
  let at = now(), waits = [];
  Date.now = () => at;
  cx.sleep = app.wait = (ms) => new Promise((resolve) => waits.push({ at: at + ms, resolve }));
  cx.timer = { ...timer, every: (ms, fn) => ticks.push({ ms, next: at + ms, fn }) };
  const pass = async (ms) => {
    await new Promise(setImmediate);
    for (const end = at + ms; at < end;) {
      at += 25;
      for (const wait of waits) if (wait.at <= at) wait.resolve();
      waits = waits.filter((wait) => wait.at > at);
      for (const tick of ticks) if (tick.next <= at) { tick.next += tick.ms; tick.fn(cx); }
      await new Promise(setImmediate); // the promises that are ready
    }
  };
  try { await fn(pass); } finally { Date.now = now; Object.assign(cx, { sleep, timer }); }
}
/** The start and the end of each refresh from now on. */
function refreshes(view) {
  const runs = [];
  let { loading } = view;
  Object.defineProperty(view, "loading", { get: () => loading, set(value) {
    if (value && !loading) runs.push({ start: Date.now() });
    else if (!value && loading && runs.length) runs.at(-1).end = Date.now();
    loading = value;
  } });
  return runs;
}
/** The pauses between the refreshes, from an end to the next start. */
const pauses = (runs) => runs.slice(1).map((run, i) => run.start - runs[i].end);
/** A change in the folder every 100 ms. */
async function keepChanging(path, ms, pass) {
  for (let i = 0; i < ms / 100; i++) { app.change([path]); await pass(100); }
}
const panel = (hidden, active) => ({ children: [{ id: "sidebar" }, { id: "panel", hidden, children: [{ id: "panel-body", active, children: [{ id: "files" }, { id: "changes" }] }] }] });
/** A panel on /w, whose scan and diff take the ms in `app.took`. `app.git` has what Git prints. */
async function startOnClock(pass) {
  globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
  app.panes[0].cwd = "/w";
  focus(app.panes[0]);
  const git = { status: " M a\0", "--numstat": "1\t1\ta\0", "--no-ext-diff": "@@ -1 +1 @@\n-old\n+new\n" };
  Object.assign(app, { active: true, layout: null, screen: null, read: null, git, took: { status: 100, diff: 100 }, exec: async (command, args, options) => {
    const time = app.took[args.find((arg) => arg in app.took)];
    if (time) await app.wait(time);
    const printed = app.git[args.find((arg) => arg in app.git)];
    return printed === undefined ? exec(command, args, options) : { code: 0, stdout: printed, stderr: "" };
  } });
  const view = new Changes();
  view.init({}, cx);
  await pass(5000);
  assert.deepEqual([view.loading, view.error], [false, null]);
  return { view, runs: refreshes(view) };
}

// A repository that always changes refreshes 2 s after the last refresh ended.
await onClock(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.reads = 0;
  const from = Date.now();
  await keepChanging("/w/a", 20000, pass);
  assert.equal(runs[0].start, from, "a lone edit does not wait");
  assert.ok(runs.length > 7);
  assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2100), String(pauses(runs)));
  assert.equal(app.reads, runs.length, "one look at the layout for each refresh");
});
// The poll is due before a long refresh ends.
await onClock(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.took.diff = 12000;
  await pass(90000);
  assert.ok(runs.length > 2);
  assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2500), String(pauses(runs)));
});
// A commit, a return to the window and a visit do not wait.
await onClock(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  const justRefreshed = async () => {
    await pass(5000);
    app.change(["/w/a"]);
    await pass(500);
    assert.ok(Date.now() - runs.at(-1).end < 500);
    return runs.length;
  };
  let before = await justRefreshed();
  view.message = "fix: now";
  view.commit(cx);
  await pass(250); // with the 100 ms of each diff, for staged files and for the intent to add
  assert.equal(runs.length, before + 1, "the commit");
  before = await justRefreshed();
  app.active = false;
  await pass(500);
  app.change(["/w/a"]);
  await pass(500);
  assert.equal(runs.length, before);
  app.active = true;
  await pass(500);
  assert.equal(runs.length, before + 1, "the return");
  before = await justRefreshed();
  app.panes[0].cwd = app.focused.cwd = "/other";
  view.render(cx);
  assert.equal(runs.at(-1).start, Date.now(), "the visit");
  assert.equal(runs.length, before + 1);
});
// A hidden panel waits, and the timer refreshes it when it shows.
for (const hidden of [panel(true, "changes"), panel(false, "files")]) await onClock(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.reads = 0;
  app.layout = hidden;
  await keepChanging("/w/a", 30000, pass);
  app.active = false;
  await pass(500);
  app.active = true;
  await pass(1500);
  assert.equal(runs.length, 0);
  assert.ok(app.reads > 10 && app.reads <= 17, `${app.reads} looks in 32 s`);
  app.layout = panel(false, "changes");
  await pass(2500);
  assert.equal(runs.length, 1, "without a render or a change");
});
await onClock(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.layout = { children: [] };
  app.change(["/w/a"]);
  await pass(500);
  assert.equal(runs.length, 1, "a layout without the nodes shows the panel");
});

const find = (node, id) => node.$id === id ? node : (node.kids ?? []).map((kid) => find(kid, id)).find(Boolean);
/** Every text in an element. */
const texts = (node) => (node.kids ?? []).flatMap((kid) => typeof kid === "string" ? [kid] : texts(kid));
/** Draws the panel, then runs `fn`: the redraws it asks for. */
async function redraws(view, fn) {
  view.render(cx);
  app.redraws = 0;
  await fn();
  return app.redraws;
}
// A refresh redraws only for what it changes in the panel.
await onClock(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  assert.equal(await redraws(view, () => pass(60000)), 0, "idle polls");
  assert.ok(runs.length > 3);
  const names = Array.from({ length: 1000 }, (_, i) => `?? f${i}\0`).join("");
  const steps = [
    ["a count", { "--numstat": "2\t1\ta\0" }, "+2"],
    ["a diff line", { "--no-ext-diff": "@@ -1 +1 @@\n-old\n+newer\n" }, "newer"],
    ["a letter", { status: " D a\0" }, "D"],
    ["a group", { status: "A  a\0" }, "Staged"],
    ["a file", { status: "A  a\0?? b\0" }, "b"],
    ["no file", { status: "" }, "No uncommitted changes"],
    ["1,000 files", { status: names }, "f999"],
    ["one more", { status: `${names}?? g\0` }, "Showing the first 1,000 changed files"],
  ];
  for (const [name, git, text] of steps) {
    assert.ok(!texts(view.render(cx)).includes(text), name);
    assert.equal(await redraws(view, async () => {
      Object.assign(app.git, git);
      app.change(["/w/a"]);
      await pass(5000);
    }), 1, name);
    assert.ok(texts(view.render(cx)).includes(text), name);
    assert.equal(await redraws(view, () => pass(20000)), 0, `idle after ${name}`);
  }
  // Without files, the panel shows why.
  app.git.status = "";
  await pass(15000);
  const { exec } = app;
  app.exec = async (...args) => args[1].includes("--show-toplevel") ? { code: 128, stdout: "", stderr: "" } : exec(...args);
  assert.equal(await redraws(view, () => pass(11000)), 1, "an error");
  assert.ok(texts(view.render(cx)).includes("Not a git repository"));
  assert.equal(await redraws(view, () => pass(20000)), 0, "the same error");
});
// The end of a load that was drawn midway redraws, also when it finds nothing new.
await onClock(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  const enabled = () => Boolean(find(view.render(cx), "commit").$cursor_pointer);
  view.input.set_value("fix: a");
  view.input.change(null, cx);
  assert.equal(enabled(), true);
  const before = runs.length;
  assert.equal(await redraws(view, async () => {
    app.change(["/w/a"]);
    await pass(50);
    assert.equal(enabled(), false, "gray during the load");
    assert.equal(app.redraws, 0);
    await pass(1000);
  }), 1);
  assert.deepEqual([runs.length, enabled()], [before + 1, true]);
  // The lines of a new file are counted after its row can be drawn.
  view.input.set_value("");
  view.input.change(null, cx);
  app.git.status = "?? a\0";
  app.read = () => app.wait(500).then(() => "one\ntwo\n");
  await pass(15000);
  assert.ok(texts(view.render(cx)).includes("+2"));
  assert.equal(await redraws(view, async () => {
    app.change(["/w/a"]);
    await pass(400);
    assert.ok(!texts(view.render(cx)).includes("+2"));
    await pass(1000);
  }), 1);
  assert.ok(texts(view.render(cx)).includes("+2"));
});
// The list builds the rows on screen. A path that Git lists twice has two rows.
await onClock(async (pass) => {
  const { view } = await startOnClock(pass);
  const list = () => find(view.render(cx), "changes-files");
  const show = async (status) => { app.git.status = status; app.change(["/w/a"]); await pass(5000); };
  await show("D  d/a\0 M z\0?? d/a\0");
  const selected = () => list().kids.map((row) => Boolean(row.$bg));
  assert.deepEqual(list().$keys, ["#staged", "staged:d/a", "#changes", "changes:z", "changes:d/a"]);
  assert.deepEqual([view.open, selected()], ["staged:d/a", [false, true, false, false, false]]);
  const [, deleted, title, other, untracked] = list().$keys;
  for (const [key, rows] of [[other, 3], [untracked, 2], [other, 3], [deleted, 3]]) {
    app.commands = [];
    list().$on_item_click(key, cx);
    await pass(500);
    assert.deepEqual([view.open, view.note, view.rows.length], [key, null, rows]);
  }
  list().$on_item_click(title, cx);
  assert.equal(view.open, deleted, "a title is no file");
  list().$on_item_click(deleted, cx);
  assert.deepEqual([view.open, selected()], [null, [false, false, false, false, false]], "a second click closes it");
  await show(Array.from({ length: 1000 }, (_, i) => ` M f${i}\0`).join(""));
  app.screen = { start: 990, end: 1000 };
  assert.deepEqual([list().kids.length, list().kids[0].$id, list().$keys.length], [10, "change-changes:f990", 1000]);
  app.screen = null;
  await show("");
  assert.equal(list(), undefined);
});

// Real repositories. Only the Trash is a folder of the test.
const base = realpathSync(mkdtempSync(join(tmpdir(), "herdr-changes-")));
process.on("exit", () => rmSync(base, { recursive: true, force: true }));
const env = {
  PATH: process.env.PATH, HOME: base, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Ann", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
};
let made = 0;
function repo({ empty = false, on = null } = {}) {
  const root = join(base, `repo ${made++}`), trash = `${root} trash`;
  mkdirSync(root);
  mkdirSync(trash);
  const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8", stdio: "pipe" });
  const write = (name, text) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text); };
  const read = (name) => readFileSync(join(root, name), "utf8");
  const status = () => git("status", "--porcelain", "-z", "--no-renames", "--untracked-files=all").split("\0").filter(Boolean).sort();
  const trashed = [];
  const at = { root, on, exec: async (command, args, options) => {
    if (command === "/usr/bin/trash") {
      const file = args.at(-1);
      assert.deepEqual([args.slice(0, -1), file.startsWith(`${root}/`), options.on], [["--stopOnError"], true, null]);
      if (at.broken) return { code: 1, stdout: "", stderr: "no room" };
      renameSync(file, join(trash, String(trashed.push(file.slice(root.length + 1)))));
      return { code: 0, stdout: "", stderr: "" };
    }
    at.before?.(args);
    const { status, stdout, stderr, error } = spawnSync(command, args, { cwd: options.cwd ?? root, env, encoding: "utf8" });
    if (error) throw error;
    return { code: status, stdout, stderr };
  } };
  git("init", "-qb", "main");
  if (!empty) {
    write("a", "one\ntwo\nthree\n");
    write("dir/b", "b\n");
    git("add", "-A");
    git("commit", "-qm", "first");
  }
  return { root, git, write, read, status, at, trashed, inTrash: (n) => readFileSync(join(trash, String(n)), "utf8") };
}
const staged = (path, status = "M") => ({ group: "staged", path, status }), changes = (path, status = "M") => ({ group: "changes", path, status });
const drop = async (at, row) => discard(at, row, (await planDiscard(at, row)).stamp);

// Stage and unstage take exactly the path of the row, whatever its name is.
for (const empty of [false, true]) {
  const { git, write, status, at } = repo({ empty });
  const names = ["-f", "*", ":(glob)**", "with space", "new\nline", "\"quote\"\\", "é 日本", "deep/er/x", "a,b", "tab\t."];
  for (const name of names) write(name, name);
  write("other", "stays");
  for (const name of names) {
    await stage(at, changes(name, "U"));
    assert.deepEqual(status().filter((line) => line.startsWith("A")), [`A  ${name}`], name);
    assert.equal(git("show", `:./${name}`), name);
    await unstage(at, staged(name, "A"));
    assert.deepEqual(status().filter((line) => !line.startsWith("??")), [], name);
  }
}
{
  // A rename is a deleted and a new file, and each stages on its own.
  const { git, write, status, at } = repo();
  git("mv", "a", "moved");
  assert.deepEqual(status(), ["A  moved", "D  a"]);
  await unstage(at, staged("a", "D"));
  assert.deepEqual(status(), [" D a", "A  moved"]);
  await stage(at, changes("a", "D"));
  await stage(at, changes("a", "D"));
  assert.deepEqual(status(), ["A  moved", "D  a"], "twice is no error");
  // Some lines are staged and others are not. Unstage keeps the file.
  write("dir/b", "staged\n");
  await stage(at, changes("dir/b"));
  write("dir/b", "later\n");
  assert.ok(status().includes("MM dir/b"));
  await unstage(at, staged("dir/b"));
  assert.ok(status().includes(" M dir/b"));
  // A folder with the name of a deleted file has other files, which stay as they are.
  git("reset", "-q", "--hard");
  rmSync(join(at.root, "a"));
  write("a/inside", "mine");
  await stage(at, changes("a", "D"));
  assert.deepEqual(status(), ["?? a/inside", "D  a"]);
  await unstage(at, staged("a", "D"));
  await assert.rejects(drop(at, changes("a", "D")), /./, "Git must not overwrite the folder");
  assert.equal(readFileSync(join(at.root, "a/inside"), "utf8"), "mine");
  // The same if a file took the place of the folder.
  rmSync(join(at.root, "dir"), { recursive: true });
  write("dir", "mine too");
  await assert.rejects(drop(at, changes("dir/b", "D")), /./);
  assert.equal(readFileSync(join(at.root, "dir"), "utf8"), "mine too");
}
{
  // An executable bit and a link stage as they are.
  const { root, git, write, at } = repo();
  write("run", "x");
  chmodSync(join(root, "run"), 0o755);
  symlinkSync("nowhere", join(root, "link"));
  for (const name of ["run", "link"]) await stage(at, changes(name, "U"));
  assert.deepEqual(git("ls-files", "-s", "run", "link").split("\n").filter(Boolean).map((line) => line.slice(0, 6)), ["120000", "100755"]);
  await drop(at, staged("link", "A"));
  assert.throws(() => lstatSync(join(root, "link")));
}

// Discard: a tracked file comes back from Git, and a new one goes to the Trash.
{
  const { root, git, write, read, status, at, trashed, inTrash } = repo();
  write("a", "changed");
  await drop(at, changes("a"));
  assert.equal(read("a"), "one\ntwo\nthree\n");
  rmSync(join(root, "a"));
  await drop(at, changes("a", "D"));
  assert.equal(read("a"), "one\ntwo\nthree\n");
  // The staged version stays.
  write("a", "staged");
  git("add", "a");
  write("a", "later");
  assert.equal((await planDiscard(at, changes("a"))).partial, true);
  await drop(at, changes("a"));
  assert.deepEqual([read("a"), status()], ["staged", ["M  a"]]);
  write("a", "later");
  await drop(at, staged("a"));
  assert.deepEqual([read("a"), status()], ["one\ntwo\nthree\n", []]);
  git("rm", "-q", "a");
  await drop(at, staged("a", "D"));
  assert.deepEqual([read("a"), status()], ["one\ntwo\nthree\n", []]);
  assert.deepEqual(trashed, []);
  for (const name of ["-new\nfile", "*", "dir/new"]) {
    write(name, name);
    write("keep", "keep");
    await drop(at, changes(name, "U"));
    assert.deepEqual([trashed.at(-1), inTrash(trashed.length), status()], [name, name, ["?? keep"]]);
  }
  // A new file that is staged, also only with --intent-to-add.
  for (const [add, row] of [[["add"], staged("n", "A")], [["add", "-N"], changes("n", "A")]]) {
    write("n", "text");
    git(...add, "n");
    await drop(at, row);
    assert.deepEqual([trashed.at(-1), inTrash(trashed.length), status()], ["n", "text", ["?? keep"]]);
  }
  // If the Trash fails, nothing changes.
  write("n", "text");
  git("add", "n");
  at.broken = true;
  await assert.rejects(drop(at, staged("n", "A")), /no room/);
  assert.deepEqual([read("n"), status()], ["text", ["?? keep", "A  n"]]);
  at.broken = false;
  // An edit after the question is not lost.
  write("a", "seen");
  const { stamp } = await planDiscard(at, changes("a"));
  write("a", "newer");
  await assert.rejects(discard(at, changes("a"), stamp), /changed/);
  assert.equal(read("a"), "newer");
  // The name of a staged deletion can be a new file.
  git("reset", "-q", "--hard");
  git("rm", "-q", "--cached", "a");
  write("a", "mine");
  await assert.rejects(planDiscard(at, staged("a", "D")), /Unstage/);
  await drop(at, changes("a", "U"));
  assert.deepEqual([trashed.at(-1), status()], ["a", ["?? keep", "D  a"]]);
  // Git does not list an ignored file with that name.
  write("a", "secret");
  write(".git/info/exclude", "/a\n");
  await assert.rejects(planDiscard(at, staged("a", "D")), /still in the folder/);
  assert.deepEqual([read("a"), status()], ["secret", ["?? keep", "D  a"]]);
  // Nor one that comes between the check and the write.
  rmSync(join(root, "a"));
  const { stamp: gone } = await planDiscard(at, staged("a", "D"));
  at.before = (args) => { if (args.includes("checkout-index")) write("a", "late"); };
  await discard(at, staged("a", "D"), gone).catch(() => {});
  at.before = null;
  assert.equal(read("a"), "late");
  // A new staged file without its copy in the folder: no commit has it.
  write("lost", "text");
  git("add", "lost");
  rmSync(join(root, "lost"));
  const plan = await planDiscard(at, staged("lost", "A"));
  assert.deepEqual([plan.trash, plan.lost], [false, true]);
}
{
  // On a disk that ignores capitals, the old name of a renamed file is the new file.
  const { git, write, read, at } = repo();
  git("mv", "a", "A");
  write("A", "edited");
  if (existsSync(join(at.root, "a"))) await assert.rejects(planDiscard(at, staged("a", "D")), /still in the folder/);
  assert.equal(read("A"), "edited");
}
{
  // On another machine, only what Git has can go.
  const { write, read, status, at, trashed } = repo({ on: "vps" });
  write("a", "changed");
  write("new", "new");
  await drop(at, changes("a"));
  assert.equal(read("a"), "one\ntwo\nthree\n");
  await assert.rejects(planDiscard(at, changes("new", "U")), /only on this Mac/);
  await stage(at, changes("new", "U"));
  await assert.rejects(planDiscard(at, staged("new", "A")), /only on this Mac/);
  assert.deepEqual([status(), trashed], [["A  new"], []]);
}

// One change of a file: the others near it stay as they are, whatever the user's settings are.
const disk = { read: async (path) => existsSync(path) ? readFileSync(path, "utf8") : null, write: async (path, text, expected) => {
  if (readFileSync(path, "utf8") !== expected) throw Error("stale");
  writeFileSync(path, text);
} };
const take = async (at, row, number, discards = false) => (discards ? discardChange : toggleChange)({ ...at, ...disk }, row, bodyOf(await fileDiff(at, row)), number);
{
  const { root, git, write, read, at } = repo();
  for (const [name, value] of [["diff.context", "0"], ["diff.suppressBlankEmpty", "true"], ["diff.noprefix", "true"], ["apply.whitespace", "error"], ["apply.ignoreWhitespace", "change"]]) git("config", name, value);
  const path = "dir/a \"b\"\té", index = () => git("show", `:./${path}`);
  const old = "1\n\n3\n4\n5\n6 \n7\n", now = "one\n\n3\nfour \n4\n6 \nseven";
  write(path, old);
  chmodSync(join(root, path), 0o755);
  git("add", "-A");
  git("commit", "-qm", "old");
  write(path, now);
  const diff = bodyOf(await fileDiff(at, changes(path)));
  assert.equal(changeStarts(diffRows(diff.split("\n"))).length, 4);
  // Each change alone, in the index and then in the file.
  const alone = ["one\n\n3\n4\n5\n6 \n7\n", "1\n\n3\nfour \n4\n5\n6 \n7\n", "1\n\n3\n4\n6 \n7\n", "1\n\n3\n4\n5\n6 \nseven"];
  const without = ["1\n\n3\nfour \n4\n6 \nseven", "one\n\n3\n4\n6 \nseven", "one\n\n3\nfour \n4\n5\n6 \nseven", "one\n\n3\nfour \n4\n6 \n7\n"];
  for (let i = 0; i < 4; i++) {
    await take(at, changes(path), i);
    assert.deepEqual([index(), read(path)], [alone[i], now], `stage change ${i}`);
    await take(at, staged(path), 0);
    assert.deepEqual([index(), read(path)], [old, now], `unstage change ${i}`);
    git("add", "-A");
    await take(at, staged(path), i);
    assert.deepEqual([index(), read(path)], [without[i], now], `unstage change ${i} of all`);
    git("reset", "-q");
    await take(at, changes(path), i, true);
    assert.deepEqual([index(), read(path), lstatSync(join(root, path)).mode & 0o100], [old, without[i], 0o100], `discard change ${i}`);
    write(path, now);
  }
  // A file that has no lines on one side.
  write(path, "");
  git("add", "-A");
  write(path, "x\ny");
  await take(at, changes(path), 0);
  assert.equal(index(), "x\ny");
  write(path, "");
  await take(at, changes(path), 0);
  assert.equal(index(), "");
  // What the user did not see stays, and so does text that a patch would break.
  git("checkout", "-q", "HEAD", "--", path);
  write(path, now);
  const seen = bodyOf(await fileDiff(at, changes(path)));
  write(path, `new\n${now}`);
  for (const text of [seen, ""]) for (const act of [toggleChange, discardChange]) await assert.rejects(act({ ...at, ...disk }, changes(path), text, 0), /changed since/);
  assert.deepEqual([read(path), index()], [`new\n${now}`, old]);
  writeFileSync(join(root, path), Buffer.from([0xe9, 10]));
  await assert.rejects(take(at, changes(path), 0), /not UTF-8/);
  write(path, `${"x".repeat(50_000)}\n`);
  await assert.rejects(take(at, changes(path), 0), /too large/);
  assert.equal(index(), old);
}
{
  // Lines that repeat, and a write of an agent between the read and the write: Git would take another place.
  const { root, git, write, read, status, at } = repo(), block = (n) => `{\n  v = ${n}\n}\n`, file = (...list) => list.map(block).join("");
  const real = { ...at, ...disk }, row = changes("r"), index = () => git("show", ":r");
  write("r", file(3, 3, 3, 3));
  git("add", "r");
  git("commit", "-qm", "r");
  write("r", file(9, 9, 9, 3));
  const seen = bodyOf(await fileDiff(at, row)), late = file(7, 9, 9, 9, 3);
  let reads = 0;
  await assert.rejects(discardChange({ ...real, read: async (path) => { if (++reads === 2) write("r", late); return disk.read(path); } }, row, seen, 1), /changed since/);
  assert.equal(read("r"), late);
  write("r", file(9, 9, 9, 3));
  await assert.rejects(discardChange({ ...real, write: async (...args) => { write("r", late); return disk.write(...args); } }, row, seen, 1), /stale/);
  assert.equal(read("r"), late);
  write("r", file(9, 9, 9, 3));
  const other = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: root, env, input: file(7, 3, 3, 3, 3), encoding: "utf8" }).trim();
  const { exec } = at;
  await assert.rejects(toggleChange({ ...at, exec: async (command, ...rest) => { if (command === "sh") git("update-index", "--cacheinfo", `100644,${other},r`); return exec(command, ...rest); } }, row, seen, 1), /changed since/);
  assert.equal(index(), file(7, 3, 3, 3, 3), "the index of the agent stays");
  git("reset", "-q", "--hard");

  // A file that went away or came back since: no patch for it.
  write("a", "changed\n");
  const old = bodyOf(await fileDiff(at, changes("a")));
  rmSync(join(root, "a"));
  for (const text of [old, bodyOf(await fileDiff(at, changes("a")))]) for (const act of [toggleChange, discardChange]) await assert.rejects(act(real, changes("a"), text, 0), /was deleted/);
  assert.deepEqual(status(), [" D a"]);
  git("reset", "-q", "--hard");
  write("n", "new\n");
  git("add", "n");
  await assert.rejects(toggleChange(at, staged("n"), bodyOf(await fileDiff(at, staged("n"))), 0), /changed since/);
  assert.deepEqual(status(), ["A  n"]);
  git("rm", "-qf", "n");

  // A file that Git stores in another form can lose more than the change. Staging it is safe.
  git("config", "filter.strip.clean", "grep -v OUTPUT || true");
  write(".git/info/attributes", "a filter=strip\ncrlf text=auto\n");
  write("a", "one\nOUTPUT of a long run\ntwo\nTHREE\n");
  await assert.rejects(take(at, changes("a"), 0, true), /stores it/);
  assert.equal(read("a"), "one\nOUTPUT of a long run\ntwo\nTHREE\n");
  await take(at, changes("a"), 0);
  assert.deepEqual([git("show", ":a"), read("a")], ["one\ntwo\nTHREE\n", "one\nOUTPUT of a long run\ntwo\nTHREE\n"]);
  // Also if only the old lines have another form.
  git("config", "filter.hide.clean", "sed s/hunter2/%PASS%/");
  git("config", "filter.hide.smudge", "sed s/%PASS%/hunter2/");
  write(".git/info/attributes", "secret filter=hide\n");
  write("secret", "pass=hunter2\n");
  git("add", "secret");
  write("secret", "pass=other\n");
  await assert.rejects(take(at, changes("secret"), 0, true), /stores it/);
  assert.equal(read("secret"), "pass=other\n");
  write(".git/info/attributes", "");
  // And if they are not UTF-8, which Herdr cannot give back.
  writeFileSync(join(root, "latin"), Buffer.from([0x63, 0xe9, 10]));
  git("add", "latin");
  write("latin", "cé\n");
  await assert.rejects(take(at, changes("latin"), 0, true), /not UTF-8/);
  assert.equal(read("latin"), "cé\n");
  // Line ends that Git keeps as they are stay so.
  write("dos", "1\r\n2\r\n3\n");
  git("add", "dos");
  write("dos", "one\r\n2\r\nthree\r\n");
  await take(at, changes("dos"), 0, true);
  assert.equal(read("dos"), "1\r\n2\r\nthree\r\n");
  // A link and a type change have one change each.
  symlinkSync("x", join(root, "link"));
  git("add", "link");
  rmSync(join(root, "link"));
  symlinkSync("y", join(root, "link"));
  await assert.rejects(take(at, changes("link"), 0, true), /only one change/);
  rmSync(join(root, "link"));
  write("link", "x");
  await assert.rejects(take(at, changes("link"), 0), /only one change/);
}
{
  // Any change of any file, against a model that knows nothing of diffs but their rows.
  const { git, write, read, at } = repo(), row = changes("a");
  let seed = 7;
  const random = (n) => (seed = seed * 48271 % 2147483647) % n;
  const text = () => Array.from({ length: random(9) }, () => `${["", "x", "x", "y"][random(4)]}\n`).join("") + ["", "", "x"][random(3)];
  for (let i = 0; i < 25; i++) {
    const [before, after] = [text(), text()];
    write("a", before);
    git("add", "a");
    write("a", after);
    const rows = diffRows(bodyOf(await fileDiff(at, row)).split("\n")), starts = changeStarts(rows);
    if (!starts.length) continue;
    const number = random(starts.length);
    await take(at, row, number);
    const one = git("show", ":a");
    assert.equal(read("a"), after);
    // Without the change, the index is back. With the others too, it has the whole file.
    await take(at, row, 0, true).catch((e) => assert.ok(starts.length === 1 && /changed since/.test(e.message), e.message));
    if (starts.length === 2) assert.equal(read("a"), one, "the file without the other change has only this one");
    write("a", after);
    for (let left = starts.length - 1; left > 0; left--) await take(at, row, random(left));
    assert.equal(git("show", ":a"), after);
  }
}
{
  // All files of a group. A conflict stays as it is.
  for (const empty of [false, true]) {
    const { git, write, read, status, at } = repo({ empty });
    if (!empty) git("rm", "-q", "--cached", "dir/b");
    write("a", "changed");
    write("n", "new");
    const before = status().filter((line) => !line.includes("dir"));
    await stageAll(at);
    assert.ok(status().every((line) => line[1] === " "));
    await unstageAll(at);
    assert.deepEqual([status(), read("a")], [before, "changed"]);
  }
  const { git, write, status, at } = repo();
  git("switch", "-qc", "side");
  write("a", "side\n");
  git("commit", "-qam", "side");
  git("switch", "-q", "main");
  write("a", "main\n");
  git("commit", "-qam", "main");
  assert.throws(() => git("merge", "side"));
  for (const all of [stageAll, unstageAll]) await assert.rejects(all(at), /conflict/);
  // A repository in a folder would become only a link.
  const outer = repo();
  mkdirSync(join(outer.root, "own"));
  execFileSync("git", ["init", "-q"], { cwd: join(outer.root, "own"), env });
  await assert.rejects(stageAll(outer.at), /^Error: own\/ is a Git repository/);
  assert.deepEqual([status(), existsSync(join(at.root, ".git/MERGE_HEAD"))], [["UU a"], true]);
}

// A conflict is staged only as resolved, and it blocks a commit and a discard.
{
  const { git, write, status, at } = repo();
  git("switch", "-qc", "side");
  write("a", "side\n");
  git("commit", "-qam", "side");
  git("switch", "-q", "main");
  write("a", "main\n");
  git("commit", "-qam", "main");
  assert.throws(() => git("merge", "side"));
  assert.deepEqual(status(), ["UU a"]);
  await assert.rejects(planDiscard(at, changes("a", "!")), /conflict/);
  await assert.rejects(commit(at, "no", "changes"), /conflict/);
  assert.deepEqual(status(), ["UU a"], "the commit did not mark it as resolved");
  const rows = diffRows((await fileDiff(at, changes("a", "!"))).split("\n"));
  assert.ok(rows.some((row) => row.kind === "+" && row.text.startsWith("<<<<<<<")));
  const [{ id }] = (await history(at, 1)).commits;
  await assert.rejects(undo(at, id), /MERGE_HEAD/);
  write("a", "both\n");
  await stage(at, changes("a", "!"));
  assert.deepEqual(status(), ["M  a"]);
  await commit(at, "merge", "staged");
  const [merge] = (await history(at, 1)).commits;
  assert.equal(merge.parents.length, 2);
  assert.match(await commitDiff(at, merge.id), /^-main\n\+both$/m, "a merge shows what it brought to its branch");
}

// A submodule and a repository in a folder have changes of their own.
{
  const inner = repo(), { root, git, write, status, at, trashed } = repo();
  git("submodule", "add", "-q", inner.root, "sub");
  git("commit", "-qm", "sub");
  write("sub/a", "dirty");
  await assert.rejects(stage(at, changes("sub")), /submodule/);
  await assert.rejects(planDiscard(at, changes("sub")), /submodule/);
  execFileSync("git", ["commit", "-qam", "inner"], { cwd: join(root, "sub"), env });
  await stage(at, changes("sub"));
  assert.deepEqual(status(), ["M  sub"]);
  git("config", "submodule.sub.ignore", "all");
  assert.match(await stagedNow(at), /\0sub\0$/, "Amend names a staged submodule that the user hides");
  git("config", "--unset", "submodule.sub.ignore");
  await unstage(at, staged("sub"));
  assert.deepEqual(status(), [" M sub"]);
  mkdirSync(join(root, "own"));
  execFileSync("git", ["init", "-q"], { cwd: join(root, "own"), env });
  write("own/file", "x");
  assert.ok(status().includes("?? own/"));
  await assert.rejects(stage(at, changes("own/", "U")), /its own/);
  await assert.rejects(planDiscard(at, changes("own/", "U")), /its own/);
  assert.deepEqual(trashed, []);
}

// A commit has only the staged files, or all of them. Its message can have more lines.
{
  const { git, write, status, at } = repo({ empty: true });
  assert.deepEqual([await history(at, 5), await messages(at)], [{ commits: [], more: false }, []]);
  write("x", "x");
  write("y", "y");
  await stage(at, changes("x", "U"));
  await commit(at, "feat: x\n\nWhy.\n# 12 is no comment", "staged");
  assert.deepEqual([git("log", "-1", "--format=%B").trim(), status()], ["feat: x\n\nWhy.\n# 12 is no comment", ["?? y"]]);
  const { commits: [first] } = await history(at, 5);
  await assert.rejects(undo(at, first.id), /first commit/);
  assert.equal(git("rev-parse", "HEAD").trim(), first.id);
  await stage(at, changes("y", "U"));
  await amend(at, first.id, "", await stagedNow(at));
  assert.deepEqual([git("log", "--format=%s").trim(), git("ls-files").trim()], ["feat: x", "x\ny"], "but it can be amended");
  assert.match(await commitDiff(at, git("rev-parse", "HEAD").trim()), /^\+x$/m, "the first commit has a diff too");
}

// The history says what no remote has, and only that can be undone or amended.
{
  const { root, git, write, read, status, at } = repo();
  execFileSync("git", ["init", "-q", "--bare", `${root} remote`], { env });
  git("remote", "add", "origin", `${root} remote`);
  assert.deepEqual((await history(at, 5)).commits.map((c) => c.pushed), [false], "a remote without a fetch");
  git("push", "-qu", "origin", "main");
  write("a", "two");
  await commit(at, "second\n\nbody", "changes");
  write("a", "three");
  // Files that somebody staged after the panel looked mean a choice.
  git("add", "a");
  await assert.rejects(commit(at, "third", "changes"), /staged by now/);
  git("reset", "-q");
  await commit(at, "third\nwith a body", "changes");
  assert.equal(git("log", "-1", "--format=%s|%b").trim(), "third|with a body", "the first line is the subject");
  await amend(at, (await history(at, 1)).commits[0].id, "third", "");
  const { commits, more } = await history(at, 2);
  assert.deepEqual([commits.map((c) => [c.subject, c.pushed, c.author]), more], [[["third", false, "Ann"], ["second", false, "Ann"]], true]);
  assert.ok(Math.abs(commits[0].at - Date.now()) < 60000);
  assert.deepEqual((await history(at, 9)).commits.map((c) => c.pushed), [false, false, true]);
  assert.deepEqual(await messages(at), ["third", "second\n\nbody", "first"]);
  await assert.rejects(undo(at, commits[1].id), /changed/, "only the last one");
  assert.equal(await undo(at, commits[0].id), "third");
  assert.deepEqual([read("a"), status(), git("log", "--format=%s").trim()], ["three", ["M  a"], "second\nfirst"]);
  // Amend takes only what the question named.
  const [last] = (await history(at, 1)).commits, seen = await stagedNow(at);
  write("late", "late");
  git("add", "late");
  await assert.rejects(amend(at, last.id, "better", seen), /not the same/);
  git("rm", "-q", "--cached", "late");
  await amend(at, last.id, "better\n\nbody", seen);
  assert.deepEqual([git("log", "--format=%s").trim(), git("show", "HEAD:a"), status()], ["better\nfirst", "three", ["?? late"]]);
  git("push", "-q", "origin", "main");
  const [pushed] = (await history(at, 1)).commits;
  await assert.rejects(undo(at, pushed.id), /already/);
  await assert.rejects(amend(at, pushed.id, "x", ""), /already/);
  // The same without an upstream, because another branch of the remote has the commit.
  git("branch", "--unset-upstream");
  await assert.rejects(undo(at, pushed.id), /already/);
  assert.equal(git("rev-parse", "HEAD").trim(), pushed.id);
}

// "Commit all" takes no repository in a folder, because Git would store only a link to it.
{
  const { root, git, write, status, at } = repo(), before = git("rev-parse", "HEAD");
  git("worktree", "add", "-q", "tree");
  write("a", "changed");
  await assert.rejects(commit(at, "all", "changes"), /^Error: tree\/ is a Git repository of its own/);
  assert.deepEqual([git("rev-parse", "HEAD"), status()], [before, [" M a", "?? tree/"]]);
  git("worktree", "remove", "--force", join(root, "tree"));
  await commit(at, "all", "changes");
  assert.deepEqual(status(), []);
}
// A failed commit shows the end of what its hooks printed, and a hook has ten minutes.
{
  const { root, git, write, at } = repo(), { exec } = at, times = [];
  at.exec = (command, args, options) => { if (args.includes("commit")) times.push(options.timeout); return exec(command, args, options); };
  const hook = (...lines) => { write(".git/hooks/pre-commit", `#!/bin/sh\n${lines.join("\n")}\n`); chmodSync(join(root, ".git/hooks/pre-commit"), 0o755); };
  const fails = async (run) => { let message; await assert.rejects(run, (e) => { message = e.message; return e instanceof CommitError; }); return message.split("\n"); };
  hook("echo 'trim trailing whitespace.....Passed'", "printf '10%%\\r100%%\\n\\n'", "printf '\\033[31mx.js: \\033]8;;http://x\\033\\\\no semicolon\\033]8;;\\033\\\\\\033[0m\\n'", "exit 1");
  write("a", "changed");
  const [last] = (await history(at, 1)).commits, said = ["trim trailing whitespace.....Passed", "100%", "x.js: no semicolon"];
  assert.deepEqual(await fails(commit(at, "all", "changes")), said);
  assert.deepEqual(await fails(amend(at, last.id, "", await stagedNow(at))), said);
  assert.deepEqual(times, [600000, 600000]);
  hook("i=0; while [ $i -lt 99 ]; do i=$((i + 1)); echo line $i; done; exit 1");
  const long = await fails(commit(at, "all", "staged"));
  assert.deepEqual([long.length, long[0], long[1], long.at(-1)], [41, "…", "line 60", "line 99"]);
  // Git says on stdout that there is nothing to commit, after a hook that passed.
  hook("echo Passed");
  git("reset", "-q", "--hard");
  assert.match((await fails(commit(at, "none", "changes"))).at(-1), /^nothing to commit/);
}
// "Commit all" that fails leaves nothing staged, so that the next one takes the repaired files.
for (const empty of [false, true]) {
  const { root, git, write, status, at } = repo({ empty }), { exec } = at;
  const hook = (text) => { write(".git/hooks/pre-commit", `#!/bin/sh\n${text}\n`); chmodSync(join(root, ".git/hooks/pre-commit"), 0o755); };
  write("a", "bad\n");
  write("new", "new\n");
  // As a pattern, this name means another file.
  write(".gitignore", "*marked\n");
  write(":(top)marked", "marked\n");
  git("--literal-pathspecs", "add", "-f", "-N", ":(top)marked");
  const before = status();
  hook("grep -q bad a || exit 0; echo good > a; echo repaired a; exit 1");
  await assert.rejects(commit(at, "all", "changes"), { message: "repaired a" });
  assert.deepEqual([status(), await stagedNow(at)], [before, ""]);
  await commit(at, "all", "changes");
  assert.deepEqual([git("show", "HEAD:a"), git("show", "HEAD::(top)marked"), git("log", "-1", "--format=%s").trim(), status()], ["good\n", "marked\n", "all", []]);
  // After the time limit, a hook can still hold the index.
  write("a", "again\n");
  at.exec = async (command, args, options) => {
    if (!args.includes("commit")) return exec(command, args, options);
    write(".git/index.lock", "");
    throw Error("git timed out after 600s");
  };
  await assert.rejects(commit(at, "late", "changes"), { message: "git timed out after 600s\nThe files are still staged. Unstage them before you commit again." });
  rmSync(join(root, ".git/index.lock"));
  assert.deepEqual(status(), ["M  a"]);
}

// An edit after the question that Git would not store is not lost with a discard, and neither is another link.
{
  const { root, git, write, read, at } = repo();
  git("config", "core.autocrlf", "input");
  write("a", "one\nTWO\nthree\n");
  const { stamp } = await planDiscard(at, changes("a"));
  write("a", "one\r\nTWO\r\nthree\r\n");
  await assert.rejects(discard(at, changes("a"), stamp), /changed since/);
  assert.equal(read("a"), "one\r\nTWO\r\nthree\r\n");
  const link = (to) => { rmSync(join(root, "link"), { force: true }); symlinkSync(to, join(root, "link")); };
  link("missing");
  const plan = await planDiscard(at, changes("link", "U"));
  link("missing too");
  await assert.rejects(discard(at, changes("link", "U"), plan.stamp), /changed since/);
}
// Undo takes back only the commit of the question, also if an agent commits right before the write.
{
  const { root, git, write, read, status, at } = repo();
  write("a", "mine");
  await commit(at, "mine", "changes");
  const [mine] = (await history(at, 1)).commits;
  at.before = (args) => {
    if (!args.includes("reset") && !args.includes("update-ref")) return;
    at.before = null;
    git("commit", "-q", "--allow-empty", "-m", "of the agent");
  };
  await assert.rejects(undo(at, mine.id), /^Error: The last commit changed/);
  assert.equal(git("log", "--format=%s").trim(), "of the agent\nmine\nfirst");
  // A merge goes back to the first parent, and a detached HEAD moves alone.
  git("reset", "-q", "--hard", mine.id);
  git("switch", "-qc", "side", "HEAD~1");
  write("side", "side");
  await commit(at, "side", "changes");
  git("switch", "-q", "main");
  git("merge", "-q", "--no-edit", "side");
  git("switch", "-q", "--detach");
  const merge = git("rev-parse", "main").trim();
  await undo(at, merge);
  assert.deepEqual([git("rev-parse", "HEAD", "main").trim().split("\n"), read("side"), status()], [[mine.id, merge], "side", ["A  side"]]);
  // As with git reset, not over a conflict, such as one from a stash.
  git("reset", "-q", "--hard");
  write("a", "stashed");
  git("stash", "-q");
  write("a", "other");
  await commit(at, "other", "changes");
  assert.throws(() => git("stash", "pop"));
  await assert.rejects(undo(at, git("rev-parse", "HEAD").trim()), /conflict/);
  assert.equal(existsSync(join(root, ".git/MERGE_HEAD")), false);
}

// The diff of a commit names each file, and a removed line can look like a header.
{
  const { git, write, at } = repo();
  write("sql", "-- drop\nkeep\n");
  write("old name", "1\n2\n3\n4\n");
  write("gone", "x\n");
  write("bin", "\0");
  write("new\nline é%41", "n\n");
  await commit(at, "files", "changes");
  git("config", "diff.noprefix", "true");
  git("config", "diff.mnemonicPrefix", "true");
  git("mv", "old name", "dir/new name");
  git("rm", "-q", "gone");
  write("sql", "++ add\nkeep");
  write("bin", "\0\0");
  write("new\nline é%41", "m\n");
  write("empty", "");
  git("add", "-A");
  await commit(at, "more", "staged");
  const [{ id }] = (await history(at, 1)).commits, rows = diffRows((await commitDiff(at, id)).replace(/\n$/, "").split("\n"));
  assert.deepEqual(rows.filter((row) => row.kind === "file").map((row) => [row.path, row.text.replace(row.path, "").replace(/^.* · /, ""), row.gone]).sort(), [
    ["bin", "binary", false], ["dir/new name", "was old name", false], ["empty", "new", false], ["gone", "deleted", true], ["new\nline é%41", "new line é%41", false], ["sql", "", false],
  ]);
  const sql = rows.slice(rows.findIndex((row) => row.path === "sql"));
  assert.deepEqual(sql.slice(2, 4).map((row) => [row.kind, row.text, row.number]), [["-", "-- drop", 1], ["-", "keep", 2]]);
  assert.ok(sql.some((row) => row.kind === "+" && row.text === "++ add"));
}
// Two sides have the same changes as one, also around the note on the last line.
{
  const rows = diffRows(["@@ -1,6 +1,6 @@", " a", "-b", "-c", "+B", " d", "+e", " f", "-g", "\\ No newline at end of file", "+g"]);
  const sides = sideRows(rows);
  assert.deepEqual([changeStarts(rows), changeStarts(sides)], [[2, 6, 8], [2, 5, 7]]);
  assert.deepEqual([changeEnd(rows, 8), changeEnd(sides, 7)], [11, 9]);
  assert.deepEqual(sides.slice(1, 6).map(({ left, right }) => [left?.text, left?.number, right?.text, right?.number]),
    [["a", 1, "a", 1], ["b", 2, "B", 2], ["c", 3, undefined, undefined], ["d", 4, "d", 3], [undefined, undefined, "e", 4]]);
}

// The panel in a real repository, by keyboard and with the buttons of a row.
const wait = async (done, what) => {
  for (let i = 0; i < 1000 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(done(), what);
};
{
  const { root, git, write, status, at, trashed } = repo();
  write("a", "changed\ntwo\nthree\n");
  write("n", "new\n");
  globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
  Object.assign(app, { layout: null, screen: null, active: true, exec: at.exec, read: () => "new\n", runs: [], shared: {}, dialogs: [], keyboard: null });
  app.panes[0].cwd = root;
  focus(app.panes[0]);
  const view = new Changes();
  view.init({}, cx);
  const settle = () => wait(() => !view.busy && !view.loading, "the panel ends its work");
  await settle();
  const list = () => find(view.render(cx), "changes-files"), button = () => find(view.render(cx), "commit"), body = () => find(view.render(cx), "changes-body");
  const press = async (keystroke, more = {}) => { body().$on_key_down({ key: keystroke, keystroke, ...more }, cx); await settle(); };
  const answer = async () => { view.command(app.dialogs.at(-1).props.command.name.replace("workbench-changes.", ""), cx); await settle(); };
  assert.deepEqual([list().$keys, texts(button())], [["changes:a", "changes:n"], ["Commit all"]], "one group without a title");
  // Without the keyboard, a key does nothing.
  await press("space");
  assert.deepEqual(status(), [" M a", "?? n"]);
  view.command("focus", cx);
  assert.equal(app.keyboard, "list");
  await press("space");
  assert.deepEqual([status(), list().$keys, texts(button())], [["?? n", "M  a"], ["#staged", "staged:a", "#changes", "changes:n"], ["Commit staged"]]);
  assert.equal(view.open, "staged:a", "the preview follows the file");
  await press("home");
  await press("space", { is_held: true });
  assert.deepEqual(status(), ["?? n", "M  a"], "a held key does nothing");
  await press("space");
  assert.deepEqual(status(), [" M a", "?? n"]);
  // The buttons show for the row under the pointer, also in a list that scrolled.
  const move = (y) => find(view.render(cx), "changes-rows").$on_window_mouse_move({ local_position: { x: 9, y }, bounds: { width: 300, height: 120 } }, cx);
  const icon = (id) => find(view.render(cx), id);
  move(10);
  assert.equal(view.hovered, "changes:a");
  app.scrolled = 28;
  move(10);
  assert.equal(view.hovered, "changes:n");
  app.scrolled = 0;
  move(121);
  assert.deepEqual([view.hovered, icon("change-stage")], [null, undefined]);
  move(10);
  icon("change-stage").$on_click({}, cx);
  assert.equal(view.hovered, null, "a second click cannot take the next file");
  await settle();
  assert.deepEqual(status(), ["?? n", "M  a"]);
  // The title of a group has a button for all of it, and so has the keyboard.
  move(10);
  assert.deepEqual([view.hovered, icon("change-stage"), icon("change-all").$tooltip], ["#staged", undefined, "Unstage all"]);
  icon("change-all").$on_click({}, cx);
  await settle();
  assert.deepEqual(status(), [" M a", "?? n"]);
  await press("shift-space");
  assert.deepEqual(status(), ["A  n", "M  a"]);
  git("reset", "-q", "--", "n");
  view.refresh(cx, true);
  await settle();
  // The keyboard goes from the files to the history.
  move(6 + 3 * 28 + 1);
  assert.equal(view.hovered, "changes:n");
  icon("change-discard").$on_click({}, cx);
  await wait(() => app.dialogs.length, "a question");
  const [{ mod, props: asked }] = app.dialogs;
  assert.deepEqual([mod, asked.title, asked.lines, asked.verb, asked.destructive], ["workbench-confirm", "Move n to the Trash?", ["n"], "Move to Trash", true]);
  assert.deepEqual([trashed, status()], [[], ["?? n", "M  a"]], "nothing before the answer");
  await answer();
  assert.deepEqual([trashed, status()], [["n"], ["M  a"]]);
  view.command(asked.command.name.replace("workbench-changes.", ""), cx);
  await settle();
  assert.equal(trashed.length, 1, "a question has one answer");
  // An old answer does nothing.
  await press("home");
  await press("backspace");
  await wait(() => app.dialogs.length === 2, "a question");
  assert.deepEqual([app.dialogs[1].props.title, app.dialogs[1].props.verb], ["Discard the changes in a?", "Discard"]);
  view.pending.until = Date.now() - 1;
  await answer();
  assert.deepEqual([status(), view.note], [["M  a"], "The question expired. Nothing changed."]);

  // Enter opens the diff in the space's tab, and the next one comes in the same tab.
  await press("enter");
  assert.deepEqual(app.runs, [["tab.new", { mod: "workbench-changes", props: { part: "diff", space: "s1" }, name: "a (staged)", space: "s1" }]]);
  const shown = () => app.shared["workbench-changes.diff"].s1.target;
  assert.deepEqual(shown(), { root, on: null, cwd: root, file: { group: "staged", path: "a", status: "M", fresh: false } });
  app.spaces[0].tabs.push({ id: "t3", name: "a (staged)" });
  app.panes.push({ pane: "d1", mod: "workbench-changes", tab: "t3" });
  await press("down");
  await press("right");
  await wait(() => view.history.commits, "the history");
  await press("down");
  app.runs = [];
  await press("enter");
  assert.deepEqual(app.runs, [["tab.rename", { id: "t3", name: `Commit ${git("rev-parse", "--short=7", "HEAD").trim()}` }], ["tab.select", { id: "t3" }], ["pane.focus", { pane: "d1" }]]);
  assert.equal(shown().commit.subject, "first");
  app.spaces[0].tabs.pop();
  app.panes.pop();

  // The first commit cannot be undone, but it can be amended with what is staged.
  const history = (id) => find(view.render(cx), id);
  assert.deepEqual([history("history-undo").$disabled, /first commit/.test(history("history-undo").$tooltip), history("history-amend").$disabled], [true, true, false]);
  assert.ok(texts(history("history-list")).includes("↑"));
  history("history-amend").$on_click({}, cx);
  await wait(() => app.dialogs.length === 3, "a question");
  await answer();
  assert.deepEqual([status(), git("log", "--format=%s").trim(), view.note], [[], "first", null]);
  // The question counts what Git has now, not what the panel saw.
  write("late", "late");
  git("add", "late");
  view.askAmend(view.history.commits[0], cx);
  await wait(() => app.dialogs.length === 4, "a question");
  assert.match(app.dialogs[3].props.detail, /^1 staged file goes into it/);
  view.pending = null;
  git("rm", "-qf", "late");
  view.refresh(cx, true);
  await settle();
  assert.equal(history("history-amend").$disabled, true, "nothing to add");

  // Up in the empty field brings the earlier messages, and Down goes back.
  const message = () => find(view.render(cx), "commit-message");
  write("a", "x\n");
  git("commit", "-qam", "second\n\nbody");
  assert.deepEqual(app.bound.map(({ keystroke, context }) => [keystroke, context]), [["up", "WorkbenchCommit > Input"], ["down", "WorkbenchCommit > Input"]]);
  const arrow = (name) => { app.propagated = false; message()[`$workbench-${name}`]?.({}, cx); view.recall(name === "up" ? 1 : -1, cx); };
  arrow("up");
  await wait(() => view.input.value(), "a message");
  assert.deepEqual([view.input.value(), message().$key_context], ["second\n\nbody", "WorkbenchCommit"]);
  arrow("up");
  assert.equal(view.input.value(), "first");
  arrow("up");
  assert.equal(view.input.value(), "first", "the oldest stays");
  arrow("down");
  arrow("down");
  assert.equal(view.input.value(), "");
  const type = (text) => { view.input.set_value(text); view.input.change(null, cx); };
  type("mine");
  assert.deepEqual([view.recall(1, cx), message().$key_context], [false, undefined], "a text of the user stays");

  // Cmd+Enter commits all lines. A working agent in the checkout, also one without a pane, asks first.
  write("a", "y\n");
  type("fix: y\n\nline two");
  view.input.submit({ secondary: false }, cx);
  await settle();
  assert.equal(git("log", "-1", "--format=%s").trim(), "second");
  app.terminals = [{ address: "t9", state: "live", status: "working", cwd: `${root}/dir`, title: "helper" }, { address: "t8", state: "live", status: "working", cwd: `${root}-other`, title: "elsewhere" }, { address: "vps/t7", machine: "vps", state: "live", status: "working", cwd: root, title: "remote" }];
  const asks = app.dialogs.length;
  view.typing = true;
  view.input.submit({ secondary: true }, cx);
  await settle();
  assert.equal(app.dialogs.length, asks + 1);
  const { props: warned } = app.dialogs.at(-1);
  assert.deepEqual([warned.title, warned.lines, warned.verb], ["Commit while 1 agent works here?", ["1 agent works in this checkout:", "helper"], "Commit anyway"]);
  assert.equal(git("log", "-1", "--format=%s").trim(), "second", "nothing before the answer");
  view.command("focus", cx);
  assert.equal(app.keyboard, "field", "the keyboard goes back to the message");
  await answer();
  assert.deepEqual([git("log", "-1", "--format=%B").trim(), view.input.value(), status()], ["fix: y\n\nline two", "", []]);
  app.terminals = [];
  // Undo brings the message back.
  history("history-undo").$on_click({}, cx);
  await answer();
  assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.input.value(), status()], ["second", "fix: y\n\nline two", ["M  a"]]);
  // A failed action says why.
  chmodSync(join(root, ".git"), 0o555);
  await press("home");
  view.command("focus", cx);
  app.keyboard = "list";
  await press("home");
  await press("space");
  chmodSync(join(root, ".git"), 0o755);
  assert.match(view.note, /^Unstage failed: /);
}

// The tab of a diff follows the shared value, and jumps between the changes.
{
  const { root, git, write, at } = repo();
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
  write("long", `${lines.join("\n")}\n`);
  await commit(at, "long", "changes");
  write("long", `${lines.map((text, i) => i === 4 || i === 40 ? "changed" : text).filter((_, i) => i !== 20).join("\n")}\n`);
  Object.assign(app, { exec: at.exec, read: disk.read, write: disk.write, height: 90, props: { part: "diff", space: "s1" }, runs: [] });
  const target = { root, on: null, file: { group: "changes", path: "long", status: "M", fresh: false } };
  app.shared["workbench-changes.diff"] = { s1: { target, name: "long (diff)", at: 0 } };
  const view = new Changes();
  view.init({}, cx);
  const tab = view.diff, render = () => view.render(cx);
  render();
  await wait(() => !tab.loading, "the diff");
  const count = () => texts(find(render(), "diff-count"))[0];
  const key = (shift) => find(render(), "changes-diff-tab").$on_key_down({ key: "f5", keystroke: shift ? "alt-shift-f5" : "alt-f5", modifiers: { alt: true, shift } }, cx);
  assert.deepEqual([count(), tab.scroll.at], ["1 of 3", tab.starts[0]]);
  key(false);
  assert.deepEqual([count(), tab.scroll.at, tab.place().line], ["2 of 3", tab.starts[1], 21], "a removed line opens at the next one");
  find(render(), "diff-next").$on_click({}, cx);
  assert.deepEqual([count(), tab.place().line], ["3 of 3", 40]);
  key(false);
  assert.equal(count(), "1 of 3");
  key(true);
  assert.equal(count(), "3 of 3");
  // Two sides when they fit. The same change stays.
  find(render(), "changes-diff-tab").$on_size_change({ width: 1200, height: 600 }, cx);
  assert.deepEqual([tab.two, count(), tab.place().line, tab.scroll.at], [true, "3 of 3", 40, tab.starts[2]]);
  find(render(), "diff-sides").$on_click({}, cx);
  assert.equal(tab.two, false);
  // One change stages, and the next one takes its place. Discard asks first.
  const space = async (keystroke, more = {}) => { find(render(), "changes-diff-tab").$on_key_down({ key: keystroke, keystroke, ...more }, cx); await wait(() => !tab.busy && !tab.loading, "the change"); };
  const files = () => [git("diff", "--cached", "--numstat").split("\t").slice(0, 2).join(), git("diff", "--numstat").split("\t").slice(0, 2).join()];
  app.keyboard = null;
  await space("space");
  assert.deepEqual(files(), ["", "2,3"], "a button that has the keyboard presses itself");
  app.keyboard = "list";
  await space("space", { is_held: true });
  assert.deepEqual(files(), ["", "2,3"]);
  // A change that is not on the screen only shows.
  tab.scroll.at = null;
  await space("space");
  assert.deepEqual([files(), tab.scroll.at], [["", "2,3"], tab.starts[2]]);
  app.height = 9000;
  await space("space");
  assert.deepEqual([files(), count()], [["1,1", "1,2"], "2 of 2"]);
  assert.deepEqual(app.runs, [["workbench-changes.refresh", undefined]], "the panel shows it at once");
  app.dialogs = [];
  app.terminals = [{ address: "t9", state: "live", status: "working", cwd: root, title: "helper" }];
  await space("backspace");
  assert.deepEqual([app.dialogs[0].props.title, app.dialogs[0].props.lines, files()[1]], ["Discard this change?", ["long, line 21", "- line 21", "1 agent works in this checkout:", "helper"], "1,2"]);
  app.terminals = [];
  const yes = app.dialogs[0].props.command.name.replace("workbench-changes.", "");
  tab.pending.until = 0;
  tab.command(yes, cx);
  assert.deepEqual([find(render(), "diff-error").$role, files()[1]], ["alert", "1,2"], "an old answer does nothing");
  find(render(), "diff-discard").$on_click({}, cx);
  tab.command(app.dialogs[1].props.command.name.replace("workbench-changes.", ""), cx);
  await wait(() => !tab.busy && !tab.loading, "the discard");
  assert.deepEqual([files(), count(), tab.error], [["1,1", "1,1"], "1 of 1", ""]);
  // The tab stays at its change when others come before it, and shows the one that takes its place.
  const all = readFileSync(join(root, "long"), "utf8");
  const reload = async () => { tab.load(cx); await wait(() => !tab.loading, "the diff"); };
  write("long", `first\n${all}`);
  tab.scroll.at = null;
  await reload();
  assert.deepEqual([count(), tab.changes[tab.at].lines, tab.scroll.at], ["2 of 2", ["- line 5", "+ changed"], null]);
  write("long", `first\n${all.replace("changed\nline 6", "line 5\nline 6")}`);
  await reload();
  assert.deepEqual([count(), tab.scroll.at], ["1 of 1", tab.starts[0]]);
  // Equal changes: lines above can bring another one to the same line.
  const block = (value) => `r: ${value}\n${"-\n".repeat(8)}`, long = (...values) => values.map(block).join("");
  write("long", long(3, 3, 3, 3));
  const index = git("ls-files", "-s", "long");
  git("add", "long");
  write("long", long(9, 9, 9, 9));
  await reload();
  tab.at = 2;
  write("long", `${"new\n".repeat(9)}${long(9, 9, 9, 9)}`);
  await reload();
  assert.deepEqual([count(), tab.changes[tab.at].old, tab.changes[tab.at].next], ["3 of 4", 19, 28]);
  git("update-index", "--cacheinfo", `100644,${index.split(" ")[1]},long`);
  write("long", all);
  await reload();
  // A diff that is out of date changes nothing.
  app.runs = [];
  write("long", "other\n");
  await space("space");
  assert.match(tab.error, /changed since/);
  assert.equal(files()[0], "1,1");
  app.runs = [];
  // A commit comes in the same tab.
  const id = git("rev-parse", "HEAD").trim();
  app.shared["workbench-changes.diff"] = { s1: { target: { root, on: null, commit: { id, subject: "long", author: "Ann" } }, name: "", at: 0 } };
  render();
  await wait(() => !tab.loading, "the commit");
  assert.deepEqual([count(), tab.place()], ["1 of 1", { path: "long", gone: false, line: 1 }]);
  // The header of the pane says Diff, but a name of the user stays.
  tab.namePane();
  assert.deepEqual(app.runs, [], "the pane is not there yet");
  app.panes.push({ pane: "d1", mod: "workbench-changes", tab: "t2", name: null });
  tab.namePane();
  tab.namePane();
  assert.deepEqual(app.runs, [["pane.rename", { pane: "d1", name: "Diff" }]]);
  app.panes.pop();
  view.close();
  assert.equal(tab.context, null);
  app.props = null;
}
// Cmd+Enter puts a line break in place of the selected text. The text from before it goes out.
{
  const { MessageField } = await import("../../herdr-app/shared/message.js");
  const sent = [], field = new MessageField({ placeholder: "", rows: [1, 2], changed() {}, send: (text) => sent.push(text), focus() {} });
  for (const [text, from, to] of [["fix: typo in parser", 13, 19], ["fix: all", 0, 8], ["one\ntwo", 3, 4], ["end", 3, 3]]) {
    field.set(text);
    field.input.set_value(`${text.slice(0, from)}\n${text.slice(to)}`);
    field.input.at = from + 1;
    field.input.change(null, cx);
    field.input.submit({ secondary: true }, cx);
  }
  assert.deepEqual(sent, ["fix: typo in parser", "fix: all", "one\ntwo", "end"]);
}

// A staged file shows, also after a thousand others.
{
  const { root, git, write, at } = repo();
  for (let i = 0; i < 1001; i++) writeFileSync(join(root, `n${String(i).padStart(4, "0")}`), "");
  write("zz", "z");
  git("add", "zz");
  Object.assign(app, { exec: at.exec, props: null });
  app.panes[0].cwd = root;
  focus(app.panes[0]);
  const view = new Changes();
  view.init({}, cx);
  await wait(() => view.files.length && !view.loading, "the list");
  assert.deepEqual([view.limited, view.group(), view.files[0].path], [true, "staged", "zz"]);
}

/** A panel in this repository, with the keyboard in its list. */
async function openPanel(at) {
  globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
  Object.assign(app, { layout: null, screen: null, active: true, exec: at.exec, read: () => "", props: null, runs: [], dialogs: [], terminals: [], keyboard: "list" });
  app.panes[0].cwd = at.root;
  focus(app.panes[0]);
  const view = new Changes();
  view.init({}, cx);
  const settle = () => wait(() => !view.busy && !view.loading, "the panel ends its work");
  await settle();
  const key = (keystroke) => find(view.render(cx), "changes-body").$on_key_down({ key: keystroke, keystroke }, cx);
  return { view, settle, key, cursor: () => view.stops()[view.cursorIndex()] };
}
// Space goes on in the same group, so that a second one does not take the file back.
{
  const { write, status, at } = repo();
  for (const name of ["m", "n", "o"]) write(name, name);
  const { settle, key, cursor } = await openPanel(at);
  key("down");
  key("space");
  await settle();
  assert.deepEqual([cursor(), status()], ["changes:o", ["?? m", "?? o", "A  n"]], "the next file");
  key("space");
  await settle();
  assert.deepEqual([cursor(), status()], ["changes:m", ["?? m", "A  n", "A  o"]], "the one before the last");
  key("space");
  await settle();
  assert.deepEqual(status(), ["A  m", "A  n", "A  o"]);
}
// Quick presses wait for each other, in order. Other actions do not wait.
{
  const { root, git, write, status, at } = repo(), other = repo();
  for (const name of ["m", "n", "o", "p"]) write(name, name);
  const { view, settle, key, cursor } = await openPanel(at);
  key("down");
  for (let i = 0; i < 3; i++) key("space");
  assert.equal(cursor(), "changes:m", "past the ones that wait");
  view.message = "no";
  view.commit(cx);
  key("backspace");
  key("shift-space");
  await settle();
  assert.deepEqual([status(), git("log", "--format=%s").trim(), app.dialogs], [["?? m", "A  n", "A  o", "A  p"], "first", []]);
  // They wait for a commit too. One that fails does not stop the others, and its error stays.
  write(".git/hooks/pre-commit", "#!/bin/sh\necho Passed\necho bad >&2\nexit 1\n");
  chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  view.commit(cx);
  assert.equal(view.busy, "Commit");
  view.toggleStaged(view.files.find((f) => f.path === "m"), cx);
  await settle();
  assert.deepEqual([status(), view.note], [["A  m", "A  n", "A  o", "A  p"], "Commit failed:\nPassed\nbad"]);
  // A visit to another checkout drops what waits, also before the panel sees the visit.
  for (const [seen, left] of [[true, ["?? m", "A  n", "A  o", "A  p"]], [false, ["?? m", "?? n", "A  o", "A  p"]]]) {
    key("home");
    for (let i = 0; i < 3; i++) key("space");
    app.panes[0].cwd = app.focused.cwd = other.root;
    if (seen) view.refresh(cx);
    await settle();
    assert.deepEqual([status(), view.root, view.note, other.status()], [left, other.root, null, []]);
    app.panes[0].cwd = app.focused.cwd = root;
    view.refresh(cx);
    await settle();
  }
}
// A slow commit holds only its own checkout, also when the user comes back to it.
{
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
  const button = () => texts(find(view.render(cx), "commit"))[0], loaded = () => wait(() => !view.loading, "the panel reads");
  const visit = async (cwd) => { app.panes[0].cwd = app.focused.cwd = cwd; view.refresh(cx); await loaded(); };
  const start = async () => { view.message = "slow"; view.commit(cx); await wait(() => end, "the commit"); };
  await start();
  await visit(other.root);
  assert.deepEqual([view.root, button(), view.files.map((f) => f.key)], [other.root, "Commit all", ["changes:a"]]);
  key("space");
  await settle();
  assert.deepEqual(other.status(), ["M  a"], "the other checkout does not wait");
  // Another folder of the same checkout is another visit.
  await visit(join(root, "dir"));
  assert.deepEqual([view.root, button()], [root, "Committing…"]);
  view.message = "second";
  view.commit(cx);
  key("home");
  key("space");
  assert.equal(find(view.render(cx), "commit").$disabled, true);
  end();
  await settle();
  assert.deepEqual([commits, git("log", "--format=%s").trim(), status(), view.files, button()], [1, "slow\nfirst", [], [], "Commit all"]);
  // What waits goes on after it, and the later visit shows why it failed.
  write("a", "changed again");
  await visit(root);
  view.refresh(cx, true);
  await loaded();
  [end, fail] = [null, true];
  await start();
  await visit(other.root);
  await visit(root);
  view.toggleStaged({ group: "changes", path: "a", status: "M", key: "changes:a" }, cx);
  assert.equal(git("diff", "--cached", "--name-only").trim(), "a", "from the commit that runs");
  end();
  await settle();
  assert.deepEqual([view.note, status()], ["Commit failed: bad", ["M  a"]]);
}
// A commit or an amend that fails while the user is away says so at the next visit, and brings its message back.
{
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
  const { view, settle } = await openPanel(slow), shown = () => [view.note, view.input.value()], failed = ["Commit failed: bad", "fix: mine\n\nbody"];
  const go = (cwd) => { app.panes[0].cwd = app.focused.cwd = cwd; view.refresh(cx); };
  const visit = async (cwd) => { go(cwd); await settle(); };
  const type = (text) => { view.input.set_value(text); view.input.change(null, cx); };
  const start = async () => { end = null; type(failed[1]); view.commit(cx); await wait(() => end, "the commit"); };
  const fail = async () => { end(); await wait(() => !view.writes.size, "the commit fails"); };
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
  view.refresh(cx, true);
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
    await wait(() => !view.writes.size, "the commit fails");
    assert.deepEqual([view.root, view.note], [null, null]);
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
  view.refresh(cx, true);
  await settle();
  type("better");
  view.askAmend(last, cx);
  await wait(() => app.dialogs.length, "a question");
  end = null;
  view.command(app.dialogs[0].props.command.name.replace("workbench-changes.", ""), cx);
  await wait(() => end, "the amend");
  await visit(other.root);
  await fail();
  await visit(root);
  assert.deepEqual(shown(), ["Amend failed: bad", "better"]);
  app.exec = at.exec;
  view.commit(cx);
  await settle();
  await visit(other.root);
  await visit(root);
  assert.deepEqual([shown(), git("log", "-1", "--format=%s").trim()], [[null, ""], "better"]);
}
// A merge that keeps all of this side has no change, and needs its commit.
{
  const { git, write, at } = repo();
  git("switch", "-qc", "side");
  write("a", "side");
  git("commit", "-qam", "side");
  git("switch", "-q", "main");
  git("merge", "-q", "--no-commit", "-s", "ours", "side");
  const { view, settle } = await openPanel(at), button = () => find(view.render(cx), "commit");
  view.input.set_value("merge");
  view.input.change(null, cx);
  assert.deepEqual([view.files, button().$disabled], [[], false]);
  button().$on_click({}, cx);
  await settle();
  assert.deepEqual([git("log", "-1", "--format=%s %p").trim().split(" ").length, view.note], [3, null]);
  view.input.set_value("more");
  view.input.change(null, cx);
  assert.equal(button().$disabled, true, "the merge is done");
}
// Without a change, the button is off. An error shows its last lines, and all of them in the tooltip.
{
  const { root, write, at } = repo();
  const { view, settle } = await openPanel(at), button = () => find(view.render(cx), "commit"), note = () => find(view.render(cx), "changes-note");
  view.input.set_value("fix: a");
  view.input.change(null, cx);
  assert.equal(button().$disabled, true, "nothing to commit");
  write("a", "changed");
  view.refresh(cx, true);
  await settle();
  assert.equal(button().$disabled, false);
  write(".git/hooks/pre-commit", "#!/bin/sh\ni=0; while [ $i -lt 30 ]; do i=$((i + 1)); echo line $i; done; echo x: Permission denied; exit 1\n");
  chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  button().$on_click({}, cx);
  await settle();
  const all = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).concat("x: Permission denied");
  assert.equal(note().$tooltip, ["Commit failed:", ...all].join("\n"));
  assert.deepEqual(texts(note()), ["Commit failed:", "…", ...all.slice(-10)]);
  assert.deepEqual([note().$max_h, note().$track_scroll.at], [160, 11], "a small window keeps its message field, and the end shows");
  // The question says what a new file with later edits loses.
  write("n", "staged");
  await stage(at, changes("n", "U"));
  write("n", "later");
  view.askDiscard(staged("n", "A"), cx);
  await wait(() => app.dialogs.length, "a question");
  assert.equal(app.dialogs[0].props.detail, "No commit has this file. Only the version in the folder goes to the Trash, and the staged version is lost.");
}
console.log("herdr-app workbench-changes: passed");
