#!/usr/bin/env node
// The Checks panel, with real saved reports and a fake reader of the session.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { all, drawsAsHerdr, fakeHerdr, find as findIn, focusHandle, text } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";
import { at, edited, work } from "../../support/session.mjs";

const app = {};
const colors = Object.fromEntries(["foreground", "muted", "border", "raised", "accent", "hover", "selected", "done", "blocked"].map((name) => [name, name]));
const herdr = fakeHerdr(app, {
  appHome: () => app.home, home: () => "/home/me", theme: () => colors, settings: () => ({ zoom: app.zoom, dark: app.dark, font_family: "Menlo", font_size: 12 }),
  readTextFile: async (path) => { if (app.unreadable) throw Error("no"); return readFileSync(path, "utf8"); },
});
const { default: Panel } = await import("../../../../herdr-app/mods/checks/main.js");
const { currentOf, readReport } = await import("../../../../herdr-app/mods/checks/report.js");
const { changedText, summaryOf } = await import("../../../../herdr-app/mods/checks/words.js");
const { linesOf } = await import("../../../../herdr-app/mods/checks/text.js");
drawsAsHerdr(Panel);
const store = globalThis[Symbol.for("workbench-checks.session.v1")];
Date.now = () => app.now;

const cx = {
  notify() { app.redraws++; }, stop_propagation() { app.stopped++; }, focus_handle: () => focusHandle(app),
  // `pass` ends the long ones.
  sleep: (ms) => new Promise((resolve) => { app.sleeps.push({ until: app.now + ms, resolve }); }),
  timer: { every(_ms, fn) { app.timers.push(fn); }, after(_ms, fn) { setImmediate(() => fn(cx)); return { cancel() {} }; } },
  spawn(fn) {
    let done = false;
    Promise.resolve(fn(cx)).finally(() => { done = true; });
    return { is_done: () => done, cancel() {} };
  },
};
async function settle() { for (let i = 0; i < 12; i++) await new Promise(setImmediate); }
/** Some seconds pass, and the window draws after each step. */
async function pass(seconds, view = null) {
  for (let i = 0; i < seconds * 2; i++) {
    app.now += 500;
    for (const tick of app.timers) tick(cx);
    const due = app.sleeps.filter(({ until }) => until <= app.now);
    app.sleeps = app.sleeps.filter(({ until }) => until > app.now);
    for (const { resolve } of due) resolve();
    await settle();
    view?.render(cx);
    await settle();
  }
}

const SESSION = { tool: "claude", profile: "claude-default", id: "s" };
const check = (what, more = {}) => ({ text: what, note: null, failed: false, picture: null, command: null, review: null, ...more });
const command = (run, more = {}) => ({ text: run, step: "call-1", agent: "", at: at(20), end: at(21), folder: "/repo", here: true, exit: 0, ...more });
const picture = (more = {}) => ({ image: "1.png", width: 1600, height: 800, at: at(20), source: "/tmp/a.png", ...more });
const review = (more = {}) => ({ name: "Review it", at: at(30), ready: true, reason: "nothing open", report: "P2 A label was missing. Fixed.", ...more });
const missing = (what, more = {}) => ({ text: what, why: "It can fail there.", blocks: false, ...more });
const report = (more = {}) => ({
  schema: 1, at: 1, session: SESSION, repo: null, checkout: null, branch: null, commit: null, rate: 8, verdict: "Ready. Try Safari first.", missing: [missing("Safari")],
  groups: [
    { name: "Orders export", checks: [check("The CSV is right", { picture: picture() }), check("A viewer cannot export", { note: "The address answers 403." })] },
    { name: "Project", checks: [check("All tests pass", { command: command("npm test") }), check("The review is ready", { review: review() })] },
  ], ...more,
});
const bad = report({ rate: 4, verdict: "Not ready.", missing: [missing("Safari"), missing("Two exports at once", { blocks: true })], groups: [
  { name: "Orders export", checks: [check("The CSV is right", { picture: picture() }), check("A large export is whole", { failed: true, note: "It stops.", command: command("npm run big", { exit: 1, step: "call-2" }) })] },
] });
let homes = 0;
/** A saved report never changes, so each test has other IDs. */
const idOf = (n) => `${at(40) + 10 * homes + n}-${"ab".repeat(8)}`;
function save(n, content, files = ["1.png"]) {
  const folder = join(app.home, "data/checks", idOf(n));
  mkdirSync(folder, { recursive: true });
  for (const name of files) writeFileSync(join(folder, name), "png");
  writeFileSync(join(folder, "set.json"), typeof content === "string" ? content : JSON.stringify(content));
  return folder;
}

