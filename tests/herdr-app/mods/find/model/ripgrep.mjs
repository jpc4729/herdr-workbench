#!/usr/bin/env node
// What the output of rg says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { failure, foundLines, hasMore, listOf } from "../../../../../herdr-app/mods/find/model/ripgrep.js";

test("rg's lines keep a colon in the name and in the text", () => {
  assert.deepEqual(foundLines("./a:1.js\u00003:7:x: y\r\n./b.js\u00001:1:z\n./b.js\u000012"), [
    { path: "a:1.js", line: 3, column: 7, text: "x: y" }, { path: "b.js", line: 1, column: 1, text: "z" },
  ]);
  assert.deepEqual(foundLines("./a\nb.js\u00001:1:z\n"), [], "the end of a name is another file");
});

test("a list knows when it was cut", () => {
  assert.deepEqual(listOf(""), { names: [], cut: false });
  assert.deepEqual(listOf("a\0b c\0"), { names: ["a", "b c"], cut: false });
  assert.deepEqual(listOf("a\0b"), { names: ["a"], cut: true }, "a half name is no file");
  assert.equal(listOf(`${"x".repeat(5_999_999)}\0`).cut, true, "a cut just after a name");
});

test("each failure says what the user can do", () => {
  const why = (code, stderr = "", stdout = "") => failure({ code, stdout, stderr });
  assert.deepEqual([why(0), why(0, "a warning", "./a.js")], ["", ""]);
  assert.equal(why(0, "rg: the disk failed\n"), "rg: the disk failed", "the code is that of head");
  assert.match(why(127), /Install the program rg/);
  assert.match(why(3), /This folder does not open/);
  assert.deepEqual([why(1, " no pipe\n"), why(1)], ["no pipe", "The search did not run."]);
});

test("there is more after 100 lines of one file or 500 in all", () => {
  const lines = (count, path) => Array.from({ length: count }, (_, i) => ({ path: path(i), line: i, column: 1, text: "" }));
  assert.deepEqual([[], lines(99, () => "a"), lines(499, String)].map(hasMore), [false, false, false]);
  assert.deepEqual([lines(100, () => "a"), lines(500, String)].map(hasMore), [true, true]);
});
