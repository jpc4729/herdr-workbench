#!/usr/bin/env node
import assert from "node:assert/strict";
import { confirmView, primaryColors, confirmKey } from "../../herdr-app/mods/repo-confirm/model.js";
import { app, cases, getRow, test } from "./support/repo-spaces-host.mjs";

const { default: Confirm } = await import("../../herdr-app/mods/repo-confirm/main.js");

const theme = { solid: "#eeeeee", solid_foreground: "#111111", blocked: "#e06c75" };

test("only a destructive confirm colors its primary in the blocked color", () => {
  assert.equal(confirmView({ destructive: true }).destructive, true);
  assert.equal(confirmView({ destructive: "yes" }).destructive, false);
  assert.equal(primaryColors(theme, true).bg, "#e06c75");
  assert.deepEqual(primaryColors(theme, false), { bg: "#eeeeee", fg: "#111111" });
});

test("Enter confirms only on its first press, so a held Enter cannot run an abort", () => {
  assert.equal(confirmKey({ key: "enter", is_held: false }), "yes");
  assert.equal(confirmKey({ key: "enter" }), "yes");
  assert.equal(confirmKey({ key: "enter", is_held: true }), "held");
  assert.equal(confirmKey({ key: "escape" }), "no");
  assert.equal(confirmKey({ key: "a" }), null);
});

test("a short confirmation keeps the warning and title scrollable above the buttons", () => {
  app.viewport = { width: 600, height: 300 };
  app.zoom = 3;
  app.props = { title: "Abort the merge in main?", detail: "This drops the conflict fixes.", destructive: true, verb: "Abort merge" };
  try {
    const root = new Confirm().render();
    const detail = getRow(root, "workbench-confirm-detail");
    assert.equal(detail.overflow, "overflow_y_scrollbar");
    assert.ok(detail.flat(Infinity).includes(app.props.title));
    assert.ok(detail.flat(Infinity).includes(app.props.detail));
    assert.equal(getRow(detail, "yes"), undefined);
    assert.ok(getRow(root, "yes"));
    assert.ok(getRow(root, "no"));
  } finally {
    delete app.props;
    delete app.viewport;
    delete app.zoom;
  }
});

console.log(`herdr-app workbench-confirm: ${cases} cases passed`);
