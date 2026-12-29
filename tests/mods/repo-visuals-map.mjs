#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { lanesOf } from "../../herdr-app/mods/repo-visuals/lanes.js";
import { factsOf, inputOf, laterPass, lasted, linesOf, mapOf, nameOf, turnsOf, visible, wordsOf } from "../../herdr-app/mods/repo-visuals/steps.js";
import { drawsAsHerdr, takeKeyboard } from "./support/fake-keyboard.mjs";
import { scratch as temp } from "./support/scratch.mjs";
import { FAKE_INPUT } from "./support/fake-input.mjs";

const repo = new URL("../../", import.meta.url), mods = new URL("herdr-app/mods/", repo);
const T = new Date(2026, 0, 2, 10, 0).getTime();
/** The time `n` minutes after 10:00. */
const at = (n) => T + n * 60_000;
let cases = 0;

// ---- A session -------------------------------------------------------------

const TARGET = { name: "Invoices", title: "", terminal: "t1", machine: "", status: "idle", live: { tool: "claude", pid: 72, cwd: "/repo" } };
const step = (id, n, kind, more = {}) => ({ id, agent: "", kind, at: at(n), end: at(n + 0.5), state: "done", ...more });
const prompt = (id, n, text = `Prompt ${id}`) => step(id, n, "prompt", { text, images: 0 });
const command = (id, n, text = "ls", more = {}) => step(id, n, "command", { text, cwd: "/repo", exit: 0, test: false, masked: false, ...more });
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
  status: "ok", session: { id, tool: "claude", profile: "claude", start: at(0), end: at(23) }, steps: FIRST, agents: [agent("browser", 2.5)], tests: [], cut: { steps: 0, files: 0, agents: 0 },
  files: EDITED, checkouts: [{ path: "/repo", files: 2, added: 6, removed: 2, last: at(6.5) }], ...more,
});
const changed = (path, n) => ({ path, added: 1, removed: 0, changed: at(n) });
/** A command that ran at 10:07 wrote gen.json. */
const TREE = { root: "/repo", repo: "/repo/.git", head: "a".repeat(40), ref: "refs/heads/feat/x", files: [changed("a.js", 6), changed("b.js", 6), changed("gen.json", 7.2)] };
/** 327 items: each prompt has two tests, so that no item is quiet. */
const LONG = Array.from({ length: 109 }, (_, i) => [prompt(`p${i}`, i / 2), tested(`x${i}`, i / 2 + 0.1, 0), tested(`y${i}`, i / 2 + 0.2, 1)]).flat();

const finish = (job) => { for (;;) { const { done, value } = job.next(); if (done) return value; } };
const recordOf = ({ steps, agents, cut }) => ({ key: "k", steps, older: cut.steps, agents, views: new Map(steps.flatMap((s) => s.kind === "image" ? [[s.path, s.id]] : [])) });
const mapped = (w = work("s"), tree = TREE, visuals = []) => finish(mapOf({ shown: { work: w, tree, target: TARGET }, look: { visuals }, record: recordOf(w) }));
/** The IDs of the items of each turn, with the steps of a group in a list. */
const items = (steps, more = {}, loud = []) => finish(turnsOf({ steps, agents: [], older: 0, ...more }, new Set(loud))).turns.map(({ items }) => items.map((item) => item.kind === "group" ? item.steps.map(({ id }) => id) : item.id));

// ---- The rules -------------------------------------------------------------

