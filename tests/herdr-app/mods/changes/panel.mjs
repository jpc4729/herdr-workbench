#!/usr/bin/env node
// The Git panel, first with a fake Git and a clock of its own, then in real repositories.
import assert from "node:assert/strict";
import { chmodSync, existsSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { app, Changes, changes, cx, env, focus, openPanel, repo, reset, staged } from "../../support/changes.mjs";
import { keepChanging, onClock, panel, pauses, refreshes } from "../../support/clock.mjs";
import { all, find, texts, until } from "../../support/herdr.mjs";

const { READ, history, stage } = await import("../../../../herdr-app/mods/changes/git.js");
const privateDir = (cwd) => cwd + "/.git/index.workbench.abcdef";
const fakeIndex = (args, cwd) => args[1]?.includes("mktemp -d") ? privateDir(cwd) : "";

test("the panel keeps its repository and message beside a file's tab, and commits in the exact checkout", async () => {
  let commands = [];
  const exec = async (command, args, { cwd }) => {
    commands.push([cwd, ...args]);
    return { code: 0, stdout: args.includes("symbolic-ref") ? "refs/heads/main" : args.includes("--show-toplevel") ? `${cwd}\n` : args.includes("status") ? " M a\0" : fakeIndex(args, cwd), stderr: "" };
  };
  const { view, settle } = await openPanel({ root: "/worktree", exec });
  const refresh = async () => { view.refresh(cx); await settle(); };
  view.form.message = "fix: my commit";
  focus(app.panes[1]);
  await refresh();
  assert.deepEqual([view.root, view.form.message], ["/worktree", "fix: my commit"], "a file's tab keeps the repository and the message");
  view.commit(cx);
  await settle();
  assert.deepEqual(commands.filter((args) => args.includes("commit")).map(([cwd]) => cwd), ["/worktree"], "the commit goes where the panel says");
  // Git prints one extra newline. Spaces and newlines in the checkout name stay.
  for (const folder of ["/worktree ", "/worktree\n"]) {
    app.panes[0].cwd = folder;
    focus(app.panes[0]);
    await refresh();
    assert.equal(view.root, folder);
    view.form.message = "keep the exact checkout";
    commands = [];
    view.commit(cx);
    await settle();
    const dir = privateDir(folder), here = [folder, "--git-dir=.git"], copy = [folder, "GIT_INDEX_FILE=" + dir + "/index", "git", "--git-dir=.git"];
    const head = [...here, "rev-parse", "--show-toplevel", "--verify", "--quiet", "HEAD^{commit}"], branch = [...here, "symbolic-ref", "-q", "HEAD"];
    const tree = [...copy, "write-tree"];
    const calls = commands.map(([cwd, ...args]) => [cwd, ...args[0] === "-c" ? args.slice(3) : args.filter((arg) => !READ.includes(arg))]);
    assert.deepEqual(calls.slice(0, 12), [
      head, branch, [folder], [...copy, "diff", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", "--ignore-submodules=none"], tree,
      [...copy, "ls-files", "--unmerged", "-z"], [...copy, "ls-files", "--others", "--exclude-standard", "-z"],
      [...copy, "add.ignoreErrors=false", "add", "-A"], tree,
      [folder, dir, "refs/heads/main", "", folder, "commit", "-m", "keep the exact checkout"],
      [folder, dir, "refs/heads/main", "", folder, "made", "", "yes"], [folder, dir],
    ]);
  }
});

test("conflicts come first, then what is staged, a file can be in both groups, and the letters are those of Files", async () => {
  const exec = async (command, args, { cwd }) => ({ code: 0, stdout: args.includes("--show-toplevel") ? `${cwd}\n` : args.includes("status") ? "UU both\0?? new\0A  added\0AM staged\0 D gone\0 M edited\0" : "", stderr: "" });
  const { view } = await openPanel({ root: "/worktree", exec });
  assert.deepEqual(view.files.map((f) => `${f.key} ${f.status}`), ["conflicts:both !", "staged:added A", "staged:staged A", "changes:new U", "changes:staged M", "changes:gone D", "changes:edited M"]);
});

// ---- With a clock ------------------------------------------------------------

const onTime = (fn) => () => onClock(app, cx, fn);
/** A panel on /w, whose scan and diff take the ms in `app.took`. `app.git` has what Git prints. */
async function startOnClock(pass) {
  globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
  app.panes[0].cwd = "/w";
  focus(app.panes[0]);
  const git = { "symbolic-ref": "refs/heads/main", status: " M a\0", "--numstat": "1\t1\ta\0", "--no-ext-diff": "@@ -1 +1 @@\n-old\n+new\n" };
  reset({ git, took: { status: 100, diff: 100 }, exec: async (command, args, { cwd }) => {
    const time = app.took[args.find((arg) => arg in app.took)];
    if (time) await app.wait(time);
    return { code: 0, stdout: app.git[args.find((arg) => arg in app.git)] ?? (args.includes("--show-toplevel") ? `${cwd}\n` : fakeIndex(args, cwd)), stderr: "" };
  } });
  const view = new Changes();
  view.init({}, cx);
  await pass(5000);
  assert.deepEqual([view.loading, view.error], [false, null]);
  return { view, runs: refreshes(view) };
}
/** Draws the panel, then runs `fn`: the redraws it asks for. */
async function redraws(view, fn) {
  view.render(cx);
  app.redraws = 0;
  await fn();
  return app.redraws;
}

for (const command of ["remote", "config"]) test("the branch retries a failed git " + command + " without a file event", onTime(async (pass) => {
  const { view } = await startOnClock(pass), run = app.exec;
  let reads = 0;
  app.exec = async (name, args, options) => {
    if (args[READ.length] === command && !args.includes("get-url") && ++reads === 1) return { code: 128, stdout: "", stderr: "busy" };
    return run(name, args, options);
  };
  view.refresh(cx, true);
  await pass(1000);
  assert.equal(view.branch, null);
  await pass(60000);
  assert.equal(view.branch?.branch, "main");
  assert.equal(reads, 2);
}));

test("a repository that always changes refreshes 2 s after the last refresh ended", onTime(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.reads = 0;
  const from = Date.now();
  await keepChanging(app, "/w/a", 20000, pass);
  assert.equal(runs[0].start, from, "a lone edit does not wait");
  assert.ok(runs.length > 7);
  assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2100), String(pauses(runs)));
  assert.equal(app.reads, runs.length, "one look at the layout for each refresh");
}));

