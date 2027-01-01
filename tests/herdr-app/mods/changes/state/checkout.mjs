#!/usr/bin/env node
// Refresh, redraw and checkout selection in the Git panel, with a controlled clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, Changes, cx, focus, openPanel, reset } from "../../../support/hosts/changes.mjs";
import { keepChanging, onClock, panel, pauses, refreshes } from "../../../support/clock.mjs";
import { counted, find, texts } from "../../../support/herdr.mjs";
const { READ } = await import("../../../../../herdr-app/mods/changes/model/git.js");

const privateDir = (cwd) => cwd + "/.git/index.workbench.abcdef";
const fakeIndex = (args, cwd) => args[1]?.includes("mktemp -d") ? privateDir(cwd) : "";

test("the panel keeps its repository and message beside a file's tab, and commits in the exact checkout", async () => {
  let commands = [];
  const exec = async (command, args, { cwd }) => {
    commands.push([cwd, ...args]);
    return { code: 0, stdout: args.includes("symbolic-ref") ? "refs/heads/main" : args.includes("--show-toplevel") ? `${cwd}\n` : args.includes("status") ? " M a\0" : fakeIndex(args, cwd), stderr: "" };
  };
  const { view, settle } = await openPanel({ root: "/worktree", exec });
  const refresh = async () => { view.checkout.refresh(cx); await settle(); };
  view.checkout.draft.message = "fix: my commit";
  focus(app.panes[1]);
  await refresh();
  assert.deepEqual([view.checkout.root, view.checkout.draft.message], ["/worktree", "fix: my commit"], "a file's tab keeps the repository and the message");
  view.actions.commit(cx);
  await settle();
  assert.deepEqual(commands.filter((args) => args.includes("commit")).map(([cwd]) => cwd), ["/worktree"], "the commit goes where the panel says");
  // Git prints one extra newline. Spaces and newlines in the checkout name stay.
  for (const folder of ["/worktree ", "/worktree\n"]) {
    app.panes[0].cwd = folder;
    focus(app.panes[0]);
    await refresh();
    assert.equal(view.checkout.root, folder);
    view.checkout.draft.message = "keep the exact checkout";
    commands = [];
    view.actions.commit(cx);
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
  assert.deepEqual(view.checkout.files.map((f) => `${f.key} ${f.status}`), ["conflicts:both !", "staged:added A", "staged:staged A", "changes:new U", "changes:staged M", "changes:gone D", "changes:edited M"]);
});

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
  assert.deepEqual([view.checkout.loading, view.checkout.error], [false, null]);
  return { view, runs: refreshes(view.checkout) };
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
  view.checkout.refresh(cx, true);
  await pass(1000);
  assert.equal(view.checkout.branch, null);
  await pass(60000);
  assert.equal(view.checkout.branch?.branch, "main");
  assert.equal(reads, 2);
}));

test("a repository that always changes refreshes 2 s after the last refresh ended", onTime(async (pass) => {
  const { runs } = await startOnClock(pass);
  const looks = counted("layout");
  const from = Date.now();
  await keepChanging(app, "/w/a", 20000, pass);
  assert.equal(runs[0].start, from, "a lone edit does not wait");
  assert.ok(runs.length > 7);
  assert.ok(pauses(runs).every((ms) => ms >= 2000 && ms <= 2100), String(pauses(runs)));
  assert.equal(looks(), runs.length, "one look at the layout for each refresh");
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
  view.checkout.draft.message = "fix: now";
  view.actions.commit(cx);
  await pass(250);
  assert.equal(view.checkout.writes.note, null);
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
  const looks = counted("layout");
  app.layout = hidden;
  await keepChanging(app, "/w/a", 30000, pass);
  app.active = false;
  await pass(500);
  app.active = true;
  await pass(1500);
  assert.equal(runs.length, 0);
  assert.ok(looks() > 10 && looks() <= 17, `${looks()} looks in 32 s`);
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
  view.checkout.draft.input.type("fix: a", cx);
  assert.deepEqual([get("commit").$disabled, get("changes-failed")], [false, undefined]);
  app.change(["/w/.git/index"]);
  assert.equal(await redraws(view, () => pass(3000)), 1, "the failure");
  assert.deepEqual(get("changes-files").$keys, ["#changes", "changes:a"]);
  assert.deepEqual([texts(get("changes-failed")), get("changes-failed").$tooltip], [["Cannot read the changes", "fatal: index file corrupt\nThis list can be out of date.", "Try again"], "fatal: index file corrupt"]);
  assert.deepEqual([get("commit").$disabled, get("commit").$tooltip], [true, "Git cannot read the changes. Try again before you commit."]);
  view.checkout.draft.input.emit("submit", cx, { secondary: true });
  await pass(1000);
  assert.deepEqual([commits, view.checkout.draft.input.value()], [[], "fix: a"]);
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
  view.actions.commit(cx);
  const { command } = app.overlays.at(-1).props;
  broken = true;
  app.change(["/w/.git/index"]);
  await pass(11000);
  view.command(command.name.replace("workbench-changes.", ""), cx);
  await pass(1000);
  assert.deepEqual([commits, view.checkout.writes.note, view.checkout.draft.input.value()], [[], "Cannot commit changes: Git cannot read the changes any more. Nothing was committed.", "fix: a"]);
}));

