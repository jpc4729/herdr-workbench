#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, element, fakeHerdr, find, text } from "../../support/herdr.mjs";

// Exercise the controls Herdr renders, including changes made without the mouse.
const app = {};
fakeHerdr(app, {
  // This list keeps its function, so that a test can say which rows are in view.
  v_virtual_list: (id, count, sizes, key, draw) => Object.assign(element(id), { count, sizes, key, draw }),
  theme: () => ({ dim: "dim", foreground: "foreground" }), checking: () => !app.viewport, settings: () => ({ zoom: 3 }),
});
const { default: Finish } = await import("../../../../herdr-app/mods/finish/main.js");
const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({}) };
const command = "workbench-spaces.finish-abcd1-confirmed";
function dialog(fields = {}) {
  const props = {
    command: { name: command }, overlay: "review", path: "~/aspen", branch: "main", target: "origin/main", remote: "origin",
    files: 2, staged: 1, untracked: 1, all: true, ahead: 2, upstream: "origin/main",
    entries: [{ path: "src/search.ts", staged: true }, { path: "test/new.ts", untracked: true }], ...fields,
  };
  Object.assign(app, { props, shared: {}, runs: [], closed: [] });
  const view = new Finish();
  view.init(props, cx);
  const render = () => view.render(cx);
  const control = (id) => find(render(), id);
  const inputs = () => all(render()).filter((el) => el.$state).map((el) => el.$state);
  return { render, control, inputs, select: (id) => control(id).$on_change(true, cx) };
}

test("the smallest review still leaves room for a field and the action buttons", () => {
  const { render } = dialog();
  app.viewport = { width: 780, height: 345 };
  try {
    const root = render();
    assert.ok(find(root, "cancel") && find(root, "confirm"));
    const paths = find(root, "paths");
    assert.equal(paths.$min_h, paths.$h, "the list keeps its height");
    app.viewport.height = 660;
    assert.equal(render().$p, root.$p, "the open dialog stays short when the window grows");
  } finally {
    delete app.viewport;
  }
});

test("a short review scrolls the files and fields while keeping the buttons outside the scroll area", () => {
  const { control, inputs, select } = dialog();
  const form = control("review-form");
  assert.ok(form?.$overflow_y_scrollbar);
  assert.ok(find(form, "finish-files"));
  assert.equal(find(form, "confirm"), undefined);
  assert.equal(find(form, "cancel"), undefined);
  inputs()[0].emit("focus", cx);
  assert.equal(form.$track_scroll.at, 3);
  select("pr");
  assert.equal(form.$track_scroll.at, 1);
  inputs()[1].emit("focus", cx);
  assert.equal(form.$track_scroll.at, 4);
  inputs()[0].emit("focus", cx);
  assert.equal(form.$track_scroll.at, 3);
});

test("editing a review reads only the file rows Herdr asks to draw", () => {
  const reads = [];
  const entries = Array.from({ length: 1000 }, (_, i) => ({
    get path() { reads.push(i); return `src/line\n${i}`; },
    staged: i === 997, untracked: i === 999,
  }));
  const { control, inputs, select } = dialog({ entries, files: entries.length });
  select("staged");
  inputs()[0].type("fix: search", cx);
  const list = control("finish-files");
  assert.equal(reads.length, 0);
  assert.equal(list.count, 1000);
  assert.equal(list.sizes, 20);
  const rows = list.draw({ start: 997, end: 1000 });
  assert.deepEqual(reads, [997, 998, 999]);
  assert.equal(list.key(997), "src/line\n997");
  assert.deepEqual(rows.map(text), ["src/line\\n997 Staged", "src/line\\n998 Unstaged", "src/line\\n999 Untracked"]);
  assert.equal(rows[2].$tooltip, "src/line\\n999");
  assert.deepEqual(rows.map((row) => row.kids[0].$text_color), ["foreground", "dim", "dim"]);
  select("push");
  assert.equal(control("finish-files").draw({ start: 998, end: 999 })[0].kids[0].$text_color, "foreground");
});

test("only a named action with a message can confirm, once", () => {
  const { control, inputs, render, select } = dialog();
  assert.match(text(render()), /Commit changes.*main.*2 files.*1 staged.*1 untracked/);
  assert.match(control("finish-files").draw({ start: 0, end: 2 }).map(text).join(" "), /src\/search.ts.*Staged.*test\/new.ts.*Untracked/);
  assert.ok(["staged", "push", "pr"].every((id) => !control(id).$checked));
  assert.ok(control("confirm").$disabled);
  select("push");
  assert.match(text(render()), /origin\/main.*2.*unpushed/);
  assert.equal(inputs().length, 1);
  for (const value of [" ", "one\0two"]) {
    inputs()[0].type(value, cx);
    assert.ok(control("confirm").$disabled);
    control("confirm").$on_click();
  }
  inputs()[0].type("  fix: search  ", cx);
  const button = control("confirm");
  assert.equal(button.$disabled, false);
  assert.match(text(button), /Commit all and push to main/);
  assert.equal(button.$tooltip, "Commit all and push to main (⌘↵)");
  button.$on_click();
  button.$on_click();
  assert.deepEqual(app.runs, [[command]]);
  assert.deepEqual(app.closed, ["review"]);
  assert.deepEqual(app.shared["workbench-spaces.finish"], { command: "finish-abcd1-confirmed", action: "push", message: "fix: search" });
});

