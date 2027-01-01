#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, element, fakeHerdr, find, text } from "../../support/herdr.mjs";

// Exercise the controls Herdr renders, including changes made without the mouse.
const app = {};
fakeHerdr(app, {
  // This list keeps its function, so that a test can say which rows are in view.
  v_virtual_list: (id, count, sizes, key, draw) => Object.assign(element(id), { count, sizes, key, draw }),
  checking: () => app.checking ?? !app.viewport, settings: () => ({ zoom: 3 }),
});
const { default: Finish } = await import("../../../../herdr-app/mods/finish/main.js");
const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({}), timer: { after(ms, fn) { if (ms > 1000) app.expire = () => fn(cx); } } };
const command = "workbench-spaces.finish-abcd1-confirmed";
function dialog(fields = {}) {
  const props = {
    command: { name: command }, overlay: "review", path: "~/aspen", branch: "main", target: "origin/main", remote: "origin",
    files: 2, staged: 1, untracked: 1, all: true, ahead: 2, upstream: "origin/main",
    entries: [{ path: "src/search.ts", staged: "M", changes: null }, { path: "test/new.ts", staged: null, changes: "U" }], ...fields,
  };
  // Without a window, the check of the mod draws it once and starts nothing.
  Object.assign(app, { props, shared: {}, runs: [], closed: [], checking: fields.draft ? false : undefined });
  const view = new Finish();
  view.init(props, cx);
  const render = () => view.render(cx);
  const control = (id) => find(render(), id);
  const inputs = () => all(render()).filter((el) => el.$state).map((el) => el.$state);
  const option = (id) => control(`actions-${["staged", "push", "pr"].indexOf(id)}`);
  return { render, control, inputs, option, select: (id) => option(id).$on_change?.(true, cx), press: (id) => control(id).$on_click?.({}, cx) };
}

