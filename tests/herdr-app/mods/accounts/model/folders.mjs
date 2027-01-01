#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { offers } from "../../../../../herdr-app/mods/accounts/model/folders.js";
import { HOME } from "../support/accounts.mjs";

const mine = { source: "claude-default", id: "claude-default", folder: `${HOME}/.claude`, use: true };
const old = { source: "sideflow/codex-work", id: "codex-work", folder: "/old/accounts/codex-work/.codex", use: false };

test("Use offers the folders that can stay where they are, and Import offers all", () => {
  const said = (...args) => offers(...args).map(({ act, label, hint }) => [act, label, hint]);
  assert.deepEqual(said("use", [mine, old], HOME), [["folder", "Claude Code · default", "~/.claude"]]);
  assert.deepEqual(said("use", [old], HOME), []);
  assert.deepEqual(said("import", [mine, old], HOME), [["folder", "Claude Code · default", "~/.claude"], ["folder", "Codex · work", "/old/accounts/codex-work/.codex"]]);
  assert.deepEqual(offers("import", null, HOME), []);
});