test("a failed watch falls back to polling even for a long refresh", onTime(async (pass) => {
  const { watchFolder } = globalThis.fakeHerdr;
  globalThis.fakeHerdr.watchFolder = () => Object.assign(Promise.reject(Error("watch limit")), { cancel() {} });
  try {
    const { runs } = await startOnClock(pass);
    app.took.diff = 12000;
    await pass(90000);
    assert.ok(runs.length > 2);
    assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2500), String(pauses(runs)));
  } finally { globalThis.fakeHerdr.watchFolder = watchFolder; }
}));

test("a commit, a return to the window and a visit do not wait", onTime(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  const justRefreshed = async () => {
    await pass(5000);
    app.change(["/w/a"]);
    await pass(500);
    assert.ok(Date.now() - runs.at(-1).end < 500);
    return runs.length;
  };
  let before = await justRefreshed();
  view.form.message = "fix: now";
  view.commit(cx);
  await pass(250);
  assert.equal(view.note, null);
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
}));
for (const hidden of [panel(true, "changes"), panel(false, "files")]) test(`a hidden panel waits, and the timer refreshes it when it shows (${hidden.children[1].hidden})`, onTime(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.reads = 0;
  app.layout = hidden;
  await keepChanging(app, "/w/a", 30000, pass);
  app.active = false;
  await pass(500);
  app.active = true;
  await pass(1500);
  assert.equal(runs.length, 0);
  assert.ok(app.reads > 10 && app.reads <= 17, `${app.reads} looks in 32 s`);
  app.layout = panel(false, "changes");
  await pass(2500);
  assert.equal(runs.length, 1, "without a render or a change");
}));

test("a layout without the nodes shows the panel", onTime(async (pass) => {
  const { runs } = await startOnClock(pass);
  app.layout = { children: [] };
  app.change(["/w/a"]);
  await pass(500);
  assert.equal(runs.length, 1, "a layout without the nodes shows the panel");
}));

test("a refresh redraws only for what it changes in the panel", onTime(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  assert.equal(await redraws(view, () => pass(60000)), 0, "idle polls");
  assert.equal(runs.length, 0, "a healthy watch needs no polls");
  const names = Array.from({ length: 1000 }, (_, i) => `?? f${i}\0`).join("");
  const steps = [
    ["a count", { "--numstat": "2\t1\ta\0" }, "+2"],
    ["a diff line", { "--no-ext-diff": "@@ -1 +1 @@\n-old\n+newer\n" }, "newer"],
    ["a letter", { status: " D a\0" }, "D"],
    ["a group", { status: "A  a\0" }, "Staged"],
    ["a file", { status: "A  a\0?? b\0" }, "b"],
    ["no file", { status: "" }, "No uncommitted changes"],
    ["1,000 files", { status: names }, "f999"],
    ["one more", { status: `${names}?? g\0` }, "Showing 1,000 of 1,001 files"],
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
  app.change(["/w/a"]);
  await pass(15000);
  const { exec } = app;
  app.exec = async (...args) => args[1].includes("--show-toplevel") ? { code: 128, stdout: "", stderr: "" } : exec(...args);
  app.change(["/w/.git"]);
  assert.equal(await redraws(view, () => pass(11000)), 1, "an error");
  assert.ok(texts(view.render(cx)).includes("Not a Git repository"));
  assert.equal(await redraws(view, () => pass(20000)), 0, "the same error");
  app.exec = async (...args) => args[1].includes("--show-toplevel") ? { code: 255, stdout: "", stderr: "Connection closed" } : exec(...args);
  app.change(["/w"]);
  await pass(11000);
  assert.ok(texts(view.render(cx)).some((text) => text.includes("Connection closed")), "no answer does not mean no repository");
}));

test("after a failed status the old list stays and says so, and nothing is committed until Git answers again", onTime(async (pass) => {
  const { view } = await startOnClock(pass), commits = [];
  const { exec } = app;
  let broken = true;
  app.exec = async (...args) => {
    if (args[1].includes("commit")) commits.push(args[1]);
    return broken && args[1].includes("status") ? { code: 128, stdout: "", stderr: "warning: x\nfatal: index file corrupt\n" } : exec(...args);
  };
  const get = (id) => find(view.render(cx), id), retry = () => get("changes-retry");
  view.form.input.type("fix: a", cx);
  assert.deepEqual([get("commit").$disabled, get("changes-failed")], [false, undefined]);
  app.change(["/w/.git/index"]);
  assert.equal(await redraws(view, () => pass(3000)), 1, "the failure");
  assert.deepEqual(get("changes-files").$keys, ["#changes", "changes:a"]);
  assert.deepEqual([texts(get("changes-failed")), get("changes-failed").$tooltip], [["Cannot read the changes", "fatal: index file corrupt\nThis list can be out of date.", "Try again"], "fatal: index file corrupt"]);
  assert.deepEqual([get("commit").$disabled, get("commit").$tooltip], [true, "Git cannot read the changes. Try again before you commit."]);
  view.form.input.emit("submit", cx, { secondary: true });
  await pass(1000);
  assert.deepEqual([commits, view.form.input.value()], [[], "fix: a"]);
  assert.equal(await redraws(view, () => pass(20000)), 0, "the same failure");
  // The button does not wait for the next poll, and says that it works.
  retry().$on_click({}, cx);
  assert.deepEqual([texts(retry()), retry().$disabled], [["Trying again…"], true]);
  await pass(1000);
  assert.deepEqual([texts(retry()), retry().$disabled], [["Try again"], false]);
  broken = false;
  view.retry.name = "retry";
  view.retry.focus();
  retry().$on_click({}, cx);
  await pass(1000);
  assert.deepEqual([get("changes-failed"), get("commit").$disabled], [undefined, false]);
  assert.equal(app.keyboard, "list", "the button is gone, so the list gets its keyboard");
  // A press of the pointer leaves the keyboard in the terminal.
  broken = true;
  app.change(["/w/.git/index"]);
  await pass(11000);
  view.retry.focus();
  app.runs.length = 0;
  retry().$on_mouse_down.left({}, cx);
  assert.deepEqual(app.runs, [], "the press alone could lose the click");
  broken = false;
  retry().$on_click({}, cx);
  assert.deepEqual(app.runs.map(([name]) => name), ["pane.focus"]);
  await pass(1000);
  // A press that ended outside the button does not count for a later key.
  broken = true;
  app.change(["/w/.git/index"]);
  await pass(11000);
  app.runs.length = 0;
  retry().$on_mouse_down.left({}, cx);
  get("changes").$on_key_down({ keystroke: "enter" }, cx);
  broken = false;
  retry().$on_click({}, cx);
  assert.deepEqual(app.runs, []);
  await pass(1000);
  // It fails while the question about the agents is open.
  app.terminals = [{ address: "t9", state: "live", status: "working", cwd: "/w", title: "helper" }];
  view.commit(cx);
  const { command } = app.overlays.at(-1).props;
  broken = true;
  app.change(["/w/.git/index"]);
  await pass(11000);
  view.command(command.name.replace("workbench-changes.", ""), cx);
  await pass(1000);
  assert.deepEqual([commits, view.note, view.form.input.value()], [[], "Cannot commit changes: Git cannot read the changes any more. Nothing was committed.", "fix: a"]);
}));

