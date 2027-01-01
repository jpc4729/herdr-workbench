#!/usr/bin/env node
// The Git button beside the tabs: its name goes when the tabs need the room.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { find, text } from "../../../support/herdr.mjs";
import { EDGE, app, block, cx } from "../support/host.mjs";

const IDS = ["panel-changes"], NAMES = ["Git"];
const ICONS = 28 + 10; // the button and the end of the bar
/** The bar in a new draw, which a new size of the window does not ask for. */
const buttons = (view) => { cx.notify(); return find(view.render(cx), "toolbar-buttons"); };
/** It as rows of [id, visible name]. */
const bar = (view) => buttons(view).kids.map((el) => [el.$id, text(el)]);

test("only the measured toolbar width is reserved, even after a zoom change", async () => {
  const tools = block("tools");
  const measure = (width) => buttons(tools).$on_size_change({ width }, cx);
  measure(162.5);
  assert.deepEqual(app.runs, [["layout.resize", { id: "repo-tools", px: 163 }]]);
  app.tools.size.px = 163;
  app.zoom = 1.25;
  measure(203.125);
  assert.equal(app.runs.length, 1, "an unchanged width does not cause a resize loop");
});

test("the top bar has only Git, with its icon, name, tooltip and accessibility label", () => {
  const tools = block("tools");
  assert.deepEqual(bar(tools), [["panel-changes", "Git"]]);
  assert.match(readFileSync(new URL("../../../../../herdr-app/mods/tabs/changes.svg", import.meta.url), "utf8"), /stroke-width="2"/);
  for (app.viewport.width of [1720, 700]) {
    const [git, more] = buttons(tools).kids;
    assert.deepEqual([git.$tooltip, git.$accessibility_label, git.$selected, more], ["Git", "Git", false, undefined]);
    assert.ok(find(git, "mods/workbench-tabs/changes.svg"));
  }
  app.panel.hidden = false;
  const [open] = buttons(tools).kids;
  assert.deepEqual([open.$selected, Boolean(find(open, "mods/workbench-notes/filled/panel-changes.svg"))], [true, true]);
});

test("all names go at the same width, which leaves the active tab its room", () => {
  const tools = block("tools");
  const names = () => bar(tools).map(([, name]) => name);
  const room = () => buttons(tools).$max_w;
  for (const [sidebar, zoom] of [[363, 1], [268, 1], [268, 2], [0, 1]]) {
    app.sidebar = { id: "sidebar", hidden: !sidebar, size: { px: sidebar || 268 } }; // a closed one keeps its width
    app.zoom = zoom;
    let last = null, changes = 0;
    for (app.viewport.width = 300; app.viewport.width <= 3000; app.viewport.width += 9) {
      const shown = names(), all = shown.every(Boolean);
      assert.ok(all || !shown.some(Boolean), `${app.viewport.width}: ${shown}`);
      if (all) assert.deepEqual(shown, NAMES);
      if (last !== null && last !== all) changes++;
      last = all;
      // The rest of the row holds 11 px, or the window's buttons beside the bar and "Show sidebar", then "+".
      const rest = app.viewport.width / zoom - EDGE - sidebar - room();
      if (room() > ICONS) assert.ok(rest >= 145 + 28 + (sidebar ? 11 : Math.max(11, 76 / zoom - EDGE) + 28), `${app.viewport.width}: ${rest}`);
    }
    assert.deepEqual([changes, last], [1, true]);
  }
  // In full screen, the window has no buttons beside the tabs.
  const beside = room();
  app.fullscreen = true;
  assert.equal(room() - beside, 76 - EDGE - 11);
  app.fullscreen = false;
});

test("the names stay only while every open tab fits beside them, and the icons keep their place", () => {
  const tools = block("tools"), icons = () => bar(tools).every(([, name]) => !name);
  const first = () => { for (app.viewport.width = 300; icons(); app.viewport.width++); return app.viewport.width; };
  const add = (id, name, extra = {}) => {
    app.tabs = [...app.tabs, { id, name, named: true, active: false, ...extra }];
    app.others.push({ pane: id, tab: id, terminal: id, name: null });
  };
  for (const name of ["zsh", "x".repeat(20), "x".repeat(90)]) add(`t${app.tabs.length}`, name);
  const last = first();
  app.viewport.width = last - 1;
  assert.ok(icons());
  app.tabs = app.tabs.slice(0, 2);
  assert.ok(!icons(), "a closed tab brings the names back");
  // Any number of tabs leaves the icons.
  for (let i = 0; i < 30; i++) add(`many${i}`, "a long tab name");
  app.viewport.width = 1720;
  assert.deepEqual([icons(), bar(tools).length], [true, IDS.length]);
  assert.equal(buttons(tools).$max_w, 1720 - EDGE - 363 - 39 - 145);
});

test("Git follows workspace.panels", () => {
  const tools = block("tools");
  for (const [saved, first] of [[undefined, IDS], [["files", "changes", "notes"], IDS], [["changes"], IDS], [["files", "sharpen"], []], [[], []]]) {
    app.shared["workspace.panels"] = saved;
    assert.deepEqual(bar(tools).map(([id]) => id), first);
  }
});
