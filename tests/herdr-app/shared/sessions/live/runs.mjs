#!/usr/bin/env node
// When the window asks herd.py about the workers, and what stays when it gives no answer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHerdr } from "../../../support/herdr.mjs";
import { onClock } from "../../../support/clock.mjs";

const app = {};
fakeHerdr(app, { appHome: () => "/home/me/.config/herdr-app" });
const { followRuns, workers } = await import("../../../../../herdr-app/shared/sessions/live/runs.js");
const store = globalThis[Symbol.for("workbench.runs.v1")];

const worker = (status = "working") => ({ address: "t2", parent: "t1", state: "live", status, labels: { herd: "/tmp/run", name: "a" } });
const answer = (state = "live") => ({ code: 0, stderr: "", stdout: JSON.stringify({ workers: { t2: { state } } }) });

/** Two copies on one clock. `app.calls` has each start, and `app.reply` gives the answer. */
async function copies(fn) {
  Object.assign(store, { task: undefined, key: "[]", at: 0, out: null, failed: false, workers: new Map() });
  Object.assign(app, { calls: [], open: 0, most: 0, draws: 0, visible: true, terminals: [], reply: async () => answer() });
  app.exec = async (...args) => {
    app.calls.push(args);
    app.most = Math.max(app.most, ++app.open);
    try { return await app.reply(); } finally { app.open--; }
  };
  const cx = { notify() { app.draws++; }, spawn(run) {
    let done = false;
    void Promise.resolve(run(cx)).finally(() => { done = true; });
    return { is_done: () => done };
  } };
  await onClock(app, cx, async (pass) => { followRuns(cx); followRuns(cx); await fn(pass); });
}

test("without a local Workbench worker one read at the start finds nothing, and no other one follows, also after a failure", async () => {
  for (const stdout of ['{"workers":{}}', "no JSON"]) {
    await copies(async (pass) => {
      app.terminals = [{ ...worker(), labels: {} }, { ...worker(), machine: "box" }];
      app.reply = async () => ({ code: 0, stdout });
      await pass(70_000);
      assert.equal(app.calls.length, 1, stdout);
    });
  }
});

test("a worker that exited before the app started has its row", () => copies(async (pass) => {
  app.reply = async () => answer("finished");
  await pass(2000);
  assert.equal(workers().get("t2")?.state, "finished");
}));

test("one process serves both copies, after a change and each 30 s while the window is visible", () => copies(async (pass) => {
  app.terminals = [worker()];
  await pass(2000);
  assert.equal(app.calls.length, 1);
  assert.deepEqual(app.calls[0].slice(0, 2), ["/usr/bin/python3", ["-ISB", "/home/me/.config/herdr-app/mods/workbench-sources/skills/workbench/scripts/herd.py", "view"]]);
  assert.deepEqual([workers().get("t2").state, app.draws], ["live", 2]);
  app.terminals = [worker("done")];
  await pass(2000);
  assert.equal(app.calls.length, 2);
  await pass(31_000);
  assert.deepEqual([app.calls.length, app.draws], [3, 2], "the same answer draws nothing");
  app.visible = false;
  await pass(70_000);
  assert.equal(app.calls.length, 3);
}));

test("a slow herd.py never runs twice at once, and a change in the meantime gets its own run", () => copies(async (pass) => {
  let end;
  app.reply = () => new Promise((resolve) => { end = () => resolve(answer()); });
  app.terminals = [worker()];
  await pass(2000);
  app.terminals = [worker("done")];
  await pass(40_000);
  assert.deepEqual([app.calls.length, app.most], [1, 1]);
  end();
  await pass(2000);
  assert.deepEqual([app.calls.length, app.most], [2, 1]);
}));

test("a failure removes the facts, so the rows show only what Herdr reports, and the next run brings them back", () => copies(async (pass) => {
  app.terminals = [worker()];
  await pass(2000);
  for (const reply of [async () => ({ code: 1, stdout: "", stderr: "no" }), async () => ({ code: 0, stdout: "{}" }), async () => { throw Error("no python3"); }]) {
    app.reply = reply;
    await pass(31_000);
    assert.equal(workers().size, 0);
    app.reply = async () => answer();
    await pass(31_000);
    assert.equal(workers().size, 1);
  }
  assert.equal(app.calls.length, 7, "a failure does not run it more often");
}));

test("a failed read after the last exit is tried again, so the row comes back", () => copies(async (pass) => {
  app.terminals = [worker()];
  await pass(2000);
  app.terminals = [];
  for (const before of [async () => ({ code: 1, stdout: "", stderr: "no" }), async () => answer("finished")]) {
    app.reply = before;
    await pass(31_000);
  }
  app.reply = async () => ({ code: 1, stdout: "", stderr: "no" });
  await pass(31_000);
  assert.equal(workers().size, 0);
  app.reply = async () => answer("finished");
  await pass(31_000);
  assert.equal(workers().get("t2")?.state, "finished");
}));

test("herd.py ends a silent hc itself before its own time is up", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (path) => readFile(new URL(`../../../../../${path}`, import.meta.url), "utf8");
  const snapshot = Number(/^SNAPSHOT_SECONDS = (\d+)/m.exec(await read("skills/workbench/scripts/herding/terminals.py"))[1]);
  await copies(async (pass) => {
    app.terminals = [worker()];
    await pass(2000);
    assert.ok(app.calls[0][2].timeout > snapshot * 1000, "else hc stays behind");
  });
});

test("the last worker's exit still gets a run, which repeats until its terminal is removed", () => copies(async (pass) => {
  app.terminals = [worker()];
  await pass(2000);
  app.terminals = [];
  app.reply = async () => answer("finished");
  await pass(2000);
  assert.equal(workers().get("t2").state, "finished");
  app.reply = async () => ({ code: 0, stdout: '{"workers":{}}' });
  await pass(31_000);
  assert.deepEqual([workers().size, app.calls.length], [0, 3]);
  await pass(70_000);
  assert.equal(app.calls.length, 3);
}));
