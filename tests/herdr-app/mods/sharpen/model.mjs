#!/usr/bin/env node
// The parts of Sharpen with no panel: titles, threads, models and the text to select.
import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUPS, OPUS, entry, seen } from "../../support/sharpen.mjs";
import { choices } from "../../../../herdr-app/shared/sharpen/model.js";
import { choose, label, otherChoice, withChoice } from "../../../../herdr-app/mods/sharpen/choice.js";
import { exactly, preview, threadsOf, titleOf } from "../../../../herdr-app/mods/sharpen/thread.js";

const { beforeEnter } = await import("../../../../herdr-app/shared/ui/message.js");

test("a title and the first words of a prompt are short", () => {
  assert.deepEqual([preview("a\n\n b", 9), preview("abc def", 4)], ["a b", "abc…"]);
  assert.deepEqual([{ title: "Fix it", result: "x" }, { result: "## Fix the bug", title: "" }, { result: "a b c d e f g h" }, { prompt: "x".repeat(70) }].map((e) => titleOf({ ...entry(1), ...e, ...(e.prompt && { result: undefined }) })), ["Fix it", "Fix the bug", "a b c d e f g…", `${"x".repeat(60)}…`]);
});

test("the text before Enter comes back without its line break", () => {
  assert.deepEqual([beforeEnter("ab\ncd", 3, "abcd"), beforeEnter("ab\ncd", 3, "ab\ncd"), beforeEnter("a\nb", 3, "a\n")], ["abcd", "ab\ncd", "a\nb"]);
  assert.deepEqual([beforeEnter("a \n  d", 5, "a b c d"), beforeEnter("a \nd", 3, "x b c d")], ["a b c d", "a \nd"], "in place of a selection, but not of another text");
});

test("a choice of a model from an older version or another tool still gives a model", () => {
  for (const bad of [undefined, null, "x", [], [{ tool: "claude" }], [null]]) assert.equal(label(choices(bad)[0], GROUPS), "Opus 5.6 · Low");
  assert.deepEqual(withChoice({ ...OPUS, effort: "high" }, [OPUS]).map((c) => c.effort), ["high"]);
  assert.deepEqual([["xhigh"], ["medium", "low"], ["high"], []].map((efforts) => choose("codex", { id: "a", name: "A", efforts }, "high").effort), ["xhigh", "low", "high", ""]);
  assert.equal(otherChoice(OPUS, [OPUS, { tool: "agy", model: "neon-low", name: "old", effort: "" }], GROUPS).name, "Neon (Low)", "a recent model of another tool comes first");
  assert.equal(otherChoice(OPUS, [OPUS], []), undefined);
  // An effort has the same name as in Insights, and one that the tool takes itself has none.
  assert.deepEqual(["xhigh", ""].map((effort) => label({ ...OPUS, effort }, GROUPS)), ["Opus 5.6 · Extra high", "Opus 5.6"]);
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
