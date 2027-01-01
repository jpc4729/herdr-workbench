#!/usr/bin/env node
// The changes in the rows of a diff.
import assert from "node:assert/strict";
import { test } from "node:test";
import { changeEnd, changeStarts, diffRows, sideRows } from "../../../../../../herdr-app/mods/changes/diff/model/rows.js";

test("two sides have the same changes as one, also around the note on the last line", async () => {
  const rows = diffRows(["@@ -1,6 +1,6 @@", " a", "-b", "-c", "+B", " d", "+e", " f", "-g", "\\ No newline at end of file", "+g"]);
  const sides = sideRows(rows);
  assert.deepEqual([changeStarts(rows), changeStarts(sides)], [[2, 6, 8], [2, 5, 7]]);
  assert.deepEqual([changeEnd(rows, 8), changeEnd(sides, 7)], [11, 9]);
  assert.deepEqual(sides.slice(1, 6).map(({ left, right }) => [left?.text, left?.number, right?.text, right?.number]),
    [["a", 1, "a", 1], ["b", 2, "B", 2], ["c", 3, undefined, undefined], ["d", 4, "d", 3], [undefined, undefined, "e", 4]]);
});
