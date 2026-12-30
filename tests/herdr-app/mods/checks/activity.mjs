#!/usr/bin/env node
// Activity in Checks: the prompts and steps of the session, their output, and the dialog with the most of it.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, test } from "node:test";
import { all, drawsAsHerdr, fakeHerdr, fakeStorage, focusHandle, text } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";

const repo = new URL("../../../../", import.meta.url), mods = new URL("herdr-app/mods/", repo);
const T = new Date(2026, 0, 2, 10, 0).getTime();
/** The time `n` minutes after 10:00. */
const at = (n) => T + n * 60_000;

const app = {};
fakeStorage();
fakeHerdr(app, {
  theme: () => ({ foreground: "ink", muted: "muted", selected: "selected", accent: "accent", border: "border" }), home: () => "/home/me", appHome: () => app.home,
  layout: () => ({ id: "checks" }), props: () => app.props, readTextFile: async () => null,
  run: (name, args) => { app.ran.push(name); if (name === "tab.new") app.tabs.push(args); },
  spaces: () => [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }],
  panes: () => [...app.tabs.map(({ props: { path } }, i) => ({ pane: `e${i}`, tab: "e", mod: "workbench-editor", name: `${path.split("/").pop()} · ${path}` })), { pane: "p", terminal: app.terminal, tab: "t", focused: true, cwd: "/repo", title: "Invoices", name: null, status: "idle", program: { key: "claude", name: "Claude Code", shell: false } }],
  terminals: () => [{ address: app.terminal, foreground: { pid: 72 } }], agents: () => [{ address: app.terminal, since: 1, status: "idle" }], machines: () => [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }],
  hc: async () => { throw Error("nothing talks to a session"); },
  exec: async (cmd, args, options) => {
    if (cmd === "git") return { code: 1, stdout: "", stderr: "" }; // for the recipe, which has its own test
    app.requests.push([cmd, args, options]);
    return { code: 0, stdout: cmd === "sh" ? `${args[3]}\n` : JSON.stringify(await app.reader(JSON.parse(args[0]))) };
  },
});
const { default: Panel } = await import(new URL("checks/main.js", mods));
const { div } = await import("gpui-kit");
drawsAsHerdr(Panel);
const { factsOf, inputOf, laterPass, lasted, linesOf, nameOf, stepsOf, turnsOf, visible, wordsOf } = await import(new URL("checks/steps.js", mods));
const { merge, prepend, recordOf: shared } = await import(new URL("checks/record.js", mods));
const { Frames, Sliced } = await import(new URL("checks/ui.js", mods));
const store = globalThis[Symbol.for("workbench-checks.session.v1")];

// ---- A session -------------------------------------------------------------

const TARGET = { name: "Invoices", title: "", terminal: "t1", machine: "", status: "idle", live: { tool: "claude", pid: 72, cwd: "/repo" } };
const step = (id, n, kind, more = {}) => ({ id, agent: "", kind, at: at(n), end: at(n + 0.5), state: "done", ...more });
const prompt = (id, n, text = `Prompt ${id}`) => step(id, n, "prompt", { text, images: 0 });
const command = (id, n, text = "ls", more = {}) => step(id, n, "command", { text, cwd: "/repo", folder: "/repo", exit: 0, test: false, masked: false, ...more });
const tested = (id, n, exit, more) => command(id, n, "npm test", { exit, test: true, ...more });
const readFile = (id, n, path = `/repo/${id}.js`, more) => step(id, n, "tool", { name: "Read", text: path, images: 0, ...more });
const image = (id, n, path, more) => step(id, n, "image", { path, ...more });
const edit = (id, n, paths = ["/repo/a.js"], more) => step(id, n, "edit", { files: paths.map((path) => ({ path, added: 3, removed: 1 })), ...more });
const agent = (id, n, type = id, more = {}) => ({ id, type, name: `Task of ${id}`, model: "opus", recorded: true, runs: [{ id: `run-${id}`, start: at(n), end: at(n + 2), state: "done" }], ...more });