test("the end of a load that was drawn midway redraws, also when it finds nothing new", onTime(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  const enabled = () => Boolean(find(view.render(cx), "commit").$cursor_pointer);
  view.form.input.type("fix: a", cx);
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
  // The count of a new file comes with the list, so one that finds the same draws nothing.
  view.form.input.type("", cx);
  app.git.status = "?? a\0";
  app.change(["/w/a"]);
  const { exec } = app;
  app.exec = async (...args) => args[0] === "sh" ? app.wait(500).then(() => ({ code: 0, stdout: "./a:2\n", stderr: "" })) : exec(...args);
  await pass(15000);
  assert.ok(texts(view.render(cx)).includes("+2"));
  assert.equal(await redraws(view, async () => {
    app.change(["/w/a"]);
    await pass(1400);
  }), 0, "the same count");
  assert.ok(texts(view.render(cx)).includes("+2"));
}));

test("the list builds the rows on screen. A path that Git lists twice has two rows", onTime(async (pass) => {
  const { view } = await startOnClock(pass);
  app.read = async () => "new\n";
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
    assert.deepEqual([view.open, view.note, view.preview.rows.length], [key, null, rows]);
  }
  list().$on_item_click(title, cx);
  assert.equal(view.open, deleted, "a title is no file");
  list().$on_item_click(deleted, cx);
  assert.deepEqual([view.open, selected()], [null, [false, false, false, false, false]], "a second click closes it");
  await show(Array.from({ length: 1000 }, (_, i) => ` M f${i}\0`).join(""));
  app.screen = { "changes-files": { start: 991, end: 1001 } };
  assert.deepEqual([list().kids.length, list().kids[0].$id, list().$keys.length], [10, "change-changes:f990", 1001]);
  app.screen = null;
  await show("");
  assert.equal(list(), undefined);
}));

// ---- In real repositories -------------------------------------------------

