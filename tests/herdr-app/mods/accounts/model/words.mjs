#!/usr/bin/env node
// The days and times of a reset are local, so pin the zone before any Date.
process.env.TZ = "UTC";
import assert from "node:assert/strict";
import { test } from "node:test";
import { detailLine, noteOf, rowLabel } from "../../../../../herdr-app/mods/accounts/model/words.js";
import { HOME, NOW, aged, broken, byId } from "../support/accounts.mjs";

test("the second line: account and plan, with the states that replace them", () => {
  assert.equal(detailLine(byId("claude-default")), "me@example.com · Max");
  assert.equal(detailLine(byId("claude-team1")), "me@example.com");
  const reserve = byId("codex-regular");
  for (const [login, expected] of [[null, "Login unknown"], ["expired", "Not logged in"], ["connected", "Logged in"], ["ok", "Logged in"]]) {
    assert.equal(detailLine(reserve, login), expected);
    assert.ok(rowLabel(reserve, NOW, HOME, { login }).includes(expected));
  }
  assert.equal(detailLine({ ...reserve, state: "ok" }), "Logged in");
  assert.equal(detailLine(byId("claude-broken")), "Cannot read this account");
  assert.equal(detailLine(byId("grok-default")), "me@x.com · SuperGrok");
});

test("the note below an account says why no session can use it, else whose limits it shares", () => {
  const gone = broken("claude-work", `The folder ${HOME}/.claude-work is gone`, `${HOME}/.claude-work`);
  assert.deepEqual([gone, byId("claude-team1"), byId("claude-default")].map((a) => noteOf(a, HOME)),
    ["The folder ~/.claude-work is gone.", "Same login as Claude Code · default: these accounts share limits.", null]);
});

test("a row's screen reader label reads the whole row", () => {
  assert.equal(rowLabel(byId("claude-default"), NOW, HOME),
    "Claude Code · default, me@example.com, Max. 5-hour 34 percent, resets in 2 hours 10 minutes. "
    + "Week 92 percent, near the limit, resets Tuesday 9:00. Updated 3 minutes ago.");
  assert.equal(rowLabel(byId("claude-team1"), NOW, HOME),
    "Claude Code · team1, me@example.com. 5-hour 0 percent, reset. Week 15 percent, resets in 20 hours 30 minutes. "
    + "Updated 2 hours ago. Same login as Claude Code · default: these accounts share limits.");
  assert.equal(rowLabel(byId("claude-team2"), NOW, HOME), "Claude Code · team2, Not logged in.");
  assert.equal(rowLabel(byId("claude-broken"), NOW, HOME), "Claude Code · broken, Cannot read this account. Cannot read ~/.claude-broken/.claude.json.");
  assert.equal(rowLabel(byId("agy-default"), NOW, HOME),
    "Antigravity · default, me@example.org. Gemini 5-hour 15 percent, resets in 1 hour. Gemini week 17 percent, resets Wednesday 0:00. "
    + "Claude/GPT 5-hour 0 percent. Claude/GPT week 0 percent. Updated just now.");
  assert.equal(rowLabel(byId("grok-default"), NOW, HOME),
    "Grok · default, me@x.com, SuperGrok. 5-hour unknown. Week 2 percent, resets Monday 12:00. Updated 10 minutes ago.");
});

test("the screen reader hears a refresh and a failed one", () => {
  const a = aged("codex", 7200, 600);
  assert.match(rowLabel(a, NOW, HOME, { refresh: "refreshing" }), /Updated 2 hours ago\. Refreshing\.$/);
  assert.match(rowLabel(byId("claude-default"), NOW, HOME, { login: "expired" }), / Login expired\.$/);
  assert.match(rowLabel(byId("claude-default"), NOW, HOME, { login: "connected" }), / Connected\.$/);
  assert.match(rowLabel(a, NOW, HOME, { refresh: "failed" }), /Updated 2 hours ago\. Cannot refresh the usage\.$/);
});
