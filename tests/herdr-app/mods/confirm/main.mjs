#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, fakeHerdr, find, focusHandle, text } from "../../support/herdr.mjs";

const app = {}, cx = { focus_handle: () => focusHandle(app), stop_propagation() { app.stopped = true; } };
fakeHerdr(app);
const { default: Confirm } = await import("../../../../herdr-app/mods/confirm/main.js");
const { confirmView, confirmKey } = await import("../../../../herdr-app/mods/confirm/model.js");

function open(props) {
  Object.assign(app, { props: { overlay: "o", ...props }, runs: [], closed: [], stopped: false, keyboard: null });
  const view = new Confirm();
  view.init({}, cx);
  return view.render();
}

test("only a true `destructive` makes the main button one of danger", () => {
  assert.deepEqual([true, "yes", undefined].map((destructive) => confirmView({ destructive }).destructive), [true, false, false]);
});

test("Enter confirms only on its first press, so a held Enter cannot run an abort", () => {
  assert.equal(confirmKey({ key: "enter", is_held: false }), "yes");
  assert.equal(confirmKey({ key: "enter" }), "yes");
  assert.equal(confirmKey({ key: "enter", is_held: true }), "held");
  assert.equal(confirmKey({ key: "escape" }), "no");
  assert.equal(confirmKey({ key: "a" }), null);
});

test("Enter runs the command, but not while it is held or while a button has the keyboard, and Esc cancels", () => {
  const command = { name: "workbench-spaces.abort", args: { path: "/w" } };
  /** What a key does, and whether the views behind the dialog get it too. `button`: one of the dialog has the keyboard. */
  const press = (key, button = false) => {
    const root = open({ command });
    if (button) app.keyboard = "cancel";
    root.$on_key_down({ key: "enter", ...key }, cx);
    return [app.runs, app.closed, app.stopped];
  };
  assert.deepEqual(press({}), [[["workbench-spaces.abort", { path: "/w" }]], ["o"], true]);
  assert.deepEqual(press({ is_held: true }), [[], [], true]);
  assert.deepEqual(press({}, true), [[], [], false], "Enter on Cancel is for that button");
  assert.deepEqual(press({ key: "escape" }, true), [[], ["o"], true]);
});

test("a short confirmation keeps the warning and title scrollable above the buttons", () => {
  app.viewport = { width: 600, height: 300 };
  app.zoom = 3;
  try {
    const root = open({ title: "Abort the merge in main?", detail: "This drops the conflict fixes.", destructive: true, verb: "Abort merge" });
    const detail = find(root, "workbench-confirm-detail");
    assert.ok(detail.$overflow_y_scrollbar);
    assert.match(text(detail), /Abort the merge in main\?.*This drops the conflict fixes\./);
    assert.equal(find(detail, "yes"), undefined);
    assert.ok(find(root, "yes") && find(root, "no"));
    for (const [key, at] of [["down", 1], ["pageup", 0], ["end", 1]]) {
      root.$on_key_down({ key }, cx);
      assert.equal(detail.$track_scroll.at, at, `${key} scrolls without a mouse`);
    }
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

test("the keys reach each line of a long question", () => {
  const root = open({ lines: Array.from({ length: 15 }, (_, i) => `file ${i}`) }), { $track_scroll: scroll } = find(root, "workbench-confirm-detail");
  const at = ["down", "down", "pagedown", "pageup", "up", "up", "end", "down", "home"].map((key) => { root.$on_key_down({ key }, cx); return scroll.at; });
  assert.deepEqual(at, [1, 2, 7, 2, 1, 0, 15, 15, 0]);
});

test("a long line shows all of its text, so that two with different ends can be told apart", () => {
  const start = `docker run ${"--env NAME=value ".repeat(12)}`, lines = [{ text: `${start}one`, as: "code" }, { text: `${start}two`, as: "commit" }, { text: `${start}three`, as: "M" }, `${start}four`];
  const rows = find(open({ lines }), "workbench-confirm-detail").kids.slice(1);
  assert.equal(rows.length, 4);
  for (const [i, end] of ["one", "two", "three", "four"].entries()) {
    assert.ok(text(rows[i]).endsWith(start + end));
    assert.ok(all(rows[i]).every((el) => !el.$truncate) && !rows[i].$h, "it is cut");
  }
});
