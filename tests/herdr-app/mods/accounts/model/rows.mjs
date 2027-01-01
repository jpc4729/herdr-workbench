#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { actionOf, cursorRows, emptyNote, firstCursor, installedTools, keyOf, optional, removable, sections } from "../../../../../herdr-app/mods/accounts/model/rows.js";
import { due } from "../../../../../herdr-app/mods/accounts/model/usage.js";
import { NOW, byId, list, other } from "../support/accounts.mjs";

test("a section shows for each installed tool, in the spec's order, also with no account", () => {
  const agents = [
    { key: "grok", installed: true }, { key: "claude", installed: true }, { key: "codex", installed: false },
    { key: "antigravity", run: ["agy"], installed: true },
  ];
  const installed = installedTools(agents);
  assert.deepEqual([...installed].sort(), ["agy", "claude", "grok"]);
  assert.deepEqual(sections([], installed).map((s) => s.name), ["Claude Code", "Antigravity", "Grok"]);
  const loaded = sections(list.filter((a) => a.tool !== "agy"), installed);
  assert.deepEqual(loaded.map((s) => [s.tool, s.accounts.length]), [["claude", 4], ["codex", 2], ["agy", 0], ["grok", 1]]);
  assert.deepEqual(sections([], null), []);
});

test("an empty section, or one with no logged-in account, says so", () => {
  const [claude, , agy] = sections(list.filter((a) => a.tool !== "agy"), new Set(["claude", "codex", "agy"]));
  assert.equal(emptyNote(claude), null);
  assert.equal(emptyNote(agy), "No accounts yet");
  assert.equal(emptyNote({ ...claude, accounts: [byId("claude-team2"), byId("claude-broken")] }), "No Claude Code account is logged in");
});

test("the cursor starts on the first account that needs action, else the first", () => {
  const shown = sections(list, new Set());
  assert.equal(firstCursor(cursorRows(shown, new Set())), 2);
  assert.equal(firstCursor([byId("claude-default"), byId("codex-default")]), 0);
  assert.equal(firstCursor([]), 0);
});

test("each section has a connect row that the cursor reaches", () => {
  const none = new Set(), connect = (tool) => ({ tool, row: "connect" });
  assert.deepEqual(cursorRows(sections(list, new Set(["agy", "grok"])), none).map(keyOf), [
    "claude-default", "claude-team1", "claude-team2", "claude-broken", "claude/connect",
    "codex-default", "codex-regular", "codex/connect", "agy-default", "agy/connect", "grok-default", "grok/connect", "/use", "/import",
  ]);
  // An empty section still connects.
  assert.deepEqual(cursorRows(sections([], new Set(["claude", "grok"])), none), [connect("claude"), connect("grok"), { tool: "", row: "use" }, { tool: "", row: "import" }]);
  assert.deepEqual(cursorRows([], none), []);
  // The cursor starts on an account, not on a connect row before it.
  assert.equal(firstCursor([connect("claude"), byId("codex-default")]), 1);
  assert.equal(firstCursor([connect("claude"), connect("codex")]), 0);
});

test("an account that is not ready has one row, and a removed one only under its tool's kept history", () => {
  const all = [...list.filter((a) => a.id !== "claude-team2"), other("claude-team2", "pending"), other("claude-gone", "removing", 3), other("codex-old", "removed", 41)];
  const rows = (...open) => cursorRows(sections(all, null), new Set(open)).map(keyOf);
  assert.deepEqual(rows(), [
    "claude-default", "claude-team1", "claude-broken", "claude-team2", "claude-gone", "claude/connect",
    "codex-default", "codex-regular", "codex/connect", "codex/kept", "agy-default", "agy/connect", "grok-default", "grok/connect", "/use", "/import",
  ]);
  assert.deepEqual(rows("codex").slice(9, 11), ["codex/kept", "codex-old"]);
  assert.deepEqual(all.filter((a) => a.status).map((a) => [a.id, a.status, a.sessions, actionOf(a, null), due(a, NOW), removable(a)]), [
    ["claude-team2", "pending", 0, "retry", false, true], ["claude-gone", "removing", 3, "finish", false, false],
    ["codex-old", "removed", 41, "reconnect", false, true],
  ]);
  // An agy account that is not set up asks for its setup, not for a new login.
  const agy = other("agy-2", "pending");
  assert.deepEqual([agy.tool, actionOf(agy, null), due(agy, NOW), removable(agy)], ["agy", "retry", false, true]);
});

test("only Claude Code and Codex accounts can be removed once they are ready, also the default ones", () => {
  assert.deepEqual(list.filter(removable).map((a) => a.id), [
    "claude-default", "claude-team1", "claude-team2", "claude-broken", "codex-default", "codex-regular",
  ]);
  assert.equal(removable({ tool: "claude", row: "connect" }), false);
});

test("rows offer Log in when logged out and let agy restore its keyring login", () => {
  assert.equal(actionOf(byId("agy-default"), null), "relogin");
  // It needs none, so its button waits for the pointer or the cursor until the login expires.
  assert.deepEqual([optional(byId("agy-default"), null), optional(byId("agy-default"), "expired"), optional(byId("claude-default"), "expired")], [true, false, false]);
  assert.equal(actionOf(byId("claude-team2"), null), "login");
  assert.equal(actionOf(byId("claude-default"), "expired"), "relogin");
  assert.equal(actionOf(byId("claude-default"), "ok"), null);
  assert.equal(actionOf(byId("claude-default"), null), null);
  assert.equal(actionOf(byId("claude-broken"), null), null);
});
