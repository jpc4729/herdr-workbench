#!/usr/bin/env node
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fakeHerdr } from "../../../support/herdr.mjs";

// The sheet keeps its least width of 320 px: change the window and the layout, and look at what is open.
const app = {}, node = {};
fakeHerdr(app, { run: (name, { id, px }) => {
  if (name === "layout.resize") node[id].size.px = px;
  else node[id].hidden = name === "layout.hide";
} });
globalThis.window = { viewport_size: () => ({ width: app.width, height: 900 }) };
const { Room, closeRail } = await import("../../../../../herdr-app/mods/tabs/state/room.js");

const cx = { timer: { after(_ms, fn) { app.timer = fn; } } };
const EDGES = 2 * 44 + 1; // the bar, the rail and the line beside the panel

function layout({ sidebar = true, panel = false } = {}) {
  Object.assign(node, {
    sidebar: { id: "sidebar", size: { px: 268 }, min: 200, hidden: !sidebar }, main: { id: "main", min: 320 },
    panel: { id: "panel", size: { px: 368 }, min: 280, hidden: !panel },
  });
  app.layout = { id: "root", children: [{ id: "workbench-bar", size: { px: 44 } }, node.sidebar, node.main, node.panel, { id: "rail", size: { px: 44 } }] };
}
/** A window with its row of tabs, or without `sides` the same one after a restart. Each call draws, with a change before it, and gives the width of each open side. */
function start(width, sides = {}) {
  if (sides) layout(sides);
  app.width = width;
  const room = new Room();
  const draw = (change = {}, space = "s1") => {
    for (const [name, value] of Object.entries(change)) {
      if (name === "width") app.width = value;
      else if (typeof value === "number") node[name].size.px = value;
      else node[name].hidden = !value;
    }
    // A command of the room draws again, and must change nothing more.
    let before;
    for (let i = 0; before !== (before = JSON.stringify(app.layout)); i++) {
      assert.ok(i < 5, "it never settles");
      room.watch(space, cx);
      app.timer();
    }
    return Object.fromEntries(["sidebar", "panel"].filter((name) => !node[name].hidden).map((name) => [name, node[name].size.px]));
  };
  draw();
  return { draw, room };
}
beforeEach(() => Object.assign(app, { shared: {}, zoom: 1, checking: false }));

test("a wide window leaves both sides as they are", () => {
  assert.deepEqual(start(1400, { panel: true }).draw(), { sidebar: 268, panel: 368 });
});

test("the panel gets narrower first, then the one that opened first closes, and both come back with the room", () => {
  const { draw } = start(1400);
  draw({ panel: true });
  assert.deepEqual(draw({ width: 1000 }), { sidebar: 268, panel: 1000 - EDGES - 320 - 268 });
  assert.deepEqual(draw({ width: 900 }), { panel: 368 });
  assert.deepEqual(draw({ width: 700 }), { panel: 291 }, "the sheet has 320 px");
  assert.deepEqual(draw({ width: 1000 }), { sidebar: 268, panel: 323 });
  assert.deepEqual(draw({ width: 1400 }), { sidebar: 268, panel: 368 });
});

test("the side that the user opens stays, and the other one closes", () => {
  const { draw } = start(700);
  assert.deepEqual(draw({ panel: true }), { panel: 291 });
  assert.deepEqual(draw({ sidebar: true }), { sidebar: 268 });
  assert.deepEqual(draw({ width: 1400 }), { sidebar: 268, panel: 368 });
});

test("a side that the user closed, or closed another one after, does not come back", () => {
  const { draw } = start(700);
  draw({ panel: true });
  assert.deepEqual(draw({ panel: false }), {});
  assert.deepEqual(draw({ width: 1400 }), {});
  assert.deepEqual(draw({ panel: true }), { panel: 368 }, "with the width that the user gave it");
});

test("a width that the user drags counts from then on, and gives the other side less", () => {
  const { draw } = start(1100);
  draw({ panel: true });
  assert.deepEqual(draw({ sidebar: 400 }), { sidebar: 400, panel: 291 });
  assert.deepEqual(draw({ sidebar: 460 }), { sidebar: 460 }, "the panel gives way to the side in the hand");
  assert.deepEqual(draw({ width: 1400 }), { sidebar: 460, panel: 368 });
  draw({ panel: 300 });
  assert.deepEqual(draw({ width: 1800 }), { sidebar: 460, panel: 300 });
});

test("a panel that comes with its space never takes the place of an open sidebar, and its space still has it", () => {
  const { draw, room } = start(700);
  assert.deepEqual(draw({ panel: true }, "s2"), { sidebar: 268 });
  assert.equal(room.holdsPanel(app.layout), true, "so nothing saves that the user closed it");
  assert.deepEqual(draw({}, "s1"), { sidebar: 268 });
  assert.equal(room.holdsPanel(app.layout), false);
  assert.deepEqual(draw({ width: 1400 }, "s1"), { sidebar: 268 }, "this space has no panel");
});

test("a space without a panel gives the sidebar back", () => {
  const { draw } = start(700);
  assert.deepEqual(draw({ panel: true }), { panel: 291 });
  assert.deepEqual(draw({ panel: false }, "s2"), { sidebar: 268 });
});

test("in a window that is too small for the sheet, a side opens when the user asks and closes when the window changes", () => {
  const { draw } = start(560);
  assert.deepEqual(draw(), {}, "the sheet comes first");
  assert.deepEqual(draw({ sidebar: true }), { sidebar: 200 });
  assert.deepEqual(draw(), { sidebar: 200 }, "nothing changed");
  assert.deepEqual(draw({ width: 550 }), {});
  assert.deepEqual(draw({ width: 700 }), { sidebar: 268 });
});

test("the zoom takes room as a smaller window does", () => {
  const { draw } = start(1400, { panel: true });
  app.zoom = 2;
  assert.deepEqual(draw(), { sidebar: 268 });
});

test("after a restart a side that gave way still comes back, but not if the layout is another one", () => {
  start(1400, { panel: true }).draw({ width: 700 });
  assert.equal(new Room().holdsPanel(app.layout), true, "also in the first frame");
  assert.deepEqual(start(700, null).draw({ width: 1400 }), { sidebar: 268, panel: 368 });
  assert.equal(app.shared["workbench-tabs.room"], null, "nothing is left to keep");
  start(1400, { panel: true }).draw({ width: 700 });
  assert.deepEqual(start(700, { sidebar: false }).draw({ width: 1400 }), {});
});

test("a layout without a least width of the sheet keeps its sides", () => {
  layout({ panel: true });
  delete node.main.min;
  assert.deepEqual(start(700, null).draw(), { sidebar: 268, panel: 368 });
});

test("the narrow rail of an older version becomes a closed sidebar with its old width", () => {
  const rail = (px, hidden, shared = {}) => {
    layout();
    Object.assign(node.sidebar, { size: { px }, hidden });
    app.shared = shared;
    closeRail(app.layout);
    return [node.sidebar.size.px, node.sidebar.hidden];
  };
  assert.deepEqual(rail(76, false, { layout: "workbench", [JSON.stringify(["sidebar.width", "workbench"])]: 340 }), [340, true]);
  assert.deepEqual(rail(76, true), [268, true]);
  assert.deepEqual([rail(200, false), rail(undefined, false)], [[200, false], [undefined, false]]);
  closeRail({ id: "root" }); // a layout without our sidebar
});
