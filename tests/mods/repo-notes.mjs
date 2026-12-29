#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { scratch as temp } from "./support/scratch.mjs";

// Drive the Workbench blocks through their buttons and native editors.
const app = globalThis.notesApp = {};
globalThis.window = { viewport_size: () => ({ width: app.width, height: app.height }) };
const storage = new Map();
globalThis.localStorage = {
  get length() { return storage.size; },
  key: (i) => [...storage.keys()][i] ?? null,
  getItem(key) {
    if (app.readError) throw Error("Cannot read notes");
    if (key === "stack") app.stackReads++;
    return storage.get(key) ?? app.missing;
  },
  setItem(key, value) {
    if (app.writeError === true || app.writeError === key) throw Error("Disk full");
    app.writes.push({ key, bytes: Buffer.byteLength(value) });
    storage.set(key, value);
  },
  removeItem(key) { storage.delete(key); },
  flush: () => app.flush?.(),
};
const host = `
  const app = globalThis.notesApp;
  export class View {}
  export const div = () => new Proxy([], {
    get: (row, key, self) => key in row || key === "then" ? row[key] : (arg, fn) => {
      if (key === "child" || key === "content" || key === "trigger") row.push(arg);
      if (key === "on_hover") row.hovered = arg;
      if (key === "disabled") row.off = arg;
      if (key === "children") row.push(...arg);
      if (key === "id") row.name = arg;
      if (key === "tooltip") row.tip = arg;
      if (key === "on_click") row.click = arg;
      if (key === "on_key_down") row.keyDown = arg;
      if (key === "on_mouse_down_out") row.outside = arg;
      if (key === "track_focus") row.handle = arg;
      if (key === "aria_selected") row.selected = arg;
      if (key === "selected") row.open = arg;
      if (key === "focus") { const ring = div(); arg(ring); row.ring = ring.border; }
      if (key === "border_color") row.border = arg;
      if (key === "w") row.width = arg;
      if (key === "h") row.height = arg;
      if (key === "line_height" && Object(row[0]) === row[0]) row[0].lineHeight = arg;
      if (key === "max_h") row.bound = arg;
      if (key === "max_w") row.most = arg;
      if (key === "overflow_y_scroll" || key === "overflow_y_scrollbar") row.scrollMode = key;
      if (key === "on_size_change") row.resize = arg;
      if (key === "bg") row.surface = arg;
      if (key === "accessibility_label") row.label = arg;
      if (key === "when" && arg) fn(self);
      return self;
    },
  });
  export const h_flex = div, v_flex = div, svg = (path) => div().id(path), Button = { new: (id) => div().id(id) };
  export const Popup = { new: (id, trigger) => div().id(id).child(trigger) }, HoverCard = Button;
  function state(value) {
    if (app.rendering) throw Error("Cannot create native state during render");
    return value;
  }
  export const ScrollHandle = { new: () => state({
    scroll_to_item: (index) => { app.revealed = index; },
    release() { this.released = true; },
  }) };
  export const EditorState = { new: ({ value = "" }) => state({
    value: () => value,
    set_value(text) { value = text; },
    on(event, fn) { this[event] = fn; },
    edit(text, cx) { value = text; this.change({}, cx); },
    focus() { app.focus = this; },
    blur() { if (app.focus === this) app.focus = null; },
    set_auto_grow() {},
    release() { this.released = true; },
  }) };
  export const Editor = { new: (state) => div().child(state) };
  export const Input = Editor, InputState = EditorState, Textarea = Editor, TextareaState = EditorState;
  export const theme = () => ({ selected: "#sel", accent: "#acc" }), props = () => app.props, checking = () => app.checking;
  export const home = () => app.home, appHome = () => app.home + "/herdr-app";
  export const readTextFile = (...args) => app.read(...args), writeTextFile = (...args) => app.write(...args);
  export const agents = () => [], terminals = () => app.terminals, machines = () => [{ name: null, layout: "ready" }];
  export const layout = () => ({ children: [app.sidebar, app.panel, app.tools, { id: "rail", size: { px: 36 } }] });
  export const settings = () => ({ zoom: app.zoom });
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
  export const notify = (note) => app.notices.push(note);
  export const run = (...args) => app.commands.push(args);
  export const openOverlay = () => { throw Error("Nothing here opens an overlay"); };
  export const nextCommand = () => new Promise(resolve => { app.send = resolve; });
  export const spaces = () => [{ id: app.space, active: true, machine: app.machine, tabs: app.tabs }];
  export const panes = () => [app.pane, ...app.others], focused = () => app.pane;
  export const exec = (...args) => app.exec(...args);
`;
const source = (text) => ({ url: `data:text/javascript,${encodeURIComponent(text)}`, shortCircuit: true });
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name) ? source(host) : next(name, ctx),
});
const { default: Notes } = await import("../../herdr-app/mods/repo-notes/main.js");
const { noteDate } = await import("../../herdr-app/mods/repo-notes/recent.js");

// Each test has its own home. The commands for the notes folder run for real.
const command = (name, args) => new Promise((resolve) => {
  const env = { PATH: process.env.PATH, HOME: app.home };
  execFile(name, args, { env, cwd: app.home }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) || 1 : 0, stdout, stderr }));
});

