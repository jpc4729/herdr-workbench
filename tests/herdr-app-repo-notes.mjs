#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
      if (key === "child" || key === "content") row.push(arg);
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
      if (key === "line_height") row[0].lineHeight = arg;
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
  export const Popup = { new: (id, trigger) => div().id(id).child(trigger) };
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
// Herdr's fs/promises also has exists().
const files = `
  import { access } from "node:fs/promises";
  export { readFile } from "node:fs/promises";
  export const exists = (path) => access(path).then(() => true, () => false);
`;
const source = (text) => ({ url: `data:text/javascript,${encodeURIComponent(text)}`, shortCircuit: true });
registerHooks({
  resolve: (name, ctx, next) => name === "fs/promises" ? source(files)
    : ["gpui-kit", "gpui-base", "herdr"].includes(name) ? source(host) : next(name, ctx),
});
const { default: Notes } = await import("../herdr-app/mods/repo-notes/main.js");
const { noteDate } = await import("../herdr-app/mods/repo-notes/recent.js");

// Each test has its own home. The commands for the notes folder and the backup run for real.
const temp = realpathSync(mkdtempSync(join(tmpdir(), "herdr-notes-")));
process.on("exit", () => rmSync(temp, { recursive: true, force: true }));
const command = (name, args) => new Promise((resolve) => {
  const env = { PATH: process.env.PATH, HOME: app.home, ...(app.state ? { XDG_STATE_HOME: app.state } : {}) };
  execFile(name, args, { env, cwd: app.home }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) || 1 : 0, stdout, stderr }));
});

const tasks = [];
const cx = {
  notify() { app.redraws++; }, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); },
  async sleep() { await app.sleep?.(); },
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
    home, state: "", sleep: null,
    read: async (path) => {
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
      } catch (e) {
        if (e.code === "ENOENT") return null;
        if (e.code === "EISDIR") throw Error("Not a regular file");
        throw e.code === "ERR_ENCODING_INVALID_ENCODED_DATA" ? Error("stream did not contain valid UTF-8") : e;
      }
    },
    write: async (path, text, expected) => {
      if (expected !== null) assert.fail("this mod only creates files");
      writeFileSync(path, text, { flag: "wx" });
    },
    pane: { pane: "p", terminal: "t", tab: "a", focused: true, cwd: "/repo/main/src", branch: "main" }, others: [],
    tabs: [{ id: "a", name: "zsh", active: true }], width: 1720, height: 690, zoom: 1, focus: null, revealed: null, tools: { id: "repo-tools", size: { px: 208 } },
    sidebar: { id: "sidebar", size: { px: 363 } }, panel: { id: "panel", hidden: true, children: [{ id: "panel-body", active: "files", children: ["files", "changes", "sharpen"].map((id) => ({ id })) }] },
    commands: [], notices: [], shared: {}, machine: null, space: "s1", checking: false, readError: false, writeError: false, flush: null,
    missing: null, writes: [], redraws: 0, stackReads: 0,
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

await test("C55: Notes opens the recent list with New note first, and Enter then opens a new note", async () => {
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
const railRow = (view) => element(view.render(cx), "rail").map((el) => el.name === "recent-popup" ? el[0] : "name" in el ? el : null);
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
    assert.ok(existsSync(new URL(`../herdr-app/mods/${file}`, import.meta.url)), icon);
  }
}

await test("C53: the rail has Visuals, Checks, Sharpen and Sources at the top, and Notes, Stickies and Insights at the bottom", () => {
  const rail = block("rail");
  assert.deepEqual(railRow(rail).map((el) => el?.tip ?? null), ["Visuals", "Checks", "Sharpen", "Sources", null, "Notes", "Stickies", "Insights"]);
  const icons = ["workbench-visuals/visuals.svg", "workbench-checks/checks.svg", "workbench-sharpen/pencil.svg", "workbench-sources/layers.svg", "workspace-chrome/file-text.svg", "workbench-notes/sticky-note.svg", "workbench-prompt-insights/chart.svg"];
  railButtons(rail).forEach((el, i) => hasIcon(el, icons[i]));
  app.shared["workspace.panels"] = [];
  assert.equal(railButtons(rail).length, 7, "the shared list hides no button of the rail");
});

await test("C54: each icon of the rail has a tooltip, a name for a screen reader, 28 px and a ring for the keyboard", () => {
  for (const el of railButtons(block("rail"))) {
    assert.deepEqual([el.label, label(el), el.width, el.height], [el.tip, "", 28, 28], el.name);
    assert.deepEqual([el.border, el.ring], ["#00000000", "#acc"], "the ring is not the mark of an open panel");
  }
});