test("the panel in a real repository, by keyboard and with the buttons of a row", async () => {
  const { root, git, write, status, at, trashed } = repo();
  write("a", "changed\ntwo\nthree\n");
  write("n", "new\n");
  const { view, settle } = await openPanel(at, { read: () => "new\n", keyboard: null });
  const list = () => find(view.render(cx), "changes-files"), button = () => find(view.render(cx), "commit"), body = () => find(view.render(cx), "changes-body");
  const press = async (keystroke, more = {}) => { body().$on_key_down({ key: keystroke, keystroke, ...more }, cx); await settle(); };
  const answer = async () => { view.command(app.overlays.at(-1).props.command.name.replace("workbench-changes.", ""), cx); await settle(); };
  assert.deepEqual([list().$keys, texts(button())], [["#changes", "changes:a", "changes:n"], ["Commit all"]]);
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
  const counts = (key) => texts(icon(`change-${key}`)).slice(3);
  move(38);
  assert.deepEqual([view.list.hovered, counts("changes:a")], ["changes:a", []], "the buttons take the place of the counts");
  move(66);
  assert.deepEqual([view.list.hovered, counts("changes:a")], ["changes:n", ["+1", "−1"]]);
  app.scrolled = 22;
  move(38);
  assert.equal(view.list.hovered, "changes:n");
  app.scrolled = 0;
  move(121);
  assert.deepEqual([view.list.hovered, icon("change-stage")], [null, undefined]);
  // The title of a group has a button for all of it, and so has the keyboard.
  move(10);
  assert.deepEqual([view.list.hovered, icon("change-stage"), icon("change-all").$tooltip], ["#changes", undefined, "Stage all"]);
  icon("change-all").$on_click({}, cx);
  await settle();
  assert.deepEqual(status(), ["A  n", "M  a"]);
  move(10);
  icon("change-all").$on_click({}, cx);
  await settle();
  assert.deepEqual(status(), [" M a", "?? n"]);
  move(38);
  icon("change-stage").$on_click({}, cx);
  assert.equal(view.list.hovered, null, "a second click cannot take the next file");
  await settle();
  assert.deepEqual(status(), ["?? n", "M  a"]);
  await press("home");
  await press("space");
  await press("shift-space");
  assert.deepEqual(status(), ["A  n", "M  a"]);
  git("reset", "-q", "--", "n");
  view.refresh(cx, true);
  await settle();
  // The keyboard goes from the files to the history.
  move(6 + 3 * 22 + 1);
  assert.equal(view.list.hovered, "changes:n");
  icon("change-discard").$on_click({}, cx);
  await until(() => app.overlays.length, "a question");
  const [{ mod, props: asked }] = app.overlays;
  assert.deepEqual([mod, asked.title, asked.lines, asked.verb, asked.destructive], ["workbench-confirm", "Move “n” to the Trash?", [{ text: "n", as: "U" }], "Move to Trash", true]);
  assert.deepEqual([trashed, status()], [[], ["?? n", "M  a"]], "nothing before the answer");
  await answer();
  assert.deepEqual([trashed, status()], [["n"], ["M  a"]]);
  view.command(asked.command.name.replace("workbench-changes.", ""), cx);
  await settle();
  assert.equal(trashed.length, 1, "a question has one answer");
  // An old answer does nothing.
  await press("home");
  await press("backspace");
  await until(() => app.overlays.length === 2, "a question");
  assert.deepEqual([app.overlays[1].props.title, app.overlays[1].props.verb], ["Discard the changes in “a”?", "Discard changes"]);
  view.questions.open.pending.until = Date.now() - 1;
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
  await until(() => view.history.commits, "the history");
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
  await until(() => app.overlays.length === 3, "a question");
  await answer();
  assert.deepEqual([status(), git("log", "--format=%s").trim(), view.note], [[], "first", null]);
  // The question counts what Git has now, not what the panel saw.
  write("late", "late");
  git("add", "late");
  view.questions.amend(view.history.commits[0], cx);
  await until(() => app.overlays.length === 4, "a question");
  assert.match(app.overlays[3].props.detail, /^1 staged file goes into it/);
  view.questions.open.pending = null;
  git("rm", "-qf", "late");
  view.refresh(cx, true);
  await settle();
  assert.equal(history("history-amend").$disabled, true, "nothing to add");

  // Up in the empty field brings the earlier messages, and Down goes back.
  const message = () => find(view.render(cx), "commit-message");
  write("a", "x\n");
  git("commit", "-qam", "second\n\nbody");
  view.refresh(cx, true);
  await settle();
  assert.deepEqual(app.bound.map(({ keystroke, context }) => [keystroke, context]), [["up", "WorkbenchCommit > Input"], ["down", "WorkbenchCommit > Input"]]);
  const arrow = (name) => view.form.recall(name === "up" ? 1 : -1, cx);
  arrow("up");
  await until(() => view.form.input.value(), "a message");
  assert.deepEqual([view.form.input.value(), message().$key_context], ["second\n\nbody", "WorkbenchCommit"]);
  arrow("up");
  assert.equal(view.form.input.value(), "first");
  arrow("up");
  assert.equal(view.form.input.value(), "first", "the oldest stays");
  arrow("down");
  arrow("down");
  assert.equal(view.form.input.value(), "");
  const type = (text) => view.form.input.type(text, cx);
  type("mine");
  assert.deepEqual([view.form.recall(1, cx), message().$key_context], [false, undefined], "a text of the user stays");

  // Cmd+Enter commits all lines. A working agent in the checkout, also one without a pane, asks first.
  write("a", "y\n");
  type("fix: y\n\nline two");
  view.form.input.emit("submit", cx, { secondary: false });
  await settle();
  assert.equal(git("log", "-1", "--format=%s").trim(), "second");
  app.terminals = [{ address: "t9", state: "live", status: "working", cwd: `${root}/dir`, title: "helper" }, { address: "t8", state: "live", status: "working", cwd: `${root}-other`, title: "elsewhere" }, { address: "vps/t7", machine: "vps", state: "live", status: "working", cwd: root, title: "remote" }];
  const asks = app.overlays.length;
  view.form.typing = true;
  view.form.input.emit("submit", cx, { secondary: true });
  await settle();
  assert.equal(app.overlays.length, asks + 1);
  const { props: warned } = app.overlays.at(-1);
  assert.deepEqual([warned.title, warned.lines, warned.verb], ["Commit while 1 agent works here?", ["An agent, “helper”, is working"], "Commit anyway"]);
  assert.equal(git("log", "-1", "--format=%s").trim(), "second", "nothing before the answer");
  view.command("focus", cx);
  assert.equal(app.keyboard, "field", "the keyboard goes back to the message");
  await answer();
  assert.deepEqual([git("log", "-1", "--format=%B").trim(), view.form.input.value(), status()], ["fix: y\n\nline two", "", []]);
  app.terminals = [];
  // Undo brings the message back.
  history("history-undo").$on_click({}, cx);
  await answer();
  assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.form.input.value(), status()], ["second", "fix: y\n\nline two", ["M  a"]]);
  // A failed action says why.
  chmodSync(join(root, ".git"), 0o555);
  await press("home");
  view.command("focus", cx);
  app.keyboard = "list";
  await press("home");
  await press("space");
  chmodSync(join(root, ".git"), 0o755);
  assert.match(view.note, /^Cannot unstage “a”: /);
});

test("a first look that fails says so and can try again, without counts of nothing", onTime(async (pass) => {
  const { view } = await startOnClock(pass), { exec } = app;
  app.exec = async (...args) => args[1].includes("status") ? { code: 128, stdout: "", stderr: "fatal: index file corrupt" } : exec(...args);
  app.panes[0].cwd = app.focused.cwd = "/other";
  view.render(cx);
  await pass(5000);
  const drawn = view.render(cx);
  assert.deepEqual(texts(find(drawn, "changes-failed")), ["Cannot read the changes", "fatal: index file corrupt", "Try again"]);
  assert.ok(!texts(drawn).some((text) => /^(0 files|\+0)$/.test(text)));
  assert.deepEqual([find(drawn, "changes-rows"), find(drawn, "changes-list")], [undefined, undefined], "the failure says it all");
}));

