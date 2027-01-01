#!/usr/bin/env node
// The Git panel over real repositories. Drive it with the keyboard and row buttons.
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { app, Changes, changes, cx, openPanel, repo, staged } from "../../support/hosts/changes.mjs";
import { all, find, texts, until } from "../../support/herdr.mjs";
const { stage } = await import("../../../../herdr-app/mods/changes/data/stage.js");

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
  assert.equal(view.checkout.preview.open, "staged:a", "the preview follows the file");
  await press("home");
  await press("space", { is_held: true });
  assert.deepEqual(status(), ["?? n", "M  a"], "a held key does nothing");
  await press("space");
  assert.deepEqual(status(), [" M a", "?? n"]);
  // The buttons show for the row under the pointer, also in a list that scrolled.
  const move = (y) => find(view.render(cx), "changes-rows").$on_window_mouse_move({ local_position: { x: 9, y }, bounds: { width: 300, height: 120 } }, cx);
  const scroll = (to) => { const list = find(view.render(cx), "changes-rows"); app.scrolled = to; list.$on_scroll_wheel({}, cx); };
  const icon = (id) => find(view.render(cx), id);
  const counts = (key) => texts(icon(`change-${key}`)).slice(3);
  move(38);
  assert.deepEqual([view.list.hovered, counts("changes:a")], ["changes:a", []], "the buttons take the place of the counts");
  move(66);
  assert.deepEqual([view.list.hovered, counts("changes:a")], ["changes:n", ["+1", "−1"]]);
  scroll(22);
  move(38);
  assert.equal(view.list.hovered, "changes:n");
  scroll(0);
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
  view.checkout.refresh(cx, true);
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
  view.checkout.asked.pending.until = Date.now() - 1;
  await answer();
  assert.deepEqual([status(), view.checkout.writes.note], [["M  a"], "The question expired. Nothing changed."]);

  // Enter opens the diff in the space's tab, and the next one comes in the same tab.
  await press("enter");
  assert.deepEqual(app.runs, [["tab.new", { mod: "workbench-changes", props: { part: "diff", space: "s1" }, name: "a (staged)", space: "s1" }]]);
  const shown = () => app.shared["workbench-changes.diff"].s1.target;
  assert.deepEqual(shown(), { root, on: null, cwd: root, file: { group: "staged", path: "a", status: "M", fresh: false } });
  app.spaces[0].tabs.push({ id: "t3", name: "a (staged)" });
  app.panes.push({ pane: "d1", mod: "workbench-changes", tab: "t3" });
  await press("down");
  await press("right");
  await until(() => view.checkout.history.commits, "the history");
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
  assert.deepEqual([status(), git("log", "--format=%s").trim(), view.checkout.writes.note], [[], "first", null]);
  // The question counts what Git has now, not what the panel saw.
  write("late", "late");
  git("add", "late");
  view.actions.amend(view.checkout.history.commits[0], cx);
  await until(() => app.overlays.length === 4, "a question");
  assert.match(app.overlays[3].props.detail, /^1 staged file goes into it/);
  view.checkout.asked.pending = null;
  git("rm", "-qf", "late");
  view.checkout.refresh(cx, true);
  await settle();
  assert.equal(history("history-amend").$disabled, true, "nothing to add");

  // Up in the empty field brings the earlier messages, and Down goes back.
  const message = () => find(view.render(cx), "commit-message");
  write("a", "x\n");
  git("commit", "-qam", "second\n\nbody");
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual(app.bound.map(({ keystroke, context }) => [keystroke, context]), [["up", "WorkbenchCommit > Input"], ["down", "WorkbenchCommit > Input"]]);
  app.propagated = 0;
  const arrow = (name) => message().$on_action[`WorkbenchCommit.${name}`]({}, cx);
  arrow("up");
  await until(() => view.checkout.draft.input.value(), "a message");
  assert.deepEqual([view.checkout.draft.input.value(), message().$key_context], ["second\n\nbody", "WorkbenchCommit"]);
  arrow("up");
  assert.equal(view.checkout.draft.input.value(), "first");
  arrow("up");
  assert.equal(view.checkout.draft.input.value(), "first", "the oldest stays");
  arrow("down");
  arrow("down");
  assert.equal(view.checkout.draft.input.value(), "");
  const type = (text) => view.checkout.draft.input.type(text, cx);
  type("mine");
  arrow("up");
  assert.deepEqual([view.checkout.draft.input.value(), message().$key_context, app.propagated], ["mine", undefined, 1], "a text of the user stays");

  // Cmd+Enter commits all lines. A working agent in the checkout, also one without a pane, asks first.
  write("a", "y\n");
  type("fix: y\n\nline two");
  view.checkout.draft.input.emit("submit", cx, { secondary: false });
  await settle();
  assert.equal(git("log", "-1", "--format=%s").trim(), "second");
  app.terminals = [{ address: "t9", state: "live", status: "working", cwd: `${root}/dir`, title: "helper" }, { address: "t8", state: "live", status: "working", cwd: `${root}-other`, title: "elsewhere" }, { address: "vps/t7", machine: "vps", state: "live", status: "working", cwd: root, title: "remote" }];
  const asks = app.overlays.length;
  view.checkout.draft.typing = true;
  view.checkout.draft.input.emit("submit", cx, { secondary: true });
  await settle();
  assert.equal(app.overlays.length, asks + 1);
  const { props: warned } = app.overlays.at(-1);
  assert.deepEqual([warned.title, warned.lines, warned.verb], ["Commit while 1 agent works here?", ["An agent, “helper”, is working"], "Commit anyway"]);
  assert.equal(git("log", "-1", "--format=%s").trim(), "second", "nothing before the answer");
  view.command("focus", cx);
  assert.equal(app.keyboard, view.checkout.draft.input, "the keyboard goes back to the message");
  await answer();
  assert.deepEqual([git("log", "-1", "--format=%B").trim(), view.checkout.draft.input.value(), status()], ["fix: y\n\nline two", "", []]);
  app.terminals = [];
  // Undo brings the message back.
  history("history-undo").$on_click({}, cx);
  await answer();
  assert.deepEqual([git("log", "-1", "--format=%s").trim(), view.checkout.draft.input.value(), status()], ["second", "fix: y\n\nline two", ["M  a"]]);
  // A failed action says why.
  chmodSync(join(root, ".git"), 0o555);
  await press("home");
  view.command("focus", cx);
  app.keyboard = "list";
  await press("home");
  await press("space");
  chmodSync(join(root, ".git"), 0o755);
  assert.match(view.checkout.writes.note, /^Cannot unstage “a”: /);
});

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
  view.checkout.files.push(letters("dir/b", "changes", "D"));
  assert.ok(!labels("dir/b", "staged", "M").includes("Open file"), "a staged file that is gone from the folder");
  view.checkout.files.pop();
  assert.deepEqual(labels("nested/", "changes", "U"), ["Open the diff in a tab", "Stage", "Copy path", "Discard changes…"]);
  // As in Herdr, the press goes to the row and then to the panel around it. The diff and the keyboard stay.
  const rightClick = (row) => {
    app.keyboard = null;
    get("changes-files").$on_item_secondary_click(row, {}, cx);
    get("changes-body").$on_mouse_down.right({}, cx);
  };
  const send = async (command) => { view.command("focus", cx); view.command(command.replace("workbench-changes.", ""), cx); await settle(); };
  const { open } = view.checkout.preview;
  rightClick("#staged");
  assert.equal(app.overlays.length, 0, "a title has none");
  rightClick("changes:a");
  const file = menu().choose("Open file");
  assert.deepEqual([file.slice(0, 20), JSON.parse(file.slice(20))], ["workbench-tabs.open:", { path: `${root}/a`, on: null, space: "s1" }]);
  view.command("focus", cx);
  assert.deepEqual([app.keyboard, view.checkout.preview.open], [null, open]);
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
  view.checkout.writes.running.set(view.checkout.id(), { what: "stage “b”", waiting: [] });
  view.command(late.replace("workbench-changes.", ""), cx);
  view.checkout.writes.running.clear();
  cx.notify();
  assert.deepEqual([app.overlays, view.checkout.writes.note], [[], "Git still works on another change. Try again after it."]);
  rightClick("changes:a");
  const stage = menu().choose("Stage");
  await send(stage);
  assert.deepEqual([status(), app.keyboard], [["M  a", "M  dir/b"], null]);
  // The row is gone by now.
  await send(stage);
  assert.deepEqual([status(), view.checkout.writes.note], [["M  a", "M  dir/b"], "The list changed, so nothing happened."]);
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
  assert.deepEqual([app.overlays, view.checkout.writes.note], [[], "The list changed, so nothing happened."]);
  view.checkout.refresh(cx);
  await settle();
  await send(discard);
  assert.deepEqual([app.overlays, view.checkout.writes.note, other.status()], [[], "The list changed, so nothing happened.", ["M  a"]]);
});