await test("C55: the top bar has only Files, Changes and the branch menu, each with its icon, name, tooltip and accessibility label", () => {
  const tools = block("tools"), row = element(tools.render(cx), "toolbar-buttons");
  assert.deepEqual(bar(tools), IDS.map((id, i) => [id, NAMES[i]]));
  ["files/file.svg", "workbench-tabs/changes.svg", "workspace-chrome/git-branch.svg"].forEach((icon, i) => hasIcon(row[i], icon));
  assert.match(readFileSync(new URL("../herdr-app/mods/repo-tabs/changes.svg", import.meta.url), "utf8"), /stroke-width="2"/);
  for (app.width of [1720, 700]) {
    const buttons = [...element(tools.render(cx), "toolbar-buttons")];
    assert.deepEqual(buttons.map((el) => el.tip), ["Files", "Changes", "Commit or push main\n/repo/main/src"]);
    assert.deepEqual(buttons.map((el) => el.label), buttons.map((el) => el.tip));
  }
});

const ICONS = 3 * 28 + 2 * 2 + 10; // three buttons, two gaps and the end of the bar

await test("C55: in a 700 px window all buttons fit, also with a long branch name, many tabs and the widest sidebar", () => {
  const tools = block("tools");
  app.width = 700;
  app.pane.branch = "feature/".repeat(20);
  app.tabs = Array.from({ length: 12 }, (_, i) => ({ id: i ? `t${i}` : "a", name: "a long tab name", named: true, active: !i }));
  for (app.sidebar of [{ id: "sidebar", size: { px: 268 } }, { id: "sidebar", hidden: true, size: { px: 268 } }, { id: "sidebar", size: { px: 480 } }]) {
    assert.deepEqual(bar(tools), IDS.map((id) => [id, ""]));
    assert.ok(element(tools.render(cx), "toolbar-buttons").most >= ICONS);
  }
});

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

