#!/usr/bin/env node
// Which view the sidebar shows, and how the sidebar opens and closes.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { fakeHerdr } from "../../../support/herdr.mjs";

const app = {};
fakeHerdr(app);
const { currentView, inSessions, listShown, openView, placeAgents, projectList, toggleView } = await import("../../../../../herdr-app/shared/window/layout/views.js");
const { barWidth, closeRail, toggleSidebar } = await import("../../../../../herdr-app/shared/window/layout/sidebar.js");

const VIEW = "workbench-spaces.view";
let sidebar, stack;
beforeEach(() => {
  stack = { id: "sidebar-view", type: "stack", active: "spaces", children: [{ id: "spaces" }, { id: "files" }] };
  sidebar = { id: "sidebar", size: { px: 268 }, children: [stack] };
  Object.assign(app, { runs: [], shared: {}, layout: { id: "root", children: [{ id: "workbench-bar", size: { px: 44 } }, sidebar] } });
});

test("the view is that of the block on screen, and for the list the one that was chosen last", () => {
  assert.deepEqual([currentView(), inSessions(), listShown()], ["spaces", false, true]);
  app.shared[VIEW] = "sessions";
  assert.deepEqual([currentView(), listShown()], ["sessions", true]);
  stack.active = "files";
  assert.deepEqual([currentView(), listShown()], ["files", false]);
  stack.active = "spaces";
  sidebar.hidden = true;
  assert.deepEqual([currentView(), listShown()], ["sessions", false], "a closed sidebar keeps its view");
});

test("opening a view does only what is missing, and closing it keeps the view", () => {
  openView("spaces");
  assert.deepEqual([app.runs, app.shared], [[], {}]);
  openView("sessions");
  assert.deepEqual([app.runs, app.shared[VIEW]], [[], "sessions"]);
  openView("files");
  assert.deepEqual([app.runs.splice(0), app.shared[VIEW]], [[["layout.select", { stack: "sidebar-view", child: "files" }]], "sessions"]);
  sidebar.hidden = true;
  toggleView("sessions");
  assert.deepEqual(app.runs.splice(0), [["layout.show", { id: "sidebar" }]], "the view that shows last opens, not closes");
  sidebar.hidden = false;
  toggleView("sessions");
  assert.deepEqual(app.runs.splice(0), [["layout.hide", { id: "sidebar" }]]);
  toggleSidebar();
  assert.deepEqual(app.runs.splice(0), [["layout.hide", { id: "sidebar" }]]);
  app.layout = null;
  toggleSidebar();
  openView("files");
  assert.deepEqual(app.runs, [], "another layout has no sidebar of ours");
});

test("Sessions hides the Agents block, and only a block that it hid comes back", () => {
  const agents = { id: "agents" };
  sidebar.children.push(agents);
  /** @param {string} view */
  const place = (view) => { app.shared[VIEW] = view; placeAgents()?.(); return app.runs.splice(0); };
  assert.deepEqual(place("spaces"), []);
  assert.deepEqual(place("sessions"), [["layout.hide", { id: "agents" }]]);
  agents.hidden = true;
  assert.deepEqual(place("sessions"), []);
  assert.deepEqual(place("spaces"), [["layout.show", { id: "agents" }]]);
  assert.deepEqual(place("spaces"), [], "the user can hide it in the other views");
});

test("a check of the Agents block changes nothing by itself", () => {
  sidebar.children.push({ id: "agents" });
  app.shared[VIEW] = "sessions";
  assert.equal(typeof placeAgents(), "function");
  assert.deepEqual([app.runs, app.shared], [[], { [VIEW]: "sessions" }]);
});

test("the narrow rail of an older version becomes a closed sidebar with its old width", () => {
  app.shared = { layout: "workbench", [JSON.stringify(["sidebar.width", "workbench"])]: 340 };
  sidebar.size.px = 76;
  closeRail(sidebar);
  assert.deepEqual(app.runs.splice(0), [["layout.resize", { id: "sidebar", px: 340 }], ["layout.hide", { id: "sidebar" }]]);
  app.shared = {};
  sidebar.hidden = true;
  closeRail(sidebar);
  assert.deepEqual(app.runs.splice(0), [["layout.resize", { id: "sidebar", px: 268 }]]);
  for (const node of [{ id: "sidebar", size: { px: 200 } }, { id: "sidebar" }, null]) closeRail(node);
  assert.deepEqual(app.runs, []);
});

test("the bar has a width only in a layout that has it, and a wrong value gives no projects", () => {
  assert.deepEqual([barWidth(app.layout), barWidth({ id: "root" }), barWidth(null)], [44, 0, 0]);
  for (const value of [undefined, null, "x", {}]) {
    app.shared["workbench-spaces.projects"] = value;
    assert.deepEqual(projectList(), []);
  }
});
