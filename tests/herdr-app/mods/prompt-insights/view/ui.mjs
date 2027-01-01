#!/usr/bin/env node
// The one path of the keyboard through the controls of the tab.
import assert from "node:assert/strict";
import test from "node:test";
import { all, fakeHerdr, focusHandle, inputState } from "../../../support/herdr.mjs";

const app = {};
fakeHerdr(app);
const { UI } = await import("../../../../../herdr-app/mods/prompt-insights/view/ui.js");

const cx = { notify() {}, focus_handle: () => focusHandle(app) };

test("a field that tells late that it lost the keyboard does not change what has it now", () => {
  const ui = new UI(cx), [first, second] = [inputState({}, app), inputState({}, app)];
  ui.begin();
  ui.field("first", first);
  ui.field("second", second);
  first.emit("focus", cx);
  second.emit("focus", cx);
  first.emit("blur", cx);
  assert.deepEqual([ui.focused, ui.typing], ["second", second]);
  ui.focus("places");
  second.emit("blur", cx);
  assert.deepEqual([ui.focused, ui.typing], ["places", null]);
});

test("a draw that moves the keyboard leaves it alone if the user is in another pane by then", () => {
  const places = { id: "places", label: "Insights", options: [["work", "Work"]], current: "work", choose() {} }, field = inputState({}, app), other = focusHandle(app);
  const before = {
    "on the tab as a whole": (ui) => ui.handle.focus(),
    "in a field that is gone": (ui) => { ui.field("query", field); field.emit("focus", cx); },
  };
  for (const [where, act] of Object.entries(before)) for (const pane of ["insights", "other"]) {
    let later;
    const ui = new UI(cx);
    app.keyboard = null;
    app.panes = [{ mod: "workbench-prompt-insights", pane: "insights" }, { mod: "other", pane: "other" }];
    act(ui);
    ui.begin();
    ui.tabs(places);
    ui.end({ timer: { after(_delay, fn) { later = fn; } } }, "places");
    app.focused = { pane };
    if (pane === "other") other.focus();
    later(cx);
    assert.equal(app.keyboard, pane === "other" ? other : ui.lists.places, where);
  }
});

test("a screen reader hears the words on the control that the keys reach, and what it does", () => {
  const ui = new UI(cx), again = { id: "again", text: "Try again", about: "Read the history again", press() {} }, said = "Try again. Read the history again.";
  const heard = (el) => all(el).filter((one) => one.$aria_active_descendant).map((one) => one.$accessibility_label);
  ui.begin();
  ui.focused = "again";
  for (const [el, says] of [
    [ui.button("again", again.text, again.press, { tooltip: again.about }), said], [ui.note({ title: "No answer", action: again }), said],
    [ui.link("again", "Usage", again.press, { tooltip: "12% more. Open Usage" }), "12% more. Open Usage"],
  ]) assert.deepEqual(heard(el), [says]);
});