const tasks = [];
const cx = {
  notify() { app.redraws++; }, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); },
  sleep: async () => app.sleep?.(),
  focus_handle: () => ({ focus() { app.focus = this; } }),
};
async function until(done) {
  for (let i = 0; !done(); i++) {
    if (i > 400) assert.fail("It took too long");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
async function settle() {
  while (tasks.length) await Promise.all(tasks.splice(0));
}
function delayFirstFlush() {
  const gate = Promise.withResolvers();
  const stats = { calls: 0, active: 0, peak: 0, finish: gate.resolve };
  app.flush = async () => {
    stats.peak = Math.max(stats.peak, ++stats.active);
    if (++stats.calls === 1) await gate.promise;
    stats.active--;
  };
  return stats;
}
function block(part) {
  app.props = { part };
  const view = new Notes();
  // The rail listens for commands for its lifetime. Don't wait for it to close.
  view.init(app.props, part === "rail" ? { ...cx, spawn(fn) { fn(cx); } } : cx);
  const draw = view.render.bind(view);
  view.render = (cx) => {
    app.rendering = true;
    try { return draw(cx); } finally { app.rendering = false; }
  };
  return view;
}
const element = (row, id) => row.name === id ? row : row.filter(Array.isArray).map((child) => element(child, id)).find(Boolean);
const fields = (row) => row.flat(Infinity).filter((v) => v?.edit);
const values = (row) => fields(row).map((input) => input.value());
const label = (row) => row.flat(Infinity).filter((v) => typeof v === "string").join(" ");
async function render(view) {
  view.render(cx);
  await settle();
  return view.render(cx);
}
let cases = 0;
async function test(name, fn) {
  storage.clear();
  const home = join(temp, `home ${cases}`); // the folder's name has a space
  mkdirSync(join(home, "herdr-app"), { recursive: true });
  Object.assign(app, {
    home,
    read: async (path) => {
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
      } catch (e) {
        if (e.code === "ENOENT") return null;
        if (e.code === "EISDIR") throw Error("Not a regular file");
        throw e.code === "ERR_ENCODING_INVALID_ENCODED_DATA" ? Error("stream did not contain valid UTF-8") : e;
      }
    },
    pane: { pane: "p", terminal: "t", tab: "a", focused: true, cwd: "/repo/main/src", branch: "main" }, others: [],
    tabs: [{ id: "a", name: "zsh", active: true }], width: 1720, height: 690, zoom: 1, focus: null, revealed: null, tools: { id: "repo-tools", size: { px: 208 } },
    sidebar: { id: "sidebar", size: { px: 363 } }, panel: { id: "panel", hidden: true, children: [{ id: "panel-body", active: "files", children: ["files", "changes", "sharpen"].map((id) => ({ id })) }] },
    terminals: [], commands: [], notices: [], shared: {}, machine: null, space: "s1", checking: false, readError: false, writeError: false, flush: null,
    missing: null, writes: [], redraws: 0, stackReads: 0, sleep: null,
    exec: async (cmd, args, { cwd } = {}) => {
      if (cmd !== "env") return command(cmd, args);
      assert.deepEqual([cmd, args], ["env", ["LC_ALL=C", "git", "rev-parse", "--show-toplevel"]]);
      return { code: 0, stdout: cwd.replace(/\/src$/, "") + "\n" };
    },
  });
  await fn();
  await settle();
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}

await test("Notes opens the recent list with New note first, and Enter then opens a new note", async () => {
  addNote("a.md", "# Alpha");
  const rail = block("rail"), menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Alpha"]);
  assert.deepEqual([element(menu, "recent-list")[0].selected, app.commands], [true, []]);
  const before = readdirSync(join(app.home, "herdr-app", "notes"));
  fields(menu)[0].submit({}, cx);
  await until(() => app.commands.length);
  assert.equal(element(rail.render(cx), "recent-notes"), undefined);
  const [name, args] = app.commands[0];
  assert.equal(name, "tab.new");
  assert.deepEqual([args.mod, args.name, args.space], ["workbench-editor", "New note", "s1"]);
  assert.match(args.props.path, /\/notes\/\d{4}-\d\d-\d\d-\d{6}\.md$/);
  assert.ok(args.props.path.startsWith(app.home));
  assert.deepEqual(readdirSync(join(app.home, "herdr-app", "notes")), before, "only the first character makes the file");
  tasks.length = 0; // openNote waits for a tab that this test does not open
});

await test("only the measured toolbar width is reserved, even after a zoom change", async () => {
  const tools = block("tools");
  const measure = (width) => element(tools.render(cx), "toolbar-buttons").resize({ width }, cx);
  measure(162.5);
  assert.deepEqual(app.commands, [["layout.resize", { id: "repo-tools", px: 163 }]]);
  app.tools.size.px = 163;
  app.zoom = 1.25;
  measure(203.125);
  assert.equal(app.commands.length, 1, "an unchanged width does not cause a resize loop");
});

// The bar as rows of [id, visible name].
const bar = (view) => element(view.render(cx), "toolbar-buttons").map((el) => [el.name, label(el)]);
const IDS = ["panel-files", "panel-changes", "workbench-finish"], NAMES = ["Files", "Changes", "main"];
/** The buttons of the rail, and the gap between its two groups as null. */
const railRow = (view) => element(view.render(cx), "rail").map((el) => el.name === "recent-popup" ? el[0] : el.name === "quick-sharpen-card" ? element(el, "panel-sharpen") : "name" in el ? el : null);
const railButtons = (view) => railRow(view).filter(Boolean);
/** What the rail shows as open: by its color, by the bar at the edge and to a screen reader. */
function active(view) {
  return railButtons(view).flatMap((el) => {
    const marks = ["surface" in el && el.surface === "#sel", Boolean(element(el, `${el.name}-open`)), el.open];
    assert.equal(new Set(marks).size, 1, `${el.name}: ${marks}`);
    return el.open ? [el.name] : [];
  });
}
/** The icon has its file, and the ones of this repo are there. */
function hasIcon(el, icon) {
  assert.ok(element(el, `mods/${icon}`), icon);
  if (icon.startsWith("workbench-")) {
    const file = icon.replace(/^workbench-prompt-/, "prompt-").replace(/^workbench-/, "repo-");
    assert.ok(existsSync(new URL(`../../herdr-app/mods/${file}`, import.meta.url)), icon);
  }
}

await test("the rail has Visuals, Checks, Sharpen, Sources and Connections at the top, and Notes, Stickies and Insights at the bottom", () => {
  const rail = block("rail");
  assert.deepEqual(railRow(rail).map((el) => el?.label ?? null), ["Visuals", "Checks", "Sharpen", "Sources", "Connections", null, "Notes", "Stickies", "Insights"]);
  const icons = ["workbench-visuals/visuals.svg", "workbench-checks/checks.svg", "workbench-sharpen/pencil.svg", "workbench-sources/layers.svg", "workbench-connections/plug.svg", "workspace-chrome/file-text.svg", "workbench-notes/sticky-note.svg", "workbench-prompt-insights/chart.svg"];
  railButtons(rail).forEach((el, i) => hasIcon(el, icons[i]));
  app.shared["workspace.panels"] = [];
  assert.equal(railButtons(rail).length, 8, "the shared list hides no button of the rail");
});

await test("each icon of the rail has a tooltip, a name for a screen reader, 28 px and a ring for the keyboard", () => {
  for (const el of railButtons(block("rail"))) {
    assert.deepEqual([el.label, label(el), el.width, el.height], [el.name === "panel-sharpen" ? "Sharpen" : el.tip, "", 28, 28], el.name);
    assert.deepEqual([el.border, el.ring], ["#00000000", "#acc"], "the ring is not the mark of an open panel");
  }
});

await test("the top bar has only Files, Changes and the branch menu, each with its icon, name, tooltip and accessibility label", () => {
  const tools = block("tools"), row = element(tools.render(cx), "toolbar-buttons");
  assert.deepEqual(bar(tools), IDS.map((id, i) => [id, NAMES[i]]));
  ["files/file.svg", "workbench-tabs/changes.svg", "workspace-chrome/git-branch.svg"].forEach((icon, i) => hasIcon(row[i], icon));
  assert.match(readFileSync(new URL("../../herdr-app/mods/repo-tabs/changes.svg", import.meta.url), "utf8"), /stroke-width="2"/);
  for (app.width of [1720, 700]) {
    const buttons = [...element(tools.render(cx), "toolbar-buttons")];
    assert.deepEqual(buttons.map((el) => el.tip), ["Files", "Changes", "Commit or push main\n/repo/main/src"]);
    assert.deepEqual(buttons.map((el) => el.label), buttons.map((el) => el.tip));
  }
});

const ICONS = 3 * 28 + 2 * 2 + 10; // three buttons, two gaps and the end of the bar

await test("all names go at the same width, which leaves the active tab its room", () => {
  const tools = block("tools");
  const names = () => bar(tools).map(([, name]) => name);
  const room = () => element(tools.render(cx), "toolbar-buttons").most;
  for (const [branch, sidebar, zoom] of [["main", 363, 1], ["feature/".repeat(20), 363, 1], [null, 268, 1], ["main", 268, 2], ["main", 0, 1]]) {
    app.pane.branch = branch;
    app.sidebar = { id: "sidebar", hidden: !sidebar, size: { px: sidebar } };
    app.zoom = zoom;
    const expected = NAMES.flatMap((name) => name !== "main" ? [name] : branch ? [branch] : []);
    let last = null, changes = 0;
    for (app.width = 300; app.width <= 3000; app.width++) {
      const shown = names(), all = shown.every(Boolean);
      assert.ok(all || !shown.some(Boolean), `${app.width}: ${shown}`);
      if (all) assert.deepEqual(shown, expected);
      if (last !== null && last !== all) changes++;
      last = all;
      // The rest of the row holds 11 px, or the window's buttons and "Show sidebar", then "+".
      const rest = app.width / zoom - sidebar - room();
      if (room() > ICONS) assert.ok(rest >= 145 + 28 + (sidebar ? 11 : 76 / zoom + 28), `${app.width}: ${rest}`);
    }
    assert.deepEqual([changes, last], [1, true]);
  }
  // Paper's buttons are 336 px wide with this branch.
  Object.assign(app, { zoom: 1, sidebar: { id: "sidebar", size: { px: 248 } } });
  app.pane.branch = "feat/invoice-table";
  for (app.width = 300; label(element(tools.render(cx), "workbench-finish")) === "" || element(tools.render(cx), "workbench-finish").find((el) => "most" in el).most < 108;) app.width++;
  assert.ok(room() >= 336, "the names fit where the branch has its whole name");
});

await test("the names stay only while every open tab fits beside them, and the icons keep their place", () => {
  const tools = block("tools"), icons = () => bar(tools).every(([, name]) => !name);
  const first = () => { for (app.width = 300; icons(); app.width++); return app.width; };
  const add = (id, name, extra = {}) => {
    app.tabs = [...app.tabs, { id, name, named: true, active: false, ...extra }];
    app.others.push({ pane: id, tab: id, terminal: id, name: null });
  };
  for (const name of ["zsh", "x".repeat(20), "x".repeat(90)]) add(`t${app.tabs.length}`, name);
  const last = first();
  app.width = last - 1;
  assert.ok(icons());
  app.tabs = app.tabs.slice(0, 2);
  assert.ok(!icons(), "a closed tab brings the names back");
  // Any number of tabs leaves the icons.
  for (let i = 0; i < 30; i++) add(`many${i}`, "a long tab name");
  app.width = 1720;
  assert.deepEqual([icons(), bar(tools).length], [true, IDS.length]);
  assert.equal(element(tools.render(cx), "toolbar-buttons").most, 1720 - 363 - 39 - 145);
});

await test("Files and Changes follow workspace.panels, and the branch always shows", () => {
  const tools = block("tools");
  for (const [saved, first] of [[undefined, IDS.slice(0, 2)], [["files", "changes", "notes"], IDS.slice(0, 2)], [["changes"], ["panel-changes"]], [["files", "sharpen"], ["panel-files"]], [[], []]]) {
    app.shared["workspace.panels"] = saved;
    assert.deepEqual(bar(tools).map(([id]) => id), [...first, "workbench-finish"]);
  }
});

await test("each panel button opens its panel and closes it again", () => {
  const tools = block("tools"), rail = block("rail"), body = app.panel.children[0];
  for (const [view, id] of [[tools, "files"], [tools, "changes"], [rail, "sharpen"]]) {
    const button = () => element(view.render(cx), `panel-${id}`);
    app.commands = [];
    app.panel.hidden = true;
    body.active = id === "files" ? "changes" : "files";
    assert.equal(button().open, false, "a closed panel marks no button");
    button().click({}, cx);
    assert.deepEqual(app.commands, [["layout.select", { stack: "panel-body", child: id }], ["layout.show", { id: "panel" }]]);
    app.panel.hidden = false;
    body.active = id;
    assert.deepEqual([button().open, button().surface], [true, "#sel"]);
    button().click({}, cx);
    assert.deepEqual(app.commands.at(-1), ["layout.hide", { id: "panel" }]);
  }
});

await test("the rail marks each open panel, also two at once", () => {
  const rail = block("rail");
  assert.deepEqual(active(rail), []);
  app.panel = { id: "panel", hidden: false, children: [{ id: "checks" }, { id: "panel-body", active: "visuals", children: ["files", "sharpen", "visuals"].map((id) => ({ id })) }] };
  assert.deepEqual(active(rail), ["panel-visuals", "panel-checks"]);
  app.panel.children[1].active = "files";
  assert.deepEqual(active(rail), ["panel-checks"], "Files has its button in the top bar");
});

await test("a link cannot turn another folder into private notes", async () => {
  const real = join(app.home, "synced");
  mkdirSync(real);
  symlinkSync(real, join(app.home, "herdr-app", "notes"));
  const rail = block("rail");
  app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null, name: `a.md · ${real}/a.md` };
  assert.deepEqual(active(rail), []);
  assert.match(label(await openRecent(rail)), /symbolic link/);
  assert.deepEqual(app.commands, []);
});

