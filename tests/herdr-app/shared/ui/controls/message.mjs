#!/usr/bin/env node
// The text area that sends with Enter.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr } from "../../../support/herdr.mjs";

fakeHerdr({});
const { MessageField } = await import("../../../../../herdr-app/shared/ui/controls/message.js");

test("Cmd+Enter sends the text before the key replaced the selection with a line break", () => {
  const sent = [], cx = {};
  const field = new MessageField({ placeholder: "", rows: [1, 2], changed() {}, send: (text) => sent.push(text), focus() {} });
  for (const [original, value, cursor, expected = original] of [
    ["abcd", "ab\ncd", 3],
    ["ab\ncd", "ab\ncd", 3],
    ["a\n", "a\nb", 3, "a\nb"],
    ["a b c d", "a \n  d", 5],
    ["x b c d", "a \nd", 3, "a \nd"],
    ["fix: typo in parser", "fix: typo in \n", 14],
    ["fix: all", "\n", 1],
    ["one\ntwo", "one\ntwo", 4],
    ["end", "end\n", 4],
  ]) {
    field.set(original);
    field.input.type(value, cx, cursor);
    field.input.emit("submit", cx, { secondary: true });
    assert.deepEqual(sent.splice(0), [expected]);
  }
});