function setup(content, more = {}) {
  Object.assign(store, { key: "", work: null, tree: null, task: null, activity: "", changedAt: 0, readAt: 0, nextAt: 0, pollAt: 0, treeAt: 0, bare: false });
  globalThis[Symbol.for("workbench-files.terminals")]?.clear();
  Object.assign(app, {
    home: join(temp, `home ${++homes}`), now: at(59) + homes * 1_000_000, zoom: 1, dark: true, checking: false, visible: true, unreadable: false, keyboard: null, stopped: 0, redraws: 0, view: { width: 400, height: 9000 },
    focused: null, timers: [], sleeps: [], calls: [], runs: [], notices: [], shared: {}, outputs: { "call-1": { text: "one\ntwo\n" }, "call-2": { text: "expected 2, got 1\n" } },
    layout: { id: "root", children: [{ id: "panel", children: [{ id: "checks" }] }] },
    spaces: [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }],
    panes: [{ pane: "p", terminal: "t1", tab: "t", focused: true, cwd: "/repo", title: "Work", name: null, status: "idle", program: { key: "claude", name: "Claude Code", shell: false } }],
    terminals: [{ address: "t1", foreground: { pid: 72 } }], agents: [{ address: "t1", since: 1, status: "idle" }],
    reply: work({ files: [] }),
    exec: async (name, args) => {
      app.calls.push([name, args]);
      if (name === "/usr/bin/open") return { code: app.noOpen ? 1 : 0, stdout: "", stderr: "" };
      if (!name.endsWith("workbench-search")) return { code: 1, stdout: "", stderr: "" };
      const { output } = JSON.parse(args[0]);
      return { code: 0, stderr: "", stdout: JSON.stringify(output === undefined || app.reply.status !== "ok" ? app.reply : { status: "ok", session: app.other ?? app.reply.session, output: app.outputs[output] ?? null }) };
    },
    noOpen: false, other: null, ...more,
  });
  mkdirSync(app.home, { recursive: true });
  if (content) save(1, content);
}
async function open(content = report(), more = {}) {
  setup(content, more);
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await pass(2, view);
  return view;
}
const find = (view, id) => findIn(view.render(cx), id);
const says = (view, id = "checks") => text(find(view, id));
const click = async (view, id) => { find(view, id).$on_click({}, cx); view.render(cx); await settle(); };
const press = (view, ...keys) => { for (const key of keys) { view.render(cx).$on_key_down({ key }, cx); view.render(cx); } };
const outputs = () => app.calls.filter(([, args]) => args[0]?.includes('"output"')).map(([, args]) => JSON.parse(args[0]).output);
afterEach(async () => {
  app.visible = false; // the watch of the folder ends when nothing shows
  await pass(3);
});

