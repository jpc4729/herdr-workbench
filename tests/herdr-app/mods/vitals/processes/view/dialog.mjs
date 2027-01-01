#!/usr/bin/env node
// The Processes dialog, through a fake Herdr.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { all, fakeHerdr, find, focusHandle, text } from "../../../../support/herdr.mjs";
import { PS, SAMPLE, listed, ps } from "../../support/output.mjs";

const app = { active: true };
fakeHerdr(app);
const { default: Vitals } = await import("../../../../../../herdr-app/mods/vitals/main.js");
const { SCRIPT } = await import("../../../../../../herdr-app/mods/vitals/model.js");
const { LIST } = await import("../../../../../../herdr-app/mods/vitals/processes/model.js");
const settled = () => new Promise((resolve) => setImmediate(resolve));

const clock = Date.now;
let now, lines, tick, answer, signals, view, listCode, vitals, redraws;
const cx = {
  notify() { redraws++; }, stop_propagation() {}, spawn: (fn) => { fn(cx); }, sleep: async () => {}, focus_handle: () => focusHandle(app),
  timer: { every(ms, fn) { assert.equal(ms, 3000); tick = fn; }, after: () => ({ cancel() {} }) },
};
const draw = () => view.render(cx), get = (id) => find(draw(), id), words = (id) => text(get(id));
const rows = () => all(draw()).map(({ $id }) => $id).filter((id) => /^process-/.test(id));
const click = async (id) => { assert.ok(get(id)?.$on_click, id); get(id).$on_click({}, cx); await settled(); };
const key = async (key, more) => { draw(); get("processes").$on_key_down({ key, ...more }, cx); await settled(); };
const again = async () => { tick(cx); await settled(); };
beforeEach(async () => {
  now = clock();
  Date.now = () => now;
  [lines, answer, signals, listCode, vitals, redraws] = [PS, 0, [], 0, SAMPLE, 0];
  Object.assign(app, {
    visible: true, props: { overlay: "o" }, closed: [], keyboard: null,
    exec: async (command, args) => {
      assert.equal(command, "/bin/sh");
      if (args[1] === LIST) return { code: listCode, stderr: "", stdout: listed(lines) };
      if (args[1] === SCRIPT) return { code: 0, stderr: "", stdout: vitals };
      signals.push([args[3], args.at(-1)]);
      return { code: answer, stdout: "", stderr: "" };
    },
  });
  await opened();
});
const opened = async () => { view = new Vitals(); view.init({}, cx); await settled(); };
afterEach(() => { Date.now = clock; });

test("a changed list or total redraws the dialog once, even when the process count stays the same", async () => {
  await again();
  assert.equal(redraws, 1, "only the first reading");
  vitals = SAMPLE.replace("142.3", "143.3");
  await again();
  assert.equal(redraws, 2);
  lines = PS.map((line) => line.startsWith("51 ") ? ps(51, 1, "node", { cpu: "800.0" }) : line);
  await again();
  assert.equal(rows()[0], "process-51");
  await again();
  assert.equal(redraws, 3);
});

test("the largest use of the CPU or memory comes first, and a process that Herdr needs has no button", async () => {
  assert.deepEqual(rows().slice(0, 2), ["process-50", "process-51"]);
  for (const pid of [1, 20, 21, 30, 40, 41]) assert.equal(get(`end-${pid}`), undefined, `${pid} has no button`);
  assert.match(words("process-20"), /Herdr$/, "and says why");
  await click("sort-memory");
  assert.equal(rows()[0], "process-51");
});

test("Cancel, Escape and the Enter that asked end nothing", async () => {
  await key("enter");
  assert.match(words("processes-question"), /End Slow Tool \(50\)\?/);
  await key("enter");
  now += 1000;
  await key("enter", { is_held: true });
  await key("escape");
  assert.equal(get("processes-question"), undefined);
  await click("end-51");
  await click("processes-cancel");
  assert.deepEqual([signals, app.closed], [[], []]);
});

test("one signal, then force only if the process is still there after some seconds", async () => {
  await click("end-50");
  now += 1000;
  await key("enter");
  assert.deepEqual(signals, [["50", "TERM"]]);
  assert.ok(!get("end-50") && words("process-50").includes("Ending…"));
  await key("enter");
  assert.equal(get("processes-question"), undefined, "no second question while it ends");
  const before = redraws;
  now += 5000;
  await again();
  assert.equal(redraws, before + 1, "the button changes even if the process list did not");
  assert.match(words("end-50"), /Force end…/);
  await click("end-50");
  assert.match(words("processes-question"), /Force end Slow Tool.*cannot save/);
  await click("processes-end");
  assert.deepEqual(signals[1], ["50", "KILL"]);
});

test("an ID that another program has now is another process, which takes the normal signal first", async () => {
  await click("end-50");
  await click("processes-end");
  now += 5000;
  await again();
  assert.match(words("end-50"), /Force end…/);
  lines = PS.map((line) => line.startsWith("50 ") ? ps(50, 1, "other", { cpu: "250.0" }).replace("10:00:00", "11:00:00") : line);
  await again();
  assert.match(words("end-50"), /^End…$/);
  answer = 4;
  await click("end-50");
  await click("processes-end");
  assert.deepEqual(signals, [["50", "TERM"], ["50", "TERM"]]);
  assert.match(words("processes-said"), /Another program has this process ID now/);
  assert.ok(get("end-50"), "a signal that did not go out changes nothing");
  await click("end-51");
  lines = lines.filter((line) => !line.startsWith("51 "));
  await again();
  assert.ok(!get("processes-question") && /node has already ended/.test(words("processes-said")));
});

test("the question keeps the rows in place and marks its own", async () => {
  await click("end-51");
  lines = PS.map((line) => line.startsWith("51 ") ? ps(51, 1, "node", { cpu: "900.0", start: "Mon Dec  7 09:00:00 2026" }) : line);
  await again();
  assert.deepEqual(rows().slice(0, 2), ["process-50", "process-51"]);
  assert.deepEqual(all(draw()).filter(({ $id, $bg }) => /^process-/.test($id) && $bg).map(({ $id }) => $id), ["process-51"]);
  await key("escape");
  await again();
  assert.equal(rows()[0], "process-51");
});

test("the totals stand above the list, which starts with memory if only the RAM is high", async () => {
  assert.match(words("processes-totals"), /CPU 30\.0% of 12 cores .*Disk 492\.32 GB free of 994\.66 GB/);
  vitals = SAMPLE.replace("462547.", "662547.");
  await opened();
  assert.equal(rows()[0], "process-51");
  // Only the first reading chooses.
  vitals = SAMPLE;
  await again();
  assert.equal(rows()[0], "process-51");
});

test("a list that cannot be read says so in its place, and an old list stays", async () => {
  listCode = 1;
  await again();
  assert.ok(rows().includes("process-50"));
  assert.match(words("processes-said"), /this list is old/);
  await opened();
  assert.match(words("processes-list"), /Cannot read the processes Trying again/);
  listCode = 0;
  await again();
  assert.ok(rows().includes("process-50") && !get("processes-said"));
});

test("the filter takes the first Escape and the dialog the second", async () => {
  await key("r", { key_char: "r" });
  view.dialog.filter.input.type("tool root", cx);
  assert.deepEqual(rows(), ["process-41"]);
  await key("escape");
  assert.ok(!get("filter") && !app.closed.length, "the first Escape is for the filter");
  await key("escape");
  assert.deepEqual(app.closed, ["o"]);
});
