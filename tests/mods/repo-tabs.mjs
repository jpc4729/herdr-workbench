#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Draw the tab row and its popup through a fake Herdr, and send its commands.
const app = globalThis.tabsApp = {};
globalThis.localStorage = { getItem: (key) => app.storage[key] ?? null, setItem(key, value) { app.storage[key] = value; } };
globalThis.window = { viewport_size: () => ({ width: 1000, height: 800 }), paint_path: (...args) => globalThis.tabsApp.div(...args) };
const host = `
  const app = globalThis.tabsApp;
  const chain = new Proxy({}, { get: (_, key) => key === "build" ? () => "path" : () => chain });
  export class View {}
  // An element is an array of its children that remembers the argument of each other call.
  export const div = () => {
    const row = [], self = new Proxy(row, {
      get: (_, key) => key in row || typeof key === "symbol" || key[0] === "$" ? row[key] : (arg, fn) => {
        if (key === "child") row.push(arg);
        else if (key === "children") row.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else if (key.startsWith("on_mouse_")) row["$" + key + "_" + arg] = fn;
        else row["$" + key] = arg;
        return self;
      },
    });
    return self;
  };
  app.div = div;
  const picture = (kind) => (path) => { const el = div(); el[kind](path); return el; };
  export const svg = picture("svg"), image = picture("image");
  export const h_flex = div, v_flex = div, Button = { new: (id) => div().id(id) };
  export const PathBuilder = { fill: () => chain }, Background = { linear_gradient: () => "fade" };
  export const ScrollHandle = { new: () => ({ offset: () => ({ x: app.scrolled }), viewport_size: () => ({ width: app.view }), scroll_to_item() {} }) };
  // As in Herdr, each call gives new objects.
  export const spaces = () => app.spaces.map((s) => ({ ...s, tabs: s.tabs.map((t, i) => ({ ...t, index: i + 1 })) })), panes = () => app.panes, checking = () => false, props = () => app.props;
  export const run = (...args) => { app.log.push(args); app.onRun?.(...args); };
  export const openOverlay = (spec) => { app.log.push(["overlay", spec]); }, closeOverlay = (id) => { app.log.push(["close", id]); };
  export const theme = () => ({ foreground: "#f", muted: "#m", working: "#w", blocked: "#b", done: "#d", background: "#0", chrome: "#c" });
  export const window = () => ({ platform: "macos", titlebar: "system", buttons: false });
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
  export const layout = () => app.layout, layoutOptions = () => ({}), settings = () => ({ zoom: 1, dark: app.dark });
  export const notify = (note) => { app.notices.push(note); }, home = () => "/home/me";
  export const nextCommand = () => new Promise((resolve) => { app.listeners++; app.send = resolve; });
  export const pickFiles = (options) => { app.picks.push(options); return new Promise((resolve, reject) => Object.assign(app, { pick: resolve, fail: reject })); };
  export const exec = async (command, args, options) => {
    const path = command === "sh" ? args[3] : args[0]; // openFile looks up the real path
    if (command === "git") return { code: 0, stdout: "/repo\\n", stderr: "" };
    app.execs.push(command === "sh" ? [path, options] : [command, ...args]);
    return { code: app.missing ? 1 : 0, stdout: path + "\\n", stderr: "" };
  };
  export const terminals = () => app.terminals, keys = () => app.keys ?? [], appHome = () => "/app";
  export const readTextFile = async (path) => app.disk[path] ?? null;
  export const writeTextFile = async (path, text, expected) => {
    if ((app.disk[path] ?? null) !== expected) throw Error("stale");
    app.disk[path] = text;
  };
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { default: Tabs } = await import("../../herdr-app/mods/repo-tabs/main.js");
const { DIRTY, fileKey, replaceTab } = await import("../../herdr-app/shared/open.js");
const { label, tabsWidth, textWidth } = await import("../../herdr-app/shared/label.js");
const { fileIcon } = await import("../../herdr-app/shared/icons.js");

const turn = () => new Promise((resolve) => setImmediate(resolve));
const cx = {
  notify() { app.redraws++; }, stop_propagation() {}, sleep: () => app.onRun ? turn() : new Promise(() => {}), focus_handle: () => ({ focus() {} }),
  spawn(fn) { fn(cx)?.catch((e) => { app.crash = e; }); }, write_to_clipboard(text) { app.copied = text; },
  timer: { after(_ms, fn) { app.timers.push(fn); return { cancel() {} }; } },
};
const TS = "/repo/main.ts", MD = "/repo/README.md";
const claude = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true };
const zsh = { key: "shell", name: "zsh", icon: "icons/shell.svg", tint: true, agent: false, shell: true };
const tab = (id, name, extra = {}) => ({ id, name, named: true, active: false, status: null, zoomed: false, ...extra });
const file = (id, path, on = null) => ({ pane: `p-${path}`, tab: id, mod: "workbench-editor", name: fileKey(path, on), title: "workbench-editor", terminal: null, program_background: null });
const terminal = (id, program, extra = {}) => ({ pane: `p-${id}`, tab: id, terminal: `t-${id}`, program, title: "", name: null, program_background: null, ...extra });

let cases = 0;
async function test(name, fn) {
  const tabs = [
    tab("a", "main.ts", { active: true }), tab("b", "1", { named: false }), tab("c", "README.md"), tab("d", "Claude Code", { named: false, status: "working" }),
  ];
  Object.assign(app, {
    storage: {}, shared: {}, log: [], notices: [], listeners: 0, picks: [], execs: [], timers: [], redraws: 0, crash: null,
    props: null, dark: true, missing: false, scrolled: 0, view: 0, layout: { id: "root", children: [] }, send: null, tabs,
    spaces: [{ id: "s1", active: true, tabs }, { id: "s2", active: false, tabs: [] }],
    panes: [file("a", TS), terminal("b", zsh), file("c", MD), terminal("d", claude, { status: "working" })],
    terminals: [], copied: null,
  });
  await fn();
  await turn();
  if (app.crash) throw app.crash;
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

const all = (el) => [el, ...el.filter(Array.isArray).flatMap(all)];
const find = (el, id) => all(el).find((e) => e.$id === id);
const words = (el) => el.flat(Infinity).filter((v) => typeof v === "string").join(" ");
const pictures = (el) => all(el).map((e) => e.$svg ?? e.$image).filter(Boolean);
const icon = (el) => all(el).find((e) => e.$svg ?? e.$image);
const close = (el) => find(el, "close-a");
const dots = (el) => all(el).filter((e) => e.$bg && e.$rounded && e.$size === 8).map((e) => e.$bg);
const CLOSE = "mods/pane/close.svg";
/** Starts the bar, or the popup of hidden tabs. */
function start(props = null) {
  app.props = props;
  const view = new Tabs();
  view.init(props, cx);
  const draw = () => view.render(cx);
  return { view, draw, tab: (id) => find(draw(), `tab-${id}`) };
}
const send = async (command) => { app.send(command); await turn(); };
/** Starts the bar with no file open yet. */
const startEmpty = () => { app.panes = []; start(); };
const opened = () => app.log.filter(([name]) => name === "tab.new").map(([, args]) => args);

await test("files and terminals share the row, in the order of their tabs", () => {
  const ui = start(), row = find(ui.draw(), "tab-scroll");
  assert.deepEqual(row.map((slot) => slot.$id), ["tab-slot-a", "tab-slot-b", "tab-slot-c", "tab-slot-d"]);
  assert.deepEqual(["a", "b", "c", "d"].map((id) => words(ui.tab(id))), ["main.ts", "zsh", "README.md", "Claude Code"]);
});

await test("a file has its icon and color, and programs keep theirs", () => {
  const ui = start();
  for (app.dark of [true, false]) {
    for (const [id, name] of [["a", "main.ts"], ["c", "README.md"]]) {
      const { $svg, $text_color } = icon(ui.tab(id));
      assert.deepEqual({ path: $svg, color: $text_color }, fileIcon(name, app.dark));
    }
  }
  assert.deepEqual([icon(ui.tab("b")).$svg, icon(ui.tab("b")).$text_color], ["icons/shell.svg", "#m"]);
  assert.deepEqual(pictures(ui.tab("d")), ["icons/claude.svg", "mods/workspace-chrome/spinner.svg"]);
});

await test("names come from the person, then the file, and icons from the file", () => {
  const ui = start();
  app.tabs[0].name = "My notes.md";
  assert.equal(words(ui.tab("a")), "My notes.md");
  assert.equal(icon(ui.tab("a")).$svg, fileIcon("main.ts", true).path);
  Object.assign(app.tabs[0], { name: "1", named: false });
  assert.equal(words(ui.tab("a")), "main.ts");
  // A new pane has no name yet, but its tab has the file's name.
  Object.assign(app.tabs[0], { name: "main.ts", named: true });
  app.panes[0].name = null;
  assert.equal(icon(ui.tab("a")).$svg, fileIcon("main.ts", true).path);
  app.panes[0] = file("a", "/srv/x.py", "vps");
  assert.equal(icon(ui.tab("a")).$svg, fileIcon("x.py", true).path);
});

await test("files with the same name show the folder that tells them apart", () => {
  const place = (path, on) => ({ ...file("", path, on), tab: undefined });
  const show = (...files) => {
    app.tabs.splice(0, 9, ...files.map(([path], i) => tab(`f${i}`, path.split("/").at(-1), { active: !i })));
    app.panes = files.map(([path, on], i) => ({ ...place(path, on), tab: `f${i}` }));
    const ui = start();
    return files.map((_, i) => words(ui.tab(`f${i}`)));
  };
  assert.deepEqual(show(["/r/a/index.js"], ["/r/b/index.js"], ["/r/b/x.js"]), ["index.js a", "index.js b", "x.js"]);
  assert.deepEqual(show(["/r/a/src/index.js"], ["/r/b/src/index.js"]), ["index.js a/src", "index.js b/src"]);
  const [here, there] = show(["/r/a/index.js"], ["/r/a/index.js", "vps"]);
  assert.notEqual(here, there);
  assert.match(there, /vps:/);
  assert.equal(words(find(start({ hidden: ["f1"], overlay: "o1" }).draw(), "hidden-tab-f1")), there, "also in the list of hidden tabs");
  app.tabs[0].name = "mine";
  assert.deepEqual([words(start().tab("f0")), words(start().tab("f1"))], ["mine", "index.js"], "a tab with the person's name needs no folder");
});

await test("the toolbar reserves the size that each tab draws, with all its marks", () => {
  const drawn = (el) => {
    if (typeof el === "string") return textWidth(el);
    if ("$absolute" in el) return 0;
    if (el.$size) return el.$size;
    const inner = el.reduce((sum, child) => sum + drawn(child), 0);
    const width = inner + 2 * (el.$px ?? 0) + (el.$gap ?? 0) * Math.max(0, el.length - 1);
    return Math.min(el.$max_w ?? Infinity, width);
  };
  const busy = { status: "working" }, long = "x".repeat(40), twins = ["/r/a/index.js", `/r/${long}/index.js`];
  app.tabs.splice(0, 9, tab("a", "zsh", { ...busy, active: true }), tab("b", long, busy), tab("c", "修复登录页面的错误", { ...busy, zoomed: true }),
    tab("d", "index.js", busy), tab("e", "index.js", { ...busy, active: true }), tab("f", "agent and file", busy));
  app.panes = [terminal("a", zsh), terminal("b", { ...zsh, icon: null }), terminal("c", claude), file("d", twins[0]), file("e", twins[1]), terminal("f", claude), file("f", TS)];
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start({ workbench: true });
  let sum = 0;
  for (const { id } of app.tabs) sum += drawn(find(ui.draw(), `tab-slot-${id}`));
  assert.equal(tabsWidth(app.tabs, app.panes), sum);
  assert.ok(textWidth("修复") >= 25, "wide letters");
});

await test("the row leaves the end to the toolbar in Workbench, and keeps the window's edge elsewhere", () => {
  const right = (props, width) => {
    const ui = start(props);
    ui.view.rowWidth = width;
    return ui.draw().$pr;
  };
  assert.deepEqual([right({ workbench: true }, 900), right({ workbench: true }, 100)], [0, 0]);
  assert.deepEqual([right(null, 900), right(null, 100)], [12, 4]);
});

// The layout as Herdr changes it, with the panel that the toolbar opened.
function panels(active, hidden) {
  const body = { id: "panel-body", type: "stack", active, children: ["files", "changes", "sharpen"].map((id) => ({ id, type: "block" })) };
  const panel = { id: "panel", hidden, children: [body] };
  app.layout = { id: "root", children: [panel] };
  const commands = () => app.log.splice(0).filter(([name, args]) => name === "layout.select" || args?.id === "panel");
  return {
    open(id) { Object.assign(panel, { hidden: !id }); if (id) body.active = id; },
    commands,
    apply() {
      const sent = commands();
      for (const [name, args] of sent) {
        if (name === "layout.select") body.active = args.child;
        else panel.hidden = name === "layout.hide";
      }
      return sent;
    },
  };
}
const select = (id) => { for (const space of app.spaces) space.active = space.id === id; };
const saved = () => JSON.parse(app.storage.panels ?? "{}");

await test("a saved Notes panel opens nothing, from the layout or from a space's choice", () => {
  app.shared["workspace.panels"] = ["files", "changes", "notes"];
  app.storage.panels = JSON.stringify({ s1: "notes", s2: "notes" });
  const bar = panels("notes", false), ui = start({ workbench: true });
  ui.draw();
  assert.deepEqual(bar.apply(), [["layout.hide", { id: "panel" }]]);
  ui.draw();
  assert.deepEqual(bar.apply(), []);
  bar.open("files");
  ui.draw();
  select("s2");
  ui.draw();
  assert.deepEqual(bar.apply(), [["layout.hide", { id: "panel" }]]);
  assert.deepEqual(saved().s1, ["files"]);
});

await test("a file's tab tells its full path", () => {
  const ui = start();
  assert.match(String(ui.tab("a").$tooltip), /\/repo\/main\.ts/);
  assert.equal(ui.tab("b").$tooltip, undefined);
});

await test("another mod's tab stays as shipped", () => {
  app.panes[0].mod = "other";
  Object.assign(app.tabs[0], { named: false });
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const el = start().tab("a");
  assert.equal(words(el), "Terminal");
  assert.deepEqual(pictures(el), [CLOSE]);
});

await test("on the active tab the unsaved dot gives way to the × under the pointer", () => {
  const ui = start();
  assert.deepEqual(pictures(close(ui.tab("a"))), [CLOSE]);
  assert.equal(close(ui.tab("a")).$accessibility_label, "Close tab");
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  assert.deepEqual(pictures(close(ui.tab("a"))), []);
  assert.deepEqual(dots(ui.tab("a")), ["#f"], "one dot, in the tab's ink");
  assert.equal(close(ui.tab("a")).$accessibility_label, "Close tab, unsaved edits");
  const before = app.redraws;
  close(ui.tab("a")).$on_hover(true, cx);
  assert.equal(app.redraws, before + 1);
  assert.deepEqual(pictures(close(ui.tab("a"))), [CLOSE]);
  assert.deepEqual(dots(ui.tab("a")), []);
  close(ui.tab("a")).$on_hover(false, cx);
  assert.deepEqual(dots(ui.tab("a")), ["#f"]);
  close(ui.tab("a")).$on_click({}, cx);
  assert.deepEqual(app.log.at(-1), ["tab.close", { id: "a", confirmed: true }]);
});

await test("a tab that hid under the pointer comes back with its dot", () => {
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start();
  close(ui.tab("a")).$on_hover(true, cx);
  const show = (id) => { for (const t of app.tabs) t.active = t.id === id; ui.draw(); };
  show("b");
  show("a");
  assert.deepEqual(dots(ui.tab("a")), ["#f"]);
});

await test("other tabs have a muted dot at the right", () => {
  app.shared[DIRTY] = { [fileKey(MD)]: true };
  const ui = start(), el = ui.tab("c"), [mark] = el.at(-1);
  assert.deepEqual([mark.$id, mark.$bg, mark.$accessibility_label, mark.$tooltip], ["unsaved-c", "#m", "Unsaved edits", "Unsaved edits"]);
  assert.deepEqual(["a", "b", "d"].flatMap((id) => dots(ui.tab(id))), []);
});

await test("a narrow active tab has no × but keeps its dot", () => {
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start();
  ui.view.rowWidth = 150;
  assert.equal(close(ui.tab("a")), undefined);
  assert.equal(ui.tab("a").at(-1).$id, "unsaved-a");
});

await test("a split keeps the shipped lead, and its sheet color inks the dot", () => {
  app.panes.push(terminal("a", zsh, { zoomed: true, program_background: "#ffffff" }));
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start();
  assert.equal(icon(ui.tab("a")).$svg, fileIcon("main.ts", true).path, "the first pane leads");
  assert.deepEqual(dots(ui.tab("a")), ["#000000"]);
  app.panes.push(terminal("a", claude));
  assert.equal(icon(ui.tab("a")).$image, "icons/claude.svg", "an agent leads");
  assert.equal(dots(ui.tab("a")).length, 1, "the file beside it still has unsaved edits");
});

await test("the count of hidden tabs opens this mod's list, with icons and dots", () => {
  app.shared[DIRTY] = { [fileKey(MD)]: true };
  const ui = start();
  app.view = 200;
  ui.draw();
  for (const { id } of app.tabs) find(ui.draw(), `tab-slot-${id}`).$on_size_change({ width: 100 }, cx);
  for (const fn of app.timers.splice(0)) fn(cx);
  find(ui.draw(), "more-right").$on_click();
  const spec = { mod: "workbench-tabs", kind: "popup", width: 220, height: 72, props: { hidden: ["c", "d"] } };
  assert.deepEqual(app.log.at(-1), ["overlay", spec]);

  app.listeners = 0;
  const list = start({ ...spec.props, overlay: "o1" });
  assert.equal(app.listeners, 0, "the bar alone takes the commands");
  const rows = list.draw(), row = find(rows, "hidden-tab-c");
  assert.deepEqual(rows.map((el) => el.$id), ["hidden-tab-c", "hidden-tab-d"]);
  assert.deepEqual([icon(row).$svg, icon(row).$text_color], Object.values(fileIcon("README.md", true)));
  assert.equal(row.at(-1).$accessibility_label, "Unsaved edits");
  assert.deepEqual(pictures(rows[1]), ["icons/claude.svg", "mods/workspace-chrome/spinner.svg"]);
  row.$on_click();
  assert.deepEqual(app.log.slice(-2), [["close", "o1"], ["tab.select", { id: "c" }]]);
});

await test("open-file opens the picked file in the space of the command", async () => {
  startEmpty();
  await send("open-file");
  assert.deepEqual(app.picks, [{ prompt: "Open", multiple: false }]);
  app.spaces[0].active = false;
  app.spaces[1].active = true;
  app.pick([TS]);
  await turn();
  assert.deepEqual(app.execs, [[TS, { on: null }]]);
  assert.deepEqual(opened(), [{ mod: "workbench-editor", props: { path: TS }, name: "main.ts", space: "s1" }]);
});

await test("a second open-file is ignored while the picker is open, and reopen-file still works", async () => {
  startEmpty();
  await send("open-file");
  await send("open-file");
  assert.equal(app.picks.length, 1);
  await send(`reopen-file:${JSON.stringify(MD)}`);
  assert.deepEqual(app.execs, [[MD, { on: null }]]);
  assert.deepEqual(opened(), [{ mod: "workbench-editor", props: { path: MD }, name: "README.md", space: "s1" }]);
});

await test("each notice opens its own file, also one with odd characters", async () => {
  startEmpty();
  const odd = "/repo/a:b \"c\"\n.md";
  for (const path of [odd, TS]) await send(`reopen-file:${JSON.stringify(path)}`);
  assert.deepEqual(app.execs.map(([path]) => path), [odd, TS]);
});

await test("a canceled picker opens nothing, and the next one works", async () => {
  startEmpty();
  await send("open-file");
  app.pick(null);
  await turn();
  assert.deepEqual([app.execs, app.notices], [[], []]);
  await send("open-file");
  assert.equal(app.picks.length, 2);
});

await test("errors are shown and the commands keep working", async () => {
  startEmpty();
  await send("open-file");
  app.fail(Error("No picker"));
  await turn();
  assert.deepEqual(app.notices, [{ level: "error", title: "Cannot open a file", body: "No picker" }]);
  app.missing = true;
  await send("open-file");
  app.pick([TS]);
  await turn();
  assert.equal(app.notices[1].title, "Cannot open main.ts");
  await send("reopen-file");
  await send("open-file");
  assert.equal(app.picks.length, 3);
  assert.deepEqual(opened(), []);
});

const calls = (from) => app.log.slice(from).filter(([name]) => name !== "layout.hide" && name !== "layout.show");
/** Runs a command and gives what it did. */
async function did(command) {
  const from = app.log.length;
  await send(command);
  return calls(from);
}
const closed = (log) => log.filter(([name]) => name === "tab.close").map(([, { id }]) => id);
const question = (log) => log.find(([name]) => name === "overlay")?.[1];
/** Closes tabs in the fake Herdr as the real one does. */
function apply(log) {
  for (const [name, { id }] of log) {
    if (name === "tab.close") {
      const at = app.tabs.findIndex((t) => t.id === id);
      const [gone] = app.tabs.splice(at, 1);
      if (gone.active && app.tabs.length) (app.tabs[at] ?? app.tabs.at(-1)).active = true;
    }
    if (name === "tab.select") for (const t of app.tabs) t.active = t.id === id;
  }
}
const show = (id) => apply([["tab.select", { id }]]);

await test("Close others, to the right, saved files and all", async () => {
  const ui = start();
  ui.draw();
  Object.assign(app.panes[3], { status: null, program: zsh });
  assert.deepEqual(closed(await did("close-others:b")), ["a", "c", "d"]);
  assert.deepEqual(closed(await did("close-right:b")), ["c", "d"]);
  app.shared[DIRTY] = { [fileKey(MD)]: true };
  assert.deepEqual(closed(await did("close-files")), ["a"], "an unsaved file and a terminal stay");
  app.panes[1] = { ...terminal("b", null), mod: "workbench-insights", terminal: null };
  assert.deepEqual(closed(await did("close-files")), ["a"], "Insights is no file");
  app.panes[1] = terminal("b", zsh);
  const all = await did("close-all");
  assert.deepEqual(closed(all), [], "it would close the space, so it asks");
  assert.equal(question(all).props.title, "Close 4 tabs and the space “undefined”?");
  assert.deepEqual(closed(await did(question(all).props.command.name.replace("workbench-tabs.", ""))), ["a", "b", "c", "d"]);
  await did("close-right:d");
  assert.equal(app.notices.at(-1).title, "No tab to close at the right");
});

await test("a close asks before it stops a working agent or a program, not an idle agent", async () => {
  const ui = start();
  ui.draw();
  let log = await did("close:d");
  assert.deepEqual(closed(log), []);
  assert.deepEqual([question(log).mod, question(log).props.lines, question(log).props.destructive], ["workbench-confirm", ["Claude Code is working"], true]);
  app.panes[3].status = "idle";
  assert.deepEqual(closed(await did("close:d")), ["d"]);
  log = await did("close-others:a");
  assert.deepEqual(question(log).props.lines, ["Claude Code is idle"], "many tabs at once ask about it");
  assert.match(question(log).props.detail, /“Saved sessions” can resume an idle Claude Code, Codex or Antigravity agent/);
  app.panes[3].status = null;
  assert.deepEqual(question(await did("close:d")).props.lines, ["Claude Code has not reported its state"], "it can work");
  assert.equal(question(await did("close-pane:p-d")).mod, "workbench-confirm");
  app.panes[3].status = "idle";
  app.panes[1].program = { key: "npm", name: "npm", shell: false, agent: false };
  assert.deepEqual(question(await did("close:b")).props.lines, ["npm is running"]);
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: "working" }];
  assert.deepEqual(question(await did("close:d")).props.lines, ["1 sub-agent is working for Claude Code"]);
  // A server that the agent started ends with it, and reports no status. A shell at its prompt has no work.
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: null, program: zsh }, { address: "s2", parent: "s1", state: "live", status: null, name: "npm run dev" }];
  assert.deepEqual(question(await did("close:d")).props.lines, ["npm run dev, which Claude Code started, is running"]);
  // One that outlives its parent goes on, so the close does not stop it.
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: "idle" }, { address: "s3", parent: "t-d", state: "live", status: "working", die_with_parent: false }];
  assert.deepEqual(closed(await did("close:d")), ["d"]);
});

await test("a late answer closes only the work that the question named", async () => {
  start().draw();
  const answer = (log) => question(log).props.command.name.replace("workbench-tabs.", "");
  app.panes[3].status = "idle";
  const old = answer(await did("close-others:a"));
  app.panes[3].status = "working";
  const again = await did(old);
  assert.deepEqual([closed(again), question(again).props.lines], [[], ["Claude Code is working"]]);
  assert.deepEqual(closed(await did(answer(again))), ["b", "c", "d"], "the same work needs no third question");
  const one = answer(await did("close:d"));
  app.tabs.splice(0, 3);
  assert.match(question(await did(one)).props.title, / and the space /);
});

await test("a middle click and the × of another tab close it, and a pinned tab stays", async () => {
  const ui = start();
  ui.draw();
  const el = ui.tab("c");
  assert.equal(find(el, "close-c"), undefined);
  el.$on_hover(true, cx);
  find(ui.tab("c"), "close-c").$on_click({}, cx);
  assert.deepEqual(app.log.at(-1), ["tab.close", { id: "c", confirmed: true }]);
  await did("pin:c");
  const before = app.log.length;
  assert.equal(find(ui.tab("c"), "close-c").$accessibility_label, "Unpin tab");
  await did("close:c");
  assert.equal(app.notices.at(-1).title, "This tab is pinned");
  Object.assign(app.panes[3], { status: null, program: zsh });
  assert.deepEqual(closed(await did("close-all")), ["a", "b", "d"]);
  assert.deepEqual(closed(app.log.slice(before)), ["a", "b", "d"]);
});

await test("the middle button closes the tab on which it goes down and up", () => {
  const ui = start();
  ui.tab("c").$on_mouse_down_middle({}, cx);
  ui.tab("a").$on_mouse_up_middle({}, cx);
  assert.deepEqual(closed(app.log), []);
  ui.tab("c").$on_mouse_down_middle({}, cx);
  ui.tab("c").$on_mouse_up_middle({}, cx);
  assert.deepEqual(closed(app.log), ["c"]);
});

await test("a press on the × of another tab does not show that tab", () => {
  const ui = start();
  ui.tab("c").$on_hover(true, cx);
  close(ui.tab("a")); // the active one keeps its own
  find(ui.tab("c"), "close-c").$on_mouse_down_left({}, cx);
  ui.tab("c").$on_mouse_up_left({}, cx);
  assert.deepEqual(app.log.filter(([name]) => name === "tab.select"), []);
});

await test("a press on the × that ends outside the row leaves the next click alone", () => {
  const ui = start();
  close(ui.tab("a")).$on_mouse_down_left({}, cx);
  ui.tab("c").$on_mouse_down_left({ click_count: 1 }, cx);
  ui.tab("c").$on_mouse_up_left({}, cx);
  assert.deepEqual(app.log.at(-1), ["tab.select", { id: "c" }]);
});

await test("a preview has a slanted name, and a double click keeps it", () => {
  app.shared["workbench-editor.preview"] = { s1: fileKey(MD) };
  const ui = start(), slanted = (id) => all(ui.tab(id)).some((el) => "$italic" in el);
  assert.deepEqual(["a", "c"].map(slanted), [false, true]);
  ui.tab("c").$on_mouse_down_left({ click_count: 2 }, cx);
  assert.equal(slanted("c"), false);
  assert.equal(app.log.some(([name]) => name === "tab.rename"), false);
});

await test("a pinned preview is no preview any more, so the next one does not close it", async () => {
  start();
  const tab = app.tabs.find((t) => app.panes.some((p) => p.tab === t.id && p.mod === "workbench-editor")), { name } = app.panes.find((p) => p.tab === tab.id);
  app.shared["workbench-editor.preview"] = { s1: name };
  await did(`pin:${tab.id}`);
  assert.deepEqual(app.shared["workbench-editor.preview"], {});
});

await test("pinned tabs move to the left and stay there", async () => {
  const ui = start();
  ui.draw();
  assert.deepEqual(await did("pin:c"), [["tab.move", { id: "c", index: 1 }]]);
  app.tabs.unshift(app.tabs.splice(2, 1)[0]);
  app.tabs.forEach((t, i) => { t.index = i + 1; });
  assert.deepEqual(await did("move-left:a"), [], "not among the pinned ones");
  assert.deepEqual(await did("move-right:a"), [["tab.move", { id: "a", index: 3 }]]);
  assert.deepEqual(await did("pin:c"), [["tab.move", { id: "c", index: 1 }]]);
  assert.deepEqual(app.shared["workbench-tabs.pinned"], {});
  app.shared["workbench-tabs.pinned"] = { a: true, c: true };
  assert.deepEqual(await did('pin:["a","c"]'), [["tab.move", { id: "c", index: 2 }], ["tab.move", { id: "a", index: 2 }]], "c a becomes c a");
});

await test("after a close, the tab that was shown before comes back", async () => {
  const ui = start();
  for (const id of ["c", "a", "d", "b"]) { show(id); ui.draw(); }
  app.panes[3].status = "idle";
  assert.deepEqual(await did("close"), [["tab.select", { id: "d" }], ["tab.close", { id: "b", confirmed: true }]]);
});

await test("Ctrl+Tab goes to the latest tab, and again to older ones", async () => {
  const ui = start(), now = Date.now;
  let time = 1e6;
  Date.now = () => time;
  try {
    for (const id of ["c", "b", "a"]) { show(id); ui.draw(); }
    const press = async (command) => { const log = await did(command); apply(log); ui.draw(); return log[0][1].id; };
    assert.deepEqual([await press("recent-next"), await press("recent-next")], ["b", "c"]);
    assert.equal(await press("recent-previous"), "b");
    time += 5000;
    assert.deepEqual([await press("recent-next"), await press("recent-next")], ["a", "c"], "a later press starts at the last two tabs");
  } finally {
    Date.now = now;
  }
});

await test("Back and Forward follow the shown tabs and skip a closed one", async () => {
  const ui = start();
  for (const id of ["a", "b", "c", "d"]) { show(id); ui.draw(); }
  const press = async (command) => { const log = await did(command); apply(log); ui.draw(); return log[0]?.[1].id; };
  assert.deepEqual([await press("back"), await press("back")], ["c", "b"]);
  assert.equal(await press("forward"), "c");
  apply([["tab.close", { id: "b" }]]);
  ui.draw();
  assert.equal(await press("back"), "a");
  assert.equal(await press("back"), undefined);
});

await test("Reopen brings back a file, a shell and an agent, not a moved terminal", async () => {
  const ui = start();
  Object.assign(app.panes[1], { cwd: "/repo/sub" });
  ui.draw();
  for (const id of ["a", "b", "d"]) { apply([["tab.close", { id }]]); ui.draw(); }
  const [[resume]] = await did("reopen-closed"), { terminal: id, time } = JSON.parse(resume.replace("workbench-spaces.reopen-closed:", ""));
  assert.ok(id === "t-d" && Date.now() - time < 5000, "the session of this tab, not the last one");
  assert.deepEqual(await did("reopen-closed"), [["tab.new", { space: "s1", folder: "/repo/sub" }]]);
  await did("reopen-closed");
  assert.deepEqual(app.execs, [[TS, { on: null }]]);
  await did("reopen-closed");
  assert.equal(app.notices.at(-1).title, "No closed tab to reopen");
  apply([["tab.close", { id: "c" }]]);
  const moved = start();
  app.tabs.push(tab("e", "1", { named: false }));
  app.panes.push(terminal("e", zsh));
  moved.draw();
  apply([["tab.close", { id: "e" }]]);
  moved.draw();
  app.terminals = [{ address: "t-e", state: "live" }];
  await did("reopen-closed");
  assert.equal(app.notices.at(-1).title, "No closed tab to reopen");
});

await test("Reopen brings back a closed preview, but not one that the next preview replaced", async () => {
  const ui = start();
  app.shared["workbench-editor.preview"] = { s1: fileKey(MD) };
  ui.draw();
  apply([["tab.close", { id: "c" }]]);
  ui.draw();
  await did("reopen-closed");
  assert.deepEqual(app.execs, [[MD, { on: null }]]);
  // The next preview replaces the one in tab a, as Herdr does it: a new pane without a name, in a tab at the end.
  app.panes = app.panes.filter((p) => p.tab !== "c");
  app.shared["workbench-editor.opening"] = null;
  app.shared["workbench-editor.preview"] = { s1: fileKey(TS) };
  ui.draw();
  app.onRun = (name, args) => {
    if (name === "tab.new") {
      app.tabs.push(tab("n", args.name));
      app.panes.push({ ...file("n", "/x"), pane: "p-n", name: null });
    }
    if (name === "pane.rename") app.panes.find((p) => p.pane === args.pane).name = args.name;
    if (name === "tab.close") app.panes = app.panes.filter((p) => p.tab !== args.id);
    if (name === "tab.close") apply([[name, args]]);
    ui.draw(); // each change draws the bar
  };
  await send(`open:${JSON.stringify({ path: "/repo/next.ts", preview: true })}`);
  for (let i = 0; i < 10; i++) { ui.draw(); await turn(); }
  app.onRun = null;
  assert.deepEqual(app.tabs.map((t) => t.id), ["b", "d", "n"], "tab a is replaced");
  await did("reopen-closed");
  assert.equal(app.notices.at(-1)?.title, "No closed tab to reopen");
});

await test("two tabs that others replaced before the bar draws once do not come back, and a tab that opened unseen is not the last one shown", async () => {
  const ui = start();
  for (const id of ["b", "a"]) { show(id); ui.draw(); }
  for (const id of ["c", "d"]) {
    replaceTab(id);
    apply([["tab.close", { id }]]);
    app.tabs.push(tab(`new-${id}`, "x"));
  }
  ui.draw();
  await did("reopen-closed");
  assert.equal(app.notices.at(-1)?.title, "No closed tab to reopen");
  assert.deepEqual(await did("recent-next"), [["tab.select", { id: "b" }]]);
});

await test("Reopen works after its space closed, and stays on the machine of the tab", async () => {
  const reopen = async (machine, left) => {
    const ui = start();
    app.tabs.splice(0, Infinity, tab("b", "1", { named: false }));
    app.panes = [terminal("b", zsh, { cwd: "/work" })];
    app.spaces = [{ id: "s1", machine, active: true, tabs: app.tabs }];
    ui.draw();
    app.spaces = [];
    ui.draw();
    app.spaces = left;
    return did("reopen-closed");
  };
  const near = { id: "s3", machine: null, active: false, tabs: [] }, far = { id: "vps/s", machine: "vps", active: true, tabs: [] };
  assert.deepEqual(await reopen(null, [far, near]), [["tab.new", { space: "s3", folder: "/work" }]]);
  assert.deepEqual(await reopen(null, [far]), [["space.new", { folder: "/work" }]]);
  assert.deepEqual(await reopen("vps", [near]), [], "a machine that went offline closed nothing");
  // A list that is empty for a moment closed nothing either.
  const ui = start(), tabs = Array.from({ length: 25 }, (_, i) => tab(`n${i}`, "1", { named: false }));
  const see = (list) => { app.spaces = [{ id: "s1", active: true, tabs: list }]; ui.draw(); };
  app.panes = [...tabs, tab("gone", "1")].map(({ id }) => terminal(id, zsh, { cwd: `/${id}` }));
  see([...tabs, tab("gone", "1", { named: false })]);
  see(tabs);
  app.spaces = [];
  ui.draw();
  see(tabs);
  assert.equal((await did("reopen-closed"))[0][1].folder, "/gone");
});

await test("Cmd and Shift mark tabs, and the menu closes the marked ones", () => {
  const ui = start();
  const click = (id, modifiers) => { ui.tab(id).$on_mouse_down_left({ click_count: 1, modifiers }, cx); ui.tab(id).$on_mouse_up_left({ modifiers }, cx); };
  ui.draw();
  click("c", { platform: true });
  assert.deepEqual(ui.view.group("c"), ["a", "c"]);
  click("d", { shift: true });
  assert.deepEqual(ui.view.group("d"), ["c", "d"]);
  assert.deepEqual(ui.view.group("a"), ["a"], "a tab without a mark is alone");
  const menu = start({ menu: ["c", "d"], overlay: "o1" }).draw();
  assert.ok(words(menu).includes("Close 2 tabs"));
  all(menu).find((el) => el.$accessibility_label === "Close 2 tabs").$on_click();
  assert.deepEqual(app.log.slice(-2), [["close", "o1"], ['workbench-tabs.close:["c","d"]']]);
  click("b", {});
  assert.deepEqual(ui.view.group("c"), ["c"]);
});

await test("the menu of a tab has what fits it", () => {
  const labels = (props) => all(start({ ...props, overlay: "o" }).draw()).map((el) => el.$accessibility_label).filter(Boolean);
  const file = labels({ menu: ["a"] });
  for (const label of ["Close", "Close others", "Close to the right", "Close saved files", "Close all", "Pin", "Rename", "Split right", "Copy path", "Copy relative path", "Reveal in Finder", "Show in Files"]) assert.ok(file.includes(label), label);
  assert.ok(!file.some((label) => label.startsWith("Join")), "a file has no terminal to move");
  assert.ok(labels({ menu: ["b"] }).includes("Join the tab at the left"));
  assert.ok(!labels({ menu: ["d"] }).includes("Close to the right"));
  app.terminals = [{ address: "t-b", state: "live" }];
  assert.deepEqual(labels({ tab: "pane", target: { pane: "p-b", terminal: "t-b" } }), ["Rename", "Split right", "Split down", "Send right-clicks to pane", "Close pane"]);
  // A tab that just opened has no pane for a moment, and is no saved file.
  app.panes = app.panes.filter((p) => !p.mod);
  assert.ok(!labels({ menu: ["b"] }).includes("Close saved files"));
});

await test("a pane gets its own tab and a tab joins its neighbor", async () => {
  start().draw();
  app.panes.push(terminal("b", claude, { pane: "p-b2", terminal: "t-b2" }));
  // As in Herdr, the pane goes a moment after the command, and a terminal that still has one gets no other.
  app.onRun = (name, { terminal: id } = {}) => {
    const pane = app.panes.find((p) => p.terminal === id);
    if (name === "terminal.park") setImmediate(() => { app.panes = app.panes.filter((p) => p !== pane); });
    if (name === "terminal.keep" && !pane) setImmediate(() => { app.panes.push(terminal("new", claude, { terminal: id })); });
  };
  const moved = async (command) => {
    const from = app.log.length;
    await send(command);
    for (let i = 0; i < 10; i++) await turn();
    return calls(from);
  };
  assert.deepEqual(await moved("own-tab:p-b2"), [["tab.select", { id: "b" }], ["terminal.park", { terminal: "t-b2" }], ["terminal.keep", { terminal: "t-b2", place: "tab" }]]);
  assert.deepEqual(await moved("join:d"), [["tab.select", { id: "c" }], ["terminal.park", { terminal: "t-d" }], ["terminal.keep", { terminal: "t-d", place: "right" }]]);
  assert.ok(["t-b2", "t-d"].every((id) => app.panes.some((p) => p.terminal === id)), "each has a pane again");
  assert.deepEqual(await moved("join:a"), []);
  // A slow machine still gets the second command, and a pane in another space moves there.
  const { onRun } = app;
  app.spaces[1].tabs = [tab("z", "1", { named: false, active: true })];
  app.panes.push(terminal("z", claude), terminal("z", claude, { pane: "p-z2", terminal: "t-z2" }));
  app.onRun = (name, args) => {
    if (name === "tab.select") app.spaces.forEach((s) => { s.active = s.tabs.some((t) => t.id === args.id); });
    else if (name === "terminal.park") app.slow = [100, () => onRun(name, args)];
    else onRun(name, args);
  };
  const from = app.log.length;
  await send("own-tab:p-z2");
  for (let i = 0; i < 300; i++) {
    if (app.slow && !app.slow[0]--) app.slow[1]();
    await turn();
  }
  assert.deepEqual([calls(from), app.spaces[1].active], [[["tab.select", { id: "z" }], ["terminal.park", { terminal: "t-z2" }], ["terminal.keep", { terminal: "t-z2", place: "tab" }]], true]);
  app.slow = null;
  assert.equal(label(tab("new", "t-d"), terminal("new", zsh, { terminal: "t-d" })), "zsh", "the ID of a terminal is no name");
  app.onRun = null;
});

await test("paths go to the clipboard and Finder shows the file", async () => {
  start().draw();
  await did("copy-path:a");
  assert.equal(app.copied, TS);
  await did("copy-relative-path:a");
  await turn();
  assert.equal(app.copied, "main.ts");
  await did("reveal:a");
  assert.deepEqual(app.execs.at(-1), ["open", "-R", TS]);
});

await test("Show in Files opens the panel first", async () => {
  const bar = panels("files", true);
  start({ workbench: true }).draw();
  bar.commands();
  app.onRun = () => {}; // let the wait go on
  const sent = [];
  await send("show-in-files:a");
  for (let i = 0; i < 10; i++) {
    sent.push(...bar.apply());
    await turn();
  }
  assert.deepEqual(sent, [["layout.show", { id: "panel" }]]);
  await send("show-in-files:a");
  assert.deepEqual(app.log.at(-1), ["workbench-files.reveal"], "an open panel needs no wait");
  app.onRun = null;
});

await test("focus mode hides the sidebar and the panel, then brings both back", async () => {
  const bar = panels("files"), ui = start({ workbench: true });
  app.layout.children.push({ id: "sidebar", size: { px: 268 } });
  ui.draw();
  app.log = [];
  await send("focus-mode");
  assert.deepEqual(app.log.filter(([name]) => name === "layout.hide").map(([, { id }]) => id), ["sidebar", "panel"]);
  bar.apply();
  app.layout.children.at(-1).hidden = true;
  app.log = [];
  await send("focus-mode");
  assert.deepEqual(app.log.filter(([name]) => name === "layout.show").map(([, { id }]) => id), ["sidebar", "panel"]);
  // Another space shows its panel while the sidebar is still hidden.
  bar.apply();
  app.shared["workbench-tabs.focus"] = { sidebar: true, panels: [] };
  await send("focus-mode");
  assert.equal(app.shared["workbench-tabs.focus"].sidebar, true);
});

await test("find opens the finder at the top middle, and open sends its file to a tab", async () => {
  start().draw();
  const [[, spec]] = await did("find");
  assert.deepEqual([spec.mod, spec.at, spec.width, spec.props], ["workbench-find", { x: 180, y: 40 }, 640, { start: "" }]);
  assert.deepEqual((await did("find-text:a:b"))[0][1].props, { start: "%a:b" });
  await send(`open:${JSON.stringify({ path: TS, on: null, preview: true })}`);
  await turn();
  assert.deepEqual(app.log.at(-1), ["pane.focus", { pane: `p-${TS}` }]);
});

const { KEYS, planKeys } = await import("../../herdr-app/mods/repo-tabs/keys.js");
const SHIPPED = { global: { "cmd-t": "tab.new", "cmd-p": "mod.open:picker", "cmd-w": "tab.close", "ctrl-tab": "tab.next", "ctrl-shift-tab": "tab.prev", "cmd-shift-w": "pane.close" }, terminal: { "alt-left": "send:\u001bb" } };

await test("the VS Code keys take only free keys and those as Herdr ships them", () => {
  const all = planKeys(JSON.stringify(SHIPPED)), file = JSON.parse(all.text);
  assert.deepEqual([all.added.length, all.kept], [KEYS.length, []]);
  assert.deepEqual([file.terminal, file.global, file["layout:workbench"]["cmd-p"]], [SHIPPED.terminal, SHIPPED.global, "workbench-tabs.find"], "other layouts keep the keys of Herdr");
  assert.deepEqual(planKeys(all.text).added, [], "a second time changes nothing");
  // The user's own keys, also with the modifiers in another order, stay.
  const own = planKeys(JSON.stringify({ global: { ...SHIPPED.global, "cmd-p": "app.palette", "shift-cmd-f": { command: "terminal.search" }, "cmd-k": "terminal.clear" } }));
  assert.deepEqual(own.kept, ["cmd-p: app.palette", "shift-cmd-f: terminal.search", "cmd-k: terminal.clear"]);
  assert.ok(!own.added.some((keys) => /^cmd-(p|k .*|shift-f)$/.test(keys)));
  assert.equal(JSON.parse(own.text)["layout:workbench"]["cmd-shift-f"], undefined);
  assert.deepEqual(planKeys(JSON.stringify({ global: { "cmd-T": "tab.new" }, "layout:workbench": { "cmd-w": "tab.close" } })).kept, ["cmd-w: tab.close", "cmd-T: tab.new"], "a capital letter is a key with Shift");
  assert.deepEqual(planKeys(JSON.stringify({ global: SHIPPED.global, terminal: { "cmd-w": "send:x", "cmd-k": "terminal.clear" } })).kept.sort(), ["cmd-k: terminal.clear", "cmd-w: send:x"], "a key of the terminal wins there");
  assert.throws(() => planKeys("// mine\n{}"));
  // One press hides each two-step key that starts with it.
  const steps = planKeys(JSON.stringify({ global: SHIPPED.global, terminal: { "shift-cmd-e x": "send:x" }, "layout:workbench": { "cmd-w y": "mine" } }));
  assert.deepEqual(steps.kept, ["cmd-w y: mine", "shift-cmd-e x: send:x"]);
  assert.ok(!steps.added.includes("cmd-shift-e") && !steps.added.includes("cmd-w") && steps.added.includes("cmd-shift-w"));
});

await test("the menu shows the key of the Workbench layout, not the global one that it replaces", async () => {
  const { shortcut } = await import("../../herdr-app/shared/shortcut.js");
  const bind = (section, keys, action) => ({ section, keys, action });
  app.keys = [bind("global", "cmd-w", "tab.close"), bind("global", "cmd-t", "tab.new"), bind("layout:other", "cmd-j", "workbench-tabs.pin"), bind("layout:workbench", "cmd-w", "workbench-tabs.close")];
  assert.deepEqual(["workbench-tabs.close", "tab.close", "tab.new", "workbench-tabs.pin"].map(shortcut), ["⌘W", "", "⌘T", ""]);
  app.keys = null;
});

await test("the keys change only after the question, with a copy of the old file", async () => {
  start().draw();
  const text = JSON.stringify(SHIPPED);
  app.disk = { "/app/keys.json": text };
  app.log = [];
  await send("use-keys");
  await turn();
  const [[, spec]] = app.log;
  assert.deepEqual([spec.mod, spec.props.command, spec.props.destructive], ["workbench-confirm", { name: "workbench-tabs.use-keys-now" }, false]);
  assert.equal(app.disk["/app/keys.json"], text);
  await send("use-keys-now");
  await turn();
  assert.equal(app.disk["/app/keys.json.before-vscode"], text);
  assert.equal(JSON.parse(app.disk["/app/keys.json"])["layout:workbench"]["cmd-w"], "workbench-tabs.close");
  // A second copy does not replace the first, and the question names it.
  const later = JSON.stringify({ global: { ...SHIPPED.global, "cmd-j": "mine" } });
  app.disk["/app/keys.json"] = later;
  await send("use-keys");
  await turn();
  assert.match(app.log.at(-1)[1].props.detail, /stays in keys\.json\.before-vscode-2\.$/);
  await send("use-keys-now");
  await turn();
  assert.deepEqual([app.disk["/app/keys.json.before-vscode"], app.disk["/app/keys.json.before-vscode-2"]], [text, later]);
  app.disk = { "/app/keys.json": "{ mine" };
  await send("use-keys");
  await turn();
  assert.match(app.notices.at(-1).body, /nothing changed/);
});

await test("a bad list stops no later command", async () => {
  start().draw();
  await did("close:[");
  assert.equal(app.notices.at(-1).title, "That did not work");
  assert.deepEqual(closed(await did("close:a")), ["a"]);
});

console.log(`herdr-app workbench-tabs: ${cases} cases passed`);