await test("one active style marks a shown note and a shown Insights tab", () => {
  const rail = block("rail");
  assert.deepEqual(active(rail), []);
  const terminal = app.pane;
  app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null, name: `a.md · ${app.home}/herdr-app/notes/a.md` };
  assert.deepEqual(active(rail), ["notes"]);
  app.pane = { ...app.pane, mod: "workbench-prompt-insights", name: null };
  assert.deepEqual(active(rail), ["open-insights"]);
  app.pane = terminal;
  app.others = [{ pane: "i", terminal: null, mod: "workbench-prompt-insights", tab: "elsewhere", focused: true, cwd: null }];
  assert.deepEqual(active(rail), [], "a tab that is not shown marks nothing");
});

await test("the palette has a command for each tool of the rail, which opens it beside the open panel", async () => {
  const { palette } = JSON.parse(readFileSync(new URL("../../herdr-app/mods/repo-notes/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(palette.map((entry) => entry.command).toSorted(), ["checks", "connections", "insights", "notes", "sharpen", "sharpen-stop", "sharpen-typed", "sources", "stickies", "visuals"].map((name) => `workbench-notes.${name}`));
  const send = async (command) => { app.send(command); await Promise.resolve(); };
  const rail = block("rail");
  Object.assign(app.panel, { hidden: false, children: [{ id: "checks", hidden: true }, ...app.panel.children] });
  await send("checks");
  assert.deepEqual(app.commands, [["layout.show", { id: "checks" }]]);
  assert.ok(app.shared["workbench-checks.opened"] > 0, "and it takes the keyboard");
  await send("insights");
  assert.deepEqual(app.commands.at(-1), ["tab.new", { mod: "workbench-prompt-insights", props: {}, name: "Insights" }]);
  await send("stickies");
  assert.deepEqual(active(rail), ["toggle-stickies"]);
  await send("notes");
  await until(() => recentTitles(element(rail.render(cx), "recent-notes")).length);
  assert.deepEqual(active(rail), ["notes", "toggle-stickies"]);
  assert.equal(app.focus, fields(element(rail.render(cx), "recent-notes"))[0]);
});

await test("Insights opens one tab, also for two quick clicks, and then selects it in any space", async () => {
  const { insightsOpened, openInsights } = await import("../../herdr-app/shared/insights.js");
  const rail = block("rail"), request = () => app.shared["workbench-prompt-insights.open"];
  const opened = ["tab.new", { mod: "workbench-prompt-insights", props: {}, name: "Insights" }];
  click(rail.render(cx), "open-insights");
  click(rail.render(cx), "open-insights");
  app.send("insights");
  await Promise.resolve();
  assert.deepEqual(app.commands, [opened]);
  assert.deepEqual(Object.keys(request()), ["at"]);
  assert.ok(Math.abs(Date.now() - request().at) < 5000);
  app.others = [{ pane: "i", terminal: null, mod: "workbench-prompt-insights", tab: "elsewhere", focused: true, cwd: null }];
  insightsOpened(); // the new tab says so
  openInsights({ hit: { key: "h" }, caller: "popup", restore: { query: "q" } });
  assert.deepEqual(app.commands.slice(1), [["tab.select", { id: "elsewhere" }], ["pane.focus", { pane: "i" }]]);
  assert.deepEqual({ ...request(), at: 0 }, { hit: { key: "h" }, caller: "popup", restore: { query: "q" }, at: 0 });
  // A tab that closes soon after it opened can open again at once.
  app.others = [];
  click(rail.render(cx), "open-insights");
  assert.deepEqual(app.commands.at(-1), opened);
  app.others = [{ pane: "j", terminal: null, mod: "workbench-prompt-insights", tab: "new", focused: true, cwd: null }];
  insightsOpened();
  rail.render(cx);
  app.others = [];
  app.commands = [];
  click(rail.render(cx), "open-insights");
  assert.deepEqual(app.commands, [opened]);
  // Herdr did not open the last one.
  const { now } = Date;
  try {
    Date.now = () => now() + 6000;
    click(rail.render(cx), "open-insights");
  } finally {
    Date.now = now;
  }
  assert.deepEqual(app.commands, [opened, opened]);
});

await test("the branch action carries the selected checkout and its button still works as an icon", async () => {
  app.sidebar.hidden = true;
  const tools = block("tools");
  app.width = 304;
  const narrow = tools.render(cx);
  const button = element(narrow, "workbench-finish");
  assert.match(button.tip, /main/);
  button.click({}, cx);
  await settle();
  assert.deepEqual(app.commands, [["layout.show", { id: "sidebar" }], ["workbench-spaces.finish"]]);
  const request = app.shared["workbench-notes.finish"];
  assert.deepEqual([request.path, request.branch], ["/repo/main", "main"]);
  assert.ok(Math.abs(Date.now() - request.at) < 5000);
});

await test("a switch during Git discovery cancels the click and remote or detached panes have no branch action", async () => {
  const tools = block("tools");
  element(tools.render(cx), "workbench-finish").click({}, cx);
  app.pane.cwd = "/other/main";
  await settle();
  assert.deepEqual(app.commands, []);
  assert.equal(app.notices.length, 1);
  app.machine = "remote";
  assert.equal(element(tools.render(cx), "workbench-finish"), undefined);
  app.machine = null;
  app.pane.branch = null;
  assert.equal(element(tools.render(cx), "workbench-finish"), undefined);
});

await test("a file's tab keeps the branch button of the last terminal", async () => {
  const tools = block("tools"), terminal = app.pane;
  tools.render(cx);
  app.others = [{ pane: "first", terminal: "t0", tab: "a", cwd: "/repo/other", branch: "other" }, { ...terminal, focused: false }];
  app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null };
  element(tools.render(cx), "workbench-finish").click({}, cx);
  await settle();
  assert.equal(app.shared["workbench-notes.finish"].branch, "main");
  const { location } = await import("../../herdr-app/shared/last-terminal.js");
  app.machine = "remote";
  app.pane = { ...terminal, pane: "far", cwd: "/repo/far" };
  tools.render(cx);
  app.others[1] = { ...app.pane, focused: false };
  app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null };
  assert.equal(location().cwd, "/repo/far", "a remote space remembers its terminal too");
  app.machine = null;
  app.others = [{ ...terminal, focused: false }];
  app.pane = { ...app.pane, mod: "another" };
  assert.equal(element(tools.render(cx), "workbench-finish"), undefined);
});

await test("a folder outside Git has no branch actions", async () => {
  app.exec = async () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git\n" });
  element(block("tools").render(cx), "workbench-finish").click({}, cx);
  await settle();
  assert.deepEqual(app.commands, []);
  assert.match(app.notices[0].body, /outside Git/);
});

function addNote(name, text, at) {
  const folder = join(app.home, "herdr-app", "notes");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), text);
  if (at) utimesSync(join(folder, name), at / 1000, at / 1000);
  return join(folder, name);
}
async function openRecent(rail) {
  click(rail.render(cx), "notes");
  await settle();
  return element(rail.render(cx), "recent-notes");
}
function recentTitles(menu) {
  return (element(menu, "recent-list") ?? []).map((row) => label(row[0]));
}