test("the smallest review still leaves room for a field and the action buttons", () => {
  app.viewport = { width: 780, height: 345 };
  try {
    const { render } = dialog();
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

test("the keys scroll the files, and leave the other keys to the form", () => {
  const { control } = dialog({ entries: Array.from({ length: 300 }, (_, i) => ({ path: `src/${i}.ts`, staged: null, changes: "M" })) }), paths = control("paths"), { $track_scroll: scroll } = control("finish-files");
  const at = ["down", "pagedown", "up", "end", "down", "home"].map((key) => { paths.$on_key_down({ key }, cx); return scroll.at; });
  assert.deepEqual([at, paths.$tab_index], [[1, 11, 10, 300, 300, 0], 0]);
  paths.$on_key_down({ key: "escape" }, { stop_propagation: () => assert.fail("Esc closes the dialog") });
});

test("editing a review reads only the file rows Herdr asks to draw", () => {
  const reads = [];
  const entries = Array.from({ length: 1000 }, (_, i) => ({
    get path() { reads.push(i); return `src/line\n${i}`; },
    staged: i === 0 ? "A" : null, changes: i === 0 || i === 998 ? "D" : i === 999 ? "U" : "M",
  }));
  const { control, inputs, select } = dialog({ entries, files: entries.length });
  select("staged");
  inputs()[0].type("fix: search", cx);
  const list = control("finish-files");
  assert.equal(reads.length, 0);
  assert.equal(list.count, 1003, "two titles, and a file with both kinds of changes is in both groups");
  const rows = list.draw({ start: 1001, end: 1003 }), name = (row) => all(row).at(-1);
  assert.deepEqual(reads, [998, 999]);
  assert.deepEqual([list.key(1), list.key(3), list.key(1002)], ["staged:src/line\n0", "changes:src/line\n0", "changes:src/line\n999"]);
  assert.deepEqual(rows.map(text), ["D src/ line\\n998", "U src/ line\\n999"]);
  assert.equal(rows[1].$tooltip, "src/line\\n999 · Untracked · Not staged");
  assert.deepEqual(list.draw({ start: 0, end: 3 }).map(text), ["Staged 1", "A src/ line\\n0", "Not staged 1,000"]);
  assert.deepEqual([...list.draw({ start: 1, end: 2 }), ...rows].map((row) => name(row).$text_color), ["foreground", "dim", "dim"], "what the commit leaves out is gray");
  select("push");
  assert.equal(name(control("finish-files").draw({ start: 1001, end: 1002 })[0]).$text_color, "foreground");
});

test("only a named action with a message can confirm, once", () => {
  const { control, inputs, render, select, option, press } = dialog();
  assert.match(text(render()), /Commit changes.*main.*2 files.*1 staged.*1 untracked/);
  assert.match(control("finish-files").draw({ start: 0, end: 4 }).map(text).join(" "), /Staged 1 M src\/ search.ts Not staged 1 U test\/ new.ts/);
  assert.ok(["staged", "push", "pr"].every((id) => !option(id).$checked));
  assert.ok(control("confirm").$disabled);
  select("push");
  assert.match(text(render()), /origin\/main.*2.*unpushed/);
  assert.equal(inputs().length, 1);
  for (const value of [" ", "one\0two"]) {
    inputs()[0].type(value, cx);
    assert.ok(control("confirm").$disabled);
    press("confirm");
  }
  inputs()[0].type("  fix: search  ", cx);
  const button = control("confirm");
  assert.equal(button.$disabled, false);
  assert.match(text(button), /Commit all and push to main/);
  button.$on_click({}, cx);
  button.$on_click({}, cx);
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
  const { control, inputs, render, select, press } = dialog({ rule: { pattern: "fix/.+-.+", help: "Use fix/ and two words." } });
  select("pr");
  assert.equal(inputs().length, 2);
  inputs()[1].type("fix: search", cx);
  for (const [name, why] of [["", ""], ["bad", "Use fix/ and two words."], ["fix/a b-c", "A branch name has no spaces."]]) {
    inputs()[0].type(name, cx);
    assert.ok(control("confirm").$disabled);
    assert.ok(text(render()).includes(why));
  }
  // The error is right below its field, and only that field is marked.
  const { kids } = all(render()).find((el) => el.kids.some((kid) => kid.$id === "branch")), at = kids.findIndex((kid) => kid.$id === "branch");
  assert.equal(text(kids[at + 1]), "A branch name has no spaces.");
  assert.deepEqual(["branch", "message"].map((id) => control(id).$border_color), ["blocked", "muted"]);
  inputs()[0].type("fix/restore-search", cx);
  assert.match(text(render()), /PR title.*origin\/fix\/restore-search.*main.*backup/is);
  assert.equal(control("confirm").$disabled, false);
  press("confirm");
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
  const { inputs, render, select, press } = dialog();
  select("pr");
  inputs()[0].type("fix/restore-search", cx);
  inputs()[1].type("fix: search", cx);
  select("staged");
  assert.equal(inputs().length, 1);
  assert.match(text(render()), /local only/i);
  press("confirm");
  assert.deepEqual(app.shared["workbench-spaces.finish"], { command: "finish-abcd1-confirmed", action: "staged", message: "fix: search" });
});

test("unavailable actions have reasons and no fallback to publication", () => {
  const blocked = dialog({ staged: 0, pushBlock: "Upstream deleted", prBlock: "No GitHub remote" });
  assert.match(text(blocked.render()), /No staged changes.*Upstream deleted.*No GitHub remote/);
  for (const id of ["staged", "push", "pr"]) {
    assert.ok(blocked.option(id).$disabled);
    const hint = all(blocked.option(id)).at(-1);
    assert.equal(hint.$tooltip, text(hint), "the truncated reason needs its own hover target");
    blocked.select(id);
    assert.ok(!blocked.option(id).$checked);
  }
  const staged = dialog({ all: false });
  assert.ok(staged.option("push").$disabled && staged.option("pr").$disabled && !staged.option("staged").$disabled);
  const push = dialog({ staged: 0, prBlock: "Publish the base branch first." });
  assert.ok(push.option("staged").$disabled && !push.option("push").$disabled && push.option("pr").$disabled);
  assert.deepEqual(app.runs, []);
});

test("Esc and Cancel close the review without confirming, even with a valid message", () => {
  for (const cancel of [true, false]) {
    const { inputs, render, select, press } = dialog();
    select("push");
    inputs()[0].type("fix: search", cx);
    render().$on_key_down({ key: "enter", is_held: true }, cx);
    if (cancel) press("cancel");
    else render().$on_key_down({ key: "escape" }, cx);
    assert.deepEqual(app.closed, ["review"]);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.shared, {});
  }
});

test("a message that waits is in the field, and no action is chosen for the user", () => {
  const { control, inputs, option } = dialog({ draft: { message: "fix: search\n\nbody" } });
  assert.equal(inputs()[0].value(), "fix: search\n\nbody");
  assert.ok(["staged", "push", "pr"].every((id) => !option(id).$checked) && control("confirm").$disabled);
});

test("an expired review offers another one, which keeps the answers and commits nothing", () => {
  const again = { path: "/w/aspen", folder: "/w/aspen/src", branch: "main", active: true };
  const { render, control, select, inputs, press } = dialog({ expires: Date.now() + 60_000, again, draft: {} }), now = Date.now;
  select("pr");
  inputs()[0].type("fix/search", cx);
  inputs()[1].type("fix: search", cx);
  try {
    Date.now = () => now() + 61_000;
    app.expire();
    assert.match(text(render()), /expired/i);
    assert.deepEqual([text(control("confirm")), control("confirm").$disabled], ["Review again", false]);
    press("confirm");
    press("confirm");
  } finally {
    Date.now = now;
  }
  const { at, ...request } = app.shared["workbench-finish.again"];
  assert.ok(at > 0);
  assert.deepEqual(request, { ...again, draft: { message: "fix: search", action: "pr", branch: "fix/search" } });
  assert.deepEqual([app.runs, app.closed, app.shared["workbench-spaces.finish"]], [[["workbench-spaces.finish"]], ["review"], undefined]);
  // The next dialog starts with them, and still asks for the button.
  const next = dialog({ draft: request.draft });
  assert.deepEqual([next.inputs().map((input) => input.value()), next.option("pr").$checked, next.control("confirm").$disabled, app.runs], [["fix/search", "fix: search"], true, false, []]);
});

test("a long name of a branch does not push the button out of the dialog", () => {
  const branch = `feature/${"long-".repeat(20)}name`, { control, select } = dialog({ branch });
  select("pr");
  assert.ok(text(control("confirm")).length < 64);
});

test("the dialog takes the keyboard back once after it opens, unless the user moved on", () => {
  const { after } = cx.timer, timers = [];
  cx.timer.after = (_ms, then) => { timers.push(then); };
  try {
    const open = (leave) => {
      const { render, inputs } = dialog({ expires: Date.now() + 60_000, draft: { message: "fix: search" } }), [message] = inputs();
      message.blur();
      leave(render());
      for (const then of timers.splice(0)) then(cx);
      return app.keyboard === message;
    };
    assert.ok(open(() => {}), "Herdr can give it to the pane while the dialog opens");
    assert.ok(!open((root) => { root.$on_key_down({ key: "tab" }, cx); }), "Tab went to a button");
    assert.ok(!open((root) => { root.$on_mouse_down.left({}, cx); }), "a press went to an action");
  } finally {
    cx.timer.after = after;
  }
});