const FIRST = [
  prompt("p1", 0, "Fix the table"), readFile("r1", 1), readFile("r2", 1.5), command("c1", 2),
  image("i1", 3, "/tmp/before.png", { agent: "browser" }), edit("e1", 4), tested("t1", 5, 1), edit("e2", 6, ["/repo/a.js", "/repo/b.js"]),
  command("gen", 7, "node generate.js"), tested("t2", 8, 0), image("i2", 9, "/tmp/after.png", { agent: "browser" }),
];
const EDITED = [["/repo/a.js", 2, 6.5], ["/repo/b.js", 1, 6.5]].map(([path, edits, n]) => ({ path, checkout: "/repo", added: 3, removed: 1, edits, last: at(n) }));
const work = (id, more = {}) => ({
  status: "ok", session: { id, tool: "claude", profile: "claude", start: at(0), end: at(23) }, steps: FIRST, agents: [agent("browser", 2.5)], tests: [],
  files: EDITED, checkouts: [{ path: "/repo", files: 2, added: 6, removed: 2, last: at(6.5) }], ...more, cut: { steps: 0, files: 0, agents: 0, tests: 0, ...more.cut },
});
const changed = (path, n) => ({ path, added: 1, removed: 0, changed: at(n) });
/** A command that ran at 10:07 wrote gen.json. */
const TREE = { root: "/repo", repo: "/repo/.git", head: "a".repeat(40), ref: "refs/heads/feat/x", files: [changed("a.js", 6), changed("b.js", 6), changed("gen.json", 7.2)] };
/** 327 items: each prompt has two tests, so that no item is quiet. */
const LONG = Array.from({ length: 109 }, (_, i) => [prompt(`p${i}`, i / 2), tested(`x${i}`, i / 2 + 0.1, 0), tested(`y${i}`, i / 2 + 0.2, 1)]).flat();

const finish = (job) => { for (;;) { const { done, value } = job.next(); if (done) return value; } };
const recordOf = ({ steps, agents, cut }) => ({ key: "k", steps, older: cut.steps, agents, views: new Map(steps.flatMap((s) => s.kind === "image" ? [[s.path, s.id]] : [])) });
const mapped = (w = work("s"), tree = TREE) => finish(stepsOf({ work: w, tree }, recordOf(w)));
/** The IDs of the items of each turn, with the steps of a group in a list. */
const items = (steps, more = {}, loud = []) => finish(turnsOf({ steps, agents: [], older: 0, ...more }, new Set(loud))).turns.map(({ items }) => items.map((item) => item.kind === "group" ? item.steps.map(({ id }) => id) : item.id));

// ---- The rules -------------------------------------------------------------

test("a prompt starts a turn, and quiet steps of one agent are one line", () => {
  assert.deepEqual(items([readFile("early", 0), prompt("p", 1), readFile("a", 2), command("b", 3), edit("e", 4), readFile("c", 5), prompt("q", 6), readFile("d", 7), readFile("f", 8)]), [["early"], [["a", "b"], "e", "c"], [["d", "f"]]]);
  // Of another agent, only a change ends the group: pictures from before and after it stay apart.
  const between = (one) => items([readFile("a", 1), one, readFile("z1", 3, undefined, { agent: "z" }), readFile("b", 4)]);
  assert.deepEqual(between(tested("x", 2, 1, { agent: "z" })), [[["a", "b"], "x", "z1"]]);
  assert.deepEqual(between(edit("x", 2, undefined, { agent: "z" })), [["a", "x", "z1", "b"]]);
});

test("only a step with no failure and no known change is quiet", () => {
  const loud = [tested("pass", 1, 0), command("fail", 2, "x", { exit: 2 }), command("unknown", 3, "x", { exit: null }), readFile("runs", 4, undefined, { state: "running" }), readFile("stopped", 5, undefined, { state: "stopped" }), edit("edit", 6)];
  for (const one of loud) assert.deepEqual(items([readFile("a", 0), one, readFile("b", 9)]), [["a", one.id, "b"]], one.id);
  assert.deepEqual(items([command("a", 1), command("wrote", 2), command("b", 3)], {}, ["wrote"]), [["a", "wrote", "b"]]);
});

test("agents start in the order of time, and not before the steps that are here", () => {
  const agents = [agent("late", 3), agent("old", 1, "x", { runs: [{ id: "o1", start: at(1), end: at(2), state: "done" }, { id: "o2", start: at(5), end: null, state: "running" }] })];
  assert.deepEqual(items([prompt("p", 2), edit("e", 4)], { agents }), [["run/o1"], ["run/run-late", "e", "run/o2"]]);
  assert.deepEqual(items([prompt("p", 2), edit("e", 4)], { agents, older: 9 }), [["run/run-late", "e", "run/o2"]]);
});