await test("Recent notes also has the notes that could not save", async () => {
  const rail = block("rail");
  const lost = join(app.home, "herdr-app", "notes", "2026-12-26-090000.md");
  app.shared["workbench-editor.dirty"] = { [`2026-12-26-090000.md · ${lost}`]: true, "main.js · /repo/main.js": true, [`x.md · box:${app.home}/herdr-app/notes/x.md`]: true };
  const menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "2026-12-26-090000.md (not saved)"]);
  click(menu, `note-${lost}`);
  await until(() => app.commands.length);
  assert.equal(app.commands[0][1].name, "2026-12-26-090000.md", "the tab name can follow the title later");
  tasks.length = 0;
  addNote("a.md", "# There\n");
  assert.deepEqual(recentTitles(await openRecent(rail)), ["New note", "2026-12-26-090000.md (not saved)", "There"]);
});

await test("Recent notes lists the Markdown files of the notes folder with dates, newest first, and reads them at each opening", async () => {
  const rail = block("rail"), now = Date.now();
  let menu = await openRecent(rail);
  assert.match(label(menu), /No notes yet/);
  menu.outside({}, cx);
  assert.equal(element(rail.render(cx), "recent-notes"), undefined);
  click(rail.render(cx), "notes");
  assert.equal(element(rail.render(cx), "recent-notes"), undefined, "the press that closed the menu does not open it again");
  rail.recent.closedAt = 0;
  addNote("b.md", "\n## Backtest questions\nx", now - 60 * 86400_000);
  addNote("a.markdown", "# Release checklist\n", now);
  addNote("empty.MD", "", now - 400 * 86400_000);
  addNote("other.txt", "no note");
  addNote(".hidden.md", "no note");
  mkdirSync(join(app.home, "herdr-app", "notes", "folder.md"));
  menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Release checklist", "Backtest questions", "empty.MD"]);
  assert.match(label(menu), /Release checklist now/);
  assert.equal(app.focus, fields(menu)[0]);
  menu.keyDown({ key: "escape" }, cx);
  rail.recent.closedAt = 0;
  addNote("c.md", "Later", now + 1000);
  assert.equal(recentTitles(await openRecent(rail))[1], "Later");
});

await test("Recent notes searches titles and text, and the keys pick a note", async () => {
  addNote("a.md", "# Alpha\nshared word", 3e12 / 2);
  const beta = addNote("b.md", "# Beta\nshared Thing", 2e12 / 2);
  addNote("c.md", "# Gamma\n", 1e12 / 2);
  const rail = block("rail");
  let menu = await openRecent(rail);
  const [input] = fields(menu);
  input.edit("SHARED  ", cx);
  menu = element(rail.render(cx), "recent-notes");
  assert.deepEqual(recentTitles(menu), ["Alpha", "Beta"]);
  menu.keyDown({ key: "up" }, cx);
  assert.equal(element(rail.render(cx), "recent-list")[1].selected, true);
  input.edit("nothing", cx);
  assert.match(label(element(rail.render(cx), "recent-notes")), /No note has these words/);
  input.submit({}, cx);
  assert.ok(element(rail.render(cx), "recent-notes"));
  input.edit("thing shared", cx);
  input.submit({}, cx);
  assert.equal(element(rail.render(cx), "recent-notes"), undefined);
  assert.equal(input.released, true);
  await until(() => app.commands.length);
  assert.deepEqual(app.commands, [["tab.new", { mod: "workbench-editor", props: { path: beta }, name: "Beta", space: "s1" }]]);
  tasks.length = 0;
});

await test("Recent notes shows the tab of a note that is already open and skips links", async () => {
  const path = addNote("a.md", "# Alpha");
  symlinkSync(path, join(app.home, "herdr-app", "notes", "alias.md"));
  app.others = [{ pane: "e1", mod: "workbench-editor", tab: "t9", name: `a.md · ${path}` }];
  const rail = block("rail"), menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Alpha"]);
  element(menu, "recent-list")[1].click({}, cx);
  await settle();
  assert.deepEqual(app.commands, [["tab.select", { id: "t9" }], ["pane.focus", { pane: "e1" }]]);
});

await test("a notes folder that cannot be read says so", async () => {
  app.exec = async () => { throw Error("find failed"); };
  assert.match(label(await openRecent(block("rail"))), /find failed/);
});

