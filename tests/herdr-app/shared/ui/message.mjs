#!/usr/bin/env node
// The text area that sends with Enter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr } from "../../support/herdr.mjs";

fakeHerdr({});
const { beforeEnter } = await import("../../../../herdr-app/shared/ui/message.js");

test("the text before Enter comes back without its line break", () => {
  assert.deepEqual([beforeEnter("ab\ncd", 3, "abcd"), beforeEnter("ab\ncd", 3, "ab\ncd"), beforeEnter("a\nb", 3, "a\n")], ["abcd", "ab\ncd", "a\nb"]);
  assert.deepEqual([beforeEnter("a \n  d", 5, "a b c d"), beforeEnter("a \nd", 3, "x b c d")], ["a b c d", "a \nd"], "in place of a selection, but not of another text");
});
