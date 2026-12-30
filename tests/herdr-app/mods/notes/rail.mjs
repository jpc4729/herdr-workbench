#!/usr/bin/env node
// The rail at the right edge: its buttons, what they open, and the commands of the palette, which it takes.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { find, until } from "../../support/herdr.mjs";
import { COLORS, active, app, block, click, cx, fields, railButtons, railRow, settle } from "../../support/notes.mjs";

/** The icon has its file, and the ones of this repo are there. */
function hasIcon(el, icon) {
  assert.ok(find(el, `mods/${icon}`), icon);
  if (icon.startsWith("workbench-")) assert.ok(existsSync(new URL(`../../../../herdr-app/mods/${icon.replace("workbench-", "")}`, import.meta.url)), icon);
}

test("the key, the palette and the microphone in the rail open the Voice card, and the button shows it", async () => {
  const voice = globalThis[Symbol.for("workbench-voice")], opened = [];
  Object.assign(app, { openOverlay: (spec) => { opened.push(spec.props.held); return "o1"; }, sleep: () => new Promise((resolve) => { setTimeout(resolve, 1); }) });
  const rail = block("rail"), mic = () => find(rail.render(cx), "talk");
  for (const [open, held] of [[() => app.send("voice"), true], [() => app.send("talk"), false], [() => mic().$on_click({}, cx), false]]) {
    const before = opened.length;
    open();
    await until(() => mic().$selected);
    assert.deepEqual([opened.slice(before), mic().$accessibility_label], [[held], "Paste what you said"]);
    voice.card = null; // the card closed
    voice.press.last = 0;
    await until(() => !mic().$selected);
    assert.equal(mic().$accessibility_label, "Talk to the agent");
  }
});

test("the rail has the tools for the work at the top, and what a session loads and Insights at the bottom", () => {
  const rail = block("rail"), icons = {
    Artifacts: "workbench-artifacts/artifacts.svg", Checks: "workbench-checks/checks.svg", Sharpen: "workbench-sharpen/pencil.svg", "Talk to the agent": "workbench-voice/mic.svg",
    Notes: "workspace-chrome/file-text.svg", Stickies: "workbench-notes/sticky-note.svg", "Rules & skills": "workbench-spaces/icons/scroll-text.svg", Connections: "workbench-connections/plug.svg",
    Insights: "workbench-prompt-insights/chart.svg",
  };
  const names = Object.keys(icons);
  assert.deepEqual(railRow(rail).map((el) => el?.$accessibility_label ?? null), [...names.slice(0, 6), null, ...names.slice(6)]);
  for (const el of railButtons(rail)) hasIcon(el, icons[el.$accessibility_label]);
  app.shared["workspace.panels"] = [];
  assert.equal(railButtons(rail).length, names.length, "the shared list hides no button of the rail");
});

test("each button of the rail and of the top bar has the filled icon of its open state", () => {
  for (const id of ["open-artifacts", "panel-changes", "panel-checks", "panel-sharpen", "talk", "notes", "toggle-stickies", "panel-sources", "panel-connections", "open-insights"]) {
    assert.match(readFileSync(new URL(`../../../../herdr-app/mods/notes/filled/${id}.svg`, import.meta.url), "utf8"), /<svg[^>]*viewBox="0 0 24 24"/, id);
  }
});

test("each panel button opens its panel and closes it again", () => {
  const tools = block("tools"), rail = block("rail"), body = app.panel.children[0];
  for (const [view, id] of [[tools, "changes"], [rail, "sharpen"]]) {
    const button = () => find(view.render(cx), `panel-${id}`);
    app.runs = [];
    app.panel.hidden = true;
    body.active = id === "changes" ? "sharpen" : "changes";
    assert.equal(button().$selected, false, "a closed panel marks no button");
    button().$on_click({}, cx);
    assert.deepEqual(app.runs, [["layout.select", { stack: "panel-body", child: id }], ["layout.show", { id: "panel" }]]);
    app.panel.hidden = false;
    body.active = id;
    assert.deepEqual([button().$selected, button().$bg], [true, COLORS.selected]);
    button().$on_click({}, cx);
    assert.deepEqual(app.runs.at(-1), ["layout.hide", { id: "panel" }]);
  }
});

test("the rail marks each open panel, also two at once", () => {
  const rail = block("rail");
  assert.deepEqual(active(rail), []);
  app.panel = { id: "panel", hidden: false, children: [{ id: "checks" }, { id: "panel-body", active: "sources", children: ["changes", "sharpen", "sources"].map((id) => ({ id })) }] };
  assert.deepEqual(active(rail), ["panel-checks", "panel-sources"]);
  app.panel.children[1].active = "changes";
  assert.deepEqual(active(rail), ["panel-checks"], "Git has its button in the top bar");
});