test("the menu of a file has what Git allows, and does it in the panel", async () => {
  const { root, git, write, status, at } = repo();
  write("a", "changed\n");
  write("dir/b", "changed\n");
  git("add", "dir/b");
  const { view, settle, key, get, cursor } = await openPanel(at);
  const letters = (path, group, status) => ({ key: `${group}:${path}`, group, path, status });
  /** The menu that is open now. */
  const menu = () => {
    app.props = { ...app.overlays.pop().props, overlay: "o1" };
    const popup = new Changes();
    popup.init({}, cx);
    const items = all(popup.render(cx)).filter((node) => node.$role === "menu_item"), props = app.props;
    app.props = { bare: true };
    app.keyboard = null; // the popup had it
    const label = (item) => item.$accessibility_label.split(", ")[0];
    return { labels: items.map(label), said: items.map((item) => item.$accessibility_label), choose(name) {
      app.props = props;
      app.runs = [];
      items.find((item) => label(item) === name).$on_click({}, cx);
      app.props = { bare: true };
      return app.runs[0][0];
    } };
  };
  const labels = (...row) => { view.openMenu(letters(...row), false); return menu().labels; };
  assert.deepEqual(labels("a", "changes", "M"), ["Open file", "Open the diff in a tab", "Stage", "Copy path", "Discard changes…"]);
  view.openMenu(letters("a", "changes", "M"), false);
  assert.deepEqual(menu().said, ["Open file", "Open the diff in a tab, ↵", "Stage, Space", "Copy path", "Discard changes…, ⌫"], "with the keys that do the same");
  assert.deepEqual(labels("a", "staged", "M"), ["Open file", "Open the diff in a tab", "Unstage", "Copy path", "Discard changes…"]);
  assert.deepEqual(labels("a", "changes", "D"), ["Open the diff in a tab", "Stage", "Copy path", "Discard changes…"]);
  assert.deepEqual(labels("a", "changes", "!"), ["Open file", "Open the diff in a tab", "Mark as resolved…", "Copy path"]);
  view.files.push(letters("dir/b", "changes", "D"));
  assert.ok(!labels("dir/b", "staged", "M").includes("Open file"), "a staged file that is gone from the folder");
  view.files.pop();
  assert.deepEqual(labels("nested/", "changes", "U"), ["Open the diff in a tab", "Stage", "Copy path", "Discard changes…"]);
  // As in Herdr, the press goes to the row and then to the panel around it. The diff and the keyboard stay.
  const rightClick = (row) => {
    app.keyboard = null;
    get("changes-files").$on_item_secondary_click(row, {}, cx);
    get("changes-body").$on_mouse_down.right({}, cx);
  };
  const send = async (command) => { view.command("focus", cx); view.command(command.replace("workbench-changes.", ""), cx); await settle(); };
  const { open } = view;
  rightClick("#staged");
  assert.equal(app.overlays.length, 0, "a title has none");
  rightClick("changes:a");
  const file = menu().choose("Open file");
  assert.deepEqual([file.slice(0, 20), JSON.parse(file.slice(20))], ["workbench-tabs.open:", { path: `${root}/a`, on: null, space: "s1" }]);
  view.command("focus", cx);
  assert.deepEqual([app.keyboard, view.open], [null, open]);
  const copied = [], write_to_clipboard = cx.write_to_clipboard;
  cx.write_to_clipboard = (text) => copied.push(text);
  rightClick("changes:a");
  await send(menu().choose("Copy path"));
  cx.write_to_clipboard = write_to_clipboard;
  rightClick("changes:a");
  await send(menu().choose("Open the diff in a tab"));
  assert.deepEqual([copied, app.runs.filter(([name]) => name === "tab.new").length], [[`${root}/a`], 1]);
  rightClick("changes:a");
  const late = menu().choose("Discard changes…");
  view.writes.running.set(view.checkout(), { what: "stage “b”", waiting: [] });
  view.command(late.replace("workbench-changes.", ""), cx);
  view.writes.running.clear();
  assert.deepEqual([app.overlays, view.note], [[], "Git still works on another change. Try again after it."]);
  rightClick("changes:a");
  const stage = menu().choose("Stage");
  await send(stage);
  assert.deepEqual([status(), app.keyboard], [["M  a", "M  dir/b"], null]);
  // The row is gone by now.
  await send(stage);
  assert.deepEqual([status(), view.note], [["M  a", "M  dir/b"], "The list changed, so nothing happened."]);
  // From the keyboard, it comes back to the row. Discard asks first.
  app.keyboard = "list";
  key("home");
  key("shift-f10");
  const discard = menu().choose("Discard changes…");
  await send(discard);
  await until(() => app.overlays.length, "a question");
  assert.deepEqual([app.keyboard, cursor(), app.overlays.pop().props.title, status()], ["list", "staged:a", "Discard the changes in “a”?", ["M  a", "M  dir/b"]]);
  // Another checkout can have a row with the same key.
  const other = repo();
  other.write("a", "changed\n");
  other.git("add", "a");
  app.panes[0].cwd = app.focused.cwd = other.root;
  await send(discard); // before the panel sees the visit
  assert.deepEqual([app.overlays, view.note], [[], "The list changed, so nothing happened."]);
  view.refresh(cx);
  await settle();
  await send(discard);
  assert.deepEqual([app.overlays, view.note, other.status()], [[], "The list changed, so nothing happened.", ["M  a"]]);
});

test("Cmd+Enter puts a line break in place of the selected text. The text from before it goes out", async () => {
  const { MessageField } = await import("../../../../herdr-app/shared/ui/message.js");
  const sent = [], field = new MessageField({ placeholder: "", rows: [1, 2], changed() {}, send: (text) => sent.push(text), focus() {} });
  for (const [text, from, to] of [["fix: typo in parser", 13, 19], ["fix: all", 0, 8], ["one\ntwo", 3, 4], ["end", 3, 3]]) {
    field.set(text);
    field.input.type(`${text.slice(0, from)}\n${text.slice(to)}`, cx, from + 1);
    field.input.emit("submit", cx, { secondary: true });
  }
  assert.deepEqual(sent, ["fix: typo in parser", "fix: all", "one\ntwo", "end"]);
});

test("the staged selection includes paths beyond the first thousand rows", async () => {
  const { at, git, write } = repo();
  for (let i = 0; i < 1001; i++) write("file" + i, "x");
  git("add", "-A");
  const { view, type, settle } = await openPanel(at);
  type("bulk");
  assert.equal(view.totals.staged, 1001);
  view.commit(cx);
  await settle();
  assert.equal(git("log", "-1", "--format=%s").trim(), "bulk", view.note);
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
    view.commit(cx);
  } else {
    if (during !== "the first draw") view.render(cx);
    git("reset", "--quiet", "--", ".");
    write("unwanted", "extra");
    const preview = Promise.withResolvers();
    if (during === "a pending preview") app.read = async path => path.endsWith("/selected") ? preview.promise : "";
    view.refresh(cx, true);
    if (during === "a pending preview") await until(() => view.group() === "changes", "new selection");
    if (during === "a pending redraw") await settle();
    if (during !== "the first draw") assert.equal(view.drawn.files[0].group, "staged");
    if (during === "a pending redraw") view.commit(cx);
    else view.commitWhenLoaded(cx);
    preview.resolve("yes");
  }
  await settle();
  await until(() => view.note || !view.form.message, "the commit decision");
  assert.equal(git("log", "-1", "--format=%s").trim(), "first");
  assert.equal(view.form.message, "selected");
  assert.match(view.note, /again/);
});