test("a staged file shows, also after a thousand others", async () => {
  const { root, git, write, at } = repo();
  for (let i = 0; i < 1001; i++) writeFileSync(join(root, `n${String(i).padStart(4, "0")}`), "");
  write("zz", "z");
  git("add", "zz");
  const { view } = await openPanel(at);
  assert.deepEqual([view.checkout.group(), view.checkout.files[0].path], ["staged", "zz"]);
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
  view.checkout.draft.message = "no";
  view.actions.commit(cx);
  key("backspace");
  key("shift-space");
  await settle();
  assert.deepEqual([status(), git("log", "--format=%s").trim(), app.overlays], [["?? m", "A  n", "A  o", "A  p"], "first", []]);
  // They wait for a commit too. One that fails does not stop the others, and its error stays.
  write(".git/hooks/pre-commit", "#!/bin/sh\necho Passed\necho bad >&2\nexit 1\n");
  chmodSync(join(root, ".git/hooks/pre-commit"), 0o755);
  view.render(cx); // The button now shows the three staged files.
  view.actions.commit(cx);
  assert.equal(view.checkout.doing, "commit changes");
  view.actions.toggleStaged(view.checkout.files.find((f) => f.path === "m"), cx);
  await settle();
  assert.deepEqual([status(), view.checkout.writes.note], [["A  m", "A  n", "A  o", "A  p"], "Cannot commit changes\nPassed\nbad"]);
  // A visit to another checkout drops what waits, also before the panel sees the visit.
  for (const [seen, left] of [[true, ["?? m", "A  n", "A  o", "A  p"]], [false, ["?? m", "?? n", "A  o", "A  p"]]]) {
    key("home");
    for (let i = 0; i < 3; i++) key("space");
    app.panes[0].cwd = app.focused.cwd = other.root;
    if (seen) view.checkout.refresh(cx);
    await settle();
    assert.deepEqual([status(), view.checkout.root, view.checkout.writes.note, other.status()], [left, other.root, null, []]);
    app.panes[0].cwd = app.focused.cwd = root;
    view.checkout.refresh(cx);
    await settle();
  }
});

test("without a change, the button is off. An error shows its last lines, and all of them in the tooltip", async () => {
  const { root, write, at } = repo();
  const { view, settle, get } = await openPanel(at), button = () => find(view.render(cx), "commit"), note = () => find(view.render(cx), "changes-note");
  view.checkout.draft.input.type("fix: a", cx);
  assert.equal(button().$disabled, true, "nothing to commit");
  write("a", "changed");
  view.checkout.refresh(cx, true);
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
  assert.deepEqual([note(), view.checkout.draft.input.value(), app.keyboard], [undefined, "fix: a", "list"], "the message stays for the next try");
  // The question says what a new file with later edits loses.
  write("n", "staged");
  await stage(at, changes("n", "U"));
  write("n", "later");
  view.actions.discard(staged("n", "A"), cx);
  await until(() => app.overlays.length, "a question");
  assert.equal(app.overlays[0].props.detail, "No commit has this file. Only the version in the folder goes to the Trash, and the staged version is lost.");
});
