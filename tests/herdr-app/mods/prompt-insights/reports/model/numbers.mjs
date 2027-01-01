#!/usr/bin/env node
// How the numbers of a report are written.
import assert from "node:assert/strict";
import test from "node:test";
import { change, compact, percent } from "../../../../../../herdr-app/mods/prompt-insights/reports/model/numbers.js";

test("a number is short, and a change says how large it is, also from nothing", () => {
  assert.deepEqual([0, 999, 1000, 999_999, 12_345_678, 5e15].map(compact), ["0", "999", "1K", "1M", "12.3M", "5000T"]);
  assert.deepEqual([[0, 0], [1, 1000], [1, 3]].map(([part, all]) => percent(part, all)), ["0%", "<1%", "33%"]);
  assert.deepEqual([[0, 0], [5, 0], [10, 1], [99, 10], [10, 10], [12, 10], [8, 10], [0, 10]].map(([now, before]) => change(now, before)), ["–", "New", "10×", "+890%", "Same", "+20%", "−20%", "−100%"]);
});
