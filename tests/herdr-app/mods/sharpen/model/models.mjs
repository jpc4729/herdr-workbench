#!/usr/bin/env node
// Which model runs, and how a choice reads.
import assert from "node:assert/strict";
import { test } from "node:test";
import { choices } from "../../../../../herdr-app/shared/sharpen/model.js";
import { choose, label, otherChoice, withChoice } from "../../../../../herdr-app/mods/sharpen/model/models.js";
import { GROUPS, OPUS, SOL } from "../support/host.mjs";

test("a choice of a model from an older version or another tool still gives a model", () => {
  for (const bad of [undefined, null, "x", [], [{ tool: "claude" }], [null]]) assert.equal(label(choices(bad)[0], GROUPS), "Opus 5.6 · Low");
  assert.deepEqual(withChoice({ ...OPUS, effort: "high" }, [OPUS]).map((c) => c.effort), ["high"]);
  assert.deepEqual([["xhigh"], ["medium", "low"], ["high"], []].map((efforts) => choose("codex", { id: "a", name: "A", efforts }, "high").effort), ["xhigh", "low", "high", ""]);
  assert.equal(otherChoice(OPUS, [OPUS, { tool: "agy", model: "neon-low", name: "old", effort: "" }], GROUPS).name, "Neon (Low)", "a recent model of another tool comes first");
  assert.equal(otherChoice(OPUS, [OPUS, { ...OPUS, model: "haiku" }, SOL], GROUPS.slice(0, 1)).name, "Haiku 5.5", "with one tool, another of its models");
  assert.equal(otherChoice(OPUS, [OPUS], []), undefined);
  // An effort has the same name as in Insights, and one that the tool takes itself has none.
  assert.deepEqual(["xhigh", ""].map((effort) => label({ ...OPUS, effort }, GROUPS)), ["Opus 5.6 · Extra high", "Opus 5.6"]);
});
