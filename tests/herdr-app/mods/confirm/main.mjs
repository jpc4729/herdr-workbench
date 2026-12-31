#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmView, confirmKey } from "../../../../herdr-app/mods/confirm/model.js";
import { app, getRow } from "../../support/hosts/spaces.mjs";

const { default: Confirm } = await import("../../../../herdr-app/mods/confirm/main.js");

test("only a true `destructive` makes the main button one of danger", () => {
  assert.deepEqual([true, "yes", undefined].map((destructive) => confirmView({ destructive }).destructive), [true, false, false]);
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
