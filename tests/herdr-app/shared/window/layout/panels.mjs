#!/usr/bin/env node
// Open and close the right panels.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { act, app, cx, node, reset, seen } from "../../../support/hosts/panels.mjs";

const mods = new URL("../../../../../herdr-app/mods/", import.meta.url);
const { Opening, PANELS, enablePanels, enabledPanels, openPanel, openPanels, panelShown, showPanels, togglePanel } = await import("../../../../../herdr-app/shared/window/layout/panels.js");

beforeEach(reset);

test("a panel of the stack takes the place of the open one, and a block beside it does not", () => {
  assert.deepEqual(act(togglePanel, "changes"), ["show panel"]);
  assert.deepEqual(act(togglePanel, "sources"), ["select sources"]);
  assert.deepEqual(act(togglePanel, "checks"), ["show checks"]);
  assert.deepEqual([seen(), openPanels()], [["checks", "sources"], ["checks", "sources"]]);
  assert.deepEqual(act(togglePanel, "sharpen"), ["select sharpen"]);
  assert.deepEqual(seen(), ["checks", "sharpen"]);
  assert.deepEqual(act(openPanel, "sharpen"), [], "an open panel stays as it is");
});

test("a click on the button of an open panel hides only that panel, and the last one hides the column", () => {
  for (const [first, last] of [["checks", "changes"], ["changes", "checks"]]) {
    act(togglePanel, "changes");
    act(togglePanel, "checks");
    assert.deepEqual(act(togglePanel, first), [`hide ${first === "changes" ? "panel-body" : first}`]);
    assert.deepEqual([seen(), node("panel").hidden], [[last], false]);
    assert.deepEqual(act(togglePanel, last), ["hide panel"]);
    assert.deepEqual(seen(), []);
  }
});

test("only an opening by the user gives the keyboard, once and after the frame", () => {
  const opening = new Opening("sharpen"), taken = [];
  /** A render. @returns {[boolean, number]} whether it is an opening, and how often the panel took the keyboard after it */
  const render = (view = opening) => {
    app.timers.length = 0;
    const now = view.now(cx, () => taken.push(view)), before = taken.length;
    for (const fn of app.timers.splice(0)) fn(cx);
    return [now, taken.length - before];
  };
  act(showPanels, ["sharpen"]);
  assert.deepEqual([seen(), render()], [["sharpen"], [false, 0]]);
  act(togglePanel, "sharpen");
  assert.deepEqual(render(), [false, 0], "a panel that closes takes nothing");
  act(togglePanel, "sharpen");
  assert.deepEqual([render(), render()], [[true, 1], [false, 0]]);
  // An opening from before a restart, and a check of the mod.
  app.shared["workbench-sharpen.opened"] = Date.now() - 60_000;
  assert.deepEqual([render(), render(new Opening("sharpen"))], [[false, 0], [false, 0]]);
  app.shared["workbench-sharpen.opened"] = Date.now();
  app.checking = true;
  assert.deepEqual(render(new Opening("sharpen")), [false, 0]);
});

test("the shared list hides only Git, and the command brings it back", () => {
  const list = () => app.shared["workspace.panels"];
  assert.deepEqual(enabledPanels(), ["changes", "checks", "sharpen", "sources", "connections"]);
  app.shared["workspace.panels"] = ["files", "notes", "visuals"];
  assert.deepEqual(enabledPanels(), ["checks", "sharpen", "sources", "connections"], "what an older version saved is no panel now");
  enablePanels();
  assert.deepEqual(list(), ["checks", "sharpen", "sources", "connections"]);
  enablePanels(PANELS.map((panel) => panel.id));
  assert.deepEqual(list().toSorted(), ["changes", "checks", "connections", "sharpen", "sources"]);
});

test("a block outside the column counts as shown only while all around it shows", () => {
  const explorer = { id: "sidebar", children: [{ id: "sidebar-view", active: "spaces", children: [{ id: "spaces" }, { id: "files" }] }] };
  assert.equal(panelShown("files"), true, "a layout without the block hides nothing");
  app.layout.children.push(explorer);
  assert.deepEqual([panelShown("files"), panelShown("spaces")], [false, true]);
  explorer.children[0].active = "files";
  assert.deepEqual([panelShown("files"), panelShown("spaces")], [true, false]);
  explorer.hidden = true;
  assert.equal(panelShown("files"), false);
});

test("each panel has its icon", () => {
  for (const { icon } of PANELS.filter((panel) => panel.icon.startsWith("mods/workbench-"))) {
    assert.ok(existsSync(new URL(icon.replace("mods/workbench-", ""), mods)), icon);
  }
});
