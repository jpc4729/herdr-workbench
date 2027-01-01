#!/usr/bin/env node
// The page keys of a list that scrolls.
import assert from "node:assert/strict";
import { test } from "node:test";
import { element, fakeHerdr, find } from "../../../support/herdr.mjs";

const app = { view: { width: 400, height: 100 } };
fakeHerdr(app);
const { Lines } = await import("../../../../../herdr-app/shared/ui/lists/lines.js");
const cx = { notify() {}, timer: { after() {} } };

test("in a very low list, each page key still goes its way", () => {
  app.view = { width: 400, height: 36 };
  const list = new Lines();
  app.scrolled = 200;
  for (const [key, top] of [["pagedown", 218], ["pageup", 182]]) {
    list.key(key, true, cx);
    assert.deepEqual(list.target, { top }, key);
  }
  app.view = { width: 400, height: 100 };
});

test("Page Down goes on by a screen in a line that is higher than the list", () => {
  for (const known of [30, undefined]) {
    const list = new Lines(), lines = [{ height: known, draw: () => element() }, { draw: () => element() }];
    const draw = () => list.draw("list", lines, true, cx), tree = draw();
    for (const [id, height] of [["line-0", 30], ["line-1", 970]]) find(tree, id)?.$on_size_change({ height }, cx);
    for (const [key, top, from, to] of [["pagedown", 200, 260, 360], ["pageup", 200, 140, 240], ["pagedown", 850, 910, 1000], ["pageup", 20, 0, 100]]) {
      app.scrolled = top;
      list.key(key, true, cx);
      const { $top, $h } = draw().kids[app.revealed];
      assert.deepEqual([$top, $top + $h], [from, to], `${key} at ${top}`);
    }
  }
});
