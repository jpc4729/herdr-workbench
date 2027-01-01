#!/usr/bin/env node
// The numbers in the bar, through a fake Herdr.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { fakeHerdr, find, text } from "../../support/herdr.mjs";
import { SAMPLE } from "./support/output.mjs";

const app = { active: true };
fakeHerdr(app, { layout: () => ({ id: "sidebar", size: { px: 268 } }) });
const { default: Vitals } = await import("../../../../herdr-app/mods/vitals/main.js");
const settled = () => new Promise((resolve) => setImmediate(resolve));

let redraws, reads, row, result, view, now, tree;
const clock = Date.now;
const draw = () => { tree = view.render(cx); row = find(tree, "workbench-vitals"); };
const cx = {
  notify() { redraws++; draw(); }, spawn(fn) { fn(cx); }, sleep: async () => {},
};
/** Reads the sample with other numbers, and gives how many redraws that made. */
async function read({ cpu = "142.3", free = "480781124", code = 0, stderr = "" } = {}) {
  result = { code, stderr, stdout: SAMPLE.replace("142.3", cpu).replace("480781124", free) };
  const before = redraws;
  now += 15_000;
  tree.$on_window_mouse_up.left({}, cx);
  await settled();
  return redraws - before;
}
const shown = () => row.kids.filter(({ kids }) => kids.length).map(text), warns = () => row.kids[0].$text_color === "blocked";
beforeEach(async () => {
  now = clock();
  Date.now = () => now;
  [redraws, reads] = [0, 0];
  Object.assign(app, { visible: true, active: true, focused: null, agents: [], overlays: [], exec: async (_command, _args, { timeout }) => { assert.equal(timeout, 5000); reads++; return result; } });
  result = { code: 0, stdout: SAMPLE, stderr: "" };
  view = new Vitals();
  view.init({}, cx);
  draw();
  await settled();
});
afterEach(() => { Date.now = clock; });

test("only a reading that looks different draws them again", async () => {
  assert.deepEqual([redraws, shown()], [1, ["CPU 30%", "RAM 83%", "Disk 492G"]], "the first data shows");
  assert.equal(row.$accessibility_label, row.$tooltip);
  assert.equal(await read(), 0, "the same data redraws nothing");
  row.$on_hover(false, cx);
  assert.equal(redraws, 1, "a pointer that leaves redraws nothing");
  assert.equal(await read({ cpu: "143.3" }), 0, "30.08% still shows as 30%");
  assert.match(row.$tooltip, /^CPU 30\.0%/);
  row.$on_hover(true, cx);
  assert.match(row.$tooltip, /^CPU 30\.1%/, "a pointer that enters gets the last read's numbers");
  row.$on_hover(true, cx);
  assert.equal(redraws, 2);
  row.$on_hover(false, cx);
  assert.equal(await read({ cpu: "850.3" }), 1);
  assert.deepEqual([shown()[0], warns()], ["CPU 89%", false]);
  // 89.6% and 90.1% both show as 90%: only the color differs.
  await read({ cpu: "857.5" });
  assert.deepEqual([shown()[0], warns()], ["CPU 90%", false]);
  assert.equal(await read({ cpu: "863.5" }), 1);
  assert.deepEqual([shown()[0], warns()], ["CPU 90%", true]);
});

test("a failed read marks the last reading until fresh numbers arrive", async () => {
  assert.equal(await read({ code: 1, stderr: "no df" }), 1);
  assert.deepEqual(shown(), ["CPU 30%", "RAM 83%", "Disk 492G"]);
  assert.match(row.$tooltip, /Cannot read CPU, RAM and disk: no df.*\nLast reading\nCPU 30\.0%/);
  assert.equal(row.$accessibility_label, row.$tooltip);
  assert.equal(await read({ code: 1, stderr: "no df" }), 0);
  assert.equal(await read({ code: 1, stderr: "no ps" }), 1);
  assert.equal(await read(), 1);
  assert.doesNotMatch(row.$tooltip, /Cannot read/);
});

test("an initial error keeps all three labels and a hover retries", async () => {
  result = { code: 1, stderr: "no ps" };
  view = new Vitals();
  view.init({}, cx);
  await settled();
  assert.deepEqual(shown(), ["CPU –", "RAM –", "Disk –"]);
  assert.match(row.$tooltip, /no ps/);
  result = { code: 0, stdout: SAMPLE };
  row.$on_hover(true, cx);
  await settled();
  assert.deepEqual(shown(), ["CPU 30%", "RAM 83%", "Disk 492G"]);
});

test("only activity refreshes old numbers and no change requests another draw", async () => {
  for (let i = 0; i < 60; ++i) {
    now += 1000;
    draw();
    await settled();
  }
  assert.deepEqual([reads, redraws], [1, 1]);
  app.focused = { terminal: "t1" };
  draw();
  await settled();
  assert.deepEqual([reads, redraws], [2, 1]);
  now += 20_000;
  app.agents = [{ address: "t1", since: now }];
  draw();
  await settled();
  assert.deepEqual([reads, redraws], [3, 1]);
  now += 20_000;
  draw();
  await settled();
  assert.equal(reads, 3, "the same agent report is not activity");
  result.stdout = SAMPLE.replace("142.3", "143.3");
  row.$on_hover(true, cx);
  row.$on_hover(true, cx);
  await settled();
  assert.deepEqual([reads, redraws], [4, 2], "one read of the exact numbers while hovered");
  assert.match(row.$tooltip, /^CPU 30\.1%/);
});

test("a hidden window reads nothing and catches up once when shown", async () => {
  app.visible = false;
  draw();
  await read({ cpu: "850.3" });
  assert.equal(reads, 1);
  app.visible = true;
  draw();
  draw();
  await settled();
  assert.deepEqual([reads, redraws, shown()[0]], [2, 2, "CPU 89%"]);
  app.active = false;
  draw();
  now += 60_000;
  app.active = true;
  draw();
  await settled();
  assert.deepEqual([reads, redraws], [3, 2]);
});

test("a click and the command of the palette open the same dialog", () => {
  row.$on_click({}, cx);
  const { overlay, palette: [{ command, args }] } = JSON.parse(readFileSync(new URL("../../../../herdr-app/mods/vitals/mod.json", import.meta.url), "utf8"));
  assert.deepEqual([command, args], ["mod.open", { name: "workbench-vitals" }]);
  assert.deepEqual(app.overlays, [{ mod: args.name, ...overlay }]);
});
