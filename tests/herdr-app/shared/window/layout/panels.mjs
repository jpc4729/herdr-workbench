#!/usr/bin/env node
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { fakeHerdr } from "../../../support/herdr.mjs";

// Open, close and restore the right panels in a layout that takes each command as Herdr does.
const app = {};
globalThis.localStorage = { getItem: (key) => app.storage[key] ?? null, setItem(key, value) { app.writes++; app.storage[key] = value; } };
fakeHerdr(app, { run: (...args) => { app.commands.push(args); } });
const mods = new URL("../../../../../herdr-app/mods/", import.meta.url);
const { Opening, PANELS, PanelMemory, enablePanels, enabledPanels, openPanel, openPanels, panelShown, togglePanel } = await import("../../../../../herdr-app/shared/window/layout/panels.js");

const node = (id) => {
  const search = (at) => at.id === id ? at : at.children?.map(search).find(Boolean);
  const found = search(app.layout);
  assert.ok(found, `the layout has ${id}`);
  return found;
};
/** Do the commands. @returns {string[]} what they were */
function apply() {
  return app.commands.splice(0).map(([name, args]) => {
    if (name === "layout.select") {
      const stack = node(args.stack);
      assert.ok(stack.children.some((child) => child.id === args.child), args.child);
      stack.active = args.child;
      return `select ${args.child}`;
    }
    assert.match(name, /^layout\.(show|hide)$/);
    node(args.id).hidden = name === "layout.hide";
    return `${name.slice(7)} ${args.id}`;
  });
}
const act = (fn, id) => { fn(id); return apply(); };
/** What the user sees, from the layout alone. */
const seen = () => node("panel").hidden ? [] : node("panel").children.filter((n) => !n.hidden).map((n) => n.children ? n.active : n.id);

const cx = { notify() { app.redraws++; }, timer: { after(_ms, fn) { app.timers.push(fn); } } };
beforeEach(() => {
  Object.assign(app, { storage: {}, writes: 0, shared: {}, commands: [], timers: [], redraws: 0, checking: false });
  app.layout = { id: "root", children: [{ id: "main" }, { id: "panel", hidden: true, children: [
    { id: "checks", hidden: true },
    { id: "panel-body", active: "changes", children: ["changes", "sharpen", "sources"].map((id) => ({ id })) },
  ] }] };
});
/** The tab row of one window, which keeps the memory. */
function window(space = "s1") {
  const memory = new PanelMemory();
  const draw = () => memory.sync(space, app.layout, cx);
  draw();
  return { draw, go(id) { space = id; draw(); const sent = apply(); draw(); return sent; } };
}
const stored = () => JSON.parse(app.storage.panels);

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

test("after a space switch each space gets back its own panels, also a block with a stack panel", () => {
  const { draw, go } = window();
  const click = (id) => { act(togglePanel, id); draw(); };
  click("sharpen");
  click("checks");
  go("s2");
  assert.deepEqual(seen(), [], "a new space has none");
  click("changes");
  go("s3");
  click("checks");
  for (const [space, panels] of [["s1", ["checks", "sharpen"]], ["s2", ["changes"]], ["s3", ["checks"]], ["s2", ["changes"]], ["s1", ["checks", "sharpen"]], ["s4", []]]) {
    go(space);
    assert.deepEqual(seen(), panels, space);
  }
  assert.deepEqual(stored(), { s1: ["checks", "sharpen"], s2: ["changes"], s3: ["checks"] });
  // After a restart the first space follows the layout, and the others are still there.
  const { go: next } = window("s2");
  assert.deepEqual(stored().s2, []);
  next("s1");
  assert.deepEqual(seen(), ["checks", "sharpen"]);
});

test("a render before the commands land saves nothing, and one that never lands is given up", () => {
  app.storage.panels = JSON.stringify({ s2: ["checks", "changes"] });
  const memory = new PanelMemory(), draw = (space) => memory.sync(space, app.layout, cx);
  draw("s1");
  draw("s2");
  draw("s2");
  assert.equal(app.writes, 0);
  app.commands.length = 0;
  for (const fn of app.timers.splice(0)) fn(cx);
  assert.equal(app.redraws, 1);
  draw("s2");
  assert.deepEqual([app.commands, stored().s2], [[], []]);
});

test("the choices of an older version still count, and only a change writes", () => {
  app.storage.panels = JSON.stringify({ s1: null, s2: "changes", s3: "notes", s4: 7 });
  const { go } = window();
  for (const [space, panels] of [["s2", ["changes"]], ["s3", []], ["s2", ["changes"]], ["s4", []], ["s1", []]]) {
    go(space);
    assert.deepEqual(seen(), panels, space);
  }
  assert.equal(app.writes, 0);
  for (app.storage.panels of ["{", "[1]", "null", '"changes"']) {
    const { go } = window();
    act(openPanel, "changes");
    go("s1");
    assert.deepEqual(stored(), { s1: ["changes"] });
    act(togglePanel, "changes");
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
  app.storage.panels = JSON.stringify({ s2: ["sharpen"] });
  window().go("s2");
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
