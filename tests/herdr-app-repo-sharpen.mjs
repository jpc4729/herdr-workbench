#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEnter, choices, choose, label, otherChoice, pickerRows, preview, when, withChoice } from "../herdr-app/mods/repo-sharpen/model.js";

// Drive the panel through its composer, its buttons and a fake helper.
const app = globalThis.sharpenApp = {};
globalThis.window = { viewport_size: () => ({ width: 1440, height: 900 }) };
const host = `
  const app = globalThis.sharpenApp;
  export class View {}
  const element = (id) => {
    const node = { $id: id, kids: [] };
    const self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child" || key === "content") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else if (key !== "hover" && key !== "focus") node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element(), h_flex = div, v_flex = div, svg = (path) => element(path), Button = { new: (id) => element(id) };
  export const Popup = { new: (id, trigger) => element(id).child(trigger) };
  export const Input = { new: (state) => element().state(state) }, Textarea = Input;
  const native = (value) => { if (app.rendering) throw Error("Cannot create native state during render"); return value; };
  export const ScrollHandle = { new: () => native({ scroll_to_item: (at) => { app.scrolled = at; }, release() {} }) };
  export const InputState = { new: () => {
    let value = "", cursor = 0;
    const on = {};
    return native({
      on(event, fn) { on[event] = fn; }, emit(event, e = {}) { on[event]?.(e, app.cx); }, value: () => value, selected_range: () => ({ start: cursor, end: cursor }),
      set_value(text) { value = text; cursor = text.length; }, set_auto_grow() {}, release() { this.released = true; },
      type(text, at = text.length) { value = text; cursor = at; this.emit("change"); },
      focus() { app.focus = this; this.emit("focus"); }, blur() { app.focus = null; this.emit("blur"); },
    });
  } };
  export const TextareaState = InputState;
  export const theme = () => ({ accent: "accent", blocked: "blocked" }), settings = () => ({ font_family: "Mono" }), layout = () => app.layout, checking = () => app.checking, home = () => "/home/me", appHome = () => "/private root/herdr-app";
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
  export const run = (...args) => { app.commands.push(args); if (args[0] === "pane.focus" && !app.stuck) app.focused = app.panes.find((p) => p.pane === args[1].pane); };
  export const notify = (note) => app.notices.push(note), nextCommand = () => new Promise((resolve) => { app.send = resolve; });
  export const spaces = () => app.spaces, panes = () => app.panes, focused = () => app.focused;
  export const exec = (...args) => app.exec(...args), writeTextFile = (...args) => app.write(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const mod = "../herdr-app/mods/repo-sharpen";
const { default: Sharpen } = await import(`${mod}/main.js`);
const { openPanel } = await import("../herdr-app/mods/repo-spaces/panels.js");

const OPUS = { tool: "claude", model: "opus", name: "Opus 5.6", effort: "low" };
const GROUPS = [
  { tool: "claude", name: "Claude Code", models: [{ id: "opus", name: "Opus 5.6", efforts: ["low", "medium", "high"] }, { id: "haiku", name: "Haiku 5.5", efforts: ["low", "high"] }] },
  { tool: "codex", name: "Codex", models: [{ id: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["low", "high"] }] },
  { tool: "agy", name: "Antigravity", models: [{ id: "neon-low", name: "Neon (Low)", efforts: [] }] },
];
const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const find = (tree, id) => all(tree).find((node) => node.$id === id);
const starting = (tree, start) => all(tree).filter((node) => String(node.$id).startsWith(start));
const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" ");
const until = async (check, what) => {
  for (let i = 0; i < 400; i++) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 1)); }
  assert.fail(`timed out: ${what}`);
};

const cx = {
  notify() { app.redraws++; }, stop_propagation() { app.stopped = true; }, focus_handle: () => ({}),
  sleep(ms) { app.sleeps.push(ms); return new Promise((resolve) => setTimeout(resolve, 1)); },
  timer: { after(_ms, fn) { setImmediate(() => fn(cx)); } },
  write_to_clipboard(value) { app.clipboard = value; },
  spawn(fn) { const { tasks } = app; tasks.add(fn); Promise.resolve(fn(cx)).finally(() => tasks.delete(fn)); },
};
app.cx = cx;

/** The panel, with the history and the runs of a fake helper. */
async function panel(entries = [], more = {}) {
  Object.assign(app, {
    checking: false, shared: {}, commands: [], notices: [], calls: [], files: {}, sleeps: [], redraws: 0, tasks: new Set(), clipboard: null, focus: null, stuck: false,
    entries, layout: { id: "panel", hidden: true, children: [{ id: "panel-body", active: "files", children: [{ id: "files" }, { id: "sharpen" }] }] }, groups: GROUPS, broken: null, focused: null, stopped: false,
    spaces: [{ id: "s", active: true, tabs: [{ id: "t", active: true, name: "Sidebar speed", named: true }] }],
    panes: [{ pane: "p", terminal: "x", tab: "t", cwd: "/repo", focused: true, title: "claude", name: null }],
    exec: async (command, args, options) => {
      app.calls.push([command, ...args, options]);
      const [action, id] = args.slice(2);
      if (app.broken === action) return { code: 1, stdout: "", stderr: "Trace\nIt broke" };
      const folder = "/private root/state/workbench/sharpen";
      if (action === "run") app.entries.push({ ...JSON.parse(app.files[`${folder}/${id}.json`]), id, at: Number(id.split("-")[0]), state: "running" });
      if (action === "clear") app.entries = app.entries.filter((e) => e.state === "running" || !args.slice(3).includes(e.id));
      const reply = { list: { folder, entries: app.entries }, models: { groups: app.groups } }[action];
      return { code: 0, stdout: reply ? JSON.stringify(reply) : "", stderr: "" };
    },
    write: async (path, value, expected) => {
      assert.equal(expected, null, "the request file is created, never replaced");
      app.files[path] = value;
    },
    ...more,
  });
  const view = new Sharpen();
  view.init({}, cx);
  await idle();
  const draw = view.render.bind(view);
  view.render = () => {
    app.rendering = true;
    try { return draw(cx); } finally { app.rendering = false; }
  };
  return view;
}
/** Only the wait for a command can still run. */
const idle = () => until(() => app.tasks.size <= 1, "the panel is idle");
const actions = () => app.calls.map((call) => call[3]);
const click = (view, id) => {
  const node = find(view.render(), id);
  assert(node?.$on_click, `${id} is a button`);
  node.$on_click({}, cx);
};
const entry = (n, more = {}) => ({ id: `${1_700_000_000_000 + n}-0000000a`, at: 1_700_000_000_000 + n, state: "done", prompt: `rough ${n}`, result: `Sharp ${n}.\n`, note: "", ...OPUS, ...more });
const tests = {
  "Enter sharpens and Shift Enter adds a line": async () => {
    const view = await panel();
    view.input.type("line one\n");
    view.input.emit("submit", { shift: true });
    assert.deepEqual([actions().includes("run"), view.input.value()], [false, "line one\n"]);
    view.input.type("line one\n\nline twoSECRET");
    // The native text area can put a line break at the cursor before it reports Enter.
    view.input.type("line one\n\nline\n twoSECRET", 15);
    view.input.emit("submit", { shift: false });
    assert.equal(view.input.value(), "");
    await until(() => actions().includes("run"), "the run starts");
    const [[path, request]] = Object.entries(app.files);
    const id = path.match(/^\/private root\/state\/workbench\/sharpen\/(\d{13}-[0-9a-f]{8})\.json$/)[1];
    assert.deepEqual(JSON.parse(request), { state: "queued", prompt: "line one\n\nline twoSECRET", tool: "claude", model: "opus", name: "Opus 5.6", effort: "low" });
    // C11: the command gets the ID, not the prompt.
    const call = app.calls.find((c) => c[3] === "run");
    assert.deepEqual(call.slice(0, 5), ["python3", "-I", "/private root/bin/workbench-sharpen.py", "run", id]);
    assert(!JSON.stringify(app.calls).includes("SECRET"));
    view.close();
  },
  "an empty prompt does nothing, and one that is too long stays in the composer": async () => {
    const view = await panel();
    view.input.type(" \n");
    view.input.emit("submit", {});
    view.input.type("x".repeat(50_001));
    view.input.emit("submit", {});
    assert.deepEqual([app.files, view.input.value().length], [{}, 50_001]);
    assert.match(text(view.render()), /Shorten the prompt to 50,000 characters/);
  },
  "the panel polls only during a run and then shows the result": async () => {
    const view = await panel();
    assert.deepEqual(app.sleeps, [], "no run, no poll");
    view.input.type("fix it");
    view.input.emit("submit", {});
    let tree = view.render();
    assert.match(text(tree), /Opus 5\.6 is sharpening….*Stop.*Wait for your prompt to save/);
    await until(() => app.sleeps.length > 2, "the panel polls");
    assert(app.sleeps.every((ms) => ms === 1000));
    const redraws = app.redraws;
    await until(() => app.sleeps.length > 6, "more polls");
    assert.equal(app.redraws, redraws, "a poll with no news does not redraw");
    Object.assign(app.entries[0], { state: "done", result: "Find the cause.\n\n", note: "Assumed: this repo." });
    await idle();
    const polls = app.sleeps.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(app.sleeps.length, polls, "the poll ends with the run");
    tree = view.render();
    assert.match(text(tree), /Now Opus 5\.6 · low fix it Find the cause\.\s+Assumed: this repo\. Paste into Sidebar speed Copy Run again/);
  },
  "a new panel finds the run that a closed one started": async () => {
    const first = await panel();
    first.input.type("long run");
    first.input.emit("submit", {});
    await until(() => app.entries.length, "the run starts");
    first.close();
    await idle();
    assert(!actions().includes("stop"), "a closed panel does not stop the run");
    const { entries } = app;
    Object.assign(entries[0], { state: "done", result: "Done well." });
    const second = await panel(entries);
    assert.match(text(second.render()), /long run Done well\./);
  },
  "Stop asks the helper once": async () => {
    const running = entry(1, { state: "queued" });
    const view = await panel();
    view.entries = [running];
    app.entries = [running];
    click(view, `sharpen-stop-${running.id}`);
    assert.match(text(find(view.render(), `sharpen-stop-${running.id}`)), /Stopping…/);
    click(view, `sharpen-stop-${running.id}`);
    await idle();
    assert.equal(actions().filter((a) => a === "stop").length, 1);
  },
  "Stop waits until the run has started": async () => {
    const wait = Promise.withResolvers();
    const view = await panel([], { write: async (path, value) => { await wait.promise; app.files[path] = value; } });
    view.input.type("fix it");
    view.input.emit("submit", {});
    const [button] = starting(view.render(), "sharpen-stop-");
    click(view, button.$id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert(!actions().includes("stop"));
    wait.resolve();
    await until(() => actions().includes("stop"), "the run stops");
    assert(actions().indexOf("run") < actions().indexOf("stop"));
    app.entries[0].state = "failed";
    await idle();
  },
  "a late older list does not hide a new run": async () => {
    const view = await panel(), { exec } = app, wait = Promise.withResolvers();
    let first = true;
    app.exec = async (...args) => {
      const reply = await exec(...args);
      if (args[1][2] === "list" && first) { first = false; await wait.promise; }
      return reply;
    };
    view.refresh(cx);
    view.input.type("fix it");
    view.input.emit("submit", {});
    await until(() => view.entries.length, "the new run shows");
    wait.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(starting(view.render(), "sharpen-stop-").length, 1);
    app.entries[0].state = "done";
    await idle();
  },
  "older entries are compact, newest at the bottom": async () => {
    const view = await panel([entry(1), entry(2, { result: "w ".repeat(200) }), entry(3, { note: "Assumed: x." })]);
    const tree = view.render(), rows = starting(tree, "sharpen-17");
    assert.deepEqual(rows.map((row) => row.$id), [1, 2, 3].map((n) => `sharpen-${entry(n).id}`));
    assert.equal(starting(tree, "sharpen-paste-").length, 1);
    assert.equal(starting(tree, "sharpen-copy-").length, 3);
    assert(text(rows[1]).includes("…") && text(rows[1]).length < 250);
    assert.equal(app.scrolled, 4, "the newest entry is in view");
    click(view, `sharpen-copy-${entry(1).id}`);
    assert.equal(app.clipboard, "Sharp 1.");
    // A long history draws a page at a time.
    app.entries = Array.from({ length: 200 }, (_, n) => entry(n));
    view.refresh(cx);
    await idle();
    assert.equal(starting(view.render(), "sharpen-17").length, 30);
    click(view, "sharpen-earlier");
    assert.equal(starting(view.render(), "sharpen-17").length, 60);
  },
  "Paste copies, focuses the terminal and pastes, with no Enter": async () => {
    const view = await panel([entry(1, { result: "One.\n\nTwo.\n\n" })]);
    const id = `sharpen-paste-${entry(1).id}`;
    click(view, id);
    await idle();
    assert.equal(app.clipboard, "One.\n\nTwo.");
    assert.deepEqual(app.commands, [["pane.focus", { pane: "p" }], ["terminal.paste"]]);
    // On a file's tab, it is the space's last terminal.
    app.commands = [];
    app.focused = null;
    app.spaces[0].tabs = [{ id: "t", name: "2", named: false }, { id: "f", active: true, name: "a.js", named: true }];
    app.panes.push({ pane: "e", mod: "workbench-editor", tab: "f", focused: true, name: "local/repo/a.js" });
    assert.match(text(view.render()), /Paste into claude/);
    click(view, id);
    await idle();
    assert.deepEqual(app.commands, [["pane.focus", { pane: "p" }], ["terminal.paste"]]);
    // The paste goes nowhere if the terminal does not get the keyboard.
    Object.assign(app, { commands: [], stuck: true, focused: null });
    click(view, id);
    await idle();
    assert.deepEqual([app.commands, app.notices.length], [[["pane.focus", { pane: "p" }]], 1]);
    assert(!JSON.stringify(app.notices).includes("One."));
    // With no terminal, only Copy works.
    app.panes = [];
    const tree = view.render();
    assert.deepEqual([find(tree, id), Boolean(find(tree, `sharpen-copy-${entry(1).id}`))], [undefined, true]);
  },
  "a failed run keeps its prompt": async () => {
    const failed = entry(1, { state: "failed", error: "This Claude account is at its limit.", result: undefined });
    const view = await panel([failed]);
    assert.match(text(view.render()), /rough 1 This Claude account is at its limit\. Your prompt is saved\. Use GPT-6\.2-Sol Try again/);
    click(view, `sharpen-other-${failed.id}`);
    await until(() => actions().includes("run"), "the run starts");
    const [request] = Object.values(app.files).map((file) => JSON.parse(file));
    assert.deepEqual([request.prompt, request.tool, request.model], ["rough 1", "codex", "gpt-6.2-sol"]);
    assert.equal(app.shared["workbench-sharpen.recent"][0].model, "gpt-6.2-sol", "the last choice stays");
    app.entries[1].state = "done";
    app.entries[1].result = "x";
    await idle();
    app.files = {};
    click(view, `sharpen-again-${failed.id}`);
    await until(() => Object.keys(app.files).length, "the request");
    assert.equal(JSON.parse(Object.values(app.files)[0]).model, "opus");
    view.close();
  },
  "a run that cannot start keeps its prompt too": async () => {
    const view = await panel([], { write: async () => { throw Error("disk full"); } });
    view.input.type("keep me");
    view.input.emit("submit", {});
    await idle();
    assert.match(text(view.render()), /keep me Sharpen could not start: disk full Prompt not saved\./);
    assert.equal(view.input.value(), "keep me");
    app.broken = "list";
    view.refresh(cx);
    await idle();
    assert.match(text(view.render()), /It broke Retry/);
  },
  "a failed save leaves newer input alone": async () => {
    const wait = Promise.withResolvers();
    const view = await panel([], { write: async () => wait.promise });
    view.input.type("first");
    view.input.emit("submit", {});
    view.input.type("second");
    wait.reject(Error("disk full"));
    await idle();
    assert.equal(view.input.value(), "second");
    assert.match(text(view.render()), /first Sharpen could not start: disk full Prompt not saved/);
  },
  "an invalid history folder cannot redirect a draft": async () => {
    const view = await panel([], { exec: async () => ({ code: 0, stdout: JSON.stringify({ folder: "/elsewhere", entries: [], groups: [] }) }) });
    view.input.type("stay here");
    view.input.emit("submit", {});
    await idle();
    assert.equal(view.input.value(), "stay here");
    assert.deepEqual(app.files, {});
  },
  "Clear history keeps results that arrived after confirmation opened": async () => {
    const view = await panel([entry(1), entry(2)]);
    click(view, "sharpen-clear");
    app.entries.push(entry(3));
    await view.load();
    assert.match(text(view.render()), /Delete these 2 prompts/);
    click(view, "sharpen-delete");
    await idle();
    assert.deepEqual(app.entries, [entry(3)]);
  },
  "Clear history asks once": async () => {
    const view = await panel([entry(1), entry(2)]);
    click(view, "sharpen-clear");
    assert.match(text(view.render()), /Delete these 2 prompts\? Cancel Delete/);
    click(view, "sharpen-keep");
    click(view, "sharpen-clear");
    view.render().$on_key_down({ key: "escape" }, cx);
    assert(!find(view.render(), "sharpen-delete") && !actions().includes("clear"));
    click(view, "sharpen-clear");
    click(view, "sharpen-delete");
    await idle();
    assert.equal(actions().filter((a) => a === "clear").length, 1);
    assert.deepEqual([starting(view.render(), "sharpen-17").length, find(view.render(), "sharpen-clear")], [0, undefined]);
  },
  "the first choice is Opus at low, and the last choice stays": async () => {
    const view = await panel();
    const button = () => text(find(view.render(), "sharpen-model"));
    assert.equal(button(), "Opus 5.6 · low");
    click(view, "sharpen-model");
    assert.equal(app.focus, view.picker.input);
    let menu = find(view.render(), "sharpen-menu");
    assert.match(text(menu), /Recent Opus 5\.6 Selected All models Claude Code 2 Codex 1 Antigravity 1 Effort Low Medium High/);
    // Down to Codex, Enter opens the group, down and Enter pick its model.
    for (const key of ["down", "down"]) menu.$on_key_down({ key }, cx);
    view.picker.input.emit("submit", {});
    menu = find(view.render(), "sharpen-menu");
    assert.match(text(menu), /Codex 1 GPT-6\.2-Sol Antigravity/);
    menu.$on_key_down({ key: "down" }, cx);
    view.picker.input.emit("submit", {});
    assert.equal(button(), "GPT-6.2-Sol · low");
    assert.equal(app.focus, view.input, "the composer has the keyboard again");
    // Search finds a model in a closed group. A model with no effort shows none.
    click(view, "sharpen-model");
    view.picker.input.type("anti neon");
    menu = find(view.render(), "sharpen-menu");
    assert.match(text(menu), /^Neon \(Low\) Antigravity Effort/);
    view.picker.input.emit("submit", {});
    assert.equal(button(), "Neon (Low)");
    click(view, "sharpen-model");
    assert(!text(find(view.render(), "sharpen-menu")).includes("Effort"));
    find(view.render(), "sharpen-menu").$on_key_down({ key: "escape" }, cx);
    assert.equal(find(view.render(), "sharpen-menu"), undefined);
    await idle();
    // Another panel, such as after a restart, has the same choice.
    const { shared } = app, again = await panel([], { shared });
    assert.equal(text(find(again.render(), "sharpen-model")), "Neon (Low)");
    click(again, "sharpen-model");
    click(again, "sharpen-row-1");
    click(again, "sharpen-model");
    click(again, "sharpen-effort-high");
    assert.equal(text(find(again.render(), "sharpen-model")), "GPT-6.2-Sol · high");
    await idle();
  },
  "the cursor goes to the composer only when the user opens the panel": async () => {
    const view = await panel([], { shared: { "workbench-sharpen.opened": Date.now() - 60_000 } });
    view.render();
    await idle();
    assert.equal(app.focus, null, "a restart leaves the keyboard in the terminal");
    openPanel("sharpen");
    assert.deepEqual(app.commands, [["layout.select", { stack: "panel-body", child: "sharpen" }], ["layout.show", { id: "panel" }]]);
    view.render();
    await until(() => app.focus === view.input, "the composer has the keyboard");
    app.focus = null;
    view.render();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(app.focus, null, "once for each opening");
    app.send("focus");
    await until(() => app.focus === view.input, "pane.go gives the keyboard");
    view.render().$on_key_down({ key: "escape" }, cx);
    assert.equal(app.focus, null, "Escape gives the keyboard back");
    await idle();
  },
  "each control has a name": async () => {
    const view = await panel([entry(1), entry(2, { state: "failed", error: "No." }), entry(3)]);
    click(view, "sharpen-model");
    const tree = view.render(), controls = all(tree).filter((node) => node.$on_click || node.$state);
    assert(controls.length > 12);
    for (const node of controls) assert(node.$accessibility_label, `${node.$id} has a label`);
    await idle();
  },
  "a check starts no process": async () => {
    const view = await panel([], { checking: true });
    view.render();
    assert.deepEqual([app.calls, app.tasks.size], [[], 0]);
  },
};
// The rules without the panel.
const now = new Date(2026, 11, 25, 12, 0).getTime(), minute = 60_000, day = 24 * 60 * minute;
assert.deepEqual([now - 5, now - 61 * minute, now - 13 * 60 * minute, now - 3 * day, now - 400 * day].map((at) => when(at, now)), ["Now", "10:59", "Yesterday", "22 Dec", "20 Nov 2025"]);
assert.deepEqual([preview("a\n\n b", 9), preview("abc def", 4)], ["a b", "abc…"]);
assert.deepEqual([beforeEnter("ab\ncd", 3, "abcd"), beforeEnter("ab\ncd", 3, "ab\ncd"), beforeEnter("a\nb", 3, "a\n")], ["abcd", "ab\ncd", "a\nb"]);
for (const bad of [undefined, null, "x", [], [{ tool: "claude" }], [null]]) assert.equal(label(choices(bad)[0], GROUPS), "Opus 5.6 · low");
assert.deepEqual(withChoice({ ...OPUS, effort: "high" }, [OPUS]).map((c) => c.effort), ["high"]);
assert.deepEqual([["xhigh"], ["medium", "low"], ["high"], []].map((efforts) => choose("codex", { id: "a", name: "A", efforts }, "high").effort), ["xhigh", "low", "high", ""]);
assert.equal(otherChoice(OPUS, [OPUS, { tool: "agy", model: "neon-low", name: "old", effort: "" }], GROUPS).name, "Neon (Low)", "a recent model of another tool comes first");
assert.equal(otherChoice(OPUS, [OPUS], []), undefined);
assert.deepEqual(pickerRows([], [OPUS], "", null), []);

for (const [name, test] of Object.entries(tests)) {
  try { await test(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
}
console.log(`ok: ${Object.keys(tests).length} Sharpen panel tests`);
process.exit(0);
