#!/usr/bin/env node
// What the Git panel makes of the output of Git, with nothing of Herdr.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readCounts, readStaged, readStatus } from "../../../../../herdr-app/mods/changes/model/status.js";

test("a path has a row in each of its groups, and the limit hides no conflict and no staged file", () => {
  const { files, ...rest } = readStatus("MM both\0UU clash\0?? new\0");
  assert.deepEqual(files.map(({ group, path, status, fresh }) => [group, path, status, fresh]), [["conflicts", "clash", "!", false], ["staged", "both", "M", false], ["changes", "both", "M", false], ["changes", "new", "U", true]]);
  assert.deepEqual(rest, { stagedPaths: ["both"], total: 3, totals: { staged: 1, changes: 2, conflicts: 1 } });
  const many = readStatus(`${Array.from({ length: 1200 }, (_, i) => `?? ${i}\0`).join("")}A  last\0UU clash\0`);
  assert.deepEqual([many.files.length, many.files.slice(0, 2).map(({ path }) => path), many.total, many.totals.changes], [1000, ["clash", "last"], 1202, 1200]);
});

test("counts and staged objects go by the whole path, also with a tab in its name", () => {
  assert.deepEqual([...readCounts("1\t2\ta\tb\0-\t-\tpicture\x000\t0\tclash\x003\t1\tclash\0")], [["a\tb", { add: 1, del: 2, binary: false }], ["picture", { add: 0, del: 0, binary: true }], ["clash", { add: 3, del: 1, binary: false }]]);
  assert.deepEqual([...readStaged(":1 2 A\0x\0:3 4 M\0y\0")], [["x", ":1 2 A"], ["y", ":3 4 M"]]);
});
