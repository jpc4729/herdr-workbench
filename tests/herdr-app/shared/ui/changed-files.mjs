#!/usr/bin/env node
// The list of changed files that the Git panel and the Commit dialog share.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr, text } from "../../support/herdr.mjs";

fakeHerdr();
const { changedFile, groupRows, groupTitle, rowKey, thousands } = await import("../../../../herdr-app/shared/ui/changed-files.js");

test("a title stands above each group that has files, with all of its files in the count", () => {
  const a = { path: "a" }, b = { path: "b" }, rows = groupRows({ staged: [a], changes: [b, a], conflicts: [] }, { changes: 1202 });
  assert.deepEqual(rows.map(({ group, file }) => rowKey(group, file?.path)), ["#staged", "staged:a", "#changes", "changes:b", "changes:a"]);
  assert.deepEqual(rows.filter((row) => !row.file).map((row) => text(groupTitle(row, {}))), ["Staged 1", "Not staged 1,202"]);
  assert.deepEqual(groupRows({ conflicts: [b], staged: [a] }).map(({ group }) => group), ["conflicts", "conflicts", "staged", "staged"], "conflicts come first");
});

test("a number has commas also where the engine has no locales", () => {
  assert.deepEqual([7, 999, 1000, 1234567].map(thousands), ["7", "999", "1,000", "1,234,567"]);
});

test("a file says its letter, folder and name, and its state in words", () => {
  const row = changedFile({ path: "src/a\nb.js", letter: "U", group: "staged" }, {}, {});
  assert.equal(text(row), "U src/ a\\nb.js", "a line break shows");
  assert.equal(row.$accessibility_label, "src/a\\nb.js · Untracked · Staged");
  assert.match(changedFile({ path: "a", letter: "!", group: "conflicts" }, {}, {}).$tooltip, /Conflict/);
});
