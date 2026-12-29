#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { choices, choose, label, otherChoice, pickerRows, preview, titleOf, when, withChoice } from "../../herdr-app/shared/sharpen-model.js";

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
        else if (key === "on_action") (node.actions ??= {})[arg] = fn;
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
      on(event, fn) { on[event] = fn; }, emit(event, e = {}) { on[event]?.(e, app.cx); }, value: () => value, selected_range: () => ({ start: cursor, end: cursor }), set_selected_range({ start }) { cursor = start; },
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
  export const terminals = () => app.terminals, agents = () => app.agents, machines = () => [{ name: null, layout: "ready" }];
  export const spaces = () => app.spaces, panes = () => app.panes, focused = () => app.focused;
  export const exec = (...args) => app.exec(...args), writeTextFile = (...args) => app.write(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const mod = "../../herdr-app/mods/repo-sharpen";
const { default: Sharpen } = await import(`${mod}/main.js`);
const { openPanel } = await import("../../herdr-app/shared/panels.js");
const { beforeEnter } = await import("../../herdr-app/shared/message.js");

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
  notify() { app.redraws++; }, bind_keys(keys) { app.keys = keys; }, propagate() { app.propagated++; }, stop_propagation() { app.stopped = true; }, focus_handle: () => ({}),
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
    terminals: [], agents: [], live: {}, unread: {}, looks: [], repos: {},
    exec: async (command, args, options) => {
      if (command === "/private root/bin/workbench-search") {
        const { op, live } = JSON.parse(args[0]);
        app.looks.push(op);
        return { code: 0, stdout: JSON.stringify({ live: live.map((l) => ({ ...l, profile: "", id: "", ...app.live[l.terminal] })) }), stderr: "" };
      }
      if (command === "git") {
        const [root, path] = app.repos[args[1]] ?? [];
        return root ? { code: 0, stdout: `${root}\n${path}\n`, stderr: "" } : { code: 128, stdout: "", stderr: "not a git repository" };
      }
      app.calls.push([command, ...args, options]);
      const [action, id] = args.slice(2);
      if (app.broken === action) return { code: 1, stdout: "", stderr: "Trace\nIt broke" };
      const folder = "/private root/state/workbench/sharpen";
      if (action === "run") app.entries.push({ ...JSON.parse(app.files[`${folder}/${id}.json`]), id, at: Number(id.split("-")[0]), state: "running" });
      if (action === "clear") app.entries = app.entries.filter((e) => e.state === "running" || !args.slice(3).includes(e.id));
      const reply = { list: { folder, entries: app.entries }, models: { groups: app.groups }, session: { readable: !app.unread[id], reason: app.unread[id] ?? "", last: app.unread[id] ? "" : `prompt of ${args[4]?.[0]}` } }[action];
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
  view.repo.now(cx);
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
const ID = (n) => `${n}`.repeat(8) + "-0000-4000-8000-000000000001";
const ORDERS = { profile: "claude-team", id: ID("a"), name: "Sidebar speed" };
const SHOP = { path: "/src/shop/.git", root: "/src/shop/main", name: "shop" };
const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
/** A terminal with a program in the shown tab, and the session that the search helper finds in it. */
const agent = (key = "claude", more = {}, live = { profile: ORDERS.profile, id: ORDERS.id }) => ({
  panes: [{ pane: "p", terminal: "t1", tab: "t", cwd: "/repo", focused: true, title: "✳ Orders", name: null, status: "idle", program: { key, name: { claude: "Claude Code", codex: "Codex", grok: "Grok" }[key] ?? key, shell: false, agent: key !== "nvim" }, ...more }],
  terminals: [{ address: "t1", foreground: { pid: 7 } }], agents: [{ address: "t1", since: 1 }], live: { t1: live },
});
/** The panel after it found the session of the shown terminal. */
async function withSession(...args) {
  const view = await panel([], agent(...args));
  view.render();
  await idle();
  view.render();
  return view;
}
const enter = (view, value) => { view.input.type(value); view.input.emit("submit", {}); };
const sends = (view) => text(find(view.render(), "sharpen-sends"));
const chosen = (view) => all(view.render()).find((node) => /^sharpen-mode-.*/.test(node.$id) && node.$accessibility_label.endsWith(", selected")).$id.slice(13);
const requests = () => Object.values(app.files).map((file) => JSON.parse(file));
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
    assert.deepEqual(JSON.parse(request), { state: "queued", prompt: "line one\n\nline twoSECRET", tool: "claude", model: "opus", name: "Opus 5.6", effort: "low", session: null, repo: null });
    // The command gets the ID, not the prompt.
    const call = app.calls.find((c) => c[3] === "run");
    assert.deepEqual(call.slice(0, 5), ["python3", "-I", "/private root/bin/workbench-sharpen.py", "run", id]);
    assert(!JSON.stringify(app.calls).includes("SECRET"));
    view.close();
  },
  "Enter with selected text sends that text too": async () => {
    const view = await panel();
    view.input.type("fix the login bug");
    // The native text area puts the line break in place of "login ".
    view.input.type("fix the \nbug", 9);
    view.input.emit("submit", {});
    await until(() => requests().length, "the run starts");
    assert.equal(requests()[0].prompt, "fix the login bug");
    await until(() => app.entries.length, "the run is in the history");
    app.entries[0].state = "failed";
    await idle();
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
    assert.match(text(tree), /Find the cause\. Now Global Opus 5\.6 · low fix it Find the cause\.\s+Assumed: this repo\. Paste into Sidebar speed Copy Use again Run again/);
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
  "each older entry is one line, and a click opens it": async () => {
    const view = await panel([entry(1), entry(2, { result: "w ".repeat(200), title: "Fix the totals" }), entry(3, { note: "Assumed: x." })]);
    const tree = view.render(), rows = starting(tree, "sharpen-17");
    assert.deepEqual(rows.map((row) => row.$id), [1, 2, 3].map((n) => `sharpen-${entry(n).id}`));
    assert.equal(starting(tree, "sharpen-paste-").length, 1);
    // An entry from before the titles shows its first words.
    assert.deepEqual(rows.slice(0, 2).map(text), ["Sharp 1. 14 Nov 2023", "Fix the totals 14 Nov 2023"]);
    assert.match(text(rows[2]), /^Sharp 3\. 14 Nov 2023 Opus 5\.6 · low rough 3 Sharp 3\.\s+Assumed: x\./);
    await tick();
    assert.equal(app.scrolled, 4, "the newest entry is in view");
    const [first, second, third] = [1, 2, 3].map((n) => `sharpen-line-${entry(n).id}`), lines = () => [first, second, third].map((id) => find(view.render(), id).$accessibility_label.split(", ").at(-1));
    click(view, first);
    assert.deepEqual([lines(), app.scrolled], [["open", "closed", "open"], 2]);
    click(view, `sharpen-copy-${entry(1).id}`);
    assert.equal(app.clipboard, "Sharp 1.");
    click(view, second);
    click(view, first);
    click(view, third);
    assert.deepEqual(lines(), ["closed", "open", "closed"]);
    click(view, third);
    // When a newer one comes, the last one becomes a line, and one that the user opened stays open.
    app.entries.push(entry(4));
    view.refresh(cx);
    await idle();
    assert.deepEqual(lines(), ["closed", "open", "closed"]);
    // An older failure is a line too, but not one that is only in this panel.
    app.entries[0] = entry(1, { state: "failed", error: "No.", result: undefined });
    view.refresh(cx);
    await idle();
    assert.equal(text(find(view.render(), `sharpen-${entry(1).id}`)), "rough 1 Failed 14 Nov 2023");
    view.sent.set(entry(0).id, entry(0, { state: "failed", error: "No.", result: undefined, unsaved: true }));
    assert.match(text(find(view.render(), `sharpen-${entry(0).id}`)), /Prompt not saved/);
    view.sent.clear();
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
  "Session is the default, and names the session before Enter": async () => {
    for (const [tool, live] of [["claude", ORDERS], ["codex", { profile: "codex-default", id: ID("b") }]]) {
      const view = await panel([], agent(tool, {}, { profile: live.profile, id: live.id }));
      assert.deepEqual([chosen(view), sends(view)], ["session", "Looking for the session of this terminal…"]);
      enter(view, "too early");
      assert.deepEqual([app.files, view.input.value()], [{}, "too early"]);
      await idle();
      assert.deepEqual([chosen(view), sends(view)], ["session", "Enter sends the session “Sidebar speed” and your text to Anthropic. Its last prompt: “prompt of " + live.id[0] + "”"]);
      view.setChoice({ tool: "codex", model: "gpt-6.2-sol", name: "GPT-6.2-Sol", effort: "low" }, cx);
      assert.match(sends(view), /to OpenAI\. Its/);
      enter(view, "do the next step");
      await until(() => actions().includes("run"), "the run starts");
      const [request] = requests();
      // The history gets the identity of the session and nothing else of it.
      assert.deepEqual(request.session, { profile: live.profile, id: live.id, name: "Sidebar speed" });
      assert.deepEqual(Object.keys(request).sort(), ["effort", "model", "name", "prompt", "repo", "session", "state", "tool"]);
      assert.equal(view.input.value(), "");
      Object.assign(app.entries[0], { state: "done", result: "Next." });
      await idle();
      assert.match(text(view.render()), /Next\. Now Session: Sidebar speed GPT-6\.2-Sol · low do the next step Next\. Paste into Sidebar speed/);
      // Only questions to the helpers: nothing went to the terminal.
      assert.deepEqual([app.commands, [...new Set(app.looks)]], [[], ["identify"]]);
    }
  },
  "Global sends no session, and stays chosen for its terminal": async () => {
    const view = await withSession();
    click(view, "sharpen-mode-global");
    assert.deepEqual([chosen(view), sends(view)], ["global", "Enter sends only your text to Anthropic. The result stands alone."]);
    enter(view, "write a parser");
    await until(() => actions().includes("run"), "the run starts");
    assert.equal(requests()[0].session, null);
    Object.assign(app.entries[0], { state: "done", result: "Do it." });
    await idle();
    assert.match(text(view.render()), /Do it\. Now Global Opus/);
    // Another terminal has its own choice, and the first one keeps its own.
    app.panes[0].terminal = "t2";
    app.live.t2 = { profile: "claude-default", id: ID("c") };
    view.render();
    await idle();
    assert.equal(chosen(view), "session");
    app.panes[0].terminal = "t1";
    assert.equal(chosen(view), "global");
    await idle();
  },
  "a session that Sharpen cannot read gives the reason and offers Global": async () => {
    for (const [args, reason] of [
      [["grok"], /^Sharpen cannot read Grok sessions, only those of Claude Code and Codex\.$/],
      [["claude", { terminal: "box/t1" }], /^This session is on box\. Sharpen reads only sessions on this Mac\.$/],
      [["claude", {}, {}], /^Sharpen cannot tell which session this terminal has\.$/],
    ]) {
      const view = await withSession(...args);
      assert.equal(chosen(view), "session");
      assert.match(sends(view), reason);
      enter(view, "next step");
      await idle();
      assert.deepEqual([app.files, view.input.value()], [{}, "next step"]);
      assert.match(text(find(view.render(), "sharpen-problem")), /Nothing was sent\.$/);
      click(view, "sharpen-use-global");
      assert.deepEqual([chosen(view), find(view.render(), "sharpen-problem")], ["global", undefined]);
      view.input.emit("submit", {});
      await until(() => actions().includes("run"), "the run starts");
      assert.equal(requests()[0].session, null);
      app.entries[0].state = "failed";
      await idle();
    }
  },
  "each scope shows its own prompts, and Clear deletes only those": async () => {
    const other = { path: "/src/api/.git", root: "/src/api", name: "me/api" };
    const entries = [entry(1, { session: ORDERS, repo: SHOP }), entry(2, { session: { ...ORDERS, id: ID("f") }, repo: SHOP }), entry(3, { session: null, repo: SHOP }),
      entry(4, { session: null, repo: other }), entry(5, { session: null, repo: null }), entry(6)];
    const view = await panel(entries, { ...agent(), repos: { "/repo": ["/src/shop/main", "/src/shop/.git"] } });
    view.render();
    await idle();
    const shown = () => starting(view.render(), "sharpen-17").map((row) => Number(row.$id.slice(8, 21)) - 1_700_000_000_000);
    assert.deepEqual([chosen(view), shown(), text(find(view.render(), "sharpen-scope"))], ["session", [1], "Sidebar speed"]);
    click(view, "sharpen-mode-repo");
    assert.deepEqual([chosen(view), shown(), text(find(view.render(), "sharpen-scope"))], ["repo", [1, 2, 3], "shop"]);
    click(view, "sharpen-mode-global");
    assert.deepEqual([chosen(view), shown()], ["global", [1, 2, 3, 4, 5, 6]]);
    assert.match(text(find(view.render(), `sharpen-line-${entry(4).id}`)), /^Sharp 4\. api /, "Global names the repo");
    // A question about one list never deletes another.
    click(view, "sharpen-clear");
    assert.match(text(view.render()), /Delete these 6 prompts\?/);
    click(view, "sharpen-mode-repo");
    view.render();
    assert.equal(find(view.render(), "sharpen-delete"), undefined);
    click(view, "sharpen-clear");
    assert.match(text(view.render()), /Delete the 3 prompts of this repo\?/);
    click(view, "sharpen-delete");
    await idle();
    assert.deepEqual(app.entries.map((e) => e.at - 1_700_000_000_000), [4, 5, 6]);
    assert.match(text(view.render()), /shop No prompts yet/);
    await idle();
  },
  "Repo is the default with no session, and sends only what names the repo": async () => {
    const view = await panel([], { ...agent("zsh", { program: { key: "zsh", name: "zsh", shell: true } }), repos: { "/repo": ["/src/shop/main", "/src/shop/.git"], "/tree": ["/src/shop/feat", "/src/shop/.git"] } });
    assert.deepEqual([chosen(view), sends(view)], ["repo", "Enter sends the instructions, README and file names of shop and your text to Anthropic. The result is for a new session there."]);
    enter(view, "add dark mode");
    await until(() => actions().includes("run"), "the run starts");
    assert.deepEqual([requests()[0].session, requests()[0].repo], [null, SHOP]);
    Object.assign(app.entries[0], { state: "done", result: "Add it." });
    await idle();
    assert.match(text(view.render()), /Repo: shop Opus 5\.6 · low add dark mode Add it\. Paste into/);
    assert.equal(starting(view.render(), "sharpen-again-")[0].$accessibility_label, "Run again with Opus 5.6 · low, and send the instructions, README and file names of shop to Anthropic");
    // Another worktree is the same repo.
    app.panes[0].cwd = "/tree";
    view.render();
    assert.match(sends(view), /Looking for the repo/);
    enter(view, "too early");
    assert.deepEqual([Object.keys(app.files).length, view.input.value()], [1, "too early"]);
    await idle();
    assert.match(text(view.render()), /add dark mode/);
    // With no repo it is Global, and a chosen Repo says why it cannot run.
    app.panes[0].cwd = "/elsewhere";
    view.render();
    await idle();
    assert.equal(chosen(view), "global");
    click(view, "sharpen-mode-repo");
    assert.match(sends(view), /^This folder is not in a Git repo\.$/);
    enter(view, "next");
    assert.deepEqual([Object.keys(app.files).length, Boolean(find(view.render(), "sharpen-use-global"))], [1, true]);
    // A folder on another machine is not looked up here.
    app.spaces[0].machine = "box";
    view.render();
    assert.match(sends(view), /^This folder is on box\./);
    await idle();
  },
  "a prompt for a session also belongs to its repo": async () => {
    const view = await panel([], { ...agent(), repos: { "/repo": ["/src/shop/main", "/src/shop/.git"] } });
    view.render();
    await idle();
    view.render();
    enter(view, "next step");
    await until(() => actions().includes("run"), "the run starts");
    assert.deepEqual([requests()[0].session, requests()[0].repo], [ORDERS, SHOP]);
    app.entries[0].state = "failed";
    await idle();
  },
  "a refused prompt is never lost without a message": async () => {
    const view = await withSession();
    app.live.t1 = { profile: ORDERS.profile, id: ID("d") }; // such as after /clear
    enter(view, "next step");
    view.input.type("n"); // so the text cannot go back
    await idle();
    view.render();
    await idle();
    assert.deepEqual([app.files, view.input.value()], [{}, "n"]);
    assert.match(text(view.render()), /“next step” was not sent\. The terminal has another session now\. Global shows the prompt\./);
    click(view, "sharpen-mode-global");
    assert.match(text(view.render()), /next step .*Prompt not saved/);
  },
  "a run whose history cannot be read is not called unsent": async () => {
    const view = await panel(), { exec } = app;
    app.exec = async (...args) => { const reply = await exec(...args); if (args[1][2] === "run") app.broken = "list"; return reply; };
    enter(view, "do it");
    await idle();
    assert.match(text(view.render()), /do it .*is sharpening….*It broke Retry/);
    assert(!/not sent|could not start/.test(text(view.render())));
    app.broken = null;
    Object.assign(app.entries[0], { state: "done", result: "Done." });
    click(view, "sharpen-retry");
    await idle();
    assert.match(text(view.render()), /do it Done\./);
    assert.equal(view.thread().length, 1);
  },
  "a run in another scope does not move the list": async () => {
    const view = await panel([entry(1, { repo: SHOP })], { repos: { "/repo": ["/src/shop/main", "/src/shop/.git"] } });
    app.entries.push(entry(2, { state: "running", result: undefined }));
    view.refresh(cx);
    await until(() => view.entries.length === 2, "the other run is known");
    view.render();
    await tick();
    app.scrolled = null;
    Object.assign(app.entries[1], { state: "done", result: "x" });
    await idle();
    assert.deepEqual([app.scrolled, view.entries[1].state], [null, "done"]);
  },
  "the repo is the one of the shown terminal, as it is now": async () => {
    const view = await panel([], { repos: { "/repo": ["/src/shop/main", "/src/shop/.git"], "/two": ["/src/two", "/src/two/.git"] } });
    const name = () => text(find(view.render(), "sharpen-scope"));
    assert.equal(name(), "shop");
    // The keyboard is in the panel, and the user chose another tab.
    app.focused = { pane: "p" };
    app.panes.push({ pane: "q", terminal: "y", tab: "u", cwd: "/two", focused: true, title: "zsh", name: null });
    app.spaces[0].tabs = [{ id: "t", name: "1", named: false }, { id: "u", active: true, name: "2", named: false }];
    name();
    await idle();
    assert.equal(name(), "two");
    // A new repo in the same folder shows at the next opening.
    app.repos["/two"] = ["/two", "/two/.git"];
    view.repo.forget();
    name();
    await idle();
    assert.equal(view.repo.found.repo.path, "/two/.git");
  },
  "each space keeps its own text": async () => {
    const view = await panel();
    view.render();
    await tick();
    view.input.type("for the first");
    const go = async (id) => { app.spaces = [{ id, active: true, tabs: [{ id: "t", active: true, name: "x", named: true }] }]; view.render(); await tick(); };
    await go("s2");
    assert.equal(view.input.value(), "");
    view.input.type("for the second");
    await go("s");
    assert.equal(view.input.value(), "for the first");
    // Enter before the next frame sends nothing to the other space.
    app.spaces = [{ id: "s2", active: true, tabs: [{ id: "t", active: true, name: "x", named: true }] }];
    view.input.emit("submit", {});
    assert.deepEqual([app.files, view.input.value()], [{}, "for the second"]);
    assert.match(text(view.render()), /The terminal changed, so nothing was sent/);
    await go("s");
    assert.equal(view.input.value(), "for the first");
    // A text that could not be saved goes back to its own space.
    const wait = Promise.withResolvers();
    app.write = async () => wait.promise;
    view.input.emit("submit", {});
    await go("s2");
    wait.reject(Error("disk full"));
    await idle();
    assert.equal(view.input.value(), "for the second");
    await go("s");
    assert.equal(view.input.value(), "for the first");
  },
  "a session that starts is found a moment later": async () => {
    const view = await panel([], agent("claude", {}, {}));
    view.render();
    await until(() => app.sleeps.length > 1, "another look");
    assert.match(sends(view), /cannot tell/);
    app.live.t1 = { profile: ORDERS.profile, id: ORDERS.id };
    await idle();
    assert.match(sends(view), /“Sidebar speed”/);
    assert(app.sleeps.every((ms) => ms === 2000));
    // It does not look forever.
    const other = await withSession("claude", {}, {});
    assert.equal(app.looks.length, 6);
    other.close();
  },
  "with nothing to read, Global is the default": async () => {
    for (const args of [["nvim"], ["zsh", { program: { key: "zsh", name: "zsh", shell: true } }]]) {
      const view = await withSession(...args);
      assert.deepEqual([chosen(view), sends(view), app.looks], ["global", "Enter sends only your text to Anthropic. The result stands alone.", []]);
    }
    const view = await panel([], { ...agent(), unread: { [ORDERS.profile]: "This session has no reply to continue yet." } });
    view.render();
    await idle();
    assert.equal(chosen(view), "global");
    assert.match(sends(view), /^This session has no reply to continue yet\. Enter sends only your text/);
    // Its first reply changes the status, and then Sharpen can read it.
    app.unread = {};
    app.agents = [{ address: "t1", since: 2 }];
    view.render();
    await idle();
    assert.equal(chosen(view), "session");
  },
  "Enter sends nothing if the terminal has another session than the one on screen": async () => {
    const view = await withSession();
    app.live.t1 = { profile: ORDERS.profile, id: ID("d") }; // such as after /clear
    enter(view, "next step");
    await idle();
    assert.deepEqual([app.files, view.input.value(), view.thread()], [{}, "next step", []]);
    assert.match(text(view.render()), /This terminal has another session now, so nothing was sent/);
    await idle();
    // The tab has a name of its own, so only the last prompt tells the two sessions apart.
    assert.match(sends(view), /“Sidebar speed”.*“prompt of d”/);
    view.input.emit("submit", {});
    await until(() => actions().includes("run"), "the run starts");
    assert.equal(requests()[0].session.id, ID("d"));
    app.entries[0].state = "failed";
    await idle();
  },
  "Enter sends nothing if the terminal changed after the line was drawn": async () => {
    const view = await withSession();
    assert.match(sends(view), /“Sidebar speed”/);
    app.panes[0].program = { key: "zsh", name: "zsh", shell: true }; // the agent ended: Global, with no new frame yet
    enter(view, "next step");
    await idle();
    assert.deepEqual([app.files, view.input.value()], [{}, "next step"]);
    assert.match(text(view.render()), /The terminal changed, so nothing was sent/);
  },
  "a retry of a request that never started checks the session again": async () => {
    const view = await panel([], { ...agent(), write: async () => { throw Error("disk full"); } });
    view.render();
    await idle();
    view.render();
    enter(view, "next step");
    await idle();
    app.write = async (path, value) => { app.files[path] = value; };
    app.live.t1 = { profile: ORDERS.profile, id: ID("d") };
    click(view, starting(view.render(), "sharpen-again-")[0].$id);
    await idle();
    assert.deepEqual(app.files, {});
    assert.match(text(view.render()), /This terminal has another session now/);
    await idle();
    assert.match(sends(view), /“prompt of d”/);
  },
  "a long name is cut between characters": async () => {
    const view = await withSession("claude", { name: "😀".repeat(300) });
    assert.equal(view.source.found.session.name, "😀".repeat(200));
  },
  "the result of a session goes only to that session, with no Enter": async () => {
    const view = await panel([entry(1, { result: "One.", session: ORDERS })], agent("claude", {}, { profile: ORDERS.profile, id: ID("e") }));
    view.setMode("global", cx); // the shown session has another list
    const id = `sharpen-paste-${entry(1).id}`, other = { ...app.panes[0], pane: "q", terminal: "t9", tab: "u", focused: false };
    // It moved to another tab, and the shown terminal has another session.
    app.panes.push(other);
    app.terminals.push({ address: "t9", foreground: { pid: 9 } });
    app.live.t9 = { profile: ORDERS.profile, id: ORDERS.id };
    click(view, id);
    await idle();
    assert.deepEqual([app.commands, app.clipboard], [[["pane.focus", { pane: "q" }], ["terminal.paste"]], "One."]);
    // No terminal has it: the text is only copied.
    Object.assign(app, { commands: [], clipboard: null });
    delete app.live.t9;
    click(view, id);
    await idle();
    assert.deepEqual([app.commands, app.clipboard, app.notices.length], [[], "One.", 1]);
    assert.match(app.notices[0].body, /No open terminal has the session “Sidebar speed” now/);
    // Another run uses the session of the entry, and its button says so.
    const again = find(view.render(), `sharpen-again-${entry(1).id}`);
    assert.equal(again.$accessibility_label, "Run again with Opus 5.6 · low, and send the session “Sidebar speed” to Anthropic");
    click(view, `sharpen-again-${entry(1).id}`);
    await until(() => actions().includes("run"), "the run starts");
    assert.deepEqual(requests()[0].session, ORDERS);
    app.entries[1].state = "failed";
    await idle();
  },
  "a failed run keeps its prompt": async () => {
    const failed = entry(1, { state: "failed", error: "This Claude account is at its limit.", result: undefined });
    const view = await panel([failed]);
    assert.match(text(view.render()), /rough 1 This Claude account is at its limit\. Your prompt is saved\. Use GPT-6\.2-Sol Use again Try again/);
    click(view, `sharpen-other-${failed.id}`);
    await until(() => actions().includes("run"), "the run starts");
    const [request] = Object.values(app.files).map((file) => JSON.parse(file));
    assert.deepEqual([request.prompt, request.tool, request.model], ["rough 1", "codex", "gpt-6.2-sol"]);
    assert.equal(app.shared["workbench-sharpen.recent"][0].model, "gpt-6.2-sol", "the last choice stays");
    app.entries[1].state = "done";
    app.entries[1].result = "x";
    await idle();
    app.files = {};
    click(view, `sharpen-line-${failed.id}`);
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
  "Up and Down bring the earlier prompts of the list, and never replace what the user wrote": async () => {
    const view = await panel([entry(1), entry(2, { prompt: "twice\nlong" }), entry(3), entry(4, { prompt: "twice\nlong" }), entry(5, { repo: SHOP })], { repos: { "/repo": ["/src/shop/main", "/src/shop/.git"] } });
    app.propagated = 0;
    const composer = () => find(view.render(), "sharpen-composer"), go = (key) => { composer().actions[`workbench-sharpen.${key}`]({}, cx); return view.input.value(); };
    assert.deepEqual(app.keys.map(({ keystroke, action, context }) => [keystroke, action, context]), [["up", "workbench-sharpen.up", "SharpenDraft > Input"], ["down", "workbench-sharpen.down", "SharpenDraft > Input"]]);
    assert.deepEqual([go("up"), go("up"), app.propagated], ["rough 5", "rough 5", 0], "Repo has one prompt");
    assert.deepEqual([go("down"), go("down"), app.propagated], ["", "", 1]);
    click(view, "sharpen-mode-global");
    assert.deepEqual([go("up"), go("up"), go("up"), go("up"), go("up"), go("down")], ["rough 5", "twice\nlong", "rough 3", "rough 1", "rough 1", "rough 3"], "each prompt once");
    assert.equal(composer().$key_context, "SharpenDraft");
    // A changed text is the user's own, and so is a cursor that the user moved.
    view.input.set_selected_range({ start: 2 });
    assert.deepEqual([go("up"), app.propagated], ["rough 3", 2]);
    view.input.type("rough 3 and more", 0);
    assert.deepEqual([go("up"), app.propagated, composer().$key_context], ["rough 3 and more", 3, undefined]);
    assert.ok(!actions().includes("run"), "a recall sends nothing");
    // Enter sends the recalled prompt, also with the line break of Enter at the cursor.
    view.input.type("");
    go("up");
    view.input.type("\nrough 5", 1);
    view.input.emit("submit", {});
    await until(() => actions().includes("run"), "the run starts");
    assert.deepEqual([requests()[0].prompt, view.input.value()], ["rough 5", ""]);
    app.entries.at(-1).state = "failed";
    await idle();
  },
  "Use again puts an old prompt in the text area, but not over other text": async () => {
    const failed = entry(1, { state: "failed", error: "No.", result: undefined }), view = await panel([failed, entry(2)]), id = `sharpen-use-${entry(2).id}`;
    view.input.type("my own");
    const off = find(view.render(), id);
    assert.ok(off.$disabled && !off.$on_click && /does not replace it/.test(off.$accessibility_label));
    view.reuse(entry(2), cx);
    assert.equal(view.input.value(), "my own");
    view.input.type("");
    app.focus = null;
    click(view, id);
    assert.deepEqual([view.input.value(), app.focus === view.input, actions().includes("run")], ["rough 2", true, false]);
    view.input.type("");
    click(view, `sharpen-line-${failed.id}`);
    click(view, `sharpen-use-${failed.id}`);
    assert.equal(view.input.value(), "rough 1");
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
assert.deepEqual([{ title: "Fix it", result: "x" }, { result: "## Fix the bug", title: "" }, { result: "a b c d e f g h" }, { prompt: "x".repeat(70) }].map((e) => titleOf({ ...entry(1), ...e, ...(e.prompt && { result: undefined }) })), ["Fix it", "Fix the bug", "a b c d e f g…", `${"x".repeat(60)}…`]);
assert.deepEqual([beforeEnter("ab\ncd", 3, "abcd"), beforeEnter("ab\ncd", 3, "ab\ncd"), beforeEnter("a\nb", 3, "a\n")], ["abcd", "ab\ncd", "a\nb"]);
assert.deepEqual([beforeEnter("a \n  d", 5, "a b c d"), beforeEnter("a \nd", 3, "x b c d")], ["a b c d", "a \nd"], "in place of a selection, but not of another text");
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