test("the message can have more lines, and Cmd+Enter confirms without the line break of that key", () => {
  const { inputs, render, select } = dialog();
  const [message] = inputs();
  message.type("fix: search\n\nKeep the filters.", cx);
  message.emit("submit", cx, { secondary: true });
  assert.deepEqual(app.runs, [], "no action is chosen yet");
  select("push");
  assert.match(text(render()), /first line is the subject/);
  message.emit("submit", cx, { secondary: false });
  assert.deepEqual(app.runs, [], "Enter alone only adds a line");
  // Herdr puts a line break at the cursor before it tells of the key.
  message.type("fix:\n search\n\nKeep the filters.", cx, 5);
  message.emit("submit", cx, { secondary: true });
  assert.deepEqual(app.runs, [[command]]);
  assert.equal(app.shared["workbench-spaces.finish"].message, "fix: search\n\nKeep the filters.");
});

test("A first push warns about earlier commits even without a tracked count", () => {
  const { render, select } = dialog({ ahead: 0, upstream: null });
  select("push");
  assert.match(text(render()), /earlier.*commits/);
});

test("PR requires a valid new branch and explains the move, push, base, backup and title", () => {
  const { control, inputs, render, select } = dialog({ rule: { pattern: "fix/.+-.+", help: "Use fix/ and two words." } });
  select("pr");
  assert.equal(inputs().length, 2);
  inputs()[1].type("fix: search", cx);
  for (const [name, why] of [["", ""], ["bad", "Use fix/ and two words."], ["fix/a b-c", "A branch name has no spaces."]]) {
    inputs()[0].type(name, cx);
    assert.ok(control("confirm").$disabled);
    assert.ok(text(render()).includes(why));
  }
  inputs()[0].type("fix/restore-search", cx);
  assert.match(text(render()), /PR title.*origin\/fix\/restore-search.*main.*backup/is);
  assert.equal(control("confirm").$disabled, false);
  control("confirm").$on_click();
  assert.equal(app.shared["workbench-spaces.finish"].branch, "fix/restore-search");
  assert.equal(app.shared["workbench-spaces.finish"].action, "pr");
});

test("without a rule of the profile, each good Git name works, and a rule that cannot be read stops the PR", () => {
  const { control, inputs, select } = dialog({ rule: null });
  select("pr");
  inputs()[1].type("fix: search", cx);
  inputs()[0].type("Any_name", cx);
  assert.equal(control("confirm").$disabled, false);
  const broken = dialog({ rule: { error: "No rule." } });
  broken.select("pr");
  broken.inputs()[1].type("fix: search", cx);
  broken.inputs()[0].type("Any_name", cx);
  assert.ok(broken.control("confirm").$disabled);
  assert.match(text(broken.render()), /No rule\./);
});

test("switching back to staged keeps the commit local and drops the branch field", () => {
  const { control, inputs, render, select } = dialog();
  select("pr");
  inputs()[0].type("fix/restore-search", cx);
  inputs()[1].type("fix: search", cx);
  select("staged");
  assert.equal(inputs().length, 1);
  assert.match(text(render()), /local only/i);
  control("confirm").$on_click();
  assert.deepEqual(app.shared["workbench-spaces.finish"], { command: "finish-abcd1-confirmed", action: "staged", message: "fix: search" });
});

test("unavailable actions have reasons and no fallback to publication", () => {
  const blocked = dialog({ staged: 0, pushBlock: "Upstream deleted", prBlock: "No GitHub remote" });
  assert.match(text(blocked.render()), /No staged changes.*Upstream deleted.*No GitHub remote/);
  for (const id of ["staged", "push", "pr"]) {
    assert.ok(blocked.control(id).$disabled);
    const hint = blocked.control(id).kids.at(-1);
    assert.equal(hint.$tooltip, text(hint), "the truncated reason needs its own hover target");
    blocked.select(id);
    assert.ok(!blocked.control(id).$checked);
  }
  const staged = dialog({ all: false });
  assert.ok(staged.control("push").$disabled && staged.control("pr").$disabled && !staged.control("staged").$disabled);
  const push = dialog({ staged: 0, prBlock: "Publish the base branch first." });
  assert.ok(push.control("staged").$disabled && !push.control("push").$disabled && push.control("pr").$disabled);
  assert.deepEqual(app.runs, []);
});

test("Esc and Cancel close the review without confirming, even with a valid message", () => {
  for (const cancel of [true, false]) {
    const { control, inputs, render, select } = dialog();
    select("push");
    inputs()[0].type("fix: search", cx);
    render().$on_key_down({ key: "enter", is_held: true }, cx);
    if (cancel) control("cancel").$on_click();
    else render().$on_key_down({ key: "escape" }, cx);
    assert.deepEqual(app.closed, ["review"]);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.shared, {});
  }
});

test("an expired review explains why it cannot run", () => {
  const { render, control, select, inputs } = dialog({ expires: Date.now() - 1 });
  select("push");
  inputs()[0].type("fix: search", cx);
  assert.match(text(render()), /expired/i);
  assert.ok(control("confirm").$disabled);
  control("confirm").$on_click();
  assert.deepEqual(app.runs, []);
});