await test("the dates of recent notes", () => {
  const now = new Date(2026, 11, 25, 15, 30).getTime();
  const cases = [[now - 30_000, "now"], [new Date(2026, 11, 25, 9, 5), "09:05"], [new Date(2026, 11, 24, 23, 59), "yesterday"], [new Date(2026, 11, 23, 23), "23 Dec"], [new Date(2025, 11, 25), "25 Dec 2025"]];
  for (const [at, text] of cases) assert.equal(noteDate(Number(at), now), text);
});

function stickies() {
  app.shared["workbench-notes.stickies"] = true;
  return block("stickies");
}
const cards = (row) => element(row, "sticky-list") ?? [];
function click(row, id) {
  const button = element(row, id);
  assert.ok(button, `Missing ${id}`);
  button.click({}, cx);
}
function action(card, name) {
  click(card, name + "-" + card.name.slice("sticky-".length));
}
async function add(view, text) {
  click(await render(view), "add-sticky");
  const [input] = fields(cards(view.render(cx))[0]);
  assert.equal(app.focus, input);
  assert.equal(app.revealed, 0);
  input.edit(text, cx);
  await settle();
  return input;
}
const latest = async () => values(await render(stickies()));

await test("rapid edits save the latest sticky without a flush or redraw per keystroke", async () => {
  const sizes = [];
  for (const count of [1, 100]) {
    storage.clear();
    const ids = Array.from({ length: count }, (_, i) => "card" + i);
    for (const id of ids) storage.set(`card:${id}`, JSON.stringify({ id, text: "x".repeat(512), color: 0 }));
    storage.set("stack", JSON.stringify({ cards: ids, copied: [] }));
    const list = storage.get("stack"), view = stickies(), [input] = fields(await render(view));
    Object.assign(app, { writes: [], stackReads: 0, redraws: 0 });
    const flush = delayFirstFlush();
    for (let i = 1; i <= 100; i++) input.edit(`Revision ${i}`, cx);
    flush.finish();
    await settle();
    assert.deepEqual([flush.calls, flush.peak, app.redraws], [2, 1, 0]);
    assert.ok(app.stackReads <= 100, "typing compares the list and does not parse it");
    assert.deepEqual([...new Set(app.writes.map((write) => write.key))], ["card:card0"]);
    sizes.push(app.writes.reduce((total, write) => total + write.bytes, 0));
    assert.equal(storage.get("stack"), list);
    assert.equal(fields(view.render(cx))[0], input);
    app.flush = null;
    assert.deepEqual(await latest(), ids.map((_, i) => i ? "x".repeat(512) : "Revision 100"));
  }
  assert.equal(sizes[1], sizes[0], "writing one card must not write other cards");
});

await test("Stickies shows the same cards in every folder, space and tab, also remote and without a terminal", async () => {
  const view = stickies(), input = await add(view, "Everywhere");
  app.exec = () => assert.fail("no Git for Stickies");
  for (const change of [
    () => { app.pane.cwd = "/other"; }, () => { app.pane.branch = "x"; }, () => { app.space = "s2"; }, () => { app.machine = "remote"; },
    () => { app.pane.focused = false; }, () => { app.machine = null; app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null }; },
  ]) {
    change();
    assert.deepEqual(fields(view.render(cx)), [input], "no gap");
    assert.deepEqual(fields(await render(view)), [input]);
    assert.deepEqual(await latest(), ["Everywhere"]);
  }
  // Another window changed the stack: the next tab shows it.
  const other = stickies();
  await add(other, "From another window");
  app.space = "s1";
  assert.deepEqual(values(await render(view)), ["From another window", "Everywhere"]);
});

await test("Stickies floats at a size that fits, and hides in one click", async () => {
  const rail = block("rail"), stack = block("stickies");
  app.width = 1584;
  app.sidebar.size.px = 268;
  assert.equal(stack.render(cx).length, 0);
  click(rail.render(cx), "toggle-stickies");
  const empty = await render(stack);
  assert.equal(empty.width + 2, 302, "the host adds a 1 px frame on each side");
  assert.equal(cards(empty).length, 0);
  const text = await add(stack, "Still editing");
  text.focus();
  click(rail.render(cx), "toggle-stickies");
  assert.equal(stack.render(cx).length, 0);
  assert.equal(app.focus, null);
  text.edit("late", cx);
  assert.deepEqual(app.shared, { "workbench-notes.stickies": false });
  click(rail.render(cx), "toggle-stickies");
  assert.deepEqual(values(await render(stack)), ["Still editing"]);
  app.width = 816;
  app.height = 478;
  app.sidebar.hidden = true;
  const narrow = stack.render(cx);
  assert.equal(cards(narrow).scrollMode, "overflow_y_scroll", "the native scrollbar clips the last card in a capped list");
  assert.equal(cards(narrow).bound, 232, "the list must fit below the 30 px button and 8 px gap");
  action(cards(await render(stack))[0], "remove");
  await add(stack, "Again");
  assert.equal(cards(stack.render(cx)).bound, 188, "and above the Undo row");
  app.width = 300;
  app.zoom = 1.5;
  assert.ok(stack.render(cx).width <= 300 / 1.5 - 36 - 26, "the float stays clear of the rail");
});

await test("the text, order and colors survive a restart", async () => {
  const view = stickies(), text = "  \n  Preserve ✓\n";
  const first = await add(view, text), second = await add(view, "Two");
  assert.equal(first.lineHeight, "20px");
  assert.deepEqual(fields(view.render(cx)), [second, first]);
  const before = cards(view.render(cx)).map((card) => [card.name, card.surface]);
  assert.notEqual(before[0][1], before[1][1]);
  const again = cards(await render(stickies()));
  assert.deepEqual(values(again), ["Two", text]);
  assert.deepEqual(again.map((card) => [card.name, card.surface]), before);
});

await test("the close button deletes at once, and Undo brings back the text, color and place", async () => {
  const view = stickies();
  for (const text of ["d", "c", "b", "a"]) await add(view, text);
  const before = cards(await render(view)).map((card) => [card.name, card.surface]);
  assert.equal(element(view.render(cx), "sticky-deleted"), undefined);
  action(cards(view.render(cx))[1], "remove");
  assert.deepEqual(values(view.render(cx)), ["a", "c", "d"], "without a question");
  action(cards(view.render(cx))[1], "remove");
  await settle();
  assert.deepEqual(await latest(), ["a", "d"]);
  const row = view.render(cx);
  assert.equal(label(element(row, "sticky-deleted")), "Sticky deleted Undo");
  assert.equal(row.at(-1).name, "sticky-deleted", "under the cards");
  click(row, "undo-sticky");
  assert.deepEqual(values(view.render(cx)), ["a", "c", "d"]);
  click(view.render(cx), "undo-sticky");
  assert.equal(element(view.render(cx), "undo-sticky"), undefined);
  await settle();
  const after = cards(await render(stickies()));
  assert.deepEqual(values(after), ["a", "b", "c", "d"]);
  assert.deepEqual(after.map((card) => [card.name, card.surface]), before);
  // The last one, before its deletion reached the disk, and after a new card.
  action(cards(view.render(cx))[3], "remove");
  click(view.render(cx), "undo-sticky");
  await settle();
  assert.deepEqual(await latest(), ["a", "b", "c", "d"]);
  action(cards(view.render(cx))[0], "remove");
  await add(view, "new");
  click(view.render(cx), "undo-sticky");
  assert.deepEqual(await latest(), ["new", "a", "b", "c", "d"]);
  fields(view.render(cx))[1].edit("a again", cx);
  await settle();
  assert.deepEqual(await latest(), ["new", "a again", "b", "c", "d"]);
});