test("it shows the rate, what is missing and the checks, and nothing else", async () => {
  const view = await open();
  assert.equal(says(view), "Checks 8/10 Ready. Try Safari first. 4 checks passed, 1 missing. Missing 1 Safari It can fail there. "
    + "Orders export 2 The CSV is right Picture A viewer cannot export Not proved Project 2 All tests pass Command The review is ready Review");
  const root = view.render(cx);
  // The words say all that a color says, also to a screen reader.
  assert.equal(find(view, "checks-result").$accessibility_label, "Rate 8 of 10. Ready. Try Safari first. 4 checks passed, 1 missing.");
  assert.equal(find(view, "check-1-0").$accessibility_label, "Passed: All tests pass. Proof: Command. The exit code of a command in this checkout shows it. Closed.");
  assert.equal(find(view, "missing-0").$accessibility_label, "Missing: Safari. It can fail there.");
  const typed = (id) => all(find(view, id)).some((node) => node.$font_family === "Menlo");
  assert.ok(!typed("checks"), "only what comes from a terminal has its font");
  for (const node of all(root).filter((node) => node.$on_click)) assert.ok(node.$accessibility_label, node.$id);
  const mark = (id) => find(view, id).kids[1].$text_color;
  assert.deepEqual([mark("check-0-0"), mark("check-0-1")], ["done", "muted"], "the word of the agent alone is not green");
  assert.deepEqual(outputs(), [], "no output is read before the user asks for it");
});

test("what failed comes first and is open, then what is missing, with what blocks the release", async () => {
  const view = await open(bad);
  assert.match(says(view), /^Checks 4\/10 Not ready\. 1 of 2 checks failed, 2 missing\. Failed 1 A large export is whole Command It stops\. \$ npm run big expected 2, got 1 Exit code 1 at 10:21 Missing 2 Two exports at once It can fail there\. Blocker Safari It can fail there\. Orders export 1 The CSV is right Picture$/);
  assert.equal(find(view, "check-0-1").$accessibility_label, "Failed: A large export is whole. Proof: Command. The exit code of a command in this checkout shows it. Open.");
  assert.equal(find(view, "missing-1").$accessibility_label, "Missing: Two exports at once. It can fail there. Needed before the release.");
  await click(view, "check-0-1");
  assert.equal(find(view, "proof-check-0-1"), undefined, "it closes too");
});

test("the color of the rate follows the result", async () => {
  const color = async (rate, more = {}, dark = true) => find(await open(report({ rate, ...more }), { dark }), "checks-result").kids[0].kids[0].$text_color;
  assert.deepEqual([await color(4), await color(5), await color(7), await color(7, {}, false), await color(8)], ["blocked", "#E5BA7D", "#E5BA7D", "#8A5A00", "done"]);
});

test("a click opens the proof of a command, with the end of its output from the session record", async () => {
  const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n"), view = await open();
  app.outputs["call-1"] = { text: `${long}\n\x1b[32mall\x1b[0m passed\n`, cut: true };
  await click(view, "check-1-0");
  assert.equal(says(view, "proof-check-1-0"), "$ npm test … 23 lines or more before this line 24 line 25 line 26 line 27 line 28 line 29 line 30 all passed Exit code 0 at 10:21");
  assert.deepEqual(all(find(view, "proof-check-1-0")).filter((node) => node.$font_family === "Menlo").map(text), ["$ npm test", "line 24 line 25 line 26 line 27 line 28 line 29 line 30 all passed"]);
  await click(view, "check-1-0");
  await click(view, "check-1-0");
  assert.deepEqual(outputs(), ["call-1"], "it is read once");
});

test("an output that cannot be read says so, and a second look reads it again", async () => {
  const view = await open(report(), { other: { ...SESSION, id: "other" } });
  await click(view, "check-1-0");
  assert.match(says(view, "proof-check-1-0"), /^\$ npm test Cannot read the output in the session record now\. Exit code 0/);
  app.other = null;
  app.outputs["call-1"] = null;
  await click(view, "check-1-0");
  await click(view, "check-1-0");
  assert.match(says(view, "proof-check-1-0"), /^\$ npm test The session record does not have its output\. Exit code 0/);
  app.outputs["call-1"] = { text: "here now" };
  await click(view, "check-1-0");
  await click(view, "check-1-0");
  assert.match(says(view, "proof-check-1-0"), /here now/);
});

