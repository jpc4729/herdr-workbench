#!/usr/bin/env node
// What the shared parts of the views do: their keys, what cannot run, and text that can be read.
import { contrast as contrastRatio, rgb } from "./support/contrast.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { all, element, fakeHerdr, find, focusHandle, text } from "../../support/herdr.mjs";

const app = {};
fakeHerdr(app);
const ui = new URL("../../../../herdr-app/shared/", import.meta.url);
const { textButton, iconButton } = await import("../../../../herdr-app/shared/ui/controls/button.js");
const { faint, inkOn } = await import("../../../../herdr-app/shared/ui/look.js");
const { PopupMenu, menuHeight } = await import("../../../../herdr-app/shared/ui/layout/menu.js");
const { stateNote, tryAgain } = await import("../../../../herdr-app/shared/ui/layout/state.js");
const { viewTabs } = await import("../../../../herdr-app/shared/ui/controls/tabs.js");
const { radioRows, toggle } = await import("../../../../herdr-app/shared/ui/controls/choice.js");
const { question } = await import("../../../../herdr-app/shared/window/ask.js");
const { accountName, effortName, toolName } = await import("../../../../herdr-app/shared/tools.js");

const themes = Object.fromEntries(["dark", "light"].map((name) => [name, JSON.parse(readFileSync(new URL(`../themes/${name}-2026.json`, ui), "utf8")).colors]));
const t = themes.dark, cx = { focus_handle: () => focusHandle(app), notify() {}, stop_propagation() {} };
const contrast = (a, b) => contrastRatio(rgb(a), rgb(b));

test("the text of the themes can be read on each surface, also on a danger button", () => {
  for (const [name, colors] of Object.entries(themes)) {
    for (const surface of ["surface", "chrome", "popover"]) for (const ink of ["foreground", "muted", "dim"])
      assert.ok(contrast(colors[ink], colors[surface]) >= 4.5, `${ink} on ${surface} in ${name}: ${contrast(colors[ink], colors[surface]).toFixed(2)}`);
    assert.ok(contrast(inkOn(colors.blocked), colors.blocked) >= 4.5, `danger in ${name}`);
  }
  assert.deepEqual([inkOn("#fff"), inkOn("#000000")], ["#000000", "#ffffff"]);
  assert.equal(faint(true, t), t.foreground, "the gray is hard to read on a selected row");
});

test("a button that is off or busy cannot be pressed, and says its name", () => {
  let pressed = 0;
  const button = (more) => textButton({ id: "b", text: "Save", about: "Save the file (⌘S)", press: () => pressed++, ...more }, t);
  button({}).$on_click({}, cx);
  assert.deepEqual([pressed, button({ off: true }).$on_click, button({ busy: true }).$on_click], [1, undefined, undefined]);
  assert.deepEqual([button({}).$accessibility_label, button({}).$tooltip], ["Save. Save the file (⌘S)", "Save the file (⌘S)"]);
  let stopped = 0;
  iconButton({ id: "i", icon: "x.svg", about: "Close", inRow: true, press: () => pressed++ }, t).$on_click({}, { stop_propagation: () => stopped++ });
  assert.deepEqual([pressed, stopped], [2, 1], "the row below does not get the press");
});

test("a menu goes over its items with the keys, and one that cannot run says why and stays open", () => {
  const ran = [];
  Object.assign(app, { props: { overlay: "o" }, closed: [], closeOverlay: (id) => app.closed.push(id) });
  const groups = [[{ label: "Copy", icon: "x", run: () => ran.push("copy") }, { label: "Pull", icon: "x", off: "No upstream", run: () => ran.push("pull") }], [{ label: "Name", chosen: true, run: () => ran.push("name") }]];
  const menu = new PopupMenu(cx, () => groups, "main");
  const press = (key) => menu.render().$on_key_down({ key }, cx);
  assert.match(text(menu.render()), /^main Copy/);
  assert.deepEqual([find(menu.render(), "item-1").$accessibility_label, find(menu.render(), "item-2").$accessibility_label], ["Pull, No upstream", "Name, chosen"]);
  press("down"); press("enter");
  assert.deepEqual([ran, app.closed], [[], []]);
  press("end"); press("enter");
  assert.deepEqual([ran, app.closed], [["name"], ["o"]]);
  press("down");
  assert.equal(menu.on, "Copy", "after the last one comes the first");
  groups[0].unshift({ label: "New", icon: "x", run: () => ran.push("new") });
  press("enter");
  assert.equal(ran.at(-1), "copy", "the highlight stays on its item when the menu changes");
  assert.ok(menuHeight(groups, "main") > menuHeight(groups));
});

test("a failure is an alert with a way on, and an empty view is not", () => {
  const failed = stateNote({ kind: "failed", title: "Cannot read the files", text: "No access.", action: tryAgain("Read the files again", () => {}) }, t);
  assert.deepEqual([failed.$role, text(failed), find(failed, "try-again").$accessibility_label], ["alert", "Cannot read the files No access. Try again", "Try again. Read the files again"]);
  assert.equal(stateNote({ title: "No files" }, t).$role, "status");
});

test("the arrows go around the tabs, and a click gives them the keyboard", () => {
  const options = [["a", "A"], ["b", "B"], ["c", "C"]], chosen = [], handle = focusHandle(app);
  const tabs = viewTabs({ id: "v", label: "Views", options, current: "a", choose: (value) => chosen.push(value), handle }, t);
  for (const keystroke of ["home", "right", "cmd-right", "x", "end", "right", "left"]) tabs.$on_key_down({ keystroke }, cx);
  assert.deepEqual([chosen.join(" "), handle.is_focused()], ["b c a c", false]);
  find(tabs, "v-1").$on_click({}, cx);
  assert.deepEqual([chosen.at(-1), handle.is_focused()], ["b", true]);
});

test("an option that cannot be chosen says why", () => {
  const rows = radioRows({ id: "r", label: "What", current: "a", options: [{ value: "a", text: "All", about: "3 files" }, { value: "b", text: "Staged", about: "0 files", off: "Nothing is staged" }], choose() {} }, t);
  assert.deepEqual([find(rows, "r-1").$accessibility_label, find(rows, "r-1").$on_change, typeof find(rows, "r-0").$on_change], ["Staged. Nothing is staged", undefined, "function"]);
});

test("a switch says its name, that it is a switch and whether it is on, and shows the keyboard", () => {
  const drawn = (more) => find(toggle({ id: "s", on: true, label: "Auto save", change() {}, ...more }, t), "s"), own = drawn({ note: "For all files" }), of = (el) => el.$border_color;
  assert.deepEqual([own.$role, own.$accessibility_label, own.$checked], ["switch", "Auto save. For all files", true]);
  assert.deepEqual([of(own), of(own.$focus(element())), of(drawn({ ring: true }))], ["#00000000", t.accent, t.accent]);
});

test("a question grows with its title, its text and its lines, and only a loss is destructive", () => {
  const asked = { title: "End it?", detail: "It stops.", verb: "End", command: { name: "x" } }, { height, props } = question(asked);
  for (const more of [{ title: "Move a very long name to the Trash ".repeat(3) }, { detail: "It stops what runs there. ".repeat(6) }, { lines: ["npm is running"] }]) assert.ok(question({ ...asked, ...more }).height > height);
  assert.deepEqual([props.destructive, props.lines], [false, []]);
});

test("a tool, an account and an effort have one name", () => {
  assert.deepEqual([toolName("agy"), toolName("new"), accountName("claude", "claude-work"), effortName("xhigh"), effortName("low")], ["Antigravity", "new", "Claude Code · work", "Extra high", "Low"]);
});
