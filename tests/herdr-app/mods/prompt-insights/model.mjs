#!/usr/bin/env node
import assert from "node:assert/strict";
import test from "node:test";
import { sourceName } from "../../../../herdr-app/mods/prompt-insights/model.js";

test("only an account beside the first one of its tool has a name of its own", () => {
  const names = ["", "claude", "claude-default", "claude-work"].map((id) => sourceName("claude", id));
  assert.deepEqual(names, ["Claude Code", "Claude Code", "Claude Code", "Claude Code · work"]);
});
