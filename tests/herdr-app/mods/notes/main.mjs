#!/usr/bin/env node
// Notes as Herdr opens it: a block for each part, and the commands, which only the rail takes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { find, until } from "../../support/herdr.mjs";
import { active, addNote, app, block, cx, fields, settle } from "./support/host.mjs";

const { PANELS } = await import("../../../../herdr-app/shared/window/layout/panels.js");

const send = async (command) => { app.send(command); await Promise.resolve(); };

test("the palette has a command for each tool of the rail, which opens it beside the open panel", async () => {
  const { palette } = JSON.parse(readFileSync(new URL("../../../../herdr-app/mods/notes/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(palette.map((entry) => entry.command).toSorted(), ["artifacts", "changes", "checks", "connections", "insights", "new-sticky", "notes", "sharpen", "sharpen-stop", "sharpen-typed", "sources", "stickies", "talk"].map((name) => `workbench-notes.${name}`));
  const rail = block("rail");
  Object.assign(app.panel, { hidden: false, children: [{ id: "checks", hidden: true }, ...app.panel.children] });
  await send("checks");
  assert.deepEqual(app.runs, [["layout.show", { id: "checks" }]]);
  assert.ok(app.shared["workbench-checks.opened"] > 0, "and it takes the keyboard");
  await send("insights");
  assert.deepEqual(app.runs.at(-1), ["tab.new", { mod: "workbench-prompt-insights", props: {}, name: "Insights" }]);
  await send("stickies");
  assert.deepEqual(active(rail), ["toggle-stickies"]);
  await send("notes");
  await until(() => find(rail.render(cx), "recent-notes"));
  assert.deepEqual(active(rail), ["notes", "toggle-stickies"]);
  assert.equal(app.keyboard, fields(find(rail.render(cx), "recent-notes"))[0]);
});

test("the key of the old Files panel opens the Explorer in the sidebar", async () => {
  block("rail");
  app.sidebar = { id: "sidebar", hidden: true, size: { px: 268 }, children: [{ id: "sidebar-view", active: "spaces", children: [{ id: "spaces" }, { id: "files" }] }] };
  app.send("files");
  await Promise.resolve();
  assert.deepEqual(app.runs, [["layout.select", { stack: "sidebar-view", child: "files" }], ["layout.show", { id: "sidebar" }]]);
});

test("a command opens each panel, and an unknown one does nothing", async () => {
  const body = app.panel.children[0], ids = PANELS.map(({ id }) => id);
  body.children = ids.map((id) => ({ id }));
  block("rail");
  for (const id of ids) {
    app.runs = [];
    body.active = ids.find((other) => other !== id);
    await send(id);
    assert.deepEqual(app.runs, [["layout.select", { stack: "panel-body", child: id }], ["layout.show", { id: "panel" }]]);
  }
  app.runs = [];
  const shared = { ...app.shared };
  for (const command of ["other", "", "constructor"]) await send(command);
  assert.deepEqual([app.runs, app.notices, app.shared], [[], [], shared]);
});

test("Artifacts opens beside the last terminal, and closes again", async () => {
  block("rail").render(cx);
  await send("artifacts");
  assert.deepEqual(app.runs.at(-1), ["pane.split", { direction: "right", pane: "p", mod: "workbench-artifacts", props: { terminal: "t" } }]);
  app.others = [{ pane: "v", mod: "workbench-artifacts", tab: "a" }];
  await send("artifacts");
  assert.deepEqual(app.runs.at(-1), ["pane.close", { pane: "v" }]);
});

test("only the rail takes commands, and none while Herdr checks the mod", () => {
  app.send = null;
  for (const part of ["tools", "stickies", undefined]) block(part);
  app.checking = true;
  block("rail");
  assert.equal(app.send, null);
  assert.deepEqual(block(undefined).render(cx).kids, []);
});

test("the path of a note can have a colon, and a command without one moves nothing", async () => {
  const path = addNote("plan: next.md", "# Plan"), { exec } = app, moved = [];
  app.exec = async (command, args) => {
    if (command !== "/usr/bin/trash") return exec(command, args);
    moved.push(...args);
    return { code: 0, stdout: "", stderr: "" };
  };
  block("rail");
  await send("trash-note");
  await send(`trash-note:${path}`);
  await until(() => moved.length);
  await settle();
  assert.deepEqual([moved, app.notices], [[path], []]);
});
