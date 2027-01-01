#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr } from "../support/herdr.mjs";

const app = { shared: {} };
fakeHerdr(app);
const { setEntry, tableOf } = await import("../../../herdr-app/shared/table.js");

test("a changed entry keeps its place, as a file of all spaces does in the row of tabs", () => {
  for (const [key, value] of [["a", "1"], ["b", "2"], ["a", "3"]]) setEntry("files", key, value);
  assert.deepEqual(Object.entries(tableOf("files")), [["a", "3"], ["b", "2"]]);
  setEntry("files", "a", null);
  assert.deepEqual(Object.entries(tableOf("files")), [["b", "2"]]);
});
