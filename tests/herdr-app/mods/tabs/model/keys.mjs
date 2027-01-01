#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { KEYS, planKeys } from "../../../../../herdr-app/mods/tabs/model/keys.js";

const SHIPPED = { global: { "cmd-t": "tab.new", "cmd-p": "mod.open:picker", "cmd-w": "tab.close", "ctrl-tab": "tab.next", "ctrl-shift-tab": "tab.prev", "cmd-shift-w": "pane.close" }, terminal: { "alt-left": "send:\u001bb" } };

test("the VS Code keys take only free keys and those as Herdr ships them", () => {
  const all = planKeys(JSON.stringify(SHIPPED)), file = JSON.parse(all.text);
  assert.deepEqual([all.added.length, all.kept], [KEYS.length, []]);
  assert.deepEqual([file.terminal, file.global, file["layout:workbench"]["cmd-p"]], [SHIPPED.terminal, SHIPPED.global, "workbench-tabs.find"], "other layouts keep the keys of Herdr");
  assert.deepEqual(planKeys(all.text).added, [], "a second time changes nothing");
  // The user's own keys, also with the modifiers in another order, stay.
  const own = planKeys(JSON.stringify({ global: { ...SHIPPED.global, "cmd-p": "app.palette", "shift-cmd-f": { command: "terminal.search" }, "cmd-k": "terminal.clear" } }));
  assert.deepEqual(own.kept, ["cmd-p: app.palette", "shift-cmd-f: terminal.search", "cmd-k: terminal.clear"]);
  assert.ok(!own.added.some((keys) => /^cmd-(p|k .*|shift-f)$/.test(keys)));
  assert.equal(JSON.parse(own.text)["layout:workbench"]["cmd-shift-f"], undefined);
  assert.deepEqual(planKeys(JSON.stringify({ global: { "cmd-T": "tab.new" }, "layout:workbench": { "cmd-w": "tab.close" } })).kept, ["cmd-w: tab.close", "cmd-T: tab.new"], "a capital letter is a key with Shift");
  assert.deepEqual(planKeys(JSON.stringify({ global: SHIPPED.global, terminal: { "cmd-w": "send:x", "cmd-k": "terminal.clear" } })).kept.sort(), ["cmd-k: terminal.clear", "cmd-w: send:x"], "a key of the terminal wins there");
  assert.throws(() => planKeys("// mine\n{}"));
  // One press hides each two-step key that starts with it.
  const steps = planKeys(JSON.stringify({ global: SHIPPED.global, terminal: { "shift-cmd-e x": "send:x" }, "layout:workbench": { "cmd-w y": "mine" } }));
  assert.deepEqual(steps.kept, ["cmd-w y: mine", "shift-cmd-e x: send:x"]);
  assert.ok(!steps.added.includes("cmd-shift-e") && !steps.added.includes("cmd-w") && steps.added.includes("cmd-shift-w"));
});
