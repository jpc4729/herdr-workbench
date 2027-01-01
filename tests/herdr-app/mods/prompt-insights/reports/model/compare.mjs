#!/usr/bin/env node
// What the numbers of a report say beside those of the period before, or of all work.
import assert from "node:assert/strict";
import test from "node:test";
import { difference, findings, rates, share } from "../../../../../../herdr-app/mods/prompt-insights/reports/model/compare.js";

const NONE = { requests: 0, input: 0, cache_read: 0, cache_write: 0, output: 0, calls: 0, failed: 0, sessions: 0, turns: 0, interruptions: 0, compactions: 0, corrections: 0, features: 0, fixed: 0 };
const row = (name, now, before = {}) => ({ ...NONE, name, ...now, previous: { ...NONE, ...before } });
const report = (by = {}, patch = {}) => ({ by: { project: [], model: [], role: [], ...by }, total: { ...NONE, output: 100 }, filter: { project: null }, ...patch });

test("the total has its change in words, also without a period before", () => {
  const of = (total, previous_total, days = 7) => difference({ total: { ...NONE, output: total }, previous_total: { ...NONE, output: previous_total }, previous: { from: "2026-11-01" }, first_day: "2026-10-01" }, days);
  assert.deepEqual([of(5, 0), of(50, 5), of(5, 5), of(4, 5), of(4, 5, 0)], ["No usage is saved for the 7 days before", "10 times the 7 days before", "The same as the 7 days before", "20% less than the 7 days before", ""]);
  assert.deepEqual([[1, 0], [0, 5], [1, 30], [1, 3]].map(([part, all]) => share(part, all)), ["", "0%", "3.3%", "33%"]);
});

test("a finding needs something before, a subagent or a project that fails often", () => {
  const moved = { project: [row("a", { output: 9 }, { output: 1 }), row("b", { output: 2 }, { output: 2 }), row("c", { output: 1 }, { output: 4 }), row("d", { output: 1 })], model: [row("m", { output: 3 }, { output: 1 }), row("n", { output: 2 }, { output: 1 })] };
  const text = (...args) => findings(...args).map(({ value, text }) => `${value} ${text}`);
  assert.deepEqual(text(report(moved), true), ["+800% a used 8 more tokens", "−75% c used 3 fewer tokens", "+200% m used 2 more tokens"]);
  assert.deepEqual(text(report(moved, { filter: { project: "a" } }), true), ["+200% m used 2 more tokens", "+100% n used 1 more tokens"]);
  assert.deepEqual(text(report(moved), false), []);
  const role = [row("you", { output: 60 }, { output: 3 }), row("subagent", { output: 40 }, { output: 1 })];
  assert.deepEqual(text(report({ role }), true), ["40% of tokens come from subagents, before 25%"]);
  assert.deepEqual(text(report({ role }), false), ["40% of tokens come from subagents"]);
  assert.deepEqual(text(report({ role: [role[0], row("subagent", {}, { output: 1 })] }), true), []);
  assert.deepEqual(text(report({ role: [row("subagent", { output: 40 })] }), true), ["40% of tokens come from subagents"]);
  const total = { ...NONE, output: 100, calls: 200, failed: 10 }, failing = (name, failed) => row(name, { calls: 50, failed });
  assert.deepEqual(text(report({ project: [failing("a", 4), failing("b", 5), failing("c", 3)] }, { total }), false), ["10% of tool calls fail in b. Your average is 5%"]);
});

test("a rate is high from 1.5 times the average, with enough calls, and never for all work", () => {
  const all = { ...NONE, calls: 200, failed: 10 }, high = (calls, failed) => rates({ ...NONE, calls, failed }, all).failed.high;
  assert.deepEqual([high(60, 6), high(40, 3), high(50, 3), high(49, 9), high(200, 20)], [true, false, false, false, false]);
  assert.equal(rates({ ...NONE, calls: 60 }, { ...NONE, calls: 200 }).failed.high, false, "no failure at all");
});
