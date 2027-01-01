#!/usr/bin/env node
// Work that goes on when the dialog that started it closes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { Copy, fakeHerdr } from "../../support/herdr.mjs";

const app = { exec: (program) => turn(program) }, herdr = fakeHerdr(app);
const { exec } = await import("herdr");
const { outlive } = await import("../../../../herdr-app/shared/window/outlive.js");

/** What ran of a dialog that closes while the first of its two programs runs. `start` starts the work of the dialog. */
async function closedDuring(start) {
  const ran = [], copy = new Copy(), cx = copy.context({ timer: { after() {} }, spawn: (fn) => fn() });
  const work = async () => { ran.push(await exec("one")); ran.push(await exec("two")); return "end"; };
  copy.run(() => cx.spawn(async (cx) => { ran.push(await start(cx, work)); }));
  copy.close();
  for (let i = 0; i < 5; i++) await turn();
  return ran;
}

test("the work of a closed dialog goes on to its end, and so does the code after it", async () => {
  assert.deepEqual(await closedDuring((_cx, work) => work()), [], "what Herdr does");
  assert.deepEqual(await closedDuring(outlive), ["one", "two", "end"]);
});

test("the dialog hears of a failure", async () => {
  await assert.rejects(outlive({ timer: { after() {} } }, async () => { throw Error("the disk is full"); }), /the disk is full/);
});

test("without the bar of Spaces the dialog does the work itself, once", async () => {
  herdr.call = (name, args) => herdr[name](...args); // nothing takes the command
  let times = 0, start;
  const done = outlive({ timer: { after(_ms, fn) { start = fn; } } }, async () => ++times);
  assert.deepEqual([times, app.runs], [0, [["workbench-spaces.outlive"]]]);
  start();
  start();
  assert.deepEqual([await done, times], [1, 1]);
});