const RULES = {
  "a prompt starts a turn, and quiet steps of one agent are one line": () => {
    assert.deepEqual(items([readFile("early", 0), prompt("p", 1), readFile("a", 2), command("b", 3), edit("e", 4), readFile("c", 5), prompt("q", 6), readFile("d", 7), readFile("f", 8)]), [["early"], [["a", "b"], "e", "c"], [["d", "f"]]]);
    // Of another agent, only a change ends the group: pictures from before and after it stay apart.
    const between = (one) => items([readFile("a", 1), one, readFile("z1", 3, undefined, { agent: "z" }), readFile("b", 4)]);
    assert.deepEqual(between(tested("x", 2, 1, { agent: "z" })), [[["a", "b"], "x", "z1"]]);
    assert.deepEqual(between(edit("x", 2, undefined, { agent: "z" })), [["a", "x", "z1", "b"]]);
  },
  "only a step with no failure and no known change is quiet": () => {
    const loud = [tested("pass", 1, 0), command("fail", 2, "x", { exit: 2 }), command("unknown", 3, "x", { exit: null }), readFile("runs", 4, undefined, { state: "running" }), readFile("stopped", 5, undefined, { state: "stopped" }), edit("edit", 6)];
    for (const one of loud) assert.deepEqual(items([readFile("a", 0), one, readFile("b", 9)]), [["a", one.id, "b"]], one.id);
    assert.deepEqual(items([command("a", 1), command("wrote", 2), command("b", 3)], {}, ["wrote"]), [["a", "wrote", "b"]]);
  },
  "agents start in the order of time, and not before the steps that are here": () => {
    const agents = [agent("late", 3), agent("old", 1, "x", { runs: [{ id: "o1", start: at(1), end: at(2), state: "done" }, { id: "o2", start: at(5), end: null, state: "running" }] })];
    assert.deepEqual(items([prompt("p", 2), edit("e", 4)], { agents }), [["run/o1"], ["run/run-late", "e", "run/o2"]]);
    assert.deepEqual(items([prompt("p", 2), edit("e", 4)], { agents, older: 9 }), [["run/run-late", "e", "run/o2"]]);
  },
  "the words of each state": () => {
    const agents = [agent("runs", 1, "a", { runs: [{ id: "1", start: at(1), end: null, state: "running" }] }), agent("stopped", 1, "b", { runs: [{ id: "2", start: at(1), end: at(2), state: "stopped" }] }), agent("blank", 1, "c", { recorded: false }), agent("both", 1, "a", { recorded: false, runs: [{ id: "3", start: at(1), end: null, state: "running" }] })];
    const map = mapped(work("s", { agents })), { who, turns, places } = map;
    assert.deepEqual([...who.values()].map(({ name, states }) => [name, ...states]), [["Main"], ["a", "Not finished"], ["b", "Stopped or failed"], ["c", "Steps not recorded"], ["a 2", "Not finished", "Steps not recorded"]]);
    assert.deepEqual(turns[0].items.filter(({ kind }) => kind === "run").map((item) => wordsOf(item, map).side), ["Not finished", "Stopped or failed", "Steps not recorded", "Not finished"]);
    assert.match(factsOf(places.get("run/3").item, map, at(30)).join(" "), /Not finished\. The record has no steps of this agent\./);
    const say = (one) => { const { side, alarm } = wordsOf(one, map); return [side, alarm]; };
    assert.deepEqual([tested("x", 1, 0), tested("x", 1, 1), tested("x", 1, null), tested("x", 1, null, { masked: true }), command("x", 1, "x", { exit: 3 }), command("x", 1, "x", { state: "running", exit: null }), command("x", 1, "x", { state: "stopped", exit: null })].map(say),
      [["Passed", false], ["Test failed", true], ["No exit code", false], ["Result hidden", false], ["Exit code 3", false], ["Not finished", false], ["Stopped or failed", true]]);
  },
  "each kind of command can hide its result": () => {
    const facts = (one) => factsOf(one, mapped(), at(30)).slice(1);
    for (const one of [tested("x", 1, 0, { masked: true }), command("x", 1, "ls | head", { masked: true })]) assert.deepEqual(facts(one), ["The command can hide a failure."]);
  },
  "a later pass is Passed at, and never Fixed at": () => {
    const { places } = mapped(), failed = places.get("t1").item;
    assert.equal(laterPass(failed, FIRST.slice(0, 8), at(30)), "Not passed since.");
    for (const more of [{ cwd: "/two" }, { text: "npm test a" }, { masked: true }, { at: at(1) }]) assert.equal(laterPass(failed, [{ ...FIRST[9], ...more }], at(30)), "Not passed since.", JSON.stringify(more));
    assert.equal(laterPass({ ...failed, cut: true }, FIRST, at(30)), "", "the end of the command is not known");
    assert.equal(laterPass(failed, [{ ...FIRST[9], cut: true }], at(30)), "Not passed since.", "a longer command that starts in the same way");
    assert.deepEqual(factsOf(failed, mapped(), at(30)), ["10:05, main session, 30 s.", "Exit code 1.", "Passed at 10:08."]);
  },
  "a file that a shell command changed has an unknown source": () => {
    const map = mapped();
    assert.deepEqual(map.files.map(({ name, text }) => [name, text]), [["a.js", "Edited twice"], ["b.js", "Edited once"], ["gen.json", "Source unknown"]]);
    assert.equal(wordsOf(map.places.get("gen").item, map).side, "May have changed a file");
    const { lanes, boxes } = finish(lanesOf(map, () => false, at(30))), box = boxes.find(({ lane }) => lane.name === "gen.json");
    assert.deepEqual([lanes.find(({ name }) => name === "gen.json").sub, box.file, box.item], [["Source unknown"], "Source unknown", null]);
    assert.equal(map.summary, "1 prompt, 1 agent, 3 files, 23 min");
    assert.deepEqual(mapped(work("s"), null).files.map(({ name }) => name), ["/repo/a.js", "/repo/b.js"]);
  },
  "a lane for you, the main session, each agent and each file": () => {
    const map = mapped(), { lanes, boxes, width, height } = finish(lanesOf(map, () => false, at(30)));
    assert.deepEqual(lanes.map(({ name }) => name), ["You", "Main session", "browser", "a.js", "b.js", "gen.json"]);
    assert.deepEqual([lanes[0].sub, lanes[2].sub], [["1 prompt"], ["opus"]]);
    // An edit is in the lane of its agent, and in that of each file.
    assert.deepEqual(boxes.filter(({ item }) => item?.id === "e2").map(({ lane, file }) => [lane.name, file]), [["Main session", ""], ["a.js", "+3 −1"], ["b.js", "+3 −1"]]);
    let last = 0, bottom = 0;
    const ends = new Map();
    for (const { lane, x, width } of boxes) {
      assert.ok(x >= last, "no box starts before one of an earlier step");
      assert.ok(x >= (ends.get(lane) ?? 0), "no box is on another one");
      last = x;
      ends.set(lane, x + width);
    }
    for (const lane of lanes) { assert.equal(lane.top, bottom); bottom += lane.height; }
    assert.deepEqual([Math.max(...ends.values()), bottom], [width, height]);
  },
  "text of the session cannot change the screen": () => {
    assert.equal(visible("a\x1b[31mred\x1b[0m\x07 \u202Egnp\x9b"), "ared␇ �gnp�");
    assert.equal(nameOf("/repo/a\nb\u2028c.js"), "a b c.js");
    assert.deepEqual(linesOf("one\r\n\ttwo\r50%\r100%\nthree\n\n", 9, false), { hidden: 0, lines: ["one", "100%", "three"] });
    assert.deepEqual(linesOf("1\n2\n3", 2, true), { hidden: 1, lines: ["2", "3"] });
    assert.equal(linesOf("x".repeat(9000), 1, false).lines[0].length, 400);
    const map = mapped(), long = wordsOf(command("x", 1, `a\nb ${"y".repeat(9000)}`), map).text;
    assert.ok(!long.includes("\n") && long.length < 200, String(long.length));
    assert.deepEqual(inputOf(command("x", 1, "a\nb\nc"), 2), ["$ a", "b", "…"]);
  },
  "how long": () => assert.deepEqual([400, 59_000, 23 * 60_000, 125 * 60_000, 72 * 3_600_000].map(lasted), ["1 s", "59 s", "23 min", "2 h 5 min", "3 days"]),
};
for (const [name, fn] of Object.entries(RULES)) {
  try { fn(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  cases++;
}

// ---- The panel, with a session that was read and a reader for the rest -----

const app = globalThis.mapApp = {};
const host = `
  const app = globalThis.mapApp;
  import { existsSync, readFileSync, readdirSync } from "node:fs";
  // Read synchronously so a slow disk cannot outlast the timer in settle().
  export const readdir = async (path, options) => readdirSync(path, options);
  export const exists = async (path) => existsSync(path);
  export class View {}
  const element = (id) => {
    const node = { $id: id, kids: [] };
    const self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else if (key === "map") return arg(self);
        else if (key !== "hover" && key !== "focus") node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element(), h_flex = div, v_flex = div, Button = { new: (id) => element(id) }, svg = (path) => element(path), image = (path) => element().image(path), PathBuilder = {};
  ${FAKE_INPUT}
  export const ScrollHandle = { new: () => ({ scroll_to_item: (at) => { app.scrolled = at; }, viewport_size: () => ({ width: 380, height: 900 }), offset: () => ({ x: 0, y: app.y }), release() {} }) };
  export const theme = () => ({ foreground: "ink", muted: "muted", selected: "selected", accent: "accent", border: "border" }), checking = () => false, settings = () => ({ zoom: 1, dark: true }), home = () => "/home/me", appHome = () => app.home;
  export const shared = () => null, setShared = () => {}, notify = () => {}, layout = () => ({ id: "visuals" }), nextCommand = () => new Promise((resolve) => { app.send = resolve; }), props = () => app.props, run = (name, args) => { app.ran.push(name); if (name === "tab.new") app.tabs.push(args); };
  export const openOverlay = ({ props }) => { app.overlays.push(props); }, closeOverlay = () => { app.closed = true; };
  export const readTextFile = async (path) => readFileSync(path, "utf8"), watchFolder = () => Object.assign(Promise.resolve(), { cancel() {} });
  export const spaces = () => [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }];
  export const panes = () => [...app.tabs.map(({ props: { path } }, i) => ({ pane: "e" + i, tab: "e", mod: "workbench-editor", name: path.split("/").pop() + " · " + path })), { pane: "p", terminal: app.terminal, tab: "t", focused: true, cwd: "/repo", title: "Invoices", name: null, status: "idle", program: { key: "claude", name: "Claude Code", shell: false } }];
  export const terminals = () => [{ address: app.terminal, foreground: { pid: 72 } }], agents = () => [{ address: app.terminal, since: 1, status: "idle" }], machines = () => [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
  export const hc = async () => { throw Error("nothing talks to a session"); }, focused = () => null, window = () => ({ visible: true });
  export const exec = async (cmd, args, options) => { app.requests.push([cmd, args, options]); if (cmd === "sh") return { code: 0, stdout: args[3] + "\\n" }; return { code: 0, stdout: JSON.stringify(await app.reader(JSON.parse(args[0]))) }; };
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name) || name === "fs/promises" && ctx.parentURL?.startsWith(mods.href)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
globalThis.window = { viewport_size: () => ({ width: 1440, height: 900 }) };
const { default: Panel } = await import(new URL("repo-visuals/main.js", mods));
drawsAsHerdr(Panel);
const { merge, prepend } = await import(new URL("repo-visuals/record.js", mods));
const store = globalThis[Symbol.for("workbench-checks.session.v1")];

Date.now = () => at(59); // so that no layout is late
const cx = {
  notify() {}, stop_propagation() { app.stopped++; }, sleep: () => new Promise(() => {}), timer: { every() {}, after: (_ms, fn) => { app.timers.push(fn); return { cancel() {} }; } },
  focus_handle: () => ({ focus() { takeKeyboard(); app.keyboard = this; }, is_focused() { return app.keyboard === this; }, release() {} }),
  spawn(fn) { let done = false; void Promise.resolve(fn(cx)).then(() => { done = true; }); return { is_done: () => done, cancel() {} }; },
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" ");
/** The second frame has the output that the first one asked for. */
const draw = (view) => all(view.render(cx));
const find = (view, id) => draw(view).find((node) => node.$id === id);
const says = (view, id = "visuals-map") => text(find(view, id));
const click = async (view, id) => { const node = find(view, id); assert.ok(node?.$on_click, id); node.$on_click({}, cx); view.render(cx); await settle(); };
const press = async (view, ...keys) => { for (const key of keys) { view.render(cx).$on_key_down({ key }, cx); view.render(cx); } await settle(); };
const ids = (view, start) => draw(view).filter((node) => String(node.$id).startsWith(start)).map((node) => node.$id.slice(start.length));
const onTab = (view) => ["pictures", "map", "proof"].find((tab) => find(view, `visuals-tab-${tab}`).$selected);
const asked = () => app.requests.map(([, [json]]) => JSON.parse(json));

let series = 0;
/** A set as visuals.py saves it, with the picture `/tmp/after.png` and a claim about it and about the failed test. */
function save(session, more = {}) {
  const id = `${at(9.2) + ++series}-${"ab".repeat(8)}`, folder = join(app.home, "data/session-visuals", id);
  const picture = (n, source) => ({ kind: "picture", when: "after", label: `${n}`, caption: `Caption ${n}`, at: at(9), files: [], source, image: `${n}.png`, thumb: `${n}-thumb.png`, width: 1024, height: 640 });
  mkdirSync(folder, { recursive: true });
  for (const name of ["1.png", "1-thumb.png", "2.png", "2-thumb.png"]) writeFileSync(join(folder, name), "");
  writeFileSync(join(folder, "set.json"), JSON.stringify({
    schema: 1, at: at(9.2), session: { tool: "claude", profile: "claude", id: session }, repo: "/repo/.git", checkout: "/repo", branch: "feat/x", commit: "a".repeat(40),
    visuals: [picture(1, "/tmp/after.png"), picture(2, "/tmp/nobody-looked.png")],
    claims: [{ text: "It fits", visual: 1, command: null, run: null }, { text: "Tests pass", visual: null, command: "npm test", run: { step: "t1", agent: "", folder: "/repo", here: true, at: at(5), end: at(5.5), exit: 1, masked: false } }], ...more,
  }));
  return id;
}
function show(w, tree = TREE, terminal = "t1") {
  app.terminal = terminal;
  Object.assign(store, { key: JSON.stringify([terminal, TARGET.live]), work: w, tree, task: null, nextAt: Infinity });
  store.version++;
}
async function open(w, props = null) {
  show(w);
  app.props = props;
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await settle();
  view.render(cx);
  await settle();
  return view;
}
async function large(w, at = "") {
  const view = await open(w, { tab: "map", scope: "session", at, overlay: "o" });
  find(view, "map-boxes")?.$on_size_change({ width: 900, height: 400 }, cx);
  return view;
}
const map = async (w) => { const view = await open(w); await click(view, "visuals-tab-map"); return view; };

const PANEL = {
  "Visuals opens on Pictures if there are any, else on Map": async () => {
    const view = await open(work("c49"));
    assert.equal(onTab(view), "map");
    save("c49b"); // while no panel shows, so the next one must look again before it decides
    assert.equal(onTab(await open(work("c49b"))), "pictures");
    // Another session gets its own choice, until the user makes one.
    show(work("c49"));
    assert.equal(onTab(view), "map");
    await click(view, "visuals-tab-proof");
    for (const id of ["c49b", "c49"]) {
      show(work(id));
      assert.equal(onTab(view), "proof", "never against the user");
    }
  },
  "pictures that come later do not move the user": async () => {
    const view = await open(work("c49c"));
    const id = save("c49c");
    await open(work("c49c")); // the other panel reads the new set for both
    assert.equal(onTab(view), "map");
    await click(view, "visuals-tab-pictures");
    assert.ok(draw(view).some(({ $image }) => $image === `data/session-visuals/${id}/1-thumb.png`));
  },
  "Map folds the steps under each prompt, and asks only the reader": async () => {
    const view = await map(work("c49d", { steps: [...FIRST, prompt("p2", 12, "Now the footer"), edit("e3", 13)] }));
    assert.deepEqual([ids(view, "turn-"), ids(view, "step-")], [["p2", "p1"], ["e3"]]);
    assert.match(find(view, "turn-p1").$accessibility_label, /^10:00\. You: Fix the table\. 10 steps, closed$/);
    await click(view, "turn-p1");
    assert.deepEqual(ids(view, "step-"), ["e3", "group/r1", "run/run-browser", "i1", "e1", "t1", "e2", "gen", "t2", "i2"]);
    assert.match(says(view), /Read 2 files, ran 1 command/);
    await click(view, "step-group/r1");
    assert.deepEqual(ids(view, "step-").slice(1, 5), ["group/r1", "r1", "r2", "c1"]);
    await click(view, "step-t1");
    await click(view, "turn-p1");
    assert.deepEqual(ids(view, "step-"), ["e3"]);
    assert.equal(app.requests.length, 1);
    for (const [cmd, args] of app.requests) assert.ok(cmd.endsWith("/workbench-search") && JSON.parse(args[0]).op === "work", cmd);
  },
  "a click on a changed file opens it": async () => {
    const view = await map(work("c49e"));
    await click(view, "map-file-b.js");
    assert.deepEqual(app.requests.map(([cmd, args, options]) => [cmd, args.at(-1), options]), [["sh", "/repo/b.js", { on: null }]]);
    assert.deepEqual(app.tabs.map(({ space, props }) => [space, props]), [["s", { path: "/repo/b.js" }]]);
    view.tabs.map.lines.choose("map-file-gen.json");
    await press(view, "enter");
    assert.equal(app.tabs[1].props.path, "/repo/gen.json");
  },
  "the filter finds steps in closed prompts and groups, and files": async () => {
    const view = await map(work("c49f", { steps: [...FIRST, prompt("p2", 12, "Now the footer"), edit("e3", 13)] }));
    view.render(cx).$on_key_down({ key: "g", key_char: "g" }, cx);
    const { filter } = view.tabs.map, words = async (value) => { filter.input.type(value, cx); view.render(cx); await settle(); };
    assert.ok(find(view, "filter") && filter.typing && filter.query() === "g");
    await words("js generate");
    assert.deepEqual([ids(view, "turn-"), ids(view, "step-"), ids(view, "map-file-")], [["p1"], ["gen"], []]);
    await words("r2.js");
    assert.deepEqual(ids(view, "step-"), ["r2"], "a quiet step shows without its group");
    await words("footer");
    assert.deepEqual([ids(view, "turn-"), ids(view, "step-")], [["p2"], []]);
    await words("gen.json");
    assert.deepEqual([ids(view, "turn-"), ids(view, "map-file-")], [[], ["gen.json"]]);
    await words("r2.js");
    filter.input.emit("submit", cx);
    assert.ok(find(view, "step-r2").$selected, "Enter in the field presses the first thing found");
    await press(view, "escape");
    assert.ok(!find(view, "filter") && filter.query() === "" && app.keyboard === view.handle);
    assert.deepEqual(ids(view, "turn-"), ["p2", "p1"]);
    await words("");
    await click(view, "filter-open");
    await words("nowhere");
    view.tabs.map.show("t1", cx);
    assert.ok(!filter.open && find(view, "step-t1").$selected, "Show step ends the filter, which could hide the step");
  },
  "the output is read only for the step that is selected": async () => {
    const view = await map(work("c50"));
    assert.deepEqual(app.requests, []);
    await click(view, "step-t1");
    assert.deepEqual(asked(), [{ op: "work", live: TARGET.live, output: "t1" }]);
    assert.match(says(view, "map-step"), /\$ npm test 1 failed line of t1 .*Exit code 1\. Passed at 10:08\./);
    show(work("c50")); // a newer reply with the same step
    draw(view);
    await settle();
    assert.equal(app.requests.length, 1, "not read again");
    await click(view, "step-t1");
    assert.equal(find(view, "map-step"), undefined);
    app.reader = () => ({ status: "unknown", reason: "x" });
    await click(view, "step-t2");
    assert.match(says(view, "map-output-note"), /cannot read the output/);
  },
  "an output of another session is not shown": async () => {
    const view = await map(work("c50f"));
    app.reader = ({ output }) => ({ status: "ok", session: { ...work("other").session }, step: output, output: { text: "of the other one" } });
    await click(view, "step-t1");
    assert.doesNotMatch(says(view), /of the other one/);
    assert.match(says(view), /cannot read the output/);
  },
  "a copy on another machine never inherits steps or pending output": async () => {
    const older = Promise.withResolvers(), output = Promise.withResolvers();
    const local = work("copied", { steps: [prompt("private", -1), ...FIRST], cut: { steps: 3, files: 0, agents: 0 } });
    const view = await map(local);
    app.reader = ({ before }) => before ? older.promise : output.promise;
    await click(view, "step-t1");
    await click(view, "map-older");
    assert.deepEqual(asked().map(r => r.before ?? r.output), ["t1", "private"]);

    const remote = work("copied");
    show(remote, TREE, "box/t1");
    draw(view);
    assert.deepEqual(view.model(cx).record.steps, remote.steps);
    assert.equal(find(view, "map-step"), undefined);
    app.reader = () => ({ status: "ok", session: remote.session, step: "t1", output: { text: "on the box" } });
    await click(view, "step-t1");
    assert.equal(app.requests.at(-1)[2].on, "box");
    older.resolve(work("copied", { steps: [prompt("late", -2)] }));
    output.resolve({ status: "ok", session: local.session, step: "t1", output: { text: "on this computer" } });
    await settle();
    assert.deepEqual(view.model(cx).record.steps, remote.steps);
    assert.match(says(view, "map-step"), /on the box/);
    assert.doesNotMatch(says(view), /on this computer/);
  },
  "the images of a step open in Pictures": async () => {
    const id = save("c50b"), view = await map(work("c50b"));
    assert.equal(text(find(view, "pictures-i2")), "1 image");
    assert.equal(find(view, "pictures-i1"), undefined, "nobody saved that picture");
    await click(view, "pictures-i2");
    assert.equal(onTab(view), "pictures");
    assert.ok(draw(view).some(({ $image }) => $image === `data/session-visuals/${id}/1-thumb.png`));
  },
  "Show step in Pictures and Proof opens that step in Map": async () => {
    const id = save("c50c"), view = await open(work("c50c"));
    await click(view, "visuals-step");
    assert.equal(onTab(view), "map");
    assert.ok(find(view, "step-i2").$selected && find(view, "map-step"));
    view.tabs.map.show("r2", cx);
    assert.ok(find(view, "step-group/r1").$selected && find(view, "step-r2").$selected, "it opens the group of the step");
    await click(view, "visuals-tab-pictures");
    await press(view, "right");
    assert.equal(find(view, "visuals-step"), undefined, "no step has the file of the second picture");
    await click(view, "visuals-tab-proof");
    await click(view, `claim-step-${id}/2`);
    assert.deepEqual([onTab(view), find(view, "step-t1").$selected], ["map", true]);
  },
  "a step in an older page is read, page after page": async () => {
    const steps = [prompt("p0", 0), ...Array.from({ length: 30 }, (_, i) => tested(`o${i}`, 1 + i / 10, 0)), prompt("p9", 5), tested("new", 6, 0)];
    const page = (end) => ({ steps: steps.slice(Math.max(0, end - 10), end), cut: Math.max(0, end - 10) }), last = page(33);
    app.reader = ({ before, output }) => {
      if (output) return { status: "ok", session: work("c50d").session, step: output, output: null };
      const { steps: part, cut } = page(steps.findIndex(({ id }) => id === before));
      return { status: "ok", session: work("c50d").session, steps: part, agents: [], cut: { steps: cut, agents: 0 } };
    };
    const view = await map(work("c50d", { steps: last.steps, agents: [], files: [], checkouts: [], cut: { steps: last.cut, files: 0, agents: 0 } }));
    assert.deepEqual(app.requests, [], "older steps wait for the user");
    assert.match(says(view), /^1\+ prompts, .*Steps of an earlier prompt/);
    await click(view, "map-older");
    assert.deepEqual(asked().map(({ before }) => before), [last.steps[0].id]);
    view.tabs.map.show("o1", cx);
    draw(view);
    await settle();
    draw(view);
    await settle();
    assert.deepEqual([find(view, "step-o1").$selected, find(view, "map-older"), asked().filter(({ before }) => before).length], [true, undefined, 3]);
    view.tabs.map.show("gone", cx);
    assert.match(says(view), /no longer has that step/);
  },
  "older steps that cannot be read say so, and a click tries again": async () => {
    app.reader = () => ({ status: "unknown", reason: "x" });
    const view = await map(work("fail", { cut: { steps: 7, files: 0, agents: 0 } }));
    await click(view, "map-older");
    assert.equal(says(view, "map-older"), "The panel could not read them. Show older steps (7)");
    await click(view, "map-older");
    assert.equal(app.requests.length, 2);
  },
  "a newer reply keeps the older steps": () => {
    const w = work("s"), old = merge(null, { ...w, steps: FIRST.slice(0, 6), cut: { ...w.cut, steps: 4 } }), more = prepend(old, { ...w, steps: [readFile("z", -1)], agents: [agent("gone", -2)], cut: { steps: 3 } });
    assert.deepEqual([more.steps.length, more.older, more.agents.map(({ id }) => id)], [7, 3, ["gone", "browser"]]);
    const next = merge(more, { ...w, steps: FIRST.slice(4), cut: { ...w.cut, steps: 8 } });
    assert.deepEqual([next.steps.map(({ id }) => id), next.older], [["z", ...FIRST.map(({ id }) => id)], 3]);
    // With a gap between them, the order would be wrong.
    assert.deepEqual([merge(more, { ...w, steps: [edit("far", 50)], cut: { ...w.cut, steps: 90 } })].map(({ steps, older }) => [steps.length, older]), [[1, 90]]);
    assert.equal(merge(more, work("other")).steps.length, FIRST.length);
  },
  "the large view has the lanes, and groups quiet steps until Show all": async () => {
    const view = await large(work("c51"));
    assert.deepEqual(draw(view).filter(({ $id }) => /^lane-/.test($id)).map((node) => text(node)), ["You 1 prompt", "Main session", "browser opus", "a.js", "b.js", "gen.json Source unknown"]);
    const boxes = () => { view.tabs.map.x = 0; return ids(view, "box-"); };
    assert.ok(boxes().includes("group/r1") && !boxes().includes("r1"));
    assert.match(text(view.render(cx)), /Quiet steps are grouped Show all/);
    await click(view, "map-all");
    assert.ok(!boxes().includes("group/r1") && ["r1", "r2", "c1"].every((id) => boxes().includes(id)));
    await click(view, "map-all");
    assert.ok(boxes().includes("group/r1"));
    await click(view, "box-group/r1"); // one group alone
    assert.ok(!boxes().includes("group/r1") && boxes().includes("r1"));
  },
  "the keys go through the boxes and open one": async () => {
    const view = await large(work("c51b"), "t1"), chosen = () => draw(view).filter((node) => /^box-/.test(node.$id) && node.$border === 2).map((node) => node.$id.slice(4));
    assert.deepEqual([chosen(), find(view, "box-t1").$selected], [["t1"], true]);
    assert.match(says(view, "map-step"), /Passed at 10:08.*1 failed line of t1/);
    await press(view, "right");
    assert.deepEqual(chosen(), ["e2"]);
    await press(view, "right");
    assert.notDeepEqual(chosen(), ["e2//repo/a.js"], "the same step again");
    await press(view, "left", "down");
    assert.equal(view.tabs.map.lanes.value.boxes.find(({ key }) => key === chosen()[0]).lane.name, "browser");
    await press(view, "home", "enter");
    assert.deepEqual([chosen(), find(view, "box-p1").$selected], [["p1"], true]);
    await press(view, "escape");
    view.close();
    assert.deepEqual([app.closed, app.ran], [true, ["workbench-visuals.back"]]);
    const panel = await open(work("c51b"));
    panel.tabs.map.back(cx);
    await click(panel, "visuals-tab-map");
    assert.ok(find(panel, "turn-p1"), "the panel goes on from there");
  },
  "a wheel to the side moves the lanes, and not down": async () => {
    const view = await large(work("c52b", { steps: LONG })), wheel = (delta) => { const { stopped } = app; draw(view).find((node) => node.$on_scroll_wheel && node.$h).$on_scroll_wheel({ delta }, cx); return app.stopped - stopped; };
    draw(view);
    const { x } = view.tabs.map;
    assert.ok(x > 0);
    assert.deepEqual([wheel({ x: 50, y: 0 }), view.tabs.map.x], [1, x - 50]);
    assert.deepEqual([wheel({ x: 0, y: 50 }), view.tabs.map.x], [0, x - 50]);
    await click(view, "map-later");
    assert.equal(view.tabs.map.x, x);
    assert.ok(find(view, "map-later").$disabled);
  },
  "of 327 items only the ones on screen are drawn": async () => {
    const w = work("c52", { steps: LONG, agents: Array.from({ length: 12 }, (_, i) => agent(`a${i}`, i)) }), view = await map(w), rows = () => ids(view, "turn-").length + ids(view, "step-").length;
    // The list has 109 prompts of 40 px, and the window 900 px.
    assert.ok(rows() > 15 && rows() < 30, String(rows()));
    assert.equal(ids(view, "turn-")[0], "p108");
    app.y = 2000;
    while (app.timers.length) app.timers.shift()(cx);
    assert.ok(!ids(view, "turn-").includes("p108") && ids(view, "turn-").includes("p60") && rows() < 40, String(ids(view, "turn-")));
    app.y = 0;
    const lanes = await large({ ...w }), boxes = ids(lanes, "box-");
    assert.ok(boxes.length > 3 && boxes.length < 20, String(boxes.length));
    assert.ok(boxes.includes("y108"), "it starts at the newest step");
    await press(lanes, "home");
    assert.ok(ids(lanes, "box-").includes("p0") && !ids(lanes, "box-").includes("y108"));
  },
  "the keyboard works as in the other tabs": async () => {
    const view = await map(work("keys")), chosen = () => view.tabs.map.lines.chosen;
    assert.equal(app.keyboard, view.handle);
    assert.equal(chosen(), "open");
    await press(view, "down", "down");
    assert.equal(chosen(), "group/r1");
    await press(view, "enter", "down");
    assert.equal(chosen(), "r1");
    await press(view, "end");
    assert.equal(chosen(), "map-file-gen.json", "the files come last, and Enter opens one");
    await press(view, ...ids(view, "map-file-").map(() => "up"), "enter", "down", "enter");
    assert.deepEqual([chosen(), app.overlays], ["large/i2", [{ tab: "map", scope: "session", at: "i2" }]]);
    app.keyboard = null; // a button has it, and presses itself
    const { stopped } = app;
    await press(view, "enter", "x");
    assert.equal(app.stopped, stopped);
  },
  "PR says that Map has only this session": async () => {
    const view = await map(work("pr"));
    assert.doesNotMatch(says(view), /whole PR/);
    await click(view, "visuals-scope-pr");
    assert.match(says(view), /Only the steps of this session, not of the whole PR\./);
  },
  "each control has a name, and control characters of a session are signs": async () => {
    const steps = [prompt("p", 1, "a\x1b[31m\u202Eb\nc"), command("c", 2, "printf '\x07'", { exit: 1 })], agents = [agent("z", 1.5, "x\x07y")];
    app.reader = ({ output }) => ({ status: "ok", session: work("odd").session, step: output, output: { text: "\x1b]0;title\x07x\u202Ey\n" } });
    for (const view of [await map(work("odd", { steps, agents })), await large(work("odd", { steps, agents }), "c")]) {
      if (!view.large) await click(view, "step-c");
      await settle();
      const nodes = draw(view), words = [text(view.render(cx)), ...nodes.flatMap(({ $tooltip, $accessibility_label }) => [$tooltip, $accessibility_label])].filter(Boolean).join(" ").replaceAll("\n", " ");
      assert.doesNotMatch(words, /[\p{Cc}\u202E]/u);
      assert.match(words, /printf '␇'/);
      assert.match(words, /x�y/);
      for (const node of nodes.filter((node) => node.$on_click)) assert.ok(node.$accessibility_label, node.$id);
    }
  },
  "a session with no steps, and none at all": async () => {
    const w = work("none", { steps: [], agents: [], files: [], checkouts: [] });
    assert.match(says(await map(w)), /0 prompts.*This session has no steps yet\./);
    assert.match(text((await large(w)).render(cx)), /This session has no steps yet\./);
    const view = await map(null);
    assert.match(says(view), /Reading the session/);
    show({ status: "unknown", reason: "no-session" });
    assert.ok(says(view));
  },
};
for (const [name, fn] of Object.entries(PANEL)) {
  app.home = join(temp, `${cases}`);
  Object.assign(app, { overlays: [], tabs: [], requests: [], ran: [], timers: [], stopped: 0, y: 0, scrolled: null, keyboard: null, closed: false, props: null });
  app.reader = ({ output }) => ({ status: "ok", session: store.work.session, step: output, output: { text: `1 failed\nline of ${output}\n` } });
  mkdirSync(join(app.home, "data/session-visuals"), { recursive: true });
  try { await fn(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  cases++;
}
console.log(`herdr-app Map: ${cases} cases passed`);
process.exit(0);