test("a shared command retries only failed or missing output when either check reopens", async () => {
  const checks = ["first", "second"].map(name => check(name, { failed: true, command: command("run", { exit: 1 }) }));
  const view = await open(report({ groups: [{ name: "Runs", checks }] }), { other: { ...SESSION, id: "other" } });
  const reopen = async () => { await click(view, "check-0-0"); await click(view, "check-0-0"); };
  assert.match(says(view, "proof-check-0-1"), /Cannot read the output/);
  app.other = null;
  app.outputs["call-1"] = null;
  await reopen();
  assert.match(says(view, "proof-check-0-1"), /does not have its output/);
  const hold = Promise.withResolvers(), { exec } = app;
  app.outputs["call-1"] = { text: "available" };
  app.exec = async (...args) => {
    const reply = await exec(...args);
    if (args[1][0].includes('"output"')) await hold.promise;
    return reply;
  };
  await reopen();
  await reopen(); // while the shared read runs
  hold.resolve();
  await settle();
  await reopen(); // after it succeeds
  assert.match(says(view, "proof-check-0-1"), /available/);
  assert.equal(outputs().length, 3);
});

test("hiding the panel preserves completed reads for the same report", async () => {
  const view = await open();
  await click(view, "check-1-0");
  app.visible = false;
  await pass(3, view);
  app.visible = true;
  await pass(3, view);
  assert.match(says(view, "proof-check-1-0"), /one two/);
  assert.deepEqual(outputs(), ["call-1"]);
  app.terminals[0].foreground.pid++;
  app.outputs["call-1"] = { text: "resumed" };
  await pass(3, view);
  assert.match(says(view, "proof-check-1-0"), /resumed/);
});

test("a full report reads a few outputs at once, skipping closed checks and stopping when hidden", async () => {
  const checks = Array.from({ length: 40 }, (_, i) => check(`test ${i}`, { failed: true, command: command("run", { step: String(i), exit: 1 }) }));
  setup(report({ groups: [{ name: "Runs", checks }] }));
  const { exec } = app, waiting = [];
  app.exec = async (...args) => {
    const reply = await exec(...args);
    return args[1][0].includes('"output"') ? new Promise(resolve => waiting.push(() => resolve(reply))) : reply;
  };
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await pass(2, view);
  const first = waiting.length;
  assert.ok(first > 0 && first <= 4, `${first} concurrent reads`);
  await click(view, "check-0-4");
  waiting.splice(0).forEach(finish => finish());
  await settle();
  assert.ok(waiting.length > 0 && waiting.length <= first);
  app.layout.children[0].hidden = true;
  const started = outputs().length;
  waiting.splice(0).forEach(finish => finish());
  await pass(2, view);
  assert.equal(outputs().length, started);
  app.layout.children[0].hidden = false;
  view.render(cx);
  await settle();
  for (let i = 0; i < checks.length && waiting.length; i++) {
    assert.ok(waiting.length <= first);
    waiting.splice(0).forEach(finish => finish());
    await settle();
  }
  assert.equal(waiting.length, 0);
  assert.equal(new Set(outputs()).size, 39);
  assert.ok(!outputs().includes("4"));
});

test("closing and reopening a proof drops the previous output request", async () => {
  const view = await open(), { exec } = app;
  let finish;
  app.exec = async (...args) => {
    const reply = await exec(...args);
    return args[1][0].includes('"output"') && !finish ? new Promise(resolve => { finish = () => resolve(reply); }) : reply;
  };
  await click(view, "check-1-0");
  await click(view, "check-1-0");
  app.outputs["call-1"] = { text: "new" };
  await click(view, "check-1-0");
  finish();
  await settle();
  assert.match(says(view, "proof-check-1-0"), /new/);
});

test("a check that goes out of sight before the next frame starts no read", async () => {
  const view = await open();
  find(view, "check-1-0").$on_click({}, cx);
  view.render(cx);
  assert.deepEqual(outputs(), []);
  app.panes = [];
  await settle();
  assert.deepEqual(outputs(), []);
});

