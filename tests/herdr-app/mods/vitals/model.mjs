#!/usr/bin/env node
// What the bar says for an output of its command.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse, parts, sameReading } from "../../../../herdr-app/mods/vitals/model.js";
import { SAMPLE } from "./support/output.mjs";

const GiB = 2 ** 30;
test("the bar averages CPU over cores, and shows the use of RAM and the free disk space", () => {
  const v = parse(SAMPLE);
  // (281635 anonymous - 2 purgeable + 235650 wired + 462547 compressor) x 16384
  assert.deepEqual(v.ram, { used: 16053534720, total: 19327352832 });
  assert.deepEqual(v.disk, { free: 480781124 * 1024, total: 971350180 * 1024 });
  assert.deepEqual(parts(v).map(({ label, value }) => [label, value]), [["CPU", "30%"], ["RAM", "83%"], ["Disk", "492G"]]);
  assert.equal(parts({ ...v, disk: { free: 4.25e9, total: 5e11 } })[2].value, "4.3G");
});

test("incomplete readings do not show misleading numbers", () => {
  assert.equal(parse(SAMPLE.split("--\nFilesystem")[0]), null);
  assert.equal(parse(SAMPLE.replace("Pages wired down", "Pages wired")), null);
});

function warned(cpu, usedGiB, freeGB, totalGB = 100) {
  return parts({
    cpu,
    ram: { used: usedGiB * GiB, total: 10 * GiB },
    disk: { free: freeGB * 1e9, total: totalGB * 1e9 },
  }).filter((p) => p.warn).map((p) => p.key);
}

test("CPU and RAM warn at 90%", () => {
  assert.deepEqual(warned(89.9, 8.9, 50), []);
  assert.deepEqual(warned(90, 9, 50), ["cpu", "ram"]);
});

test("disk warns with less than 10% or 20 GB free", () => {
  assert.deepEqual(warned(10, 1, 20), []);
  assert.deepEqual(warned(10, 1, 19.9), ["disk"]);
  assert.deepEqual(warned(10, 1, 99, 1000), ["disk"]);
  assert.deepEqual(warned(10, 1, 100, 1000), []);
});

test("two readings are the same only with the same numbers", () => {
  const one = parse(SAMPLE);
  assert.equal(sameReading(one, parse(SAMPLE)), true);
  for (const [part, key] of [["ram", "used"], ["ram", "total"], ["disk", "free"], ["disk", "total"]]) assert.equal(sameReading(one, { ...one, [part]: { ...one[part], [key]: 1 } }), false, `${part} ${key}`);
  assert.deepEqual([{ ...one, cpu: 1 }, { ...one, cores: 1 }, null].map((other) => sameReading(one, other)), [false, false, false]);
  assert.deepEqual([sameReading(null, one), sameReading(null, null)], [false, true]);
});