test("the words of each state", () => {
  const agents = [agent("runs", 1, "a", { runs: [{ id: "1", start: at(1), end: null, state: "running" }] }), agent("stopped", 1, "b", { runs: [{ id: "2", start: at(1), end: at(2), state: "stopped" }] }), agent("blank", 1, "c", { recorded: false }), agent("both", 1, "a", { recorded: false, runs: [{ id: "3", start: at(1), end: null, state: "running" }] })];
  const map = mapped(work("s", { agents })), { who, turns, places } = map;
  assert.deepEqual([...who.values()].map(({ name, states }) => [name, ...states]), [["Main"], ["a", "Not finished"], ["b", "Stopped or failed"], ["c", "Steps not recorded"], ["a 2", "Not finished", "Steps not recorded"]]);
  assert.deepEqual(turns[0].items.filter(({ kind }) => kind === "run").map((item) => wordsOf(item, map).side), ["Not finished", "Stopped or failed", "Steps not recorded", "Not finished"].map((state) => `opus · ${state}`));
  assert.match(factsOf(places.get("run/3").item, map, at(30)).join(" "), /Not finished\. The record has no steps of this agent\./);
  const say = (one) => { const { side, alarm } = wordsOf(one, map); return [side, alarm]; };
  assert.deepEqual([tested("x", 1, 0), tested("x", 1, 1), tested("x", 1, null), tested("x", 1, null, { masked: true }), command("x", 1, "x", { exit: 3 }), command("x", 1, "x", { state: "running", exit: null }), command("x", 1, "x", { state: "stopped", exit: null })].map(say),
    [["Passed", false], ["Test failed", true], ["No exit code", false], ["Result hidden", false], ["Exit code 3", false], ["Not finished", false], ["Stopped or failed", true]]);
});

test("each kind of command can hide its result", () => {
  const facts = (one) => factsOf(one, mapped(), at(30)).slice(1);
  for (const one of [tested("x", 1, 0, { masked: true }), command("x", 1, "ls | head", { masked: true })]) assert.deepEqual(facts(one), ["The command can hide a failure."]);
});

test("a later pass is Passed at, and never Fixed at", () => {
  const { places } = mapped(), failed = places.get("t1").item;
  assert.equal(laterPass(failed, FIRST.slice(0, 8), at(30)), "Not passed since.");
  for (const more of [{ cwd: "/two" }, { text: "npm test a" }, { masked: true }, { at: at(1) }]) assert.equal(laterPass(failed, [{ ...FIRST[9], ...more }], at(30)), "Not passed since.", JSON.stringify(more));
  assert.equal(laterPass({ ...failed, cut: true }, FIRST, at(30)), "", "the end of the command is not known");
  assert.equal(laterPass(failed, [{ ...FIRST[9], cut: true }], at(30)), "Not passed since.", "a longer command that starts in the same way");
  assert.deepEqual(factsOf(failed, mapped(), at(30)), ["10:05, main session, 30 s.", "Exit code 1.", "Passed at 10:08."]);
});

test("a file that a shell command changed names the command, and Activity needs no checkout", () => {
  const map = mapped();
  assert.equal(wordsOf(map.places.get("gen").item, map).side, "May have changed a file");
  assert.equal(map.summary, "1 prompt, 1 agent, 23 min");
  const bare = mapped(work("s"), null);
  assert.deepEqual([bare.turns[0].count, wordsOf(bare.places.get("gen").item, bare).side], [10, ""]);
});

test("the model of an agent is on the row of its start, and all of its name in the facts", () => {
  const twice = (id) => ({ runs: [{ id: `${id}1`, start: at(1), end: at(2), state: "done" }, { id: `${id}2`, start: at(3), end: at(4), state: "done" }] });
  const map = mapped(work("s", { agents: [agent("a", 1, "worker", { model: "claude-haiku-4-5-20251001", ...twice("a") }), agent("b", 1, "reviewer", { model: "", ...twice("b") })] }));
  const side = (id) => wordsOf(map.places.get(`run/${id}`).item, map).side;
  assert.deepEqual(["a1", "a2", "b1"].map(side), ["haiku-4-5 · 1 min", "1 min", "1 min"]);
  assert.ok(factsOf(map.places.get("run/a1").item, map, at(30)).includes("Model claude-haiku-4-5-20251001."));
});

test("a save of a skill has a name, and is in no group", () => {
  const save = (id, n, text, more) => command(id, n, text, more);
  const steps = [prompt("p", 0), readFile("r", 1), save("c", 2, "python3 -I '/x y/ship-check/scripts/claims.py' save /tmp/a.json"), save("a", 3, "cd /repo && python3 -I ~/s/artifact.py save a.html"), save("v", 4, "python3 -I visuals.py save < doc.json"), save("l", 5, "python3 -I claims.py list"), save("m", 6, "vim my-claims.pyc save"), save("t", 7, "npm test claims.py save", { test: true })];
  const map = mapped(work("s", { steps, agents: [] }), null), say = (id) => wordsOf(map.places.get(id).item, map).text;
  assert.deepEqual(["c", "a", "v", "t"].map(say), ["Save claims", "Save an artifact", "Save visuals", "npm test claims.py save"]);
  assert.deepEqual(map.turns[0].items.map(({ id }) => id), ["r", "c", "a", "v", "group/l", "t"]);
});