test("only recent folds and the current report's output stay in memory", async () => {
  const view = await open(), shown = view.session.now(cx);
  for (let i = 0; i < 260; i++) {
    const item = check(`Run ${i}`, { command: command("run", { step: String(i) }) });
    const current = readReport(idOf(i), JSON.stringify(report({ missing: [], groups: [{ name: "Runs", checks: [item] }] })), []);
    view.report(current, shown, colors, cx)[0].stops[0].press(cx);
  }
  await settle();
  assert.deepEqual(outputs(), ["259"]);
  assert.equal(view.outputs.known.size, 1);
  assert.ok(view.folds.size > 0 && view.folds.size <= 200);
});

test("a command that printed nothing says so", async () => {
  const view = await open(report({ groups: [{ name: "g", checks: [check("a", { command: command("npm test", { step: "call-1" }) })] }] }));
  app.outputs["call-1"] = { text: " \n" };
  await click(view, "check-0-0");
  assert.match(says(view, "proof-check-0-0"), /^\$ npm test It printed nothing\. Exit code 0/);
});

test("a command says where it ran if that is not the checkout", async () => {
  const places = [{ here: false, folder: "/home/me/copy" }, { here: false, folder: null }];
  const view = await open(report({ groups: [{ name: "g", checks: places.map((place, i) => check(`c${i}`, { command: command("a\nb\nc\nd\ne\nf\ng\nh", place) })) }] }));
  assert.match(find(view, "check-0-0").$accessibility_label, /another checkout/);
  for (const id of ["check-0-0", "check-0-1"]) await click(view, id);
  assert.match(says(view, "proof-check-0-0"), /^\$ a {3}b .* {3}f {3}… 2 lines more one two Exit code 0 at 10:21 in ~\/copy$/);
  assert.match(says(view, "proof-check-0-1"), /Exit code 0 at 10:21\. The record does not tell in which folder$/);
  assert.match(says(view, "check-0-0"), /^c0 Other checkout$/);
});

test("a command says in which folder of the checkout it ran", async () => {
  const places = [{ folder: "/repo/api" }, { folder: "/repo" }];
  const view = await open(report({ checkout: "/repo", groups: [{ name: "g", checks: places.map((place, i) => check(`c${i}`, { command: command("npm test", place) })) }] }));
  for (const id of ["check-0-0", "check-0-1"]) await click(view, id);
  assert.match(says(view, "proof-check-0-0"), /Exit code 0 at 10:21 in api$/);
  assert.match(says(view, "proof-check-0-1"), /Exit code 0 at 10:21$/);
  assert.match(says(view, "check-0-0"), /^c0 Command$/);
});

test("a review shows its verdict and its report, and a note its text", async () => {
  const report_ = Array.from({ length: 30 }, (_, i) => `finding ${i + 1}`).join("\n");
  const view = await open(report({ rate: 4, groups: [{ name: "g", checks: [check("a", { review: review() }), check("b", { failed: true, review: review({ ready: false, reason: "a bug", report: report_ }) }), check("c", { note: "Seen." })] }] }));
  for (const id of ["check-0-0", "check-0-2"]) await click(view, id);
  assert.equal(says(view, "proof-check-0-0"), "Ready at 10:30: nothing open P2 A label was missing. Fixed.");
  assert.match(says(view, "proof-check-0-1"), /^Not ready at 10:30: a bug finding 1 .* finding 24 … 6 lines more in the session$/);
  assert.equal(says(view, "proof-check-0-2"), "Seen.");
});