test("the end of a load that was drawn midway redraws, also when it finds nothing new", onTime(async (pass) => {
  const { view, runs } = await startOnClock(pass);
  const enabled = () => Boolean(find(view.render(cx), "commit").$cursor_pointer);
  view.checkout.draft.input.type("fix: a", cx);
  assert.equal(enabled(), true);
  const before = runs.length;
  assert.equal(await redraws(view, async () => {
    app.change(["/w/a"]);
    await pass(50);
    assert.equal(app.redraws, 0);
    cx.notify(); // a draw for another reason
    assert.equal(enabled(), false, "gray during the load");
    await pass(1000);
  }), 2);
  assert.deepEqual([runs.length, enabled()], [before + 1, true]);
  // The count of a new file comes with the list, so one that finds the same draws nothing.
  view.checkout.draft.input.type("", cx);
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
  assert.deepEqual([view.checkout.preview.open, selected()], ["staged:d/a", [false, true, false, false, false]]);
  const [, deleted, title, other, untracked] = list().$keys;
  for (const [key, rows] of [[other, 3], [untracked, 2], [other, 3], [deleted, 3]]) {
    app.commands = [];
    list().$on_item_click(key, cx);
    await pass(500);
    assert.deepEqual([view.checkout.preview.open, view.checkout.writes.note, view.checkout.preview.rows.length], [key, null, rows]);
  }
  list().$on_item_click(title, cx);
  assert.equal(view.checkout.preview.open, deleted, "a title is no file");
  list().$on_item_click(deleted, cx);
  assert.deepEqual([view.checkout.preview.open, selected()], [null, [false, false, false, false, false]], "a second click closes it");
  await show(Array.from({ length: 1000 }, (_, i) => ` M f${i}\0`).join(""));
  app.screen = { "changes-files": { start: 991, end: 1001 } };
  assert.deepEqual([list().kids.length, list().kids[0].$id, list().$keys.length], [10, "change-changes:f990", 1001]);
  app.screen = null;
  await show("");
  assert.equal(list(), undefined);
}));

test("a first look that fails says so and can try again, without counts of nothing", onTime(async (pass) => {
  const { view } = await startOnClock(pass), { exec } = app;
  app.exec = async (...args) => args[1].includes("status") ? { code: 128, stdout: "", stderr: "fatal: index file corrupt" } : exec(...args);
  app.panes[0].cwd = app.focused.cwd = "/other";
  assert.deepEqual(texts(find(view.render(cx), "changes-list")), ["Loading changes…"]);
  await pass(5000);
  const drawn = view.render(cx);
  assert.deepEqual(texts(find(drawn, "changes-failed")), ["Cannot read the changes", "fatal: index file corrupt", "Try again"]);
  assert.ok(!texts(drawn).some((text) => /^(0 files|\+0)$/.test(text)));
  assert.deepEqual([find(drawn, "changes-rows"), find(drawn, "changes-list")], [undefined, undefined], "the failure says it all");
}));
