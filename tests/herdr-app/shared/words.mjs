#!/usr/bin/env node
// Numbers, lists and sentences, in the words of the window.
import assert from "node:assert/strict";
import { test } from "node:test";
import { listed, sentence, total } from "../../../herdr-app/shared/words.js";

test("a count has commas, also where the engine has no locales", () => {
  assert.deepEqual([1, 0, 999, 1000, 1234567].map((n) => total(n, "file")), ["1 file", "0 files", "999 files", "1,000 files", "1,234,567 files"]);
  assert.deepEqual([1, 2000].map((n) => total(n, "match", "matches")), ["1 match", "2,000 matches"]);
});

test("a list has “and” before its last part", () => {
  assert.deepEqual([[], ["a"], ["a", "b"], ["a", "b", "c"]].map(listed), ["", "a", "a and b", "a, b and c"]);
});

test("a reason of a program is a sentence", () => {
  assert.deepEqual(["could not log out", "Wait…", "why?", "", null].map(sentence), ["Could not log out.", "Wait…", "Why?", "", ""]);
});