test("a picture fits the panel and is never enlarged, and a click opens it in its app", async () => {
  const small = picture({ image: "2.png", width: 100, height: 50 }), tall = picture({ image: "3.png", width: 800, height: 1600 }), gone = picture({ image: "9.png" });
  setup(report({ groups: [{ name: "g", checks: [picture(), small, tall, gone].map((one, i) => check(`c${i}`, { picture: one })) }] }));
  save(1, report({ groups: [{ name: "g", checks: [picture(), small, tall, gone].map((one, i) => check(`c${i}`, { picture: one })) }] }), ["1.png", "2.png", "3.png"]);
  const view = new Panel();
  view.init({}, cx);
  view.render(cx).$on_size_change({ width: 800 }, cx);
  await pass(2, view);
  for (let i = 0; i < 4; i++) await click(view, `check-0-${i}`);
  const sizes = () => all(view.render(cx)).filter((node) => node.$image).map((node) => [node.$image, node.$w, node.$h]);
  const at_ = (name) => `data/checks/${idOf(1)}/${name}`;
  assert.deepEqual(sizes(), [[at_("1.png"), 752, 376], [at_("2.png"), 100, 50], [at_("3.png"), 240, 480]]);
  app.zoom = 2;
  view.render(cx).$on_size_change({ width: 800 }, cx);
  assert.deepEqual(sizes()[0], [at_("1.png"), 352, 176], "the size of the panel is in px of the screen");
  assert.match(says(view, "proof-check-0-3"), /The picture is gone/);
  await click(view, "picture-check-0-0");
  assert.deepEqual(app.calls.at(-1), ["/usr/bin/open", [`${app.home}/${at_("1.png")}`]]);
  app.noOpen = true;
  await click(view, "picture-check-0-0");
  assert.equal(app.notices[0].title, "Cannot open the picture");
});

test("normal Herdr waits for an open picture and retries a failed copy on the next opening", async () => {
  setup(null);
  const home = app.home, exec = app.exec;
  app.home = join(home, ".local/share/herdr-workbench/herdr-app");
  save(1, report());
  app.home = join(home, ".config/herdr-app");
  let copies = 0;
  app.exec = async (name, args) => args[1]?.endsWith("/workbench-sets.py")
    ? { code: ++copies === 1 ? 1 : 0 } : exec(name, args);
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await pass(2, view);
  assert.equal(copies, 0, "closed proof");
  await click(view, "check-0-0");
  await pass(3, view);
  assert.equal(copies, 1, "no retry loop");
  await click(view, "check-0-0");
  await click(view, "check-0-0");
  assert.equal(copies, 2);
  assert.ok(all(view.render(cx)).some(node => node.$image === `workbench-previews/checks-${idOf(1)}-1.png`));
});

test("a broken picture cannot hide a good one and a closed proof starts no copy", async () => {
  setup(null);
  const { home, exec } = app, copies = [];
  app.home = join(home, ".local/share/herdr-workbench/herdr-app");
  const checks = [picture(), picture({ image: "2.png" })].map((one, i) => check(`pic ${i}`, { picture: one }));
  const folder = save(1, report({ groups: [{ name: "Screens", checks }] }));
  symlinkSync("gone", join(folder, "2.png"));
  app.home = join(home, ".config/herdr-app");
  app.exec = async (name, args) => {
    if (!args[1]?.endsWith("/workbench-sets.py")) return exec(name, args);
    copies.push(args.slice(4));
    return { code: args.includes("2.png") ? 1 : 0 };
  };
  const view = new Panel(), toggle = () => find(view, "check-0-0").$on_click({}, cx);
  view.init({}, cx);
  await pass(2, view);
  await click(view, "check-0-0");
  const shown = () => all(view.render(cx)).some(node => node.$image?.endsWith("-1.png"));
  assert.deepEqual(copies, [["1.png"]]);
  assert.ok(shown());
  await click(view, "check-0-1");
  assert.ok(shown(), "still there when the second copy fails");
  assert.ok(find(view, "picture-check-0-1"), "Open still works on the original");
  await click(view, "check-0-0");
  toggle();
  toggle();
  view.render(cx);
  await settle();
  toggle();
  view.render(cx);
  app.visible = false;
  await settle();
  assert.deepEqual(copies, [["1.png"], ["2.png"]]);
  app.visible = true;
  view.render(cx);
  await settle();
  assert.ok(shown());
});