await test("Undo that cannot save keeps the card with Retry", async () => {
  const view = stickies();
  await add(view, "b");
  await add(view, "a");
  action(cards(await render(view))[1], "remove");
  await settle();
  app.writeError = "stack"; // the card itself still fits
  click(view.render(cx), "undo-sticky");
  assert.equal([...storage.keys()].filter((key) => key.startsWith("card:")).length, 1, "no card without its place in the list");
  const failed = view.render(cx);
  assert.match(label(failed), /Not saved.*Retry/);
  app.writeError = false;
  action(cards(failed).find((card) => label(card)), "retry");
  await settle();
  assert.deepEqual(await latest(), ["a", "b"]);
});

await test("two windows add, edit and delete different stickies without overwriting the stack", async () => {
  const a = stickies(), b = stickies();
  await render(b);
  await add(a, "first");
  await add(b, "second");
  const one = stickies(), two = stickies();
  const left = cards(await render(one)), right = cards(await render(two));
  assert.equal(left.length, 2);
  fields(left[0])[0].edit("edited B", cx);
  fields(right[1])[0].edit("edited A", cx);
  assert.deepEqual(await latest(), ["edited B", "edited A"]);
  action(left[0], "remove");
  action(right[1], "remove");
  assert.deepEqual(await latest(), []);
});

await test("a stale edit gets a separate editable copy, even after deletion", async () => {
  const a = stickies(), b = stickies(), c = stickies();
  const input = await add(a, "start");
  const [other] = fields(await render(b)), [stale] = fields(await render(c));
  const original = cards(a.render(cx))[0].name;
  input.edit("newer", cx);
  other.edit("my draft", cx);
  other.edit("continued", cx);
  assert.deepEqual(await latest(), ["continued", "newer"]);
  const last = stickies();
  action(cards(await render(last))[1], "remove");
  stale.edit("after deletion", cx);
  const recovered = await render(stickies());
  assert.deepEqual(values(recovered), ["after deletion", "continued"]);
  assert.ok(cards(recovered).every((card) => card.name !== original));
});

await test("a stale close button cannot delete a newer edit", async () => {
  const a = stickies(), b = stickies();
  const input = await add(a, "old");
  const card = cards(await render(b))[0];
  input.edit("updated", cx);
  action(card, "remove");
  assert.deepEqual(values(await render(b)), ["updated"]);
  assert.equal(element(b.render(cx), "undo-sticky"), undefined);
  assert.deepEqual(await latest(), ["updated"]);
  assert.match(app.notices.at(-1).body, /changed/i);
  assert.doesNotMatch(app.notices.at(-1).body, /updated/);
});

await test("a late change cannot restore a sticky while its deletion flushes", async () => {
  const view = stickies(), input = await add(view, "original");
  action(cards(view.render(cx))[0], "remove");
  input.edit("late", cx);
  assert.deepEqual(await latest(), []);
});

await test("a failed deletion offers Retry and never deletes a newer edit on retry", async () => {
  const a = stickies(), b = stickies(), input = await add(a, "before"), card = cards(await render(b))[0];
  app.writeError = true;
  action(card, "remove");
  const failed = await render(b);
  assert.match(label(failed), /Not saved.*Retry/);
  assert.equal(element(failed, "undo-sticky"), undefined);
  app.writeError = false;
  input.edit("changed", cx);
  action(cards(failed)[0], "retry");
  assert.deepEqual(values(await render(b)), ["changed"]);
});

await test("an unchanged Retry button saves the newest edit but cannot retry a later deletion", async () => {
  const view = stickies(), input = await add(view, "original");
  app.writeError = true;
  input.edit("one", cx);
  const first = cards(view.render(cx))[0];
  app.redraws = 0;
  input.edit("two", cx);
  assert.equal(app.redraws, 0);
  app.writeError = false;
  action(first, "retry");
  assert.deepEqual(await latest(), ["two"]);
  app.writeError = true;
  input.edit("three", cx);
  const failed = cards(view.render(cx))[0];
  action(failed, "remove");
  app.writeError = false;
  action(failed, "retry");
  assert.deepEqual(await latest(), ["two"]);
});

await test("failed saves keep their text while hidden and retry against the latest version", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "before");
  const [newer] = fields(await render(other));
  app.writeError = true;
  input.edit("mine", cx);
  await add(view, "another draft");
  app.shared["workbench-notes.stickies"] = false;
  assert.equal(fields(view.render(cx)).length, 0);
  app.writeError = false;
  app.shared["workbench-notes.stickies"] = true;
  newer.edit("theirs", cx);
  const restored = await render(view);
  assert.deepEqual(values(restored), ["another draft", "mine"]);
  assert.match(label(restored), /Not saved.*Retry/);
  for (const card of cards(restored)) action(card, "retry");
  assert.equal(label(await render(view)).trim(), "");
  assert.deepEqual(await latest(), ["mine", "another draft", "theirs"]);
});

await test("a failed edit stays recoverable after another window deletes the card and the tab changes", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "before");
  const card = cards(await render(other))[0];
  app.writeError = true;
  input.edit("mine", cx);
  app.writeError = false;
  action(card, "remove");
  await settle();
  assert.deepEqual([...storage.keys()], ["stack"]);
  app.space = "s2";
  action(cards(await render(view))[0], "retry");
  assert.deepEqual(await latest(), ["mine"]);
});

await test("out-of-order flushes cannot clear newer errors and final flush failures are reported", async () => {
  const view = stickies(), text = await add(view, "pending");
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  text.edit("older", cx);
  app.flush = async () => { throw Error("Flush failed"); };
  text.edit("latest", cx);
  finish();
  await settle();
  assert.match(label(view.render(cx)), /Not saved.*Retry/);
  await assert.rejects(view.close(), /Flush failed/);
  assert.match(app.notices.at(-1).body, /Flush failed/);
  assert.deepEqual(await latest(), ["latest"]);
});

await test("Retry after a failed flush respects a later deletion of the accepted edit", async () => {
  const view = stickies(), other = stickies(), text = await add(view, "draft");
  app.flush = async () => { throw Error("Flush failed"); };
  text.edit("reviewed", cx);
  await settle();
  assert.match(label(view.render(cx)), /Not saved.*Retry/);
  app.flush = null;
  const row = await render(other);
  assert.deepEqual(values(row), ["reviewed"]);
  action(cards(row)[0], "remove");
  await settle();
  let flushes = 0;
  app.flush = () => { flushes++; };
  action(cards(view.render(cx))[0], "retry");
  assert.deepEqual(values(await render(view)), []);
  assert.equal(flushes, 1);
  assert.deepEqual(await latest(), []);
});

await test("closing while a flush is pending respects a later deletion of that edit", async () => {
  const view = stickies(), text = await add(view, "draft");
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  text.edit("reviewed", cx);
  const pending = tasks.shift();
  app.flush = null;
  const other = stickies(), row = await render(other);
  action(cards(row)[0], "remove");
  await settle();
  let flushes = 0;
  app.flush = () => { flushes++; };
  const closing = view.close();
  assert.equal(flushes, 0);
  finish();
  await Promise.all([pending, closing]);
  assert.equal(flushes, 1);
  assert.deepEqual(await latest(), []);
});

await test("closing retries failed edits, rejects late changes and never writes over another window", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "original"), [newer] = fields(await render(other));
  app.writeError = true;
  input.edit("draft", cx);
  app.writeError = false;
  newer.edit("theirs", cx);
  const closing = view.close();
  input.edit("late", cx);
  await closing;
  assert.deepEqual(await latest(), ["draft", "theirs"]);
});

await test("closing saves the other cards even after one write fails, and shows no text", async () => {
  const view = stickies();
  const first = await add(view, "one"), blocked = [...storage.keys()].find((key) => key.startsWith("card:"));
  const second = await add(view, "two");
  app.writeError = true;
  first.edit("Secret one", cx);
  second.edit("Secret two", cx);
  app.writeError = blocked;
  await assert.rejects(view.close(), /^Error: Disk full$/);
  assert.equal(app.notices.at(-1).body, "Disk full");
  assert.deepEqual(await latest(), ["Secret two", "one"]);
});

