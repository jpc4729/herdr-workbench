#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { connecting, listedRow, loginArgs, loginTitle, nameError, newAccount, terminal } from "../../../../../herdr-app/mods/accounts/model/logins.js";
import { APP, NOW, ROOT, account, byId, list } from "../support/accounts.mjs";

test("managed names are limited to 32 safe characters, and default is reserved", () => {
  for (const name of ["mode 3", "Mode3", "-x", "_x", "a.b", "a/b", "../work", "x".repeat(33), "", "default"]) {
    assert.ok(nameError(name), name);
  }
  for (const name of ["mode3", "3", "a_b-c", "x".repeat(32), "model", "codex-work"]) {
    assert.equal(nameError(name), null, name);
  }
  assert.deepEqual(loginArgs(newAccount("codex", "work")), ["connect", "codex", "work"]);
});

test("an existing name in any letter case selects the existing account", () => {
  const entry = account("codex-Work");
  const rows = [...list, entry];
  assert.equal(listedRow(newAccount("codex", "work"), rows), entry);
  assert.equal(listedRow(newAccount("claude", "work"), rows), null);
});

test("a login passes only the ID to the program, in a space that opens Accounts again after a success", () => {
  assert.equal(loginTitle(byId("claude-team1")), "Log in to Claude Code · team1");
  assert.deepEqual(terminal("Log in", ["accounts.py", "sign-in", "claude-team1"], ROOT, APP), {
    name: "Log in", folder: ROOT, machine: "",
    argv: ["/bin/sh", "-c", '"$@" && HERDR_APP_HOME="$0" herdr-app do workbench-spaces.accounts', APP, "accounts.py", "sign-in", "claude-team1"],
  });
  assert.deepEqual([loginTitle({ tool: "agy", connect: true }), loginArgs({ tool: "agy", connect: true })], ["Log in to Antigravity", ["connect", "agy"]]);
  // A setup that stopped and a removed account go on in their folder.
  for (const status of ["pending", "removed"]) assert.deepEqual(loginArgs({ ...byId("claude-team2"), status }), ["sign-in", "claude-team2"]);
});

test("Accounts, reopened after a login, finds the row it started from for 30 minutes", () => {
  const entry = JSON.stringify({ tool: "claude", id: "claude-team1", at: NOW - 60 });
  assert.equal(connecting(entry, list, NOW), byId("claude-team1"));
  assert.equal(connecting(JSON.stringify({ tool: "claude", id: "claude-team1", at: NOW - 31 * 60 }), list, NOW), null);
  assert.equal(connecting(JSON.stringify({ tool: "codex", id: "claude-team1", at: NOW }), list, NOW), null);
  assert.equal(connecting("{", list, NOW), null);
  assert.equal(connecting(null, list, NOW), null);
  assert.equal(connecting(undefined, list, NOW), null);
  assert.equal(connecting("null", list, NOW), null);
});