test("text of the session cannot change the screen", () => {
  assert.equal(visible("a\x1b[31mred\x1b[0m\x07 \u202Egnp\x9b"), "ared␇ �gnp�");
  assert.equal(nameOf("/repo/a\nb\u2028c.js"), "a b c.js");
  assert.deepEqual(linesOf("one\r\n\ttwo\r50%\r100%\nthree\n\n", 9, false), { hidden: 0, lines: ["one", "100%", "three"] });
  assert.deepEqual(linesOf("1\n2\n3", 2, true), { hidden: 1, lines: ["2", "3"] });
  assert.equal(linesOf("x".repeat(9000), 1, false).lines[0].length, 400);
  const map = mapped(), long = wordsOf(command("x", 1, `a\nb ${"y".repeat(9000)}`), map).text;
  assert.ok(!long.includes("\n") && long.length < 200, String(long.length));
  assert.deepEqual(inputOf(command("x", 1, "a\nb\nc"), 2), ["$ a", "b", "…"]);
});

test("how long", () => assert.deepEqual([400, 59_000, 23 * 60_000, 125 * 60_000, 72 * 3_600_000].map(lasted), ["1 s", "59 s", "23 min", "2 h 5 min", "3 days"]));

test("work that is too long for a frame goes on in the next ones, and its last result stays", (t) => {
  const frames = new Frames(), sliced = new Sliced(), root = () => all(frames.finish(div()));
  let time = 0, drawn = 0, late;
  t.mock.method(Date, "now", () => time += 6); // each look at the clock is 6 ms later
  sliced.value = "old";
  function* work() { for (let i = 0; i < 9; i++) yield; return "new"; }
  do {
    frames.start();
    const value = sliced.run(["a"], work, frames.time), before = late?.$id;
    late = root().find(({ $id }) => /^checks-late-/.test($id));
    assert.equal(value, late ? "old" : "new");
    if (late) assert.notEqual(late.$id, before, "a new element, which reports its size again");
    drawn++;
  } while (late && drawn < 20);
  assert.ok(drawn > 2 && drawn < 9, `${drawn} frames`);
});

test("a newer reply keeps the older steps", () => {
  const w = work("s"), old = merge(null, { ...w, steps: FIRST.slice(0, 6), cut: { ...w.cut, steps: 4 } }), more = prepend(old, { ...w, steps: [readFile("z", -1)], agents: [agent("gone", -2)], cut: { steps: 3 } });
  assert.deepEqual([more.steps.length, more.older, more.agents.map(({ id }) => id)], [7, 3, ["gone", "browser"]]);
  const next = merge(more, { ...w, steps: FIRST.slice(4), cut: { ...w.cut, steps: 8 } });
  assert.deepEqual([next.steps.map(({ id }) => id), next.older], [["z", ...FIRST.map(({ id }) => id)], 3]);
  // With a gap between them, the order would be wrong.
  assert.deepEqual([merge(more, { ...w, steps: [edit("far", 50)], cut: { ...w.cut, steps: 90 } })].map(({ steps, older }) => [steps.length, older]), [[1, 90]]);
  assert.equal(merge(more, work("other")).steps.length, FIRST.length);
});

// ---- The panel, with a session that was read and a reader for the rest -----

