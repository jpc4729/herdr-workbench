#!/usr/bin/env node
// The processes without their dialog.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr } from "../../../../support/herdr.mjs";
import { PS, SAMPLE, listed } from "../../support/output.mjs";

const app = { visible: true, signals: 0 };
const { SCRIPT } = await import("../../../../../../herdr-app/mods/vitals/model.js");
const { LIST, keyOf } = await import("../../../../../../herdr-app/mods/vitals/processes/model.js");
fakeHerdr(app, { exec: async (_command, [, script]) => {
  if (script !== LIST && script !== SCRIPT) app.signals++;
  return { code: 0, stdout: script === LIST ? listed(PS) : SAMPLE, stderr: "" };
} });
const { ProcessList } = await import("../../../../../../herdr-app/mods/vitals/processes/state/processes.js");
const cx = { notify() {}, spawn: (fn) => { fn(cx); }, sleep: async () => {}, timer: { every() {} } }, settled = () => new Promise((resolve) => setImmediate(resolve));

test("a program that another one started in its place was never asked to close", async () => {
  const list = new ProcessList();
  list.start(cx);
  await settled();
  const [first] = list.all;
  list.ended.set(keyOf(first), 0);
  assert.deepEqual([first, { ...first, comm: "/bin/other" }].map((one) => list.state(one)), ["stuck", "runs"]);
});

test("a question that was cancelled ends nothing", async () => {
  const list = new ProcessList();
  list.start(cx);
  await settled();
  assert.equal(list.ask(list.all[0]), true);
  list.cancel();
  list.end(cx);
  assert.deepEqual([list.asking, app.signals], [null, 0]);
});