await test("a damaged or unreadable stack cannot be overwritten, not even by a pending edit, and no error shows its text", async () => {
  const view = stickies(), input = await add(view, "original");
  const cardKey = [...storage.keys()].find((key) => key.startsWith("card:"));
  const good = { stack: storage.get("stack"), [cardKey]: storage.get(cardKey) };
  const id = cardKey.slice("card:".length);
  for (const [key, bad] of [["stack", "SECRET{"], ["stack", "[]"], ["stack", JSON.stringify({ cards: [id, id], copied: [] })], ["stack", '{"cards":[]}'],
    [cardKey, "SECRET"], [cardKey, '{"id":"different","text":"SECRET","color":0}'], [cardKey, JSON.stringify({ id, text: "SECRET", color: 9 })]]) {
    storage.set(key, bad);
    const failed = await render(stickies());
    assert.equal(element(failed, "add-sticky"), undefined);
    assert.equal(fields(failed).length, 0);
    assert.match(label(failed), /Retry/);
    input.edit("draft", cx);
    await settle();
    assert.equal(storage.get(key), bad);
    assert.doesNotMatch(JSON.stringify([label(failed), label(view.render(cx)), app.notices]), /SECRET/);
    storage.set(key, good[key]);
  }
  await view.close();
  app.readError = true;
  const reloaded = stickies(), failed = await render(reloaded);
  app.readError = false;
  click(failed, "retry-load");
  assert.deepEqual(values(await render(reloaded)), ["draft"]);
});

await test("check mode writes nothing and never starts a command", async () => {
  app.checking = true;
  app.exec = () => assert.fail("Unexpected command");
  for (const part of ["tools", "rail", undefined, "stickies"]) block(part).render(cx);
  await settle();
  assert.deepEqual([app.shared, app.writes, readdirSync(join(app.home, "herdr-app"))], [{}, [], []]);
});

/** A rail beside a terminal with a session, and a fake Sharpen helper. `states` are what a run says, one after the other.
 * Each command and each sleep takes real time, so a run that does not wait for an answer does not get it. */
function typed(tool = "claude", { program = {}, pane = {}, states = [{ state: "done" }], broken = {}, repo = true } = {}) {
  const live = { profile: "claude-default", id: "aaaaaaaa-0000-4000-8000-000000000001" }, name = { claude: "Claude Code", grok: "Grok" }[tool] ?? tool;
  Object.assign(app, {
    pane: { ...app.pane, terminal: "t1", title: "Orders", name: null, status: "idle", program: { key: tool, name, shell: false, agent: true, ...program }, ...pane },
    terminals: [{ address: "t1", foreground: { pid: 77 } }], calls: [], files: {}, live, repo, readable: true, hold: null,
    sleep: () => new Promise((resolve) => setTimeout(resolve, 1)),
    write: async (path, value, expected) => { assert.equal(expected, null); app.files[path] = JSON.parse(value); },
    exec: async (cmd, args) => {
      await new Promise((resolve) => setTimeout(resolve, 3));
      if (cmd === "git") return app.repo ? { code: 0, stdout: "/src/shop/main\n/src/shop/.git\n", stderr: "" } : { code: 128, stdout: "", stderr: "" };
      if (cmd.endsWith("/workbench-search")) return { code: 0, stdout: JSON.stringify({ live: [{ terminal: "t1", ...app.live }] }), stderr: "" };
      const action = args[2];
      app.calls.push(action);
      if (action === "run") await app.hold;
      if (broken[action] === "once") { delete broken[action]; return { code: 1, stdout: "", stderr: "busy" }; }
      if (broken[action]) return { code: 1, stdout: "", stderr: broken[action] };
      const said = { session: app.readable ? { readable: true, reason: "", last: "fix it" } : { readable: false, reason: "This session has no reply to continue yet.", last: "" }, state: action === "state" && { error: "", kept: "", ...states.length > 1 ? states.shift() : states[0] } }[action];
      return { code: 0, stdout: action === "folder" ? "/history\n" : said ? JSON.stringify(said) : "", stderr: "" };
    },
  });
  const rail = block("rail");
  const draw = () => rail.render(cx), card = () => label(element(draw(), "quick-sharpen-menu"));
  const hover = async () => { element(draw(), "quick-sharpen-spot").hovered(true, cx); await looked(card); };
  return { rail, draw, card, hover, press: () => element(draw(), "quick-sharpen").click({}, cx) };
}
async function looked(card) {
  for (let i = 0; i < 100 && /Looking/.test(card()); i++) await new Promise((resolve) => setTimeout(resolve, 2));
}

await test("one Sharpen icon opens the panel, and its card sharpens the text in the terminal", async () => {
  const { rail, draw, card, hover, press } = typed("claude", { states: [{ state: "running" }, { state: "done" }] });
  assert.equal(railButtons(rail).filter((el) => /sharpen/i.test(el.label)).length, 1);
  element(draw(), "panel-sharpen").click({}, cx);
  assert.ok(app.commands.some(([name, args]) => name === "layout.select" && args.child === "sharpen"), "a click still opens the panel");
  assert.deepEqual(app.calls, [], "nothing looks at the session before the pointer is there");
  await hover();
  assert.match(card(), /^Sharpen what I typed Sends the session “Orders” and your text to Anthropic\. .*Nothing presses Enter\.$/);
  assert.deepEqual(app.calls, ["session"]);
  press();
  assert.ok(element(draw(), "sharpen-runs"), "the icon shows the run");
  assert.equal(element(draw(), "panel-sharpen").label, "Sharpen, a run is active", "also to a screen reader");
  assert.match(card(), /Reading your text…/);
  await until(() => !rail.quick.running.size);
  const [[path, request]] = Object.entries(app.files);
  assert.match(path, /^\/history\/\d{13}-[0-9a-f]{8}\.json$/);
  assert.deepEqual(request, {
    state: "queued", prompt: "", tool: "claude", model: "opus", name: "Opus", effort: "low",
    session: { ...app.live, name: "Orders" }, repo: { path: "/src/shop/.git", root: "/src/shop/main", name: "shop" }, draft: { terminal: "t1", tool: "claude", pid: 77 },
  });
  assert.deepEqual(app.calls, ["session", "folder", "run", "state", "state"]);
  assert.deepEqual([app.notices, element(draw(), "sharpen-runs"), element(draw(), "panel-sharpen").label], [[], undefined, "Sharpen"], "the user sees the new text, so nothing more is said");
  assert.match(app.shared["workbench-sharpen.changed"], /done$/, "an open panel reads the history again");
});

await test("the card says what goes where for a tool with no readable session, and why a click does nothing", async () => {
  const grok = typed("grok");
  await grok.hover();
  assert.match(grok.card(), /Sends the instructions, README and file names of shop and your text to Anthropic/);
  const outside = typed("antigravity", { repo: false });
  await outside.hover();
  assert.match(outside.card(), /Sends only your text to Anthropic/);
  outside.press();
  await until(() => !outside.rail.quick.running.size);
  assert.equal(Object.values(app.files)[0].draft.tool, "agy");
  for (const [tool, more, why] of [
    ["zsh", { program: { shell: true } }, /has no Claude Code, Codex, Grok or Antigravity/], ["nvim", {}, /has no Claude Code/],
    ["claude", { pane: { status: "blocked" } }, /Claude Code waits for your answer/], ["claude", { pane: { terminal: "box/t1" } }, /Sharpen works only on this Mac/],
  ]) {
    const { rail, draw, card } = typed(tool, more);
    if (more.pane?.terminal) app.terminals[0].address = more.pane.terminal;
    assert.match(card(), why);
    const button = element(draw(), "quick-sharpen");
    assert.ok(button.off && !("click" in button));
    app.notices.length = 0;
    app.send("sharpen-typed");
    await until(() => app.notices.length);
    assert.match(app.notices[0].body, why);
    assert.deepEqual([app.calls, app.files, rail.quick.running.size], [[], {}, 0]);
  }
});

