#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { banner, count, isLoaded, kindOf, ordered, switchArgs } from "../../../../herdr-app/mods/sources/model.js";

const item = (kind, name, more = {}) => ({ kind, name, source: `/x/${name}`, note: "", about: "", ...more });
const group = (id, ...items) => ({ id, name: id, folder: `/${id}`, shown: `~/${id}`, items });
const answer = (state, ...groups) => ({ tool: "claude", account: "claude-default", state, stale: false, groups });
const workbench = group("workbench", item("skill", "demo", { on: true, switch: true }), item("role", "worker", { on: true }), item("skill", "off", { on: false, switch: true }), item("rules", "r", { missing: true }));

test("the banner says what to do about an answer", () => {
  assert.equal(banner(answer("new")), null);
  assert.equal(banner(answer("loaded")), null);
  assert.equal(banner(answer("none")).build, "Build setup");
  assert.equal(banner({ ...answer("not"), stale: true }).build, "Build again");
  for (const state of ["not", "old", "worker"]) assert.ok(banner(answer(state)).text && !banner(answer(state)).build, state);
});

test("what is on comes first, and only a loaded group counts it", () => {
  assert.deepEqual(ordered(workbench).map(({ name }) => name), ["r", "worker", "demo", "off"]);
  assert.equal(count(answer("new"), workbench), "2 of 4");
  assert.equal(count(answer("not"), workbench), "Not loaded");
  assert.equal(count(answer("not"), group("tool", item("skill", "a"))), "1");
  assert.ok(isLoaded(answer("old"), workbench) && !isLoaded(answer("none"), group("profile")) && isLoaded(answer("none"), group("folder")));
  assert.deepEqual([kindOf(item("options", "Options")), kindOf(item("options", "o"))], ["", "Options"], "a row does not say its name twice");
  assert.deepEqual(switchArgs(workbench.items[0]), ["off", "skill", "demo"]);
  assert.deepEqual(switchArgs(workbench.items[2]), ["on", "skill", "off"]);
  assert.deepEqual(switchArgs(item("rules", "rules.md", { on: true })), ["off", "rules"]);
  assert.deepEqual(switchArgs(item("flow", "flow.md", { on: false })), ["on", "flow"]);
});
