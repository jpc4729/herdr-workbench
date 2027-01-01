#!/usr/bin/env node
// Each space gets its own open panels back.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { act, app, apply, cx, reset, seen } from "../../../support/hosts/panels.mjs";

const { PanelMemory } = await import("../../../../../herdr-app/mods/tabs/state/panels.js");
const { openPanel, togglePanel } = await import("../../../../../herdr-app/shared/window/layout/panels.js");

beforeEach(reset);

/** The tab row of one window, which keeps the memory. */
function window(space = "s1") {
  const memory = new PanelMemory();
  const draw = () => memory.sync(space, app.layout, cx);
  draw();
  return { draw, go(id) { space = id; draw(); const sent = apply(); draw(); return sent; } };
}
const stored = () => JSON.parse(app.storage.panels);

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
