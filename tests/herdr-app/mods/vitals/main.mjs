#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { SCRIPT, parse, parts } from "../../../../herdr-app/mods/vitals/model.js";
import { LIST, memoryText, processes, signalArgs, signalError, sorted } from "../../../../herdr-app/mods/vitals/processes.js";
import { all, fakeHerdr, find, focusHandle, text } from "../../support/herdr.mjs";
import { scratch } from "../../support/scratch.mjs";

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

/** One line of `ps`. */
const ps = (pid, parent, comm, { uid = 501, state = "S", cpu = "1.5", kb = 2048, start = "Mon Dec 28 10:00:00 2026" } = {}) => `${pid} ${parent} ${uid} ${state} ${cpu} ${kb} ${start} ${comm}`;
const PS = [
  ps(1, 0, "/sbin/launchd", { uid: 0 }), ps(20, 1, "/Applications/Herdr.app/Contents/MacOS/herdr-app"), ps(21, 1, "/Users/me/.local/bin/herdr-core"), ps(22, 1, "/opt/my core"),
  ps(30, 20, "login"), ps(31, 30, "/bin/sh"), ps(32, 31, "ps"), ps(40, 1, "/usr/sbin/loginwindow"), ps(41, 1, "/usr/bin/root-tool", { uid: 0 }), ps(42, 1, "gone", { state: "Z" }),
  ps(50, 1, "/Apps/Slow Tool.app/Slow Tool", { cpu: "250.0", kb: 1024 }), ps(51, 1, "node", { cpu: "3.0", kb: 3 * 1024 * 1024, start: "Mon Dec  7 09:00:00 2026" }), "a line that ps never writes",
];
const listed = (lines) => ["501", "31", ...lines, ""].join("\n");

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
  assert.deepEqual([memoryText(1024 * 1024), memoryText(300 * 2 ** 20), memoryText(3 * GiB)], ["1.0 MB", "300 MB", "3.0 GB"]);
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

const app = { active: true };
fakeHerdr(app, { layout: () => ({ id: "sidebar", size: { px: 268 } }), theme: () => ({ blocked: "blocked" }) });
const { default: Vitals } = await import("../../../../herdr-app/mods/vitals/main.js");
const settled = () => new Promise((resolve) => setImmediate(resolve));

describe("the vitals in the bar", () => {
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
  afterEach(() => { view.close(); Date.now = clock; });

  test("only a reading that looks different draws them again", async () => {
    assert.deepEqual([redraws, shown()], [1, ["CPU 30%", "RAM 83%", "Disk 492G"]], "the first data shows");
    assert.equal(row.$accessibility_label, row.$tooltip);
    assert.equal(await read(), 0, "the same data redraws nothing");
    assert.equal(await read({ cpu: "143.3" }), 0, "30.08% still shows as 30%");
    assert.match(row.$tooltip, /^CPU 30\.0%/);
    row.$on_hover(false, cx);
    assert.equal(redraws, 1, "a pointer that leaves redraws nothing");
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
    view.close();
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
});

describe("the processes", () => {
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
  afterEach(() => { view.close(); Date.now = clock; });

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
});