await test("a run that did not replace the text says so, and Stop ends one", async () => {
  /** @param {object} options */
  const run = async (options, during = () => {}) => {
    const quick = typed("claude", options);
    await quick.hover();
    app.notices.length = 0;
    quick.press();
    assert.equal(quick.rail.quick.running.size, 1);
    await during(quick);
    await until(() => !quick.rail.quick.running.size);
    return app.notices.map(({ level, title, body, action }) => [level, title, body, action?.name]);
  };
  const open = "workbench-notes.sharpen";
  assert.deepEqual(await run({ broken: { run: "Trace\nThe input box of this terminal is empty." } }), [["error", "Your text was not sharpened", "The input box of this terminal is empty.", undefined]]);
  assert.deepEqual(await run({ states: [{ state: "done", kept: "The text is not the same." }] }), [["warning", "The sharpened prompt is in Sharpen", "The text is not the same.", open]]);
  assert.deepEqual(await run({ states: [{ state: "failed", error: "No quota." }] }), [["error", "Your text was not sharpened", "No quota. Your text stays in “Orders”.", open]]);
  assert.deepEqual(await run({ broken: { state: "once" } }), [], "a check that fails once does not end the run");
  const [[, , lost]] = await run({ broken: { state: "Trace\nno answer" } });
  assert.match(lost, /the run can still end\. Look in Sharpen\. no answer/);
  // The user is in another terminal at the end.
  const away = [{ state: "running" }];
  assert.deepEqual(await run({ states: away }, async () => {
    await until(() => app.calls.includes("state"));
    app.pane = { ...app.pane, terminal: "t2" };
    away[0] = { state: "done" };
  }), [["success", "Your text is sharpened", "Read it in “Orders”, then press Enter.", undefined]]);
  const states = [{ state: "running" }];
  assert.deepEqual(await run({ states }, async ({ card, press }) => {
    await until(() => /Sharpening… Stop/.test(card()));
    press();
    await until(() => app.calls.includes("stop"));
    states[0] = { state: "failed", error: "You stopped this run." };
  }), []);
  // /clear between the look and the click.
  const other = typed();
  await other.hover();
  app.live = { ...app.live, id: "bbbbbbbb-0000-4000-8000-000000000001" };
  other.press();
  await until(() => !other.rail.quick.running.size);
  assert.match(app.notices.at(-1).body, /another session now, so nothing was sent/);
  assert.deepEqual(app.files, {});
});

await test("the command looks again at each run, waits for the answer and says what the run sends", async () => {
  const { rail } = typed("claude", { repo: false });
  app.readable = false;
  /** One use of the command: the request and the only notice. */
  const use = async () => {
    Object.assign(app, { files: {}, notices: [] });
    app.send("sharpen-typed");
    await until(() => Object.keys(app.files).length && !rail.quick.running.size);
    const [{ session, repo }] = Object.values(app.files);
    assert.equal(app.notices.length, 1);
    assert.deepEqual([app.notices[0].level, app.notices[0].title], ["info", "Sharpening your text with Anthropic"]);
    return [session?.name, repo?.name, app.notices[0].body];
  };
  const [none, outside, said] = await use();
  assert.deepEqual([none, outside], [undefined, undefined]);
  assert.match(said, /^Sends only your text to Anthropic\./);
  app.repo = true; // git init, in the same folder
  const [, repo, more] = await use();
  assert.equal(repo, "shop");
  assert.match(more, /^Sends the instructions, README and file names of shop and your text to Anthropic\./);
  app.readable = true; // the agent answers
  const [session, , all] = await use();
  assert.equal(session, "Orders");
  assert.match(all, /^Sends the session “Orders” and your text to Anthropic\./);
});

await test("the card sends nothing before it says what, also when the pointer comes back", async () => {
  const { draw, card, hover, press, rail } = typed("claude", { repo: false });
  app.readable = false;
  await hover();
  assert.match(card(), /Sends only your text to Anthropic/);
  element(draw(), "quick-sharpen-spot").hovered(false, cx);
  app.readable = app.repo = true;
  element(draw(), "quick-sharpen-spot").hovered(true, cx);
  assert.match(card(), /Looking at this terminal…$/);
  const button = element(draw(), "quick-sharpen");
  assert.ok(button.off && !("click" in button));
  await looked(card);
  assert.match(card(), /Sends the session “Orders”/);
  press();
  await until(() => !rail.quick.running.size);
  assert.equal(Object.values(app.files)[0].session.name, "Orders");
  assert.deepEqual(app.notices, [], "the card said it");
});

await test("a card from before a switch to another terminal sends nothing", async () => {
  const { draw, card, hover, press, rail } = typed();
  await hover();
  element(draw(), "quick-sharpen-spot").hovered(false, cx); // the pointer is on the card now
  app.pane = { ...app.pane, terminal: "t2", title: "Payroll" };
  app.terminals[0] = { ...app.terminals[0], address: "t2", name: "Payroll" };
  app.live = { ...app.live, id: "bbbbbbbb-0000-4000-8000-000000000001" };
  assert.match(card(), /Sends the session “Orders”/);
  press();
  await until(() => !rail.quick.running.size);
  assert.match(app.notices.at(-1).body, /nothing was sent/);
  assert.deepEqual(app.files, {});
  const now = /Sends the session “([^”]+)”/.exec(card())[1];
  assert.notEqual(now, "Orders", "the card says the new one");
  press();
  await until(() => !rail.quick.running.size);
  assert.equal(Object.values(app.files)[0].session.name, now);
});

await test("the command during a run says so and offers to stop it, also from another terminal", async () => {
  const states = [{ state: "running" }], { rail } = typed("grok", { states }), { quick } = rail;
  const send = async (command) => { app.notices.length = 0; app.send(command); await until(() => app.notices.length || app.calls.includes("stop")); return app.notices; };
  assert.equal((await send("sharpen-stop"))[0].body, "Sharpen has no run in this terminal.");
  const hold = Promise.withResolvers();
  app.hold = hold.promise; // the helper reads the text
  app.send("sharpen-typed");
  await until(() => app.calls.includes("run"));
  const [early] = await send("sharpen-typed");
  assert.deepEqual([early.title, early.body, early.action], ["Sharpen already runs in “Orders”", "It reads your text now.", undefined]);
  assert.match((await send("sharpen-stop"))[0].body, /still reads your text/);
  hold.resolve();
  await until(() => app.calls.includes("state"));
  app.pane = { ...app.pane, status: "blocked" }; // the run is still there to stop
  const [again] = await send("sharpen-typed");
  assert.deepEqual([again.title, again.action], ["Sharpen already runs in “Orders”", { name: "workbench-notes.sharpen-stop:t1" }]);
  assert.match(again.body, /Click to stop it, or choose “Stop sharpening” in the command palette/);
  assert.equal(app.calls.filter((call) => call === "run").length, 1);
  const terminal = app.pane;
  app.pane = { ...terminal, terminal: "t2" };
  assert.deepEqual(await send(again.action.name.split(".")[1]), []);
  assert.ok(app.calls.includes("stop"));
  app.pane = terminal;
  app.calls.length = 0;
  assert.deepEqual(await send("sharpen-stop"), [], "the palette stops the one of this terminal");
  assert.ok(app.calls.includes("stop"));
  states[0] = { state: "failed", error: "You stopped this run." };
  await until(() => !quick.running.size);
});

console.log(`herdr-app workbench-notes: ${cases} cases passed`);
