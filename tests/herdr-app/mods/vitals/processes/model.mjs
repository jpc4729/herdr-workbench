#!/usr/bin/env node
// Which processes the list has, and real signals to children of this test.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { LIST, firstSort, memoryText, processes, sameList, signalArgs, signalError, sorted } from "../../../../../herdr-app/mods/vitals/processes/model.js";
import { scratch } from "../../../support/scratch.mjs";
import { PS, listed } from "../support/output.mjs";

test("the list blocks what the system, Herdr and other users need, and leaves out itself and zombies", () => {
  const found = processes(listed(PS), "/opt/my core"), blocks = Object.fromEntries(found.map(({ pid, block }) => [pid, block?.why]));
  assert.deepEqual(Object.keys(blocks), ["1", "20", "21", "22", "30", "40", "41", "50", "51"]);
  assert.match(blocks[1], /system/);
  for (const pid of [20, 21, 22, 30]) assert.match(blocks[pid], /Herdr needs it/, `${pid}`);
  assert.match(blocks[40], /signed in/);
  assert.match(blocks[41], /another user/);
  assert.deepEqual([blocks[50], blocks[51]], [undefined, undefined]);
  assert.deepEqual(sorted(found, "cpu").slice(0, 2).map(({ name }) => name), ["Slow Tool", "node"]);
  assert.equal(sorted(found, "memory")[0].name, "node");
  assert.deepEqual([memoryText(1024 * 1024), memoryText(300 * 2 ** 20), memoryText(3 * 2 ** 30)], ["1.0 MB", "300 MB", "3.0 GB"]);
  assert.equal(processes("no\n"), null);
  assert.equal(processes("501\n31\n"), null);
});

// Real signals, only to children of this test.
test("a signal goes only to the process that the list had", async () => {
  const one = async (code, program = process.execPath) => {
    const child = spawn(program, ["-e", `${code}; setInterval(() => {}, 1000); console.log("up")`], { stdio: ["ignore", "pipe", "ignore"] });
    await once(child.stdout, "data");
    const found = processes(execFileSync("/bin/sh", ["-c", LIST], { encoding: "utf8", maxBuffer: 2 ** 26 })).find(({ pid }) => pid === child.pid);
    assert.ok(found, "the real ps has the new process");
    return { child, found, ended: once(child, "exit") };
  };
  const signal = (found, name) => { const { status, stderr } = spawnSync("/bin/sh", signalArgs(found, name), { encoding: "utf8" }); return signalError({ code: status, stderr }, "it"); };
  // Its letters show, also a hard space, which a shell does not split at.
  const accent = join(scratch, "Caf\u00e9\u00a0au lait");
  symlinkSync(process.execPath, accent);
  const nice = await one("0", accent), stubborn = await one('process.on("SIGTERM", () => console.log("no"))');
  try {
    if (process.platform === "darwin") assert.equal(nice.found.name, "Caf\u00e9\u00a0au lait");
    assert.match(signal({ ...nice.found, start: "Mon Dec  7 09:00:00 2020" }, "TERM"), /Another program/);
    assert.match(signal({ ...nice.found, uid: nice.found.uid + 1 }, "TERM"), /Another program/);
    assert.equal(nice.child.exitCode ?? nice.child.signalCode, null, "a process with another start time gets no signal");
    assert.equal(signal(nice.found, "TERM"), "");
    assert.deepEqual(await nice.ended, [null, "SIGTERM"]);
    assert.match(signal(nice.found, "TERM"), /already ended/);
    assert.equal(signal(stubborn.found, "TERM"), "");
    await once(stubborn.child.stdout, "data");
    assert.equal(stubborn.child.signalCode, null);
    assert.equal(signal(stubborn.found, "KILL"), "");
    assert.deepEqual(await stubborn.ended, [null, "SIGKILL"]);
  } finally {
    for (const { child } of [nice, stubborn]) child.kill("SIGKILL");
  }
});

test("only a high use of the RAM alone puts memory first", () => {
  const GiB = 2 ** 30, first = (cpu, ram, free = 50e9) => firstSort({ cores: 8, cpu, ram: { used: ram * GiB, total: 10 * GiB }, disk: { free, total: 100e9 } });
  assert.deepEqual([first(10, 1), first(95, 1), first(95, 9.5), first(10, 9.5), first(10, 9.5, 1e9)], ["cpu", "cpu", "cpu", "memory", "memory"]);
});

test("two lists are the same only with the same processes in the same order", () => {
  const read = () => processes(listed(PS)), list = read(), changed = (change) => list.map((one, i) => i === 1 ? { ...one, ...change } : one);
  assert.equal(sameList(list, read()), true);
  for (const change of [{ pid: 9 }, { start: "x" }, { uid: 9 }, { comm: "x" }, { block: null }, { cpu: 9 }, { memory: 9 }]) assert.equal(sameList(list, changed(change)), false, JSON.stringify(change));
  assert.deepEqual([null, [], list.slice(1), list.toReversed()].map((other) => sameList(other, list)), [false, false, false, false]);
});