test("the key of the old Files panel opens the Explorer in the sidebar", async () => {
  block("rail");
  app.sidebar = { id: "sidebar", hidden: true, size: { px: 268 }, children: [{ id: "sidebar-view", active: "spaces", children: [{ id: "spaces" }, { id: "files" }] }] };
  app.send("files");
  await Promise.resolve();
  assert.deepEqual(app.runs, [["layout.select", { stack: "sidebar-view", child: "files" }], ["layout.show", { id: "sidebar" }]]);
});

test("one active style marks a shown note and a shown Insights tab", () => {
  const rail = block("rail");
  assert.deepEqual(active(rail), []);
  const terminal = app.pane;
  app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null, name: `a.md · ${app.home}/herdr-app/notes/a.md` };
  assert.deepEqual(active(rail), ["notes"]);
  app.pane = { ...app.pane, mod: "workbench-prompt-insights", name: null };
  assert.deepEqual(active(rail), ["open-insights"]);
  app.pane = terminal;
  app.others = [{ pane: "i", terminal: null, mod: "workbench-prompt-insights", tab: "elsewhere", focused: true, cwd: null }];
  assert.deepEqual(active(rail), [], "a tab that is not shown marks nothing");
});

test("the palette has a command for each tool of the rail, which opens it beside the open panel", async () => {
  const { palette } = JSON.parse(readFileSync(new URL("../../../../herdr-app/mods/notes/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(palette.map((entry) => entry.command).toSorted(), ["artifacts", "changes", "checks", "connections", "insights", "new-sticky", "notes", "sharpen", "sharpen-stop", "sharpen-typed", "sources", "stickies", "talk"].map((name) => `workbench-notes.${name}`));
  const send = async (command) => { app.send(command); await Promise.resolve(); };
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

test("Insights opens one tab, also for two quick clicks, and then selects it in any space", async () => {
  const { insightsOpened, openInsights } = await import("../../../../herdr-app/shared/insights.js");
  const rail = block("rail"), request = () => app.shared["workbench-prompt-insights.open"];
  const opened = ["tab.new", { mod: "workbench-prompt-insights", props: {}, name: "Insights" }];
  click(rail.render(cx), "open-insights");
  click(rail.render(cx), "open-insights");
  app.send("insights");
  await Promise.resolve();
  assert.deepEqual(app.runs, [opened]);
  assert.deepEqual(Object.keys(request()), ["at"]);
  assert.ok(Math.abs(Date.now() - request().at) < 5000);
  app.others = [{ pane: "i", terminal: null, mod: "workbench-prompt-insights", tab: "elsewhere", focused: true, cwd: null }];
  insightsOpened(); // the new tab says so
  openInsights({ hit: { key: "h" }, caller: "popup", restore: { query: "q" } });
  assert.deepEqual(app.runs.slice(1), [["tab.select", { id: "elsewhere" }], ["pane.focus", { pane: "i" }]]);
  assert.deepEqual({ ...request(), at: 0 }, { hit: { key: "h" }, caller: "popup", restore: { query: "q" }, at: 0 });
  // A tab that closes soon after it opened can open again at once.
  app.others = [];
  click(rail.render(cx), "open-insights");
  assert.deepEqual(app.runs.at(-1), opened);
  app.others = [{ pane: "j", terminal: null, mod: "workbench-prompt-insights", tab: "new", focused: true, cwd: null }];
  insightsOpened();
  rail.render(cx);
  app.others = [];
  app.runs = [];
  click(rail.render(cx), "open-insights");
  assert.deepEqual(app.runs, [opened]);
  // Herdr did not open the last one.
  const { now } = Date;
  try {
    Date.now = () => now() + 6000;
    click(rail.render(cx), "open-insights");
  } finally {
    Date.now = now;
  }
  assert.deepEqual(app.runs, [opened, opened]);
});

test("the bar and the rail remember the last terminal for a file's tab, also in a remote space and while the panels are hidden", async () => {
  const { location } = await import("../../../../herdr-app/shared/sessions/last-terminal.js");
  const terminal = app.pane;
  for (const part of ["tools", "rail"]) {
    const view = block(part);
    for (const [machine, pane] of [[null, "near"], ["remote", "far"]]) {
      app.machine = machine;
      app.pane = { ...terminal, pane, cwd: `/repo/${part} ${pane}` };
      app.others = [];
      view.render(cx);
      app.others = [{ pane: "first", terminal: "t0", tab: "a", cwd: "/repo/other" }, { ...app.pane, focused: false }];
      app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null };
      assert.equal(location().cwd, `/repo/${part} ${pane}`);
    }
  }
});

test("check mode writes nothing and never starts a command", async () => {
  app.checking = true;
  app.exec = () => assert.fail("Unexpected command");
  for (const part of ["tools", "rail", undefined, "stickies"]) block(part).render(cx);
  await settle();
  assert.deepEqual([app.shared, app.writes, readdirSync(join(app.home, "herdr-app"))], [{}, [], []]);
});
