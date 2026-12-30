#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, fakeHerdr, find, picture, texts } from "../../support/herdr.mjs";

// Draw the header of a pane.
const app = {};
fakeHerdr(app, { panes: () => [app.pane], props: () => ({ pane: "p" }) });
const { default: Pane } = await import("../../../../herdr-app/mods/pane/main.js");
const { fileKey } = await import("../../../../herdr-app/shared/open.js");
const { fileIcon } = await import("../../../../herdr-app/shared/icons.js");

function header(pane) {
  app.pane = { pane: "p", tab: "a", focused: true, ...pane };
  const view = new Pane();
  view.init();
  const row = view.render();
  return { texts: texts(row), icon: all(row).map(picture).find(Boolean) };
}
const file = (path, on) => header({ mod: "workbench-editor", name: fileKey(path, on), title: "workbench-editor" });

const claude = { name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true };
function close(pane) {
  app.pane = { pane: "p", tab: "a", terminal: "t1", program: claude, focused: true, ...pane };
  app.overlays = app.runs = undefined;
  const view = new Pane();
  view.init();
  view.hovered = true;
  find(view.render(), "ph-x-p").$on_click({}, { stop_propagation() {} });
  return app;
}

test("the header of a file has its machine, folders, icon and name", () => {
  assert.deepEqual(file("/home/me/src/AGENTS.md"), { texts: ["~ › src", "›", "AGENTS.md", ""], icon: fileIcon("AGENTS.md", true).path });
  assert.deepEqual(file("/home/me/x.py").texts, ["~", "›", "x.py", ""]);
  assert.deepEqual(file("/etc/hosts").texts, ["etc", "›", "hosts", ""]);
  assert.deepEqual(file("/hosts").texts, ["/", "›", "hosts", ""]);
  assert.deepEqual(file("/srv/x.py", "vps").texts, ["vps: › srv", "›", "x.py", ""], "a remote file keeps its machine");
  assert.deepEqual(file("/x.py", "vps").texts, ["vps:", "›", "x.py", ""]);
});

test("other panes keep the shipped header", () => {
  assert.deepEqual(header({ terminal: "t1", program: claude, cwd: "/home/me/src", branch: "main" }), { texts: ["Claude Code", "~/src · main"], icon: "icons/claude.svg" });
  assert.deepEqual(header({ mod: "other", name: fileKey("/etc/hosts") }).texts, ["hosts · /etc/hosts", ""]);
  assert.equal(header({ mod: "workbench-prompt-insights", name: null, title: "workbench-prompt-insights" }).texts[0], "Insights");
});

test("the × closes as the tab bar does, which asks and keeps a pinned tab", () => {
  const { runs, overlays } = close({ status: "working" });
  assert.deepEqual([runs, overlays], [[["workbench-tabs.close-pane:p"]], undefined]);
});
