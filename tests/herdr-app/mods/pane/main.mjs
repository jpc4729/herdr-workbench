#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, fakeHerdr, find, hear, picture, text, texts } from "../../support/herdr.mjs";

// Draw the header of a pane.
const app = {};
fakeHerdr(app, { panes: () => [app.pane, ...app.beside ?? []], props: () => ({ pane: "p" }), keys: () => [{ section: "global", action: "pane.split:right", keys: "cmd-d" }], window: () => ({ platform: "macos" }) });
const { default: Pane } = await import("../../../../herdr-app/mods/pane/main.js");
const { fileKey } = await import("../../../../herdr-app/shared/window/files/key.js");
const { fileIcon } = await import("../../../../herdr-app/shared/ui/icons/file-icons.js");

function draw(pane, hovered = false) {
  app.pane = { pane: "p", tab: "a", focused: true, ...pane };
  const view = new Pane();
  view.init();
  if (hovered) view.render().$on_hover(true, hear({ notify() {} }));
  return view.render();
}
function header(pane) {
  const row = draw(pane);
  return { texts: texts(row).filter(Boolean), icon: all(row).map(picture).find(Boolean) };
}
const file = (path, on) => header({ mod: "workbench-editor", name: fileKey(path, on), title: "workbench-editor" });

const claude = { name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true };

test("the header of a file has its machine, folders, icon and name", () => {
  assert.deepEqual(file("/home/me/src/AGENTS.md"), { texts: ["~ › src ›", "AGENTS.md"], icon: fileIcon("AGENTS.md", true).path });
  assert.deepEqual(file("/home/me/x.py").texts, ["~ ›", "x.py"]);
  assert.deepEqual(file("/etc/hosts").texts, ["etc ›", "hosts"]);
  assert.deepEqual(file("/hosts").texts, ["/ ›", "hosts"]);
  assert.deepEqual(file("/srv/x.py", "vps").texts, ["vps: › srv ›", "x.py"], "a remote file keeps its machine");
  assert.deepEqual(file("/x.py", "vps").texts, ["vps: ›", "x.py"]);
});

test("an agent has the name of its session, and another pane that of its program", () => {
  const agent = { terminal: "t1", program: claude, cwd: "/home/me/src", branch: "main" };
  assert.deepEqual(header({ ...agent, title: "✳ Fix rounding" }), { texts: ["Fix rounding", "~/src · main"], icon: "icons/claude.svg" });
  assert.equal(find(draw({ ...agent, title: "✳ Fix rounding" }), "ph-name-p").$tooltip, "Fix rounding\nClaude Code\n~/src · main");
  assert.deepEqual(header(agent).texts, ["Claude Code", "~/src · main"]);
  assert.deepEqual(header({ mod: "other", name: fileKey("/etc/hosts") }).texts, ["hosts · /etc/hosts"]);
  assert.equal(header({ terminal: "t16", title: "t16", program: null }).texts[0], "Terminal");
});

test("a view with a title of its own has a name here only beside another pane", () => {
  const insights = { mod: "workbench-prompt-insights", name: null, title: "workbench-prompt-insights" }, diff = { mod: "workbench-changes", name: "Diff" };
  assert.deepEqual([insights, diff].map((pane) => header(pane).texts), [[], []]);
  app.beside = [{ pane: "q", tab: "a" }, { pane: "r", tab: "b" }];
  assert.deepEqual([insights, diff].map((pane) => header(pane).texts), [["Insights"], ["Diff"]]);
  app.beside = undefined;
});

test("a document has its menu in the header, clear of the other buttons", () => {
  app.runs = undefined;
  const view = draw({ mod: "workbench-artifacts", name: "The plan" }, true);
  find(view, "ph-more-p").$on_click({}, { stop_propagation() {} });
  assert.deepEqual(app.runs, [["workbench-artifacts.menu"]]);
  const over = all(view).find((el) => el.$absolute);
  assert.ok(view.$pr >= over.$w, `${view.$pr} ${over.$w}`);
  for (const name of [undefined, "Artifacts"]) assert.equal(find(draw({ mod: "workbench-artifacts", name }), "ph-more-p"), undefined, "no document, no menu");
});

test("the state of an agent has a name, and one that waits says so", () => {
  const state = (status, more) => find(draw({ terminal: "t1", program: claude, status, ...more }), "ph-state-p");
  assert.deepEqual(["working", "done", "blocked"].map((status) => state(status).$tooltip), ["Working", "Done", "Needs you"]);
  assert.deepEqual([state("idle"), state(null), text(state("blocked")), text(state("working"))], [undefined, undefined, "Needs you", ""]);
  assert.equal(state("blocked", { program_background: "#ffffff" }).$text_color, "#000000", "the color of a state is hard to read on the color of a program");
});

test("the buttons say what they do with their keys, and come over the text", () => {
  const view = draw({ terminal: "t1", program: claude }, true), button = (id) => find(view, `ph-${id}-p`);
  assert.deepEqual(["r", "d", "z", "x"].map((id) => [button(id).$accessibility_label, button(id).$tooltip]),
    [["Split right (⌘D)", "Split right (⌘D)"], ["Split down", "Split down"], ["Zoom", "Zoom"], ["Close pane", "Close pane"]]);
  app.runs = undefined;
  let stopped = 0;
  for (const id of ["r", "d", "z"]) button(id).$on_click({}, { stop_propagation: () => stopped++ });
  assert.deepEqual([app.runs, stopped], [[["pane.split", { direction: "right", pane: "p" }], ["pane.split", { direction: "down", pane: "p" }], ["pane.zoom", { pane: "p" }]], 3]);
  assert.equal(find(draw({ terminal: "t1", program: claude }), "ph-x-p"), undefined);
  assert.equal(find(draw({ terminal: "t1", program: claude, zoomed: true }, true), "ph-z-p").$tooltip, "Show all panes");
});

test("the × closes as the tab bar does, which asks and keeps a pinned tab", () => {
  app.overlays = app.runs = undefined;
  find(draw({ terminal: "t1", program: claude, status: "working" }, true), "ph-x-p").$on_click({}, { stop_propagation() {} });
  assert.deepEqual([app.runs.map(([command]) => command), app.overlays], [["workbench-tabs.close-pane:p"], undefined]);
});

test("a header asks for its own pane once, however many panes there are", () => {
  let asked = 0;
  app.beside = Array.from({ length: 100 }, (_, i) => ({ pane: `other${i}`, tab: "a" }));
  const { props } = globalThis.fakeHerdr;
  globalThis.fakeHerdr.props = () => { asked++; return { pane: "p" }; };
  try {
    app.pane = { pane: "p", tab: "a", terminal: "t1", program: claude };
    const others = app.beside, { panes } = globalThis.fakeHerdr;
    globalThis.fakeHerdr.panes = () => [...others, app.pane];
    const view = new Pane();
    view.init();
    assert.equal(find(view.render(), "ph-name-p").$tooltip, "Claude Code");
    globalThis.fakeHerdr.panes = panes;
  } finally {
    globalThis.fakeHerdr.props = props;
    app.beside = undefined;
  }
  assert.equal(asked, 1);
});
