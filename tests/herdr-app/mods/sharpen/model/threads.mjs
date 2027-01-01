#!/usr/bin/env node
// The titles and the threads of the history, and the text to select.
import assert from "node:assert/strict";
import { test } from "node:test";
import { exactly, startOf, threadsOf } from "../../../../../herdr-app/mods/sharpen/model/threads.js";
import { entry, seen } from "../support/host.mjs";

test("a title and the first words of a prompt are short", () => {
  assert.deepEqual([startOf("a\n\n b", 9), startOf("abc def", 4)], ["a b", "abc…"]);
  assert.deepEqual([{ title: "Fix it", result: "x" }, { result: "## Fix the bug", title: "" }, { result: "a b c d e f g h" }, { prompt: "x".repeat(70) }].map((e) => threadsOf([{ ...entry(1), ...e, ...(e.prompt && { result: undefined }) }])[0].title), ["Fix it", "Fix the bug", "a b c d e f g…", `${"x".repeat(60)}…`]);
});

test("the entries make threads", () => {
  const first = entry(1, { state: "failed", result: undefined, title: undefined }), again = entry(2, { thread: first.id, prompt: "rough 1", title: "Fix it" }), more = entry(3, { thread: first.id, title: "More" }), other = entry(2.5);
  const [one, two, ...none] = threadsOf([more, other, first, again]);
  assert.deepEqual([one.id, one.title, one.all.length, one.turns.map(({ at }) => at), one.results, one.last, none], [first.id, "Fix it", 3, [again.at, more.at], 2, more, []]);
  assert.deepEqual([two.id, two.results], [other.id, 1]);
  assert.deepEqual(threadsOf([]), []);
});

test("the text to select is exactly the text", () => {
  for (const some of ["# A\n\n\n- `b` *c* <b>&amp; &#32;\n    in\tdent  \n\t1. d\\", "a\\\nb", "www.example.com a@b.co https://x.y/_z_", "“ü” 🦓\u00a0"]) assert.equal(seen(exactly(some)), some.trimEnd());
  assert.equal(exactly("\n\n  a\r\nb \n"), "&#32;&#32;a\\\nb");
  // Each mark is written so that Markdown does not use it, and no line is empty, which would end the paragraph.
  assert.equal(exactly("*a*\n\n_b"), "\\*a\\*\\\n\\\n\\_b");
});
