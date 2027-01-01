#!/usr/bin/env node
// What the saved limit of an account says: how much is left, and whether that lasts until the reset.
import assert from "node:assert/strict";
import test from "node:test";
import { limitRows } from "../../../../../../herdr-app/mods/prompt-insights/reports/model/limits.js";

const HOUR = 3600, DAY = 24 * HOUR, now = Date.UTC(2026, 11, 25, 12) / 1000;
const account = (id, used, resets, saved = now, more = {}) =>
  ({ tool: id.split("-")[0], id, shares: "", pools: [], fiveHour: { used: null, resets: null }, week: { used, resets }, saved, ...more });
/** The row of a week that resets after `left` days. */
const week = (used, left, saved) => limitRows([account("claude-a", used, left == null ? null : now + left * DAY, saved)], "", now).rows[0];

test("the use of a limit is told beside the time that is left, and what is not known is said", () => {
  for (const [used, left, outlook, runsOut, even] of [
    [100, 3.5, "Nothing left", true, 50], [72, 3.5, "Runs out in about 33h", true, 50], [90, 3.5, "Runs out in about 9h", true, 50], [51, 3.5, "Runs out in about 3 days", true, 50],
    [48, 3.5, "On pace", false, 50], [40, 3.5, "Room left", false, 50], [0, 3.5, "Room left", false, 50], [20, 6.5, "On pace", false, 7.1],
  ]) {
    const row = week(used, left);
    assert.deepEqual([row.outlook, row.runsOut, Number(row.even.toPrecision(2)), row.notes.length], [outlook, runsOut, even, 1], `${used}% with ${left} days left`);
  }
  assert.equal(week(60, 3.5, now - DAY).outlook, "Runs out in about 16h", "the percent is from the last check");
  assert.equal(week(99, 3.5, now - DAY).outlook, "Can be used up now");
  for (const [args, ...notes] of [
    [[50, null], "Reset time not known"], [[50, -1], "Reset since the last check"], [[50, 0.5], "Resets in 12h"], [[50, 0.5, null], "Resets in 12h", "Check time not known"], [[50, 0.5, now - HOUR], "Resets in 12h", "Checked 1 h ago"],
  ]) assert.deepEqual(week(...args).notes, notes);
  assert.deepEqual([week(50, null).outlook, week(50, -1).even], ["", null]);
});

test("each account has its rows once, and only those of the chosen tool", () => {
  const accounts = [
    account("claude-default", 1, now + DAY, now - 60, { shares: "claude-b" }), account("claude-b", 1, now + DAY, now, { shares: "claude-default" }), account("codex-work", null, null, now + 5),
    account("agy-default", null, null, now - 9, { pools: [{ label: "Gemini", fiveHour: { used: 3, resets: now + HOUR }, week: { used: 4, resets: now + DAY } }] }),
  ];
  const names = (tool) => limitRows(accounts, tool, now).rows.map(({ name, window }) => `${name}, ${window}`);
  assert.deepEqual(names(""), ["Claude Code, week", "Antigravity · Gemini, 5 hours", "Antigravity · Gemini, week"]);
  assert.deepEqual(names("claude"), ["Claude Code, week"]);
  assert.deepEqual(names("codex"), []);
  assert.deepEqual([limitRows(accounts, "", now).checked, limitRows(accounts, "codex", now).checked], [now - 9, 0], "only a check that gave a limit counts");
});