test("files that the session changed after the checks are named", async () => {
  const view = await open(), later = () => find(view, "checks-later");
  assert.equal(later(), undefined);
  app.reply = work({ files: [edited("src/a.js", 100_000), edited("old.js", 1)] });
  app.reply.session.end = at(61);
  app.agents = [{ address: "t1", since: 2, status: "idle" }];
  await pass(4, view);
  assert.equal(text(later()), "1 file changed after these checks: a.js.");
  assert.match(find(view, "checks-result").$accessibility_label, /a\.js\.$/);
  assert.equal(changedText(["/r/a.js", "/r/b.js"]), "2 files changed after these checks: a.js and b.js.");
  assert.equal(changedText(["/r/a.js", "/r/b.js", "/r/c.js", "/r/d.js"]), "4 files changed after these checks: a.js, b.js and 2 more.");
  assert.equal(changedText([]), "");
});

test("a new save shows at once, and keeps what the user opened", async () => {
  const view = await open();
  await click(view, "check-0-1");
  rmSync(join(app.home, "data/checks", idOf(1)), { recursive: true });
  const { groups: [first, second] } = report();
  save(2, report({ rate: 9, groups: [second, first] }));
  app.change();
  await pass(3, view);
  assert.match(says(view), /^Checks 9\/10/);
  assert.equal(says(view, "proof-check-1-1"), "The address answers 403.");
});

test("the keys go through the lines, open a proof and go back to the terminal", async () => {
  const view = await open(), chosen = () => all(view.render(cx)).filter((node) => node.$bg === "selected").map(({ $id }) => $id);
  view.handle.focus();
  assert.deepEqual(chosen(), ["missing-0"]);
  press(view, "enter", "down", "enter");
  await settle();
  assert.deepEqual(chosen(), ["check-0-0"]);
  assert.ok(find(view, "picture-check-0-0"));
  press(view, "down", "enter");
  await settle();
  assert.deepEqual([find(view, "picture-check-0-0").$border_color, app.calls.at(-1)[0]], ["accent", "/usr/bin/open"]);
  press(view, "end");
  assert.deepEqual(chosen(), ["check-1-1"]);
  press(view, "home", "pagedown");
  assert.equal(chosen().length, 1);
  const stopped = app.stopped;
  press(view, "x");
  assert.equal(app.stopped, stopped, "other keys are not for the panel");
  press(view, "escape");
  assert.deepEqual(app.runs.at(-1), ["pane.focus", { pane: "p" }]);
  app.send("focus");
  await settle();
  assert.equal(app.keyboard, view.handle);
  view.close();
});

test("with no report, it says why and what to do", async () => {
  let view = await open(null);
  assert.equal(says(view), "Checks No checks yet The agent saves them when it finishes work that is not trivial. To get them now, ask in the session: “update the checks”.");
  save(1, report({ session: { ...SESSION, id: "other" } }));
  app.change();
  await pass(3, view);
  assert.match(says(view), /No checks yet/, "never the report of another session");
  view = await open(report(), { reply: { status: "unknown", reason: "unreadable" } });
  assert.match(says(view), /Cannot read the record of this session Try again$/);
  app.reply = work({ files: [] });
  await click(view, "try-again");
  await pass(1, view);
  assert.match(says(view), /^Checks 8\/10/);
  assert.equal(app.keyboard, view.handle, "the button is gone");
  view = await open(report(), { reply: { status: "unknown", reason: "unreadable" } });
  view.focus(cx);
  app.reply = work({ files: [] });
  press(view, "enter");
  await pass(1, view);
  assert.match(says(view), /^Checks 8\/10/, "Enter tries again too");
  view = await open(report(), { reply: { status: "unknown", reason: "tool" } });
  assert.match(says(view), /Only for Claude Code and Codex Workbench cannot read the sessions of other tools\.$/, "another try cannot help");
  view = await open(report(), { panes: [] });
  assert.match(says(view), /No session beside this/);
});