await test("C54: the rail marks each open panel, also two at once", () => {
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

await test("C54: the palette has a command for each tool of the rail, which opens it beside the open panel", async () => {
  const { palette } = JSON.parse(readFileSync(new URL("../herdr-app/mods/repo-notes/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(palette.map((entry) => entry.command).toSorted(), ["checks", "insights", "notes", "sharpen", "sources", "stickies", "visuals"].map((name) => `workbench-notes.${name}`));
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
  const { insightsOpened, openInsights } = await import("../herdr-app/mods/repo-spaces/insights.js");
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

await test("a long branch name takes only the room that the other names leave, up to a limit", () => {
  const tools = block("tools");
  app.pane.branch = "feature/".repeat(20);
  const width = () => element(tools.render(cx), "workbench-finish").find((el) => "most" in el).most;
  app.width = 3000;
  assert.equal(width(), 200);
  for (app.width = 300; !bar(tools)[0][1];) app.width++;
  assert.ok(width() >= 56 && width() < 60, `${width()}`);
  app.width += 30 - (width() - 56);
  assert.equal(width(), 86);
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
  const { location } = await import("../herdr-app/mods/repo-files/last-terminal.js");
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
const stackList = () => JSON.parse(storage.get("stack"));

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
  app.writeError = true;
  click(view.render(cx), "undo-sticky");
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

// The live store: one file for the view without props, one for Stickies.
const OLD = {
  notes: { general: "General note\n", "/src/acme/widget/main": "Tree\n\n* paste $HOME ✓", "repo:/src/acme/widget/main": "Repo note", "draft:1:/src/acme/widget/main": "Draft", "/empty": " \n", "/": "Root" },
  cards: {
    "stickies:/repo/main": JSON.stringify([{ id: "a", title: "Title", body: "body", folded: true, color: 2 }, { id: "b", title: "", body: "old", folded: false, color: 1, copy: true }]),
    "sticky-list:/repo/main": "token",
    [`sticky:${JSON.stringify(["/repo/main", "b"])}`]: JSON.stringify({ id: "b", title: "", body: "edited", folded: false, color: 3 }),
    [`sticky:${JSON.stringify(["/repo/main", "gone"])}`]: JSON.stringify({ id: "gone", title: "deleted before", body: "", folded: false, color: 0 }),
    "stickies:general": JSON.stringify([{ id: "a", title: "Only a title", body: "", folded: false, color: 0 }]),
  },
};
const dataFolder = () => join(app.home, "herdr-app/data/workbench-notes");
const stateFolder = () => join(app.home, "herdr-app");
const backups = () => readdirSync(stateFolder()).filter((name) => name.startsWith("notes-backup"));
const noteFiles = () => existsSync(join(app.home, "herdr-app", "notes"))
  ? Object.fromEntries(readdirSync(join(app.home, "herdr-app", "notes")).sort().map((name) => [name, readFileSync(join(app.home, "herdr-app", "notes", name), "utf8")])) : {};
function saveCards() { writeFileSync(join(dataFolder(), "store-1.json"), JSON.stringify(Object.fromEntries(storage))); }
function oldStore({ notes = OLD.notes, cards = OLD.cards } = {}) {
  mkdirSync(dataFolder(), { recursive: true });
  writeFileSync(join(dataFolder(), "store.json"), JSON.stringify(notes), { mode: 0o600 });
  for (const [key, value] of Object.entries(cards)) storage.set(key, value);
  saveCards();
  app.flush = async () => saveCards();
}
const oldKeys = () => Object.fromEntries(Object.keys(OLD.cards).map((key) => [key, storage.get(key)]));
const EXPECTED = {
  "general.md": "General note\n", "root.md": "Root", "widget-main-draft-1.md": "Draft", "widget-main-repo.md": "Repo note",
  "widget-main.md": "Tree\n\n* paste $HOME ✓",
};
const CARDS = ["Title\nbody", "edited", "Only a title"];

await test("the first start copies each note to a file and all stacks to one, and the old data keeps its bytes", async () => {
  oldStore();
  const before = readFileSync(join(dataFolder(), "store.json")), firstStore = readFileSync(join(dataFolder(), "store-1.json"), "utf8");
  const view = stickies(), row = await render(view);
  assert.deepEqual(noteFiles(), EXPECTED);
  assert.equal(statSync(join(app.home, "herdr-app", "notes")).mode & 0o777, 0o700);
  assert.deepEqual(values(row), CARDS);
  assert.equal(new Set(cards(row).map((card) => card.surface)).size, 3, "each keeps its color");
  assert.deepEqual(readFileSync(join(dataFolder(), "store.json")), before);
  assert.deepEqual(oldKeys(), OLD.cards);
  const saved = JSON.parse(readFileSync(join(dataFolder(), "store-1.json"), "utf8"));
  for (const [key, value] of Object.entries(OLD.cards)) assert.equal(saved[key], value);
  const backup = join(stateFolder(), "notes-backup");
  assert.equal(statSync(backup).mode & 0o777, 0o700);
  assert.deepEqual(readdirSync(backup).sort(), ["store-1.json", "store.json"]);
  assert.deepEqual(readFileSync(join(backup, "store.json")), before);
  assert.equal(readFileSync(join(backup, "store-1.json"), "utf8"), firstStore, "from before any new key");
  assert.equal(statSync(join(backup, "store.json")).mode & 0o777, 0o600);
  assert.deepEqual(backups(), ["notes-backup"]);
  assert.deepEqual(app.notices, []);
});

await test("a deleted note or card does not come back, and the backup stays the first one", async () => {
  app.state = join(app.home, "my state");
  oldStore();
  const view = stickies();
  await render(view);
  rmSync(join(app.home, "herdr-app", "notes", "general.md"));
  writeFileSync(join(app.home, "herdr-app", "notes", "widget-main.md"), "Edited later");
  action(cards(view.render(cx))[0], "remove");
  fields(view.render(cx))[0].edit("edited later", cx);
  await settle();
  const { exec } = app, commands = [];
  app.exec = (...args) => { commands.push(args[0]); return exec(...args); };
  assert.deepEqual(await latest(), ["edited later", "Only a title"]);
  const { "general.md": _, ...rest } = EXPECTED;
  assert.deepEqual(noteFiles(), { ...rest, "widget-main.md": "Edited later" });
  assert.deepEqual([commands, app.notices], [[], []], "the next start has nothing to do");
  // An earlier version of Herdr can run again and change its note.
  app.exec = exec;
  writeFileSync(join(dataFolder(), "store.json"), JSON.stringify({ ...OLD.notes, general: "New general" }));
  await latest();
  assert.equal(noteFiles()["general.md"], "New general");
  assert.equal(JSON.parse(readFileSync(join(stateFolder(), "notes-backup", "store.json"))).general, "General note\n");
  assert.deepEqual(oldKeys(), OLD.cards);
});

for (const name of ["notes", "notes-backup"]) {
  await test(`a symbolic link at ${name} cannot redirect migration`, async () => {
    oldStore();
    const outside = join(app.home, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(stateFolder(), name));
    assert.deepEqual(await latest(), []);
    assert.deepEqual(readdirSync(outside), []);
    assert.deepEqual(Object.fromEntries(storage), OLD.cards);
    assert.match(app.notices[0].body, /symbolic link/);
    assert.doesNotMatch(JSON.stringify(app.notices), /General note|edited/);
  });
}

await test("a backup that fails copies nothing and says so without any text", async () => {
  oldStore();
  writeFileSync(join(stateFolder(), "notes-backup"), "a file");
  assert.deepEqual(await latest(), []);
  assert.deepEqual(noteFiles(), {});
  assert.deepEqual(Object.fromEntries(storage), OLD.cards);
  assert.equal(app.notices.length, 1);
  assert.match(app.notices[0].body, /could not back them up/i);
  assert.doesNotMatch(JSON.stringify(app.notices), /General note|edited/);
  rmSync(join(stateFolder(), "notes-backup"));
  assert.deepEqual(await latest(), CARDS, "the next start tries again");
  assert.deepEqual(noteFiles(), EXPECTED);
});

await test("a flush that fails before the backup copies nothing", async () => {
  oldStore();
  app.flush = async () => { throw Error("Flush failed"); };
  await latest();
  assert.deepEqual([noteFiles(), Object.fromEntries(storage)], [{}, OLD.cards]);
  assert.match(app.notices[0].body, /Flush failed/);
});

await test("no existing file is overwritten, and the same text counts as copied", async () => {
  oldStore();
  addNote("general.md", "Mine");
  addNote("general-2.md", Buffer.from([0xff, 0xfe]));
  mkdirSync(join(app.home, "herdr-app", "notes", "root.md"));
  addNote("widget-main.md", OLD.notes["/src/acme/widget/main"]);
  await latest();
  rmSync(join(app.home, "herdr-app", "notes", "root.md"), { recursive: true });
  const { "general.md": general, "root.md": root, ...rest } = EXPECTED;
  const { "general-2.md": _, ...found } = noteFiles();
  assert.deepEqual(found, { ...rest, "general.md": "Mine", "general-3.md": general, "root-2.md": root });
  assert.deepEqual(app.notices, []);
});

await test("two copies at once make no double file and no double card", async () => {
  oldStore();
  const { write } = app, first = structuredClone([...storage]);
  // Both see that the file is not there, then create it.
  app.write = async (...args) => { await new Promise((resolve) => setTimeout(resolve, 5)); return write(...args); };
  const views = [stickies(), stickies()];
  for (const view of views) view.render(cx);
  await settle();
  assert.deepEqual(noteFiles(), EXPECTED);
  for (const view of views) assert.deepEqual(values(await render(view)), CARDS);
  assert.deepEqual(stackList().cards.length, 3);
  assert.deepEqual(backups(), ["notes-backup"]);
  assert.deepEqual(readdirSync(join(stateFolder(), "notes-backup")).sort(), ["store-1.json", "store.json"]);
  // Another process loaded the store before the first one wrote it.
  const stored = Object.fromEntries(storage);
  storage.clear();
  for (const [key, value] of first) storage.set(key, value);
  assert.deepEqual(await latest(), CARDS);
  assert.deepEqual([Object.fromEntries(storage), noteFiles()], [stored, EXPECTED], "it writes the same data");
  assert.deepEqual(app.notices, []);
});

await test("a file that another copy is still writing gets no second one, and one that stays unfinished is kept", async () => {
  oldStore();
  const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
  app.sleep = wait;
  app.write = async (path, text) => {
    writeFileSync(path, "", { flag: "wx" });
    const bytes = Buffer.from(text);
    // One part ends inside the last character.
    for (const end of [0, 3, bytes.length - 1, bytes.length]) {
      await wait();
      writeFileSync(path, bytes.subarray(0, end));
    }
  };
  const views = [stickies(), stickies()];
  for (const view of views) view.render(cx);
  await settle();
  assert.deepEqual(noteFiles(), EXPECTED);
  assert.deepEqual(app.notices, []);
  storage.delete("copied-notes");
  writeFileSync(join(app.home, "herdr-app", "notes", "general.md"), "Gen");
  await latest();
  assert.deepEqual(noteFiles(), { ...EXPECTED, "general.md": "Gen", "general-2.md": "General note\n" });
});

await test("a second app that finishes its backup first leaves one whole backup", async () => {
  oldStore();
  const { exec } = app, results = [];
  app.exec = async (cmd, args) => {
    if (cmd !== "/bin/sh") return exec(cmd, args);
    results.push(...await Promise.all(Array.from({ length: 6 }, () => exec(cmd, args))));
    return results[0];
  };
  await latest();
  assert.deepEqual(results.map(({ code, stderr }) => [code, stderr]), Array(6).fill([0, ""]));
  assert.deepEqual(backups(), ["notes-backup"]);
  assert.deepEqual(readdirSync(join(stateFolder(), "notes-backup")).sort(), ["store-1.json", "store.json"]);
});

await test("damaged old data does not stop the other copies, and its text shows nowhere", async () => {
  oldStore({ cards: { ...OLD.cards, "stickies:/bad": "SECRET {", "stickies:/half": '[{"id":"x","title":"SECRET"},{"id":"y","title":"Whole","body":"","color":0}]' } });
  writeFileSync(join(dataFolder(), "store.json"), '{"general":"SECRET');
  assert.deepEqual(await latest(), ["Whole", ...CARDS]);
  assert.deepEqual(noteFiles(), {});
  assert.equal(storage.get("stickies:/bad"), "SECRET {");
  assert.equal(app.notices.length, 1);
  assert.match(app.notices[0].title, /not copied yet/);
  assert.doesNotMatch(JSON.stringify(app.notices), /SECRET/);
  app.notices = [];
  assert.deepEqual(await latest(), ["Whole", ...CARDS]);
  assert.deepEqual(app.notices, [], "a later start says nothing new");
  assert.equal(storage.get("stickies:/bad"), "SECRET {");
});

await test("a full store keeps the old cards, adds no half stack and tries again at the next start", async () => {
  oldStore();
  app.writeError = "stack";
  await latest();
  assert.deepEqual([...storage.keys()].filter((key) => key.startsWith("card:")), []);
  assert.deepEqual(oldKeys(), OLD.cards);
  assert.match(app.notices[0].body, /Disk full/);
  app.writeError = false;
  assert.deepEqual(await latest(), CARDS);
});

await test("a note whose file cannot be made is tried again, and the others are copied", async () => {
  oldStore();
  const { write } = app;
  app.write = async (path, ...args) => { if (path.endsWith("general.md")) throw Error("Permission denied"); return write(path, ...args); };
  await latest();
  const { "general.md": _, ...rest } = EXPECTED;
  assert.deepEqual(noteFiles(), rest);
  assert.equal(app.notices.length, 1);
  assert.doesNotMatch(app.notices[0].body, /General note/);
  app.write = write;
  await latest();
  assert.deepEqual(noteFiles(), EXPECTED);
});

await test("without earlier data nothing is backed up, written or made", async () => {
  for (const notes of [null, { general: "", "/repo/main": "" }]) {
    if (notes) oldStore({ notes, cards: {} });
    app.exec = () => assert.fail("no command");
    assert.deepEqual(await latest(), []);
    assert.deepEqual([noteFiles(), backups(), storage.size, app.notices], [{}, [], 0, []]);
  }
});

await test("a copy that ends while Stickies shows adds its cards to the stack", async () => {
  oldStore();
  const gate = Promise.withResolvers(), { exec } = app;
  app.exec = async (cmd, ...args) => { if (cmd === "/bin/sh") await gate.promise; return exec(cmd, ...args); };
  const view = stickies();
  view.render(cx);
  await until(() => view.stickies.open);
  click(view.render(cx), "add-sticky");
  assert.deepEqual(values(view.render(cx)), [""]);
  gate.resolve();
  await settle();
  assert.deepEqual(values(view.render(cx)), ["", ...CARDS]);
});

await test("the mods write nothing to a log", () => {
  const mods = new URL("../herdr-app/mods/", import.meta.url);
  for (const mod of ["repo-notes", "repo-editor"]) {
    for (const file of readdirSync(new URL(mod, mods)).filter((name) => name.endsWith(".js"))) {
      assert.doesNotMatch(readFileSync(new URL(`${mod}/${file}`, mods), "utf8"), /console\./, file);
    }
  }
});

await test("check mode writes nothing and never starts a command", async () => {
  oldStore();
  app.checking = true;
  app.exec = () => assert.fail("Unexpected command");
  for (const part of ["tools", "rail", undefined, "stickies"]) block(part).render(cx);
  await settle();
  assert.deepEqual([app.shared, app.writes, noteFiles()], [{}, [], {}]);
});

console.log(`herdr-app workbench-notes: ${cases} cases passed`);
