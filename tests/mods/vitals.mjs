#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync, symlinkSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { parse, parts, form } from "../../herdr-app/mods/vitals/model.js";
import { LIST, memoryText, processes, signalArgs, signalError, sorted } from "../../herdr-app/mods/vitals/processes.js";
import { FAKE_INPUT } from "./support/fake-input.mjs";
import { scratch } from "./support/scratch.mjs";

// Shortened macOS output for a 12-core, 18 GB Mac.
const SAMPLE = `12
19327352832
--
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages wired down:                             235650.
Pages purgeable:                                   2.
Anonymous pages:                              281635.
Pages stored in compressor:                   933482.
Pages occupied by compressor:                 462547.
--
142.3
120.9
 96.8
--
Filesystem   1024-blocks      Used Available Capacity iused      ifree %iused  Mounted on
/dev/disk3s5   971350180 460728756 480781124    49% 6474379 4807811240    0%   /System/Volumes/Data
`;

const GiB = 2 ** 30;
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

test("the sidebar averages CPU over cores, shows free disk space and fills bars by usage", () => {
  const v = parse(SAMPLE);
  // (281635 anonymous - 2 purgeable + 235650 wired + 462547 compressor) x 16384
  assert.deepEqual(v.ram, { used: 16053534720, total: 19327352832 });
  assert.deepEqual(v.disk, { free: 480781124 * 1024, total: 971350180 * 1024 });
  const readings = parts(v);
  assert.deepEqual(readings.map((p) => p.long), ["CPU 30%", "RAM 15/18 GB", "Disk 492 GB free"]);
  assert.deepEqual(readings.map((p) => p.short), ["CPU 30%", "RAM 15/18G", "Disk 492G"]);
  assert.deepEqual(readings.map((p) => Number(p.use.toFixed(3))), [0.3, 0.831, 0.505]);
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

test("the line is three bars in the rail below 200 px, short below 260 px and long from there", () => {
  assert.equal(form(199), "bars");
  assert.equal(form(200), "short");
  assert.equal(form(259), "short");
  assert.equal(form(260), "long");
  assert.equal(form(Infinity), "long");
});

/** One line of `ps`. */
const ps = (pid, parent, comm, { uid = 501, state = "S", cpu = "1.5", kb = 2048, start = "Mon Dec 28 10:00:00 2026" } = {}) => `${pid} ${parent} ${uid} ${state} ${cpu} ${kb} ${start} ${comm}`;
const PS = [
  ps(1, 0, "/sbin/launchd", { uid: 0 }), ps(20, 1, "/Applications/Herdr.app/Contents/MacOS/herdr-app"), ps(21, 1, "/Users/me/.local/bin/herdr-core"), ps(22, 1, "/opt/my core"),
  ps(30, 20, "login"), ps(31, 30, "/bin/sh"), ps(32, 31, "ps"), ps(40, 1, "/usr/sbin/loginwindow"), ps(41, 1, "/usr/bin/root-tool", { uid: 0 }), ps(42, 1, "gone", { state: "Z" }),
  ps(50, 1, "/Apps/Slow Tool.app/Slow Tool", { cpu: "250.0", kb: 1024 }), ps(51, 1, "node", { cpu: "3.0", kb: 3 * 1024 * 1024, start: "Mon Dec  7 09:00:00 2026" }), "a line that ps never writes",
];
const listed = (lines) => ["501", "31", ...lines, ""].join("\n");

test("the list blocks what the system, Herdr and other users need, and leaves out itself and zombies", () => {
  const all = processes(listed(PS), "/opt/my core"), blocks = Object.fromEntries(all.map(({ pid, block }) => [pid, block]));
  assert.deepEqual(Object.keys(blocks), ["1", "20", "21", "22", "30", "40", "41", "50", "51"]);
  assert.match(blocks[1], /system/);
  for (const pid of [20, 21, 22, 30]) assert.match(blocks[pid], /Herdr needs it/, `${pid}`);
  assert.match(blocks[40], /signed in/);
  assert.match(blocks[41], /another user/);
  assert.deepEqual([blocks[50], blocks[51]], ["", ""]);
  assert.deepEqual(sorted(all, "cpu").slice(0, 2).map(({ name }) => name), ["Slow Tool", "node"]);
  assert.equal(sorted(all, "memory")[0].name, "node");
  assert.deepEqual([memoryText(1024 * 1024), memoryText(300 * 2 ** 20), memoryText(3 * GiB)], ["1.0 MB", "300 MB", "3.0 GB"]);
  assert.equal(processes("no\n"), null);
  assert.equal(processes("501\n31\n"), null);
});

// Real signals, only to children of this test.
{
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
  const nice = await one("0", accent), stubborn = await one('process.on("SIGTERM", () => {})');
  try {
    if (process.platform === "darwin") assert.equal(nice.found.name, "Caf\u00e9\u00a0au lait");
    assert.match(signal({ ...nice.found, start: "Mon Dec  7 09:00:00 2020" }, "TERM"), /Another program/);
    assert.match(signal({ ...nice.found, uid: nice.found.uid + 1 }, "TERM"), /Another program/);
    assert.equal(nice.child.exitCode ?? nice.child.signalCode, null, "a process with another start time gets no signal");
    assert.equal(signal(nice.found, "TERM"), "");
    assert.deepEqual(await nice.ended, [null, "SIGTERM"]);
    assert.match(signal(nice.found, "TERM"), /already ended/);
    assert.equal(signal(stubborn.found, "TERM"), "");
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(stubborn.child.signalCode, null);
    assert.equal(signal(stubborn.found, "KILL"), "");
    assert.deepEqual(await stubborn.ended, [null, "SIGKILL"]);
  } finally {
    for (const { child } of [nice, stubborn]) child.kill("SIGKILL");
  }
  cases++;
}

// Draw the line in a fake Herdr that keeps each element's calls.
const app = globalThis.vitalsApp = { width: 268, visible: true, props: null, overlays: [] };
globalThis.window = { viewport_size: () => ({ width: 1200, height: 900 }) };
const host = `
  const app = globalThis.vitalsApp;
  export class View {}
  const element = (id) => {
    const calls = { id, kids: [] }, el = new Proxy({}, { get: (_, key) => key === "calls" ? calls : (arg, fn) => {
      if (key === "when") { if (arg) fn(el); } else if (key !== "hover" && key !== "focus") calls[key] = arg ?? true;
      if (key === "child") calls.kids.push(arg);
      if (key === "children") calls.kids.push(...arg);
      return el;
    } });
    return el;
  };
  export const div = () => element(), svg = () => element(), Button = { new: element };
  ${FAKE_INPUT}
  export const ScrollHandle = { new: () => ({ scroll_to_item() {}, viewport_size: () => ({ width: 580, height: 400 }), offset: () => ({ x: 0, y: 0 }), release() {} }) };
  export const props = () => app.props, openOverlay = (options) => { app.overlays.push(options); }, closeOverlay = () => { app.closed = true; };
  export const h_flex = div, v_flex = div;
  export const theme = () => ({ dim: "dim", blocked: "blocked" }), settings = () => ({}), checking = () => false;
  export const window = () => ({ visible: app.visible }), layout = () => ({ id: "sidebar", size: { px: app.width } });
  export const exec = (...args) => app.exec(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Vitals } = await import("../../herdr-app/mods/vitals/main.js");

let redraws = 0, reads = 0, poll, row, result;
const cx = {
  notify() { redraws++; row = view.render().calls; },
  spawn(fn) { fn(cx); },
  timer: { every(ms, fn) { assert.equal(ms, 15_000); poll = fn; } },
};
app.exec = async (_command, _args, { timeout }) => {
  assert.equal(timeout, 5000);
  reads++;
  return result;
};
const view = new Vitals();
const settled = () => new Promise((resolve) => setImmediate(resolve));
/** Reads the sample with other numbers, and gives how many redraws that made. */
async function read({ cpu = "142.3", free = "480781124", code = 0, stderr = "" } = {}) {
  result = { code, stderr, stdout: SAMPLE.replace("142.3", cpu).replace("480781124", free) };
  const before = redraws;
  poll(cx);
  await settled();
  return redraws - before;
}
const line = () => row.children.map((el) => el.calls.child);

result = { code: 0, stdout: SAMPLE, stderr: "" };
view.init({}, cx);
row = view.render().calls;
await settled();
assert.deepEqual([redraws, line()], [1, ["CPU 30%", "RAM 15/18 GB", "Disk 492 GB free"]], "the first data shows");
assert.equal(await read(), 0, "the same data redraws nothing");
assert.equal(await read({ cpu: "143.3" }), 0, "30.08% still shows as 30%");
assert.match(row.tooltip, /^CPU 30\.0%/);
row.on_hover(false, cx);
assert.equal(redraws, 1, "a pointer that leaves redraws nothing");
row.on_hover(true, cx);
assert.match(row.tooltip, /^CPU 30\.1%/, "a pointer that enters gets the last read's numbers");
row.on_hover(true, cx);
assert.equal(redraws, 2);
assert.equal(await read({ cpu: "200" }), 1);
assert.equal(line()[0], "CPU 35%");
assert.equal(await read({ cpu: "850.3" }), 1);
assert.deepEqual([line()[0], row.children[0].calls.text_color], ["CPU 89%", undefined]);
// 89.6% and 90.1% both show as 90%: only the color differs.
await read({ cpu: "857.5" });
assert.deepEqual([line()[0], row.children[0].calls.text_color], ["CPU 90%", undefined]);
assert.equal(await read({ cpu: "863.5" }), 1);
assert.deepEqual([line()[0], row.children[0].calls.text_color], ["CPU 90%", "blocked"]);

// The rail compares its bars, and a new width draws the last read.
await read();
assert.equal(await read({ cpu: "143.3" }), 0);
row.on_size_change({ width: 199 }, cx);
assert.match(row.tooltip, /^CPU 30\.1%/);
const bars = () => row.children.map((el) => el.calls.child.calls.h);
assert.deepEqual(bars(), [4, 12, 7]);
assert.equal(await read({ cpu: "160" }), 0, "31% is a bar of 4 px too");
assert.equal(await read({ cpu: "400" }), 1);
assert.deepEqual(bars(), [7, 12, 7]);
for (const width of [200, 259]) {
  row.on_size_change({ width }, cx);
  assert.deepEqual(line(), ["CPU 51%", "RAM 15/18G", "Disk 492G"]);
}

row.on_size_change({ width: 260 }, cx);
assert.deepEqual(line(), ["CPU 51%", "RAM 15/18 GB", "Disk 492 GB free"]);

// An error shows once, and the data after it shows again.
assert.equal(await read({ code: 1, stderr: "no df" }), 1);
assert.deepEqual([row.child, row.tooltip], ["–", "The vitals command failed: no df"]);
assert.equal(await read({ code: 1, stderr: "no df" }), 0);
assert.equal(await read({ code: 1, stderr: "no ps" }), 1);
assert.equal(await read(), 1);
app.visible = false;
reads = 0;
await read();
assert.equal(reads, 0, "a hidden window reads nothing");
cases++;

app.visible = true;

// A click opens the dialog, which reads the processes only while it is open.
row.on_click({}, cx);
const { overlay: spec, palette: [{ command, args }] } = JSON.parse(readFileSync(new URL("../../herdr-app/mods/vitals/mod.json", import.meta.url), "utf8"));
assert.deepEqual([command, args], ["mod.open", { name: "workbench-vitals" }]);
assert.deepEqual(app.overlays[0], { mod: args.name, ...spec }, "the command of the palette opens the same dialog");
{
  let now = Date.now(), lines = PS, tick, answer = 0, keyboard = null;
  const clock = Date.now, signals = [];
  Date.now = () => now;
  app.props = { overlay: "o" };
  app.exec = async (command, args) => {
    assert.equal(command, "/bin/sh");
    if (args[1] === LIST) return { code: 0, stderr: "", stdout: listed(lines) };
    signals.push([args[3], args.at(-1)]);
    return { code: answer, stdout: "", stderr: "" };
  };
  const cx = {
    notify() {}, stop_propagation() {}, spawn: (fn) => { fn(cx); }, sleep: async () => {}, timer: { every(ms, fn) { assert.equal(ms, 3000); tick = fn; }, after: () => ({ cancel() {} }) },
    focus_handle: () => { const handle = { focus() { keyboard = handle; }, is_focused: () => keyboard === handle, release() {} }; return handle; },
  };
  const view = new Vitals();
  view.init({}, cx);
  const flat = (el) => el?.calls ? [el.calls, ...el.calls.kids.flatMap(flat)] : [];
  const all = () => flat(view.render(cx)), find = (id) => all().find((calls) => calls.id === id), rows = () => all().map(({ id }) => id).filter((id) => /^process-/.test(id));
  const words = (id) => flat({ calls: find(id) }).flatMap(({ kids }) => kids.filter((kid) => typeof kid === "string")).join(" ");
  const click = async (id) => { assert.ok(find(id)?.on_click, id); find(id).on_click({}, cx); await settled(); };
  const key = async (key, more) => { view.render(cx); find("processes").on_key_down({ key, ...more }, cx); await settled(); };
  await settled();
  assert.deepEqual(rows().slice(0, 2), ["process-50", "process-51"]);
  for (const pid of [1, 20, 21, 30, 40, 41]) assert.equal(find(`end-${pid}`), undefined, `${pid} has no button`);
  await click("sort-memory");
  assert.equal(rows()[0], "process-51");
  await click("sort-cpu");

  // The question comes first, and Cancel, Escape and the Enter that asked end nothing.
  await key("enter");
  assert.match(words("processes-question"), /End Slow Tool \(50\)\?/);
  await key("enter");
  now += 1000;
  await key("enter", { is_held: true });
  await key("escape");
  assert.equal(find("processes-question"), undefined);
  await click("end-51");
  await click("processes-cancel");
  assert.deepEqual([signals, app.closed], [[], undefined]);

  // One signal, then force only if the process is still there after some seconds.
  await click("end-50");
  now += 1000;
  await key("enter");
  assert.deepEqual(signals, [["50", "TERM"]]);
  assert.ok(!find("end-50") && words("process-50").includes("Ending…"));
  await key("enter");
  assert.equal(find("processes-question"), undefined, "no second question while it ends");
  now += 5000;
  tick(cx);
  await settled();
  assert.match(words("end-50"), /Force end…/);
  await click("end-50");
  assert.match(words("processes-question"), /Force end Slow Tool.*no chance to save/);
  await click("processes-end");
  assert.deepEqual(signals[1], ["50", "KILL"]);

  // An ID that another program has now is another process: it takes the normal signal first.
  lines = PS.map((line) => line.startsWith("50 ") ? ps(50, 1, "other", { cpu: "250.0" }).replace("10:00:00", "11:00:00") : line);
  tick(cx);
  await settled();
  assert.match(words("end-50"), /^End…$/);
  answer = 4;
  await click("end-50");
  await click("processes-end");
  assert.deepEqual(signals[2], ["50", "TERM"]);
  assert.match(words("processes-said"), /Another program has this process ID now/);
  assert.ok(find("end-50"), "a signal that did not go out changes nothing");
  await click("end-51");
  lines = lines.filter((line) => !line.startsWith("51 "));
  tick(cx);
  await settled();
  assert.ok(!find("processes-question") && /node has already ended/.test(words("processes-said")));

  await key("r", { key_char: "r" });
  view.dialog.filter.input.type("tool root", cx);
  assert.deepEqual(rows(), ["process-41"]);
  await key("escape");
  assert.ok(!find("filter") && !app.closed, "the first Escape is for the filter");
  await key("escape");
  assert.equal(app.closed, true);
  view.close();
  Date.now = clock;
}
cases++;

console.log(`herdr-app vitals: ${cases} cases passed`);