const TARGET = { machine: "" };
const why = (sets, more = {}) => Object.values(currentOf({ sets, failed: false }, { target: TARGET, work: work({ files: [] }), ...more }, "~/checks").why).join(" ");
test("each reason for no report", () => {
  assert.match(why([], { target: { machine: "box" } }), /runs on box/);
  assert.match(why(null), /Loading the checks…/);
  assert.match(why([], { work: null }), /Loading the checks…/);
  assert.match(currentOf({ sets: null, failed: true }, { target: TARGET, work: work({ files: [] }) }, "~/checks").why.text, /permissions of the folder ~\/checks\./);
  const read = (json) => [readReport(idOf(1), typeof json === "string" ? json : JSON.stringify(json), ["1.png"])];
  assert.match(why(read(report({ schema: 2, groups: "new" }))), /newer version/);
  assert.match(why(read("{")), /No checks yet/, "nobody can tell whose it is");
  for (const broken of [
    { groups: [{ name: "A", checks: Array(40).fill(check("one")) }, { name: "B", checks: [check("extra")] }] },
    { schema: 0 }, { rate: 11 }, { rate: "8" }, { verdict: "" }, { missing: null }, { groups: {} }, { groups: [{ name: "g", checks: [{ text: "a" }] }] },
    { missing: [missing("a", { blocks: "no" })] }, { missing: Array(41).fill(missing("a")) }, { groups: [{ name: "g", checks: [check("a", { failed: 1 })] }] },
    ...[{ image: "../../a.png" }, { image: "a.png" }, { width: 0 }, { height: 5000 }, { at: -1 }].map((more) => ({ groups: [{ name: "g", checks: [check("a", { picture: picture(more) })] }] })),
    ...[{ exit: null }, { here: "yes" }, { text: "a".repeat(40_001) }, { step: 1 }].map((more) => ({ groups: [{ name: "g", checks: [check("a", { command: command("a", more) })] }] })),
    { groups: [{ name: "g", checks: [check("a", { review: review({ ready: "yes" }) })] }] }, { groups: [{ name: "g", checks: [check("a", { command: command("a"), review: review() })] }] },
  ]) assert.match(why(read(report(broken))), /damaged/, JSON.stringify(broken).slice(0, 200));
  const long = { groups: [{ name: "g", checks: [check("a", { command: command("🧪".repeat(20_000)) })] }] };
  assert.ok(read(report(long))[0].report, "the longest command that checks.py saves");
  const intact = read(report())[0].report;
  assert.equal(summaryOf(intact), "4 checks passed, 1 missing.");
  assert.equal(summaryOf({ ...intact, groups: [] }), "Nothing checked, 1 missing.");
  assert.equal(summaryOf({ ...intact, missing: [], groups: [{ name: "g", checks: [intact.groups[0].checks[0]] }] }), "1 check passed.");
});

test("text of the session cannot control the panel", () => {
  const [{ report: read }] = [readReport(idOf(1), JSON.stringify(report({ verdict: "a\u202eb\x1b[31mc" })), [])];
  assert.equal(read.verdict, "a\uFFFDbc");
  assert.deepEqual(linesOf("10%\r50%\r100%\n\tx\x07\n", 5), { hidden: 0, lines: ["100%", "    x\u2407"] });
  assert.equal(linesOf("a".repeat(5000), 5).lines[0].length, 400);
});

test("the folder watch starts after render and ends when Checks closes", async () => {
  setup(report());
  const { watchFolder } = herdr;
  let watching = false;
  herdr.watchFolder = () => {
    watching = true;
    return Object.assign(watchFolder(), { cancel() { watching = false; } });
  };
  try {
    const view = new Panel();
    view.init({}, cx);
    view.render(cx);
    assert.equal(watching, false);
    await settle();
    assert.equal(watching, true);
    view.close();
    assert.equal(watching, false);
  } finally { herdr.watchFolder = watchFolder; }
});

test("a check of the mod starts nothing", () => {
  setup(report(), { checking: true });
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  assert.deepEqual([app.calls, app.timers, app.sleeps], [[], [], []]);
});