test("Cmd+Enter during a redraw commits only the version in the preview", async () => {
  const { at, git, write } = repo();
  write("a", "A\n");
  git("add", "a");
  const { view, type, settle } = await openPanel(at);
  type("my draft");
  view.render(cx);
  assert.ok(view.preview.lines.includes("+A"));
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
  view.refresh(cx, true);
  await started.promise;
  view.render(cx);
  assert.ok(view.preview.lines.includes("+A"));
  view.form.input.emit("submit", cx, { secondary: true });
  hold.resolve();
  await until(() => view.note || !view.form.message, "the commit decision");
  await settle();
  assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.form.message], ["first", "my draft"]);
  assert.match(view.note, /again/);
  view.render(cx);
  assert.ok(view.preview.lines.includes("+B"));
  view.form.input.emit("submit", cx, { secondary: true });
  await settle();
  assert.deepEqual([git("show", "HEAD:a"), view.form.message], ["B\n", ""]);
});

test("a staged preview that saw a different blob cannot authorize a commit after the index changed back", async () => {
  const { at, git, write } = repo();
  const select = (letter) => { write("a", letter + "\n"); git("add", "a"); };
  select("A");
  const { watchFolder } = globalThis.fakeHerdr;
  globalThis.fakeHerdr.watchFolder = () => Object.assign(Promise.reject(Error("watch limit")), { cancel() {} });
  try {
    const { view, type, settle } = await openPanel(at);
    assert.equal(view.context.watch, null);
    type("my draft");
    app.exec = async (command, args, options) => {
      if (!args.includes("--cached") || !args.includes("--no-ext-diff")) return at.exec(command, args, options);
      select("B");
      try { return await at.exec(command, args, options); }
      finally { select("A"); app.exec = at.exec; }
    };
    view.refresh(cx, true);
    await settle();
    view.render(cx);
    assert.ok(view.preview.lines.includes("+B"));
    assert.equal(git("show", ":a"), "A\n");
    view.form.input.emit("submit", cx, { secondary: true });
    await settle();
    assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.form.message], ["first", "my draft"]);
    assert.match(view.note, /again/);
    view.render(cx);
    assert.ok(view.preview.lines.includes("+A"));
    view.form.input.emit("submit", cx, { secondary: true });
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
  view.commit(cx);
  await settle();
  assert.equal(existsSync(join(root, "other")), false);
  assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.form.message], ["first", "my draft"]);
  assert.equal(git("diff", "--cached", "--name-only"), "other\n");
  assert.equal(git("show", ":other"), "only copy");
  assert.match(view.note, /again/);
});

test("a draft follows the checkout into a subfolder and stays out of other checkouts", async () => {
  const { at, root, git, write } = repo(), other = repo();
  write("a", "mine");
  other.write("a", "theirs");
  const { view, type, settle, get } = await openPanel(at);
  const field = () => view.form.input.value();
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
  view.form.input.emit("submit", cx, { secondary: true });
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
  assert.ok(view.error);
  assert.equal(view.form.input.value(), "");
  hold.resolve();
  app.exec = at.exec;
  view.refresh(cx, true);
  await settle();
  assert.equal(view.form.input.value(), "keep the draft");
  go(root);
  type("already typing");
  await settle();
  assert.equal(view.form.input.value(), "already typing");
  go(join(root, "dir"));
  type("replace it");
  type("");
  await settle();
  assert.equal(view.form.input.value(), "", "a deliberate clear during the read wins too");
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
  assert.equal(view.form.input.value(), "");
  type("same text");
  hold.resolve();
  await until(() => !view.writes.running.size, "the commit finishes");
  await settle();
  assert.equal(git("log", "-1", "--format=%s").trim(), "same text");
  assert.equal(view.form.input.value(), "same text");
  app.panes[0].cwd = app.focused.cwd = join(root, "dir");
  view.render(cx);
  await settle();
  assert.equal(view.form.input.value(), "");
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
    await until(() => !view.loading, "new folder");
  };
  type("mine");
  get("commit").$on_click({}, cx);
  await started.promise;
  await visit(away ? other.root : join(root, "dir"));
  hold.resolve();
  await until(() => !view.writes.running.size, "the commit finishes");
  await settle();
  assert.equal(git("show", "HEAD:extra"), "hook\n");
  assert.equal(git("show", ":extra"), "independent\n");
  if (away) {
    assert.equal(view.note, null);
    await visit(root);
    await settle();
  }
  assert.equal(view.form.input.value(), "");
  assert.match(view.note, /The commit was made/);
  assert.ok(existsSync(view.note.match(/separate index is in (.*)\.$/)[1]));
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
  assert.equal(view.root, nested);
  renameSync(join(nested, ".git"), join(root, ".git", "saved"));
  view.commit(cx);
  await settle();
  assert.deepEqual([git("rev-list", "--all"), git("ls-files"), view.form.input.value()], ["", "", ""]);
  assert.match(view.note, /Cannot commit/);
  renameSync(join(root, ".git", "saved"), join(nested, ".git"));
  view.refresh(cx, true);
  await settle();
  assert.deepEqual([view.root, view.form.input.value()], [nested, "my draft"]);
});

test("a staged file shows, also after a thousand others", async () => {
  const { root, git, write, at } = repo();
  for (let i = 0; i < 1001; i++) writeFileSync(join(root, `n${String(i).padStart(4, "0")}`), "");
  write("zz", "z");
  git("add", "zz");
  const { view } = await openPanel(at);
  assert.deepEqual([view.group(), view.files[0].path], ["staged", "zz"]);
});

test("Space goes on in the same group, so that a second one does not take the file back", async () => {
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
});

