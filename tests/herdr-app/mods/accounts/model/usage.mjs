#!/usr/bin/env node
// The days and times of a reset are local, so pin the zone before any Date.
process.env.TZ = "UTC";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ageState, ageText, due, failTip, refreshTip } from "../../../../../herdr-app/mods/accounts/model/usage.js";
import { percentText, resetText } from "../../../../../herdr-app/shared/sessions/accounts.js";
import { NOW, account, aged, at } from "../support/accounts.mjs";

test("usage cells: percent, then reset time, relative under a day, else weekday and time", () => {
  assert.equal(percentText(34), "34%");
  assert.equal(percentText(33.6), "34%");
  assert.equal(percentText(0), "0%");
  assert.equal(percentText(null), "–");
  assert.equal(resetText(NOW + 7800, NOW), "2h 10m");
  assert.equal(resetText(NOW + 7200, NOW), "2h");
  assert.equal(resetText(NOW + 45 * 60, NOW), "45m");
  assert.equal(resetText(NOW + 20, NOW), "1m");
  assert.equal(resetText(at("2026-12-19T08:30:00Z"), NOW), "20h 30m");
  assert.equal(resetText(at("2026-12-22T09:00:00Z"), NOW), "Tue 09:00");
  assert.equal(resetText(NOW - 60, NOW), "reset");
  assert.equal(resetText(null, NOW), "");
});

test("the age of the usage: under a minute, minutes, hours, days, any age", () => {
  assert.equal(ageText(NOW - 30, NOW), "<1m");
  assert.equal(ageText(NOW + 30, NOW), "<1m");
  assert.equal(ageText(NOW - 240, NOW), "4m");
  assert.equal(ageText(NOW - 7200, NOW), "2h");
  assert.equal(ageText(NOW - 30 * 3600, NOW), "1d");
  assert.equal(ageText(NOW - 3 * 86400, NOW), "3d");
  assert.equal(ageText(null, NOW), "–");
});

test("an account is due at the time that the script gives, and Refresh says when that is", () => {
  const next = (...times) => times.map((s) => account("claude-a", { next: s == null ? null : NOW + s }));
  assert.deepEqual(next(null, 60, 0, -60).map((a) => due(a, NOW)), [false, false, true, true]);
  for (const [times, says] of [
    [[], "No account to refresh"], [[null], "No account to refresh"],
    [[null, 170, 60], "The usage of all accounts is new · next refresh in 1 min"], [[170], "The usage of all accounts is new · next refresh in 3 min"],
    [[60, 0], "Refresh the accounts whose usage is old (Ctrl-R)"],
  ]) assert.equal(refreshTip(next(...times), NOW), says);
});

test("the age cell marks usage past 15 minutes and a try that saved nothing", () => {
  assert.equal(ageState(aged("codex", 60, 60), NOW), "fresh");
  assert.equal(ageState(aged("codex", 20 * 60, 20 * 60), NOW), "stale");
  assert.equal(ageState(aged("codex", 30 * 3600, 30 * 3600), NOW), "stale");
  assert.equal(ageState(aged("codex", 7200, 600), NOW), "failed");
  assert.equal(ageState(aged("grok", null, 600), NOW), "failed");
  // A Claude probe touches its stamp before it runs: give it time to save.
  assert.equal(ageState(aged("claude", 7200, 10), NOW), "stale");
  assert.equal(ageState(aged("claude", 7200, 40), NOW), "failed");
  // Once the dialog's own refresh has ended, its try is done at once.
  assert.equal(ageState(aged("claude", 7200, 10), NOW, true), "failed");
  assert.equal(ageState(aged("claude", 5, 10), NOW, true), "fresh");
  assert.equal(ageState(aged("claude", null, null, "out"), NOW), "fresh");
});

test("a failed refresh keeps the data and says how old it is", () => {
  assert.equal(failTip(aged("codex", 7200, 600), NOW), "Cannot refresh the usage: the last try got no usage. Showing data from 2 h ago.");
  assert.equal(failTip(aged("codex", 7200, 600), NOW, "workbench exited with 1"), "Cannot refresh the usage: workbench exited with 1. Showing data from 2 h ago.");
  assert.equal(failTip(aged("grok", null, 600), NOW), "Cannot refresh the usage: the last try got no usage. No usage saved yet.");
});