Date.now = () => at(59); // so that no layout is late
const cx = {
  notify() {}, stop_propagation() { app.stopped++; }, sleep: (ms) => ms < 100 ? new Promise(setImmediate) : new Promise(() => {}), timer: { every() {}, after: (_ms, fn) => { app.timers.push(fn); return { cancel() {} }; } },
  focus_handle: () => focusHandle(app),
  spawn(fn) { let done = false; void Promise.resolve(fn(cx)).then(() => { done = true; }); return { is_done: () => done, cancel() {} }; },
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const draw = (view) => all(view.render(cx));
const find = (view, id) => draw(view).find((node) => node.$id === id);
const says = (view, id = "checks-list") => text(find(view, id));
/** The second frame has the output that the first one asked for. */
const click = async (view, id) => { const node = find(view, id); assert.ok(node?.$on_click, id); node.$on_click({}, cx); view.render(cx); await settle(); };
const press = async (view, ...keys) => { for (const key of keys) { view.render(cx).$on_key_down({ key }, cx); view.render(cx); } await settle(); };
const ids = (view, start) => draw(view).filter((node) => String(node.$id).startsWith(start)).map((node) => node.$id.slice(start.length));
const asked = () => app.requests.filter(([cmd]) => cmd !== "sh").map(([, [json]]) => JSON.parse(json));
/** Let the list see where it is scrolled to. */
const timers = () => { while (app.timers.length) app.timers.shift()(cx); };

function show(w, tree = TREE, terminal = "t1") {
  app.terminal = terminal;
  Object.assign(store, { key: JSON.stringify([terminal, TARGET.live]), work: w, tree: tree && { nested: [], ...tree }, task: null, nextAt: Infinity });
  store.version++;
}
async function open(w, { props = null, tree = TREE } = {}) {
  show(w, tree);
  app.props = props;
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await settle();
  view.render(cx);
  await settle();
  return view;
}
/** The dialog with the output of a step. */
const large = (w, at) => { show(w); return open(w, { props: { show: "output", at, of: shared(w, "").key, overlay: "o" } }); };

describe("the panel", () => {
  beforeEach(() => {
    Object.assign(app, { home: join(temp, "home"), view: { width: 380, height: 9000 }, overlays: [], tabs: [], requests: [], ran: [], timers: [], stopped: 0, scrolled: 0, keyboard: null, closed: [], props: null });
    app.reader = ({ output }) => ({ status: "ok", session: store.work.session, step: output, output: { text: `1 failed\nline of ${output}\n` } });
    mkdirSync(app.home, { recursive: true });
  });

  test("the newest prompt is open, and the steps fold under each one, with only the reader asked", async () => {
    const view = await open(work("c49d", { steps: [...FIRST, prompt("p2", 12, "Now the footer"), edit("e3", 13)] }));
    assert.deepEqual([ids(view, "turn-"), ids(view, "step-")], [["p2", "p1"], ["e3"]]);
    assert.equal(says(view, "activity"), "Activity 2 prompts, 1 agent, 23 min");
    assert.match(find(view, "turn-p1").$accessibility_label, /^10:00\. You: Fix the table\. 10 steps, closed$/);
    await click(view, "turn-p1");
    assert.deepEqual(ids(view, "step-"), ["e3", "group/r1", "run/run-browser", "i1", "e1", "t1", "e2", "gen", "t2", "i2"]);
    assert.match(says(view), /Read 2 files, ran 1 command/);
    assert.match(says(view, "step-run/run-browser"), /Started: Task of browser opus · 2 min$/);
    await click(view, "step-group/r1");
    assert.deepEqual(ids(view, "step-").slice(1, 5), ["group/r1", "r1", "r2", "c1"]);
    await click(view, "step-t1");
    await click(view, "turn-p1");
    assert.deepEqual(ids(view, "step-"), ["e3"]);
    assert.deepEqual(asked().map(({ op, output }) => [op, output]), [["work", "t1"]]);
  });

  test("Activity shows also when Git cannot be read, with the files that the session edited", async () => {
    const view = await open(work("bare"), { tree: null });
    assert.match(says(view, "check-review"), /Checks needs a Git checkout/);
    assert.ok(find(view, "step-t1") && find(view, "activity"));
    assert.equal(says(view, "files-elsewhere"), "By this session 2 · Hide");
    assert.deepEqual(ids(view, "file-"), ["/repo/a.js", "/repo/b.js"]);
    assert.equal(find(view, "check-recipe"), undefined);
  });

  test("files that the session edited in other folders have their own group, and a click opens each", async () => {
    const other = [["/two/src/x.js", "/two"], ["/home/me/plans/p.md", null], ["/etc/odd\u202Ename", null]].map(([path, checkout]) => ({ path, checkout, added: 3, removed: 1, edits: 1, last: at(6) }));
    const view = await open(work("c49e", { files: [...EDITED, ...other] }));
    assert.equal(says(view, "files-elsewhere"), "In other folders, not part of the results 3 · Hide");
    assert.deepEqual(ids(view, "file-"), ["a.js", "b.js", "gen.json", "/two/src/x.js", "/home/me/plans/p.md", "/etc/odd\u202Ename"]);
    assert.deepEqual(ids(view, "file-").slice(3).map((id) => says(view, `file-${id}`).replaceAll(" ", "")), ["two/src/x.js+3−1", "~/plans/p.md+3−1", "/etc/odd\uFFFDname+3−1"]);
    assert.match(says(view, "checks-about"), /^2 files/, "the results count only the checkout");
    await click(view, "file-/two/src/x.js");
    assert.deepEqual(app.requests.map(([cmd, args, options]) => [cmd, args.at(-1), options]), [["sh", "/two/src/x.js", { on: null }]]);
    assert.deepEqual(app.tabs.map(({ space, props }) => [space, props]), [["s", { path: "/two/src/x.js" }]]);
  });

  test("the search finds steps in closed prompts and groups, and files, and says what it leaves out", async () => {
    const steps = [...FIRST, prompt("p2", 12, "Now the footer"), edit("e3", 13)], view = await open(work("c49f", { steps }));
    app.keyboard = view.handle;
    view.render(cx).$on_key_down({ key: "g", key_char: "g" }, cx);
    const { filter } = view, words = async (value) => { filter.input.type(value, cx); view.render(cx); await settle(); };
    assert.ok(find(view, "filter") && filter.typing && filter.query() === "g");
    await words("js generate");
    assert.deepEqual([ids(view, "turn-"), ids(view, "step-"), ids(view, "file-")], [["p1"], ["gen"], []]);
    await words("r2.js");
    assert.deepEqual(ids(view, "step-"), ["r2"], "a quiet step shows without its group");
    await words("opus");
    assert.deepEqual(ids(view, "step-"), ["run/run-browser"]);
    await words("footer");
    assert.deepEqual([ids(view, "turn-"), ids(view, "step-")], [["p2"], []]);
    await words("gen.json");
    assert.deepEqual([ids(view, "turn-"), ids(view, "file-"), ids(view, "check-")], [[], ["gen.json"], []]);
    await words("r2.js");
    filter.input.emit("submit", cx);
    assert.ok(find(view, "step-r2").$selected, "Enter in the field presses the first thing found");
    assert.doesNotMatch(says(view), /not searched/);
    await words("nowhere");
    assert.equal(says(view), "Nothing here has “nowhere”.");
    show(work("c49f", { steps, cut: { steps: 7, files: 0, agents: 0 } }));
    assert.equal(says(view), "Nothing here has “nowhere”. Older steps are not searched before you show them. Show older steps (7)");
    await press(view, "escape");
    assert.ok(!find(view, "filter") && filter.query() === "" && app.keyboard === view.handle);
    assert.deepEqual(ids(view, "turn-"), ["p2", "p1"]);
    assert.doesNotMatch(says(view), /not searched/);
  });

  test("the output is read only for the step that is selected", async () => {
    const view = await open(work("c50"));
    assert.deepEqual(app.requests, []);
    await click(view, "step-t1");
    assert.deepEqual(asked(), [{ op: "work", live: TARGET.live, output: "t1" }]);
    assert.match(says(view, "activity-step"), /\$ npm test 1 failed line of t1 .*Exit code 1\. Passed at 10:08\./);
    show(work("c50")); // a newer reply with the same step
    draw(view);
    await settle();
    assert.equal(app.requests.length, 1, "not read again");
    await click(view, "step-t1");
    assert.equal(find(view, "activity-step"), undefined);
    app.reader = () => ({ status: "unknown", reason: "x" });
    await click(view, "step-t2");
    assert.match(says(view, "activity-note"), /cannot read the output/);
  });

  test("an output of another session is not shown", async () => {
    const view = await open(work("c50f"));
    app.reader = ({ output }) => ({ status: "ok", session: { ...work("other").session }, step: output, output: { text: "of the other one" } });
    await click(view, "step-t1");
    assert.doesNotMatch(says(view), /of the other one/);
    assert.match(says(view), /cannot read the output/);
  });

  test("a copy on another machine never inherits steps or pending output", async () => {
    const older = Promise.withResolvers(), output = Promise.withResolvers();
    const local = work("copied", { steps: [prompt("private", -1), ...FIRST], cut: { steps: 3, files: 0, agents: 0 } });
    const view = await open(local), steps = () => { draw(view); return view.activity.steps.value.record.steps; };
    app.reader = ({ before }) => before ? older.promise : output.promise;
    await click(view, "step-t1");
    await click(view, "activity-older");
    assert.deepEqual(asked().map((r) => r.before ?? r.output), ["t1", "private"]);

    const remote = work("copied");
    show(remote, TREE, "box/t1");
    assert.deepEqual(steps(), remote.steps);
    assert.equal(find(view, "activity-step"), undefined);
    app.reader = () => ({ status: "ok", session: remote.session, step: "t1", output: { text: "on the box" } });
    await click(view, "step-t1");
    assert.equal(app.requests.at(-1)[2].on, "box");
    older.resolve(work("copied", { steps: [prompt("late", -2)] }));
    output.resolve({ status: "ok", session: local.session, step: "t1", output: { text: "on this computer" } });
    await settle();
    assert.deepEqual(steps(), remote.steps);
    assert.match(says(view, "activity-step"), /on the box/);
    assert.doesNotMatch(says(view), /on this computer/);
  });

  test("a step in an older page is read, page after page", async () => {
    const steps = [prompt("p0", 0), ...Array.from({ length: 30 }, (_, i) => tested(`o${i}`, 1 + i / 10, 0)), prompt("p9", 5), tested("new", 6, 0)];
    const page = (end) => ({ steps: steps.slice(Math.max(0, end - 10), end), cut: Math.max(0, end - 10) }), last = page(33);
    app.reader = ({ before, output }) => {
      if (output) return { status: "ok", session: work("c50d").session, step: output, output: null };
      const { steps: part, cut } = page(steps.findIndex(({ id }) => id === before));
      return { status: "ok", session: work("c50d").session, steps: part, agents: [], cut: { steps: cut, agents: 0 } };
    };
    const view = await open(work("c50d", { steps: last.steps, agents: [], files: [], checkouts: [], cut: { steps: last.cut, files: 0, agents: 0 } }));
    assert.deepEqual(app.requests, [], "older steps wait for the user");
    assert.match(says(view), /Activity 1\+ prompts, .*Steps of an earlier prompt/);
    await click(view, "activity-older");
    assert.deepEqual(asked().map(({ before }) => before), [last.steps[0].id]);
    view.activity.show("o1", cx);
    draw(view);
    await settle();
    draw(view);
    await settle();
    assert.deepEqual([find(view, "step-o1").$selected, find(view, "activity-older"), asked().filter(({ before }) => before).length], [true, undefined, 3]);
    view.activity.show("gone", cx);
    assert.match(says(view), /no longer has that step/);
  });

  test("older steps that cannot be read say so, and a click tries again", async () => {
    app.reader = () => ({ status: "unknown", reason: "x" });
    const view = await open(work("fail", { cut: { steps: 7, files: 0, agents: 0 } }));
    await click(view, "activity-older");
    assert.equal(says(view, "activity-older"), "The panel could not read them. Show older steps (7)");
    await click(view, "activity-older");
    assert.equal(app.requests.length, 2);
  });

  test("a long output opens in the dialog, which scrolls with the keys", async () => {
    const w = work("c51"), lines = Array.from({ length: 2100 }, (_, i) => `line ${i}`).join("\n");
    app.reader = ({ output }) => ({ status: "ok", session: w.session, step: output, output: { text: lines } });
    const view = await open(w);
    await click(view, "step-t1");
    assert.match(says(view, "activity-step"), /line 2088 .*line 2099 2,088 lines before these are not shown\./);
    await click(view, "large-t1");
    const [{ mod, kind, props }] = app.overlays;
    assert.deepEqual([mod, kind, props.show, props.at], ["workbench-checks", "dialog", "output", "t1"]);

    app.view = { width: 900, height: 400 };
    const dialog = await open(w, { props: { ...props, overlay: "o" } }), shown = () => texts(dialog).length;
    const texts = (one) => { timers(); return text(find(one, "viewer-output")).match(/line \d+/g) ?? []; };
    assert.deepEqual([says(dialog, "viewer-title"), says(dialog, "viewer-note")], ["npm test", "100 lines before these are not shown."]);
    assert.match(says(dialog, "viewer-about"), /Exit code 1\. Passed at 10:08\./);
    app.scrolled = 100;
    assert.ok(shown() > 10 && shown() < 60, `${shown()} of 2000 lines are drawn`);
    const { lines: list } = dialog.viewer, to = (key) => { dialog.render(cx).$on_key_down({ key }, cx); const { target } = list; draw(dialog); return target; };
    assert.deepEqual(["up", "down", "home", "end"].map(to), [4, 25, 0, 2000]);
    await press(dialog, "x");
    await press(dialog, "escape");
    dialog.close();
    assert.deepEqual([app.closed, app.ran], [["o"], ["workbench-checks.back"]]);
  });

  test("the dialog never shows the output of a session that took the terminal", async () => {
    const dialog = await large(work("c52"), "t1");
    assert.match(says(dialog, "viewer-output"), /line of t1/);
    show(work("other"));
    assert.equal(says(dialog, "viewer-note"), "The terminal has another session now.");
    assert.equal(says(await large(work("c52"), "gone"), "viewer-note"), "The record of this session no longer has that step.");
  });

  test("of 327 items only the ones on screen are drawn", async () => {
    app.view = { width: 380, height: 900 };
    const view = await open(work("c53", { steps: LONG, agents: Array.from({ length: 12 }, (_, i) => agent(`a${i}`, i)) })), rows = () => ids(view, "turn-").length + ids(view, "step-").length;
    assert.ok(rows() > 5 && rows() < 40, String(rows()));
    assert.equal(ids(view, "turn-")[0], "p108");
    app.scrolled = 2400;
    find(view, "checks-list").$on_scroll_wheel({}, cx);
    timers();
    assert.ok(!ids(view, "turn-").includes("p108") && ids(view, "turn-").includes("p60") && rows() < 40, String(ids(view, "turn-")));
    assert.ok(find(view, "check-review") && find(view, "check-recipe"), "a row with no known height is always drawn, or nothing could measure it");
  });

  test("a selected step that ends reads its output again, and the list stays where the user is", async () => {
    const running = command("long", 12, "cd /repo && make", { state: "running", end: null, exit: null }), view = await open(work("c55", { steps: [...FIRST, running] }));
    assert.match(says(view, "step-long"), /Main make/, "the row leaves out the folder");
    await click(view, "step-long");
    view.lines.target = null;
    show(work("c55", { steps: [...FIRST, { ...running, state: "done", end: at(14), exit: 0 }] }));
    draw(view);
    await settle();
    assert.equal(view.lines.target, null);
    assert.match(says(view), /line of long/);
  });

  test("a row that got its height moves what is below it", async () => {
    const view = await open(work("c54")), at = (id) => { draw(view); return view.lines.tops[view.lines.stops.find((stop) => stop.id === id).line]; };
    const before = at("turn/p1");
    find(view, "line-0").$on_size_change({ width: 380, height: 140 }, cx);
    assert.equal(at("turn/p1"), before + 100, "the guess is 40 px");
    app.zoom = 2; // a size is in px of the window, and a place in px of the script
    find(view, "line-0").$on_size_change({ width: 380, height: 140 }, cx);
    app.zoom = 1;
    assert.equal(at("turn/p1"), before + 30);
    // The target stays on screen until the rows before it have their heights.
    view.lines.choose("turn/p1");
    find(view, "line-0").$on_size_change({ width: 380, height: 90 }, cx);
    assert.equal(view.lines.target, "turn/p1");
    draw(view);
    find(view, "line-0").$on_size_change({ width: 380, height: 91 }, cx);
    assert.equal(view.lines.target, null, "but a later change does not take the list from the user");
  });

  test("a selected step shows with its output, and one with more than a screen shows its start", async () => {
    app.view = { width: 380, height: 200 };
    const view = await open(work("c55")), { lines } = view;
    app.scrolled = 0;
    await click(view, "turn-p1"); // closed
    view.activity.show("t1", cx);
    draw(view);
    await settle();
    lines.target = "output/t1";
    const marker = draw(view).find(({ $id }) => /^shown-/.test($id)), top = lines.tops[lines.stops.find(({ id }) => id === "t1").line];
    assert.equal(marker.$top, top, "from the row of the step");
    assert.ok(marker.$h <= 200 && marker.$h > 32, String(marker.$h));
    assert.ok(find(view, "step-t1") && find(view, "activity-step"), "the frame that scrolls has them already");
  });

  test("the keyboard goes through the steps", async () => {
    const view = await open(work("keys")), chosen = () => { draw(view); return view.lines.chosen; };
    app.keyboard = view.handle;
    view.lines.choose("turn/p1");
    await press(view, "down");
    assert.equal(chosen(), "group/r1");
    await press(view, "enter", "down");
    assert.equal(chosen(), "r1");
    view.lines.choose("i2");
    await press(view, "enter", "down", "enter");
    assert.deepEqual([chosen(), app.overlays], ["output/i2", []], "an image has nothing to open large");
    view.lines.choose("t1");
    await press(view, "enter", "down", "enter");
    assert.deepEqual([chosen(), app.overlays.map(({ props }) => props.at)], ["output/t1", ["t1"]]);
    app.keyboard = null; // a button has it, and presses itself
    const { stopped } = app;
    await press(view, "enter", "x");
    assert.equal(app.stopped, stopped);
    app.send("back");
    await settle();
    assert.equal(app.keyboard, view.handle, "the dialog gives the keyboard back");
  });

  test("each control has a name, and control characters of a session are signs", async () => {
    const w = work("odd", { steps: [prompt("p", 1, "a\x1b[31m\u202Eb\nc"), command("c", 2, "printf '\x07'", { exit: 1 })], agents: [agent("z", 1.5, "x\x07y")] });
    app.reader = ({ output }) => ({ status: "ok", session: w.session, step: output, output: { text: "\x1b]0;title\x07x\u202Ey\n" } });
    const panel = await open(w);
    await click(panel, "step-c");
    for (const view of [panel, await large(w, "c")]) {
      const nodes = draw(view), words = [text(view.render(cx)), ...nodes.flatMap(({ $tooltip, $accessibility_label }) => [$tooltip, $accessibility_label])].filter(Boolean).join(" ").replaceAll("\n", " ");
      assert.doesNotMatch(words, /[\p{Cc}\u202E]/u);
      assert.match(words, /printf '␇'/);
      assert.match(words, /x\uFFFDy/);
      for (const node of nodes.filter((node) => node.$on_click)) assert.ok(node.$accessibility_label, node.$id);
    }
  });

  test("a session with no steps, and none at all", async () => {
    const view = await open(work("none", { steps: [], agents: [], files: [], checkouts: [] }));
    assert.match(says(view), /Activity 0 prompts, 23 min This session has no steps yet\./);
    show(null);
    assert.match(says(view), /Reading the session/);
    show({ status: "unknown", reason: "no-session" });
    assert.ok(says(view) && !find(view, "activity"));
  });
});