test("quick presses wait for each other, in order. Other actions do not wait", async () => {
  const { root, git, write, status, at } = repo(), other = repo();
  for (const name of ["m", "n", "o", "p"]) write(name, name);
  const { view, settle, key, cursor } = await openPanel(at);
  key("down");
  for (let i = 0; i < 3; i++) key("space");
  assert.equal(cursor(), "changes:m", "past the ones that wait");
  view.form.message = "no";
  view.commit(cx);
  key("backspace");
  key("shift-space");
  await settle();
  assert.deepEqual([status(), git("log", "--format=%s").trim(), app.overlays], [["?? m", "A  n", "A  o", "A  p"], "first", []]);
  // They wait for a commit too. One that fails does not stop the others, and its error stays.
  write(".git/hooks/pre-commit", "#!/bin/sh\necho Passed\necho bad >&2\nexit 1\n");
  chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  view.render(cx); // The button now shows the three staged files.
  view.commit(cx);
  assert.equal(view.doing, "commit changes");
  view.toggleStaged(view.files.find((f) => f.path === "m"), cx);
  await settle();
  assert.deepEqual([status(), view.note], [["A  m", "A  n", "A  o", "A  p"], "Cannot commit changes\nPassed\nbad"]);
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
  const button = () => texts(find(view.render(cx), "commit"))[0], loaded = () => until(() => !view.loading, "the panel reads");
  const visit = async (cwd) => { app.panes[0].cwd = app.focused.cwd = cwd; view.refresh(cx); await loaded(); };
  const start = async () => { view.form.message = "slow"; view.commit(cx); await until(() => end, "the commit"); };
  await start();
  await visit(other.root);
  assert.deepEqual([view.root, button(), view.files.map((f) => f.key)], [other.root, "Commit all", ["changes:a"]]);
  key("space");
  await settle();
  assert.deepEqual(other.status(), ["M  a"], "the other checkout does not wait");
  // Another folder of the same checkout is another visit.
  await visit(join(root, "dir"));
  assert.deepEqual([view.root, button()], [root, "Committing…"]);
  view.form.message = "second";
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
  assert.equal(git("diff", "--cached", "--name-only"), "", "the commit that runs has its own index and the stage request still waits");
  end();
  await settle();
  assert.deepEqual([view.note, status()], ["Cannot commit changes\nbad", ["M  a"]]);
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
  const { view, settle } = await openPanel(slow), shown = () => [view.note, view.form.input.value()], failed = ["Cannot commit changes\nbad", "fix: mine\n\nbody"];
  const go = (cwd) => { app.panes[0].cwd = app.focused.cwd = cwd; view.refresh(cx); };
  const visit = async (cwd) => { go(cwd); await settle(); };
  const type = (text) => { view.form.input.type(text, cx); };
  const start = async () => { end = null; type(failed[1]); view.commit(cx); await until(() => end, "the commit"); };
  const fail = async () => { end(); await until(() => !view.writes.running.size, "the commit fails"); };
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
    await until(() => !view.writes.running.size, "the commit fails");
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
  view.questions.amend(last, cx);
  await until(() => app.overlays.length, "a question");
  end = null;
  view.command(app.overlays[0].props.command.name.replace("workbench-changes.", ""), cx);
  await until(() => end, "the amend");
  await visit(other.root);
  await fail();
  await visit(root);
  assert.deepEqual(shown(), ["Cannot amend the last commit\nbad", "better"]);
  app.exec = at.exec;
  view.commit(cx);
  await settle();
  await visit(other.root);
  await visit(root);
  assert.deepEqual([shown(), git("log", "-1", "--format=%s").trim()], [[null, ""], "better"]);
});

test("Amend stays on the branch shown when its question opened", async () => {
  const { git, at } = repo();
  git("branch", "other");
  const { view, type, settle } = await openPanel(at), [last] = (await history(at, 1)).commits;
  type("better");
  view.questions.amend(last, cx);
  await until(() => app.overlays.length, "a question");
  git("symbolic-ref", "HEAD", "refs/heads/other");
  view.command(app.overlays[0].props.command.name.replace("workbench-changes.", ""), cx);
  await settle();
  assert.equal(git("log", "--all", "--format=%s"), "first\n");
  assert.match(view.note, /branch changed/);
  assert.equal(view.form.input.value(), "better");
});

test("a merge that keeps all of this side has no change, and needs its commit", async () => {
  const { git, write, at } = repo();
  git("switch", "-qc", "side");
  write("a", "side");
  git("commit", "-qam", "side");
  git("switch", "-q", "main");
  git("merge", "-q", "--no-commit", "-s", "ours", "side");
  const { view, settle } = await openPanel(at), button = () => find(view.render(cx), "commit");
  view.form.input.type("merge", cx);
  assert.deepEqual([view.files, button().$disabled], [[], false]);
  button().$on_click({}, cx);
  await settle();
  assert.deepEqual([git("log", "-1", "--format=%s %p").trim().split(" ").length, view.note], [3, null]);
  view.form.input.type("more", cx);
  assert.equal(button().$disabled, true, "the merge is done");
});

test("without a change, the button is off. An error shows its last lines, and all of them in the tooltip", async () => {
  const { root, write, at } = repo();
  const { view, settle, get } = await openPanel(at), button = () => find(view.render(cx), "commit"), note = () => find(view.render(cx), "changes-note");
  view.form.input.type("fix: a", cx);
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
  assert.equal(note().$tooltip, ["Cannot commit changes", ...all].join("\n"));
  const output = () => get("changes-note-output");
  assert.deepEqual([texts(note())[0], texts(output())], ["Cannot commit changes", ["…", ...all.slice(-10)]]);
  assert.equal(output().$track_scroll.at, 10, "the end shows");
  // The button goes away with the note. After a press of the pointer the terminal has the keyboard, and else the list gets it.
  app.keyboard = "button";
  get("changes-note-close").$on_click({}, cx);
  assert.deepEqual([note(), view.form.input.value(), app.keyboard], [undefined, "fix: a", "list"], "the message stays for the next try");
  // The question says what a new file with later edits loses.
  write("n", "staged");
  await stage(at, changes("n", "U"));
  write("n", "later");
  view.questions.discard(staged("n", "A"), cx);
  await until(() => app.overlays.length, "a question");
  assert.equal(app.overlays[0].props.detail, "No commit has this file. Only the version in the folder goes to the Trash, and the staged version is lost.");
});

test("the row of the branch pushes the commits, also with no changed file, and the form opens the dialog for the changed ones", async () => {
  const { root, git, write, at } = repo(), remote = `${root} remote.git`;
  git("clone", "-q", "--bare", root, remote);
  git("remote", "add", "origin", remote);
  git("fetch", "-q");
  const { view, settle, get } = await openPanel(at), look = async () => { view.refresh(cx, true); await settle(); };
  const parts = () => ["changes-pull", "changes-push", "changes-finish"].filter((id) => get(id));
  assert.deepEqual([texts(get("changes-branch-name")), parts(), texts(get("changes-push")), get("changes-push").$tooltip], [["main"], ["changes-push"], ["Publish branch"], "Publish main to origin as a new branch"]);
  assert.match(get("changes-branch-name").$tooltip, /No upstream branch yet/);
  git("branch", "-qu", "origin/main");
  await look();
  assert.match(get("changes-branch-name").$tooltip, /Follows origin\/main/);
  git("commit", "-qm", "one", "--allow-empty");
  git("commit", "-qm", "two", "--allow-empty");
  await look();
  assert.deepEqual([view.files, parts(), texts(get("changes-push")), get("changes-push").$tooltip], [[], ["changes-push"], ["Push ↑2"], "Push 2 commits to origin/main"]);
  app.layout = { children: [{ id: "sidebar", hidden: true }] };
  // The bar beside a closed sidebar answers. At the start of the app it can miss the first command.
  let ready, asks;
  const waits = { ...cx, spawn: (fn) => { asks = fn(waits); }, sleep: () => new Promise((resolve) => { ready = resolve; }) };
  Object.assign(app, { deaf: true, keyboard: "push" });
  get("changes-push").$on_mouse_down.left({}, waits); // it ends outside the button
  get("changes").$on_key_down({}, waits);
  get("changes-push").$on_click({}, waits);
  const first = asks;
  app.layout = null;
  get("changes-push").$on_click({}, waits);
  assert.deepEqual([app.runs, app.taken, app.keyboard], [[["workbench-spaces.git"]], null, "list"], "a second click does nothing, and the button goes away with the commits, so the list has the keyboard");
  app.deaf = false;
  ready();
  await until(() => app.runs.length > 1);
  ready();
  await first;
  const { at: asked, ...request } = app.taken;
  assert.deepEqual([request, asked <= Date.now(), app.runs], [{ path: root, branch: "main", upstream: "origin/main", op: "push" }, true, [["workbench-spaces.git"], ["workbench-spaces.git"]]]);
  // The button for the files is in the form, beside the other one.
  app.layout = null;
  app.runs = [];
  write("a", "changed");
  await look();
  assert.deepEqual([parts(), find(get("changes-branch"), "changes-finish"), texts(get("changes-finish"))], [["changes-push", "changes-finish"], undefined, ["Commit changes…"]]);
  get("changes-finish").$on_mouse_down.left({}, cx);
  get("changes-finish").$on_click({}, cx);
  assert.deepEqual([app.taken.path, app.runs], [root, [["pane.focus", { pane: "p1" }], ["workbench-spaces.finish"]]], "a click leaves the keyboard in the terminal");
  assert.equal("message" in app.taken, false, "nothing was typed");
  await new Promise((resolve) => setTimeout(resolve, 20));
  // Without an answer, the request does not stay for later, and the user hears about it.
  Object.assign(app, { deaf: true, runs: [] });
  get("changes-push").$on_click({}, cx);
  await until(() => app.notices.length, "a message");
  assert.deepEqual([app.notices[0].title, app.runs.length, app.shared["workbench-changes.git"]], ["The sidebar did not answer", 8, null]);
  app.deaf = false;
  // Another folder is on screen before the panel knows it: a click there does nothing.
  const finish = get("changes-finish");
  app.panes[0].cwd = app.focused.cwd = "/other";
  app.runs = [];
  finish.$on_click({}, cx);
  assert.deepEqual(app.runs, []);
});

test("the dialog gets the message of the field, which stays until the dialog commits with it", async () => {
  const { write, at } = repo();
  write("a", "changed");
  const { view, get, type } = await openPanel(at), field = () => view.form.input.value();
  const ask = async () => {
    get("changes-finish").$on_click({}, cx);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return app.taken;
  };
  const committed = (request) => { app.shared["workbench-changes.committed"] = request.at; view.command("refresh", cx); };
  type("fix: a\n\nbody");
  const first = await ask();
  assert.deepEqual([first.message, field()], ["fix: a\n\nbody", "fix: a\n\nbody"]);
  view.refresh(cx, true);
  assert.equal(field(), "fix: a\n\nbody", "the dialog can be closed without a commit");
  committed(await ask());
  assert.equal(field(), "");
  // The user can write the next message while the commit runs, and an old answer counts for no later request.
  type("fix: b");
  const second = await ask();
  view.command("refresh", cx);
  assert.equal(field(), "fix: b");
  type("fix: c");
  committed(second);
  assert.equal(field(), "fix: c");
});

test("the row of the branch says why a push cannot go, and on another machine it has no buttons", async () => {
  const { root, git, write, at } = repo(), remote = `${root} remote.git`;
  git("commit", "-qm", "theirs", "--allow-empty");
  git("clone", "-q", "--bare", root, remote);
  git("remote", "add", "origin", remote);
  git("fetch", "-q");
  git("branch", "-qu", "origin/main");
  git("reset", "-q", "--hard", "HEAD~1");
  git("commit", "-qm", "ours", "--allow-empty");
  write("a", "changed");
  const { view, settle, get } = await openPanel(at);
  assert.deepEqual([texts(get("changes-pull")), texts(get("changes-push")), get("changes-push").$disabled, get("changes-push").$tooltip], [["Pull ↓1"], ["Push ↑1"], true, "Pull first: origin/main has 1 commit this branch lacks"]);
  assert.equal(get("changes-push").$on_click, undefined);
  view.on = "vps";
  assert.deepEqual([texts(get("changes-behind")), texts(get("changes-ahead")), ...["pull", "push", "actions", "finish"].map((id) => get(`changes-${id}`))], [["↓1"], ["↑1"], undefined, undefined, undefined, undefined]);
  // A local branch as the upstream has no remote to push to.
  git("branch", "-q", "base", "HEAD~1");
  git("branch", "-qu", "base");
  view.refresh(cx, true);
  await settle();
  assert.deepEqual([get("changes-push").$disabled, get("changes-push").$tooltip], [true, "The upstream is not a remote branch."]);
  // A new branch from origin/main follows it. One click must not change main.
  git("switch", "-qc", "feat", "--track", "origin/main");
  git("commit", "-qm", "mine", "--allow-empty");
  view.refresh(cx, true);
  await settle();
  assert.deepEqual([get("changes-push").$disabled, get("changes-push").$tooltip], [true, "The upstream, origin/main, has a different branch name. Push it in a terminal."]);
  git("switch", "-q", "--detach");
  view.refresh(cx, true);
  await settle();
  assert.deepEqual([texts(get("changes-branch-name")), get("changes-push"), get("changes-finish")], [["No branch"], undefined, undefined]);
});
