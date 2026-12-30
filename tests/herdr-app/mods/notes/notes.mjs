#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { drawsAsHerdr, fakeHerdr, fakeStorage, focusHandle, until } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";

// Drive the Workbench blocks through their buttons and native editors.
const app = {};
const storage = fakeStorage(), { getItem, setItem } = localStorage;
Object.assign(localStorage, {
  getItem(key) {
    if (app.readError) throw Error("Cannot read notes");
    if (key === "stack") app.stackReads++;
    return getItem(key) ?? app.missing;
  },
  setItem(key, value) {
    if (app.writeError === true || app.writeError === key) throw Error("Disk full");
    app.writes.push({ key, bytes: Buffer.byteLength(value) });
    setItem(key, value);
  },
  flush: () => app.flush?.(),
});
/** An element of these tests is an array of its children, with the values of some calls under a shorter name. */
const SHORT = {
  id: "name", on_hover: "hovered", disabled: "off", tooltip: "tip", on_click: "click", on_key_down: "keyDown", on_mouse_down_out: "outside", aria_selected: "selected", selected: "open",
  border_color: "border", w: "width", h: "height", max_h: "bound", max_w: "most", on_size_change: "resize", on_window_mouse_move: "windowMove", bg: "surface", accessibility_label: "label",
};
const div = () => new Proxy([], {
  get: (row, key, self) => key in row || key === "then" ? row[key] : (arg, fn) => {
    if (key === "child" || key === "content" || key === "trigger") row.push(arg);
    else if (key === "children") row.push(...arg);
    else if (key === "when") { if (arg) fn(self); }
    else if (key === "focus") { const ring = div(); arg(ring); row.ring = ring.border; }
    else if (key === "line_height" && Object(row[0]) === row[0]) row[0].lineHeight = arg;
    else if (key.startsWith("overflow_y_scroll")) row.scrollMode = key;
    else if (key === "on_mouse_down" && arg === "left") row.down = fn;
    else if (key === "on_window_mouse_up" && arg === "left") row.windowUp = fn;
    else if (key in SHORT) row[SHORT[key]] = arg;
    return self;
  },
});
const button = { new: (id) => div().id(id) }, field = { new: (state) => div().child(state) };
fakeHerdr(app, {
  div, svg: (path) => div().id(path), Button: button, HoverCard: button, Popup: { new: (id, trigger) => div().id(id).child(trigger) },
  Editor: field, Input: field, Textarea: field,
  theme: () => ({ selected: "#sel", accent: "#acc" }), home: () => app.home, appHome: () => `${app.home}/herdr-app`,
  layout: () => ({ children: [app.sidebar, app.panel, app.tools, { id: "rail", size: { px: 36 } }] }),
  openOverlay: (spec) => { if (!app.openOverlay) throw Error("Nothing here opens an overlay"); return app.openOverlay(spec); }, closeOverlay() {},
  spaces: () => [{ id: app.space, active: true, machine: app.machine, tabs: app.tabs }], panes: () => [app.pane, ...app.others], focused: () => app.pane,
});
const { default: Notes } = await import("../../../../herdr-app/mods/notes/main.js");
drawsAsHerdr(Notes);
const { noteDate } = await import("../../../../herdr-app/mods/notes/recent.js");
const { default: Sharpen } = await import("../../../../herdr-app/mods/sharpen/main.js");
drawsAsHerdr(Sharpen);

// Each test has its own home. The commands for the notes folder run for real.
const command = (name, args) => new Promise((resolve) => {
  const env = { PATH: process.env.PATH, HOME: app.home };
  execFile(name, args, { env, cwd: app.home }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) || 1 : 0, stdout, stderr }));
});

const tasks = [];
const cx = {
  notify() { app.redraws++; }, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); },
  sleep: async () => app.sleep?.(),
  focus_handle: () => focusHandle(app),
  timer: { after(ms, run) { const timer = { ms, run, cancel() { app.timers.delete(timer); } }; app.timers.add(timer); return timer; } },
};
async function settle() {
  while (tasks.length) await Promise.all(tasks.splice(0));
}
/** The opened note waits for its tab, which these tests do not make. */
async function openedNote() {
  app.sleep = () => new Promise(() => {});
  await until(() => app.runs.length);
  tasks.length = 0;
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
  return view;
}
const element = (row, id) => row.name === id ? row : row.filter(Array.isArray).map((child) => element(child, id)).find(Boolean);
const fields = (row) => row.flat(Infinity).filter((v) => v?.type);
const values = (row) => fields(row).map((input) => input.value());
const label = (row) => row.flat(Infinity).filter((v) => typeof v === "string").join(" ");
async function render(view) {
  view.render(cx);
  await settle();
  return view.render(cx);
}
let homes = 0;
beforeEach(() => {
  storage.clear();
  const home = join(temp, `home ${++homes}`); // the folder's name has a space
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
    tabs: [{ id: "a", name: "zsh", active: true }], viewport: { width: 1720, height: 690 }, zoom: 1, keyboard: null, revealed: null, tools: { id: "repo-tools", size: { px: 208 } },
    sidebar: { id: "sidebar", size: { px: 363 } }, panel: { id: "panel", hidden: true, children: [{ id: "panel-body", active: "files", children: ["files", "changes", "sharpen"].map((id) => ({ id })) }] },
    active: true, terminals: [], runs: [], notices: [], shared: {}, timers: new Set(), machine: null, space: "s1", checking: false, readError: false, writeError: false, flush: null,
    missing: null, openOverlay: null, writes: [], redraws: 0, stackReads: 0, sleep: null,
    exec: async (cmd, args, { cwd } = {}) => {
      if (cmd !== "env") return command(cmd, args);
      assert.deepEqual([cmd, args], ["env", ["LC_ALL=C", "git", "rev-parse", "--show-toplevel"]]);
      return { code: 0, stdout: cwd.replace(/\/src$/, "") + "\n" };
    },
  });
});
afterEach(async ({ passed }) => {
  if (passed) return settle();
  // What a failed test left waits for ever, else this file would never end.
  app.sleep = () => new Promise(() => {});
  tasks.length = 0;
});

test("Notes opens the recent list with New note first, and Enter then opens a new note", async () => {
  addNote("a.md", "# Alpha");
  const rail = block("rail"), menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Alpha"]);
  assert.deepEqual([element(menu, "recent-list")[0].selected, app.runs], [true, []]);
  const before = readdirSync(join(app.home, "herdr-app", "notes"));
  fields(menu)[0].emit("submit", cx);
  await openedNote();
  assert.equal(element(rail.render(cx), "recent-notes"), undefined);
  const [name, args] = app.runs[0];
  assert.equal(name, "tab.new");
  assert.deepEqual([args.mod, args.name, args.space], ["workbench-editor", "New note", "s1"]);
  assert.match(args.props.path, /\/notes\/\d{4}-\d\d-\d\d-\d{6}\.md$/);
  assert.ok(args.props.path.startsWith(app.home));
  assert.deepEqual(readdirSync(join(app.home, "herdr-app", "notes")), before, "only the first character makes the file");
});

test("only the measured toolbar width is reserved, even after a zoom change", async () => {
  const tools = block("tools");
  const measure = (width) => element(tools.render(cx), "toolbar-buttons").resize({ width }, cx);
  measure(162.5);
  assert.deepEqual(app.runs, [["layout.resize", { id: "repo-tools", px: 163 }]]);
  app.tools.size.px = 163;
  app.zoom = 1.25;
  measure(203.125);
  assert.equal(app.runs.length, 1, "an unchanged width does not cause a resize loop");
});

// The bar as rows of [id, visible name].
const bar = (view) => element(view.render(cx), "toolbar-buttons").map((el) => [el.name, label(el)]);
const IDS = ["panel-files", "panel-changes"], NAMES = ["Files", "Changes"];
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
    const file = icon.replace("workbench-", "");
    assert.ok(existsSync(new URL(`../../../../herdr-app/mods/${file}`, import.meta.url)), icon);
  }
}

test("the rail has the tools for the session at the top, and those for the setup and the user at the bottom", () => {
  const rail = block("rail");
  assert.deepEqual(railRow(rail).map((el) => el?.label ?? null), ["Artifacts", "Checks", "Sharpen", null, "Rules & skills", "Connections", "Notes", "Stickies", "Insights"]);
  const icons = ["workbench-artifacts/artifacts.svg", "workbench-checks/checks.svg", "workbench-sharpen/pencil.svg", "workbench-sources/layers.svg", "workbench-connections/plug.svg", "workspace-chrome/file-text.svg", "workbench-notes/sticky-note.svg", "workbench-prompt-insights/chart.svg"];
  railButtons(rail).forEach((el, i) => hasIcon(el, icons[i]));
  app.shared["workspace.panels"] = [];
  assert.equal(railButtons(rail).length, 8, "the shared list hides no button of the rail");
});

test("the top bar has only Files and Changes, each with its icon, name, tooltip and accessibility label", () => {
  const tools = block("tools"), row = element(tools.render(cx), "toolbar-buttons");
  assert.deepEqual(bar(tools), IDS.map((id, i) => [id, NAMES[i]]));
  ["files/file.svg", "workbench-tabs/changes.svg"].forEach((icon, i) => hasIcon(row[i], icon));
  assert.ok(!element(row, "mods/workspace-chrome/chevron-down.svg"), "no arrow, because no menu opens");
  assert.match(readFileSync(new URL("../../../../herdr-app/mods/tabs/changes.svg", import.meta.url), "utf8"), /stroke-width="2"/);
  for (app.viewport.width of [1720, 700]) {
    const buttons = [...element(tools.render(cx), "toolbar-buttons")];
    assert.deepEqual(buttons.map((el) => el.tip), NAMES);
    assert.deepEqual(buttons.map((el) => el.label), buttons.map((el) => el.tip));
  }
});

const ICONS = 2 * 28 + 2 + 10; // two buttons, a gap and the end of the bar

test("all names go at the same width, which leaves the active tab its room", () => {
  const tools = block("tools");
  const names = () => bar(tools).map(([, name]) => name);
  const room = () => element(tools.render(cx), "toolbar-buttons").most;
  for (const [sidebar, zoom] of [[363, 1], [268, 1], [268, 2], [0, 1]]) {
    app.sidebar = { id: "sidebar", hidden: !sidebar, size: { px: sidebar } };
    app.zoom = zoom;
    let last = null, changes = 0;
    for (app.viewport.width = 300; app.viewport.width <= 3000; app.viewport.width += 9) {
      const shown = names(), all = shown.every(Boolean);
      assert.ok(all || !shown.some(Boolean), `${app.viewport.width}: ${shown}`);
      if (all) assert.deepEqual(shown, NAMES);
      if (last !== null && last !== all) changes++;
      last = all;
      // The rest of the row holds 11 px, or the window's buttons and "Show sidebar", then "+".
      const rest = app.viewport.width / zoom - sidebar - room();
      if (room() > ICONS) assert.ok(rest >= 145 + 28 + (sidebar ? 11 : 76 / zoom + 28), `${app.viewport.width}: ${rest}`);
    }
    assert.deepEqual([changes, last], [1, true]);
  }
});

test("the names stay only while every open tab fits beside them, and the icons keep their place", () => {
  const tools = block("tools"), icons = () => bar(tools).every(([, name]) => !name);
  const first = () => { for (app.viewport.width = 300; icons(); app.viewport.width++); return app.viewport.width; };
  const add = (id, name, extra = {}) => {
    app.tabs = [...app.tabs, { id, name, named: true, active: false, ...extra }];
    app.others.push({ pane: id, tab: id, terminal: id, name: null });
  };
  for (const name of ["zsh", "x".repeat(20), "x".repeat(90)]) add(`t${app.tabs.length}`, name);
  const last = first();
  app.viewport.width = last - 1;
  assert.ok(icons());
  app.tabs = app.tabs.slice(0, 2);
  assert.ok(!icons(), "a closed tab brings the names back");
  // Any number of tabs leaves the icons.
  for (let i = 0; i < 30; i++) add(`many${i}`, "a long tab name");
  app.viewport.width = 1720;
  assert.deepEqual([icons(), bar(tools).length], [true, IDS.length]);
  assert.equal(element(tools.render(cx), "toolbar-buttons").most, 1720 - 363 - 39 - 145);
});

test("Files and Changes follow workspace.panels", () => {
  const tools = block("tools");
  for (const [saved, first] of [[undefined, IDS.slice(0, 2)], [["files", "changes", "notes"], IDS.slice(0, 2)], [["changes"], ["panel-changes"]], [["files", "sharpen"], ["panel-files"]], [[], []]]) {
    app.shared["workspace.panels"] = saved;
    assert.deepEqual(bar(tools).map(([id]) => id), first);
  }
});

test("each panel button opens its panel and closes it again", () => {
  const tools = block("tools"), rail = block("rail"), body = app.panel.children[0];
  for (const [view, id] of [[tools, "files"], [tools, "changes"], [rail, "sharpen"]]) {
    const button = () => element(view.render(cx), `panel-${id}`);
    app.runs = [];
    app.panel.hidden = true;
    body.active = id === "files" ? "changes" : "files";
    assert.equal(button().open, false, "a closed panel marks no button");
    button().click({}, cx);
    assert.deepEqual(app.runs, [["layout.select", { stack: "panel-body", child: id }], ["layout.show", { id: "panel" }]]);
    app.panel.hidden = false;
    body.active = id;
    assert.deepEqual([button().open, button().surface], [true, "#sel"]);
    button().click({}, cx);
    assert.deepEqual(app.runs.at(-1), ["layout.hide", { id: "panel" }]);
  }
});

test("the rail marks each open panel, also two at once", () => {
  const rail = block("rail");
  assert.deepEqual(active(rail), []);
  app.panel = { id: "panel", hidden: false, children: [{ id: "checks" }, { id: "panel-body", active: "sources", children: ["files", "sharpen", "sources"].map((id) => ({ id })) }] };
  assert.deepEqual(active(rail), ["panel-checks", "panel-sources"]);
  app.panel.children[1].active = "files";
  assert.deepEqual(active(rail), ["panel-checks"], "Files has its button in the top bar");
});

test("a link cannot turn another folder into private notes", async () => {
  const real = join(app.home, "synced");
  mkdirSync(real);
  symlinkSync(real, join(app.home, "herdr-app", "notes"));
  const rail = block("rail");
  app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null, name: `a.md · ${real}/a.md` };
  assert.deepEqual(active(rail), []);
  assert.match(label(await openRecent(rail)), /symbolic link/);
  assert.deepEqual(app.runs, []);
});

test("one active style marks a shown note and a shown Insights tab", () => {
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

test("the palette has a command for each tool of the rail, which opens it beside the open panel", async () => {
  const { palette } = JSON.parse(readFileSync(new URL("../../../../herdr-app/mods/notes/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(palette.map((entry) => entry.command).toSorted(), ["artifacts", "checks", "connections", "insights", "new-sticky", "notes", "sharpen", "sharpen-stop", "sharpen-typed", "sources", "stickies"].map((name) => `workbench-notes.${name}`));
  const send = async (command) => { app.send(command); await Promise.resolve(); };
  const rail = block("rail");
  Object.assign(app.panel, { hidden: false, children: [{ id: "checks", hidden: true }, ...app.panel.children] });
  await send("checks");
  assert.deepEqual(app.runs, [["layout.show", { id: "checks" }]]);
  assert.ok(app.shared["workbench-checks.opened"] > 0, "and it takes the keyboard");
  await send("insights");
  assert.deepEqual(app.runs.at(-1), ["tab.new", { mod: "workbench-prompt-insights", props: {}, name: "Insights" }]);
  await send("stickies");
  assert.deepEqual(active(rail), ["toggle-stickies"]);
  await send("notes");
  await until(() => recentTitles(element(rail.render(cx), "recent-notes")).length);
  assert.deepEqual(active(rail), ["notes", "toggle-stickies"]);
  assert.equal(app.keyboard, fields(element(rail.render(cx), "recent-notes"))[0]);
});

test("Insights opens one tab, also for two quick clicks, and then selects it in any space", async () => {
  const { insightsOpened, openInsights } = await import("../../../../herdr-app/shared/insights.js");
  const rail = block("rail"), request = () => app.shared["workbench-prompt-insights.open"];
  const opened = ["tab.new", { mod: "workbench-prompt-insights", props: {}, name: "Insights" }];
  click(rail.render(cx), "open-insights");
  click(rail.render(cx), "open-insights");
  app.send("insights");
  await Promise.resolve();
  assert.deepEqual(app.runs, [opened]);
  assert.deepEqual(Object.keys(request()), ["at"]);
  assert.ok(Math.abs(Date.now() - request().at) < 5000);
  app.others = [{ pane: "i", terminal: null, mod: "workbench-prompt-insights", tab: "elsewhere", focused: true, cwd: null }];
  insightsOpened(); // the new tab says so
  openInsights({ hit: { key: "h" }, caller: "popup", restore: { query: "q" } });
  assert.deepEqual(app.runs.slice(1), [["tab.select", { id: "elsewhere" }], ["pane.focus", { pane: "i" }]]);
  assert.deepEqual({ ...request(), at: 0 }, { hit: { key: "h" }, caller: "popup", restore: { query: "q" }, at: 0 });
  // A tab that closes soon after it opened can open again at once.
  app.others = [];
  click(rail.render(cx), "open-insights");
  assert.deepEqual(app.runs.at(-1), opened);
  app.others = [{ pane: "j", terminal: null, mod: "workbench-prompt-insights", tab: "new", focused: true, cwd: null }];
  insightsOpened();
  rail.render(cx);
  app.others = [];
  app.runs = [];
  click(rail.render(cx), "open-insights");
  assert.deepEqual(app.runs, [opened]);
  // Herdr did not open the last one.
  const { now } = Date;
  try {
    Date.now = () => now() + 6000;
    click(rail.render(cx), "open-insights");
  } finally {
    Date.now = now;
  }
  assert.deepEqual(app.runs, [opened, opened]);
});

test("the bar and the rail remember the last terminal for a file's tab, also in a remote space and while the panels are hidden", async () => {
  const { location } = await import("../../../../herdr-app/shared/last-terminal.js");
  const terminal = app.pane;
  for (const part of ["tools", "rail"]) {
    const view = block(part);
    for (const [machine, pane] of [[null, "near"], ["remote", "far"]]) {
      app.machine = machine;
      app.pane = { ...terminal, pane, cwd: `/repo/${part} ${pane}` };
      app.others = [];
      view.render(cx);
      app.others = [{ pane: "first", terminal: "t0", tab: "a", cwd: "/repo/other" }, { ...app.pane, focused: false }];
      app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null };
      assert.equal(location().cwd, `/repo/${part} ${pane}`);
    }
  }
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

test("Recent notes also has the notes that could not save", async () => {
  const rail = block("rail");
  const lost = join(app.home, "herdr-app", "notes", "2026-12-26-090000.md");
  app.shared["workbench-editor.dirty"] = { [`2026-12-26-090000.md · ${lost}`]: true, "main.js · /repo/main.js": true, [`x.md · box:${app.home}/herdr-app/notes/x.md`]: true };
  const menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "2026-12-26-090000.md (not saved)"]);
  click(menu, `note-${lost}`);
  await openedNote();
  assert.equal(app.runs[0][1].name, "2026-12-26-090000.md", "the tab name can follow the title later");
  addNote("a.md", "# There\n");
  rail.recent.closedAt = 0;
  assert.deepEqual(recentTitles(await openRecent(rail)), ["New note", "2026-12-26-090000.md (not saved)", "There"]);
});

test("Recent notes lists the Markdown files of the notes folder with dates, newest first, and reads them at each opening", async () => {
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
  assert.equal(app.keyboard, fields(menu)[0]);
  menu.keyDown({ key: "escape" }, cx);
  rail.recent.closedAt = 0;
  addNote("c.md", "Later", now + 1000);
  assert.equal(recentTitles(await openRecent(rail))[1], "Later");
});

test("Recent notes searches titles and text, and the keys pick a note", async () => {
  addNote("a.md", "# Alpha\nshared word", 3e12 / 2);
  const beta = addNote("b.md", "# Beta\nshared Thing", 2e12 / 2);
  addNote("c.md", "# Gamma\n", 1e12 / 2);
  const rail = block("rail");
  let menu = await openRecent(rail);
  const [input] = fields(menu);
  input.type("SHARED  ", cx);
  menu = element(rail.render(cx), "recent-notes");
  assert.deepEqual(recentTitles(menu), ["Alpha", "Beta"]);
  menu.keyDown({ key: "up" }, cx);
  assert.equal(element(rail.render(cx), "recent-list")[1].selected, true);
  input.type("nothing", cx);
  assert.match(label(element(rail.render(cx), "recent-notes")), /No note has these words/);
  input.emit("submit", cx);
  assert.ok(element(rail.render(cx), "recent-notes"));
  input.type("thing shared", cx);
  input.emit("submit", cx);
  assert.equal(element(rail.render(cx), "recent-notes"), undefined);
  assert.equal(input.released, true);
  await openedNote();
  assert.deepEqual(app.runs, [["tab.new", { mod: "workbench-editor", props: { path: beta }, name: "Beta", space: "s1" }]]);
});

test("Recent notes shows the tab of a note that is already open and skips links", async () => {
  const path = addNote("a.md", "# Alpha");
  symlinkSync(path, join(app.home, "herdr-app", "notes", "alias.md"));
  app.others = [{ pane: "e1", mod: "workbench-editor", tab: "t9", name: `a.md · ${path}` }];
  const rail = block("rail"), menu = await openRecent(rail);
  assert.deepEqual(recentTitles(menu), ["New note", "Alpha"]);
  element(menu, "recent-list")[1].click({}, cx);
  await settle();
  assert.deepEqual(app.runs, [["tab.select", { id: "t9" }], ["pane.focus", { pane: "e1" }]]);
});

test("a notes folder that cannot be read says so", async () => {
  app.exec = async () => { throw Error("find failed"); };
  assert.match(label(await openRecent(block("rail"))), /find failed/);
});

test("a note goes to the Trash after a question, from the chosen row or the one under the pointer", async () => {
  const alpha = addNote("a.md", "# Alpha", 3e12 / 2), beta = addNote("b.md", "# Beta", 1e12 / 2), lost = join(app.home, "herdr-app", "notes", "lost.md");
  app.shared["workbench-editor.dirty"] = { [`lost.md · ${lost}`]: true };
  const { exec } = app, trashed = [], asked = [];
  app.openOverlay = (spec) => { asked.push(spec); return "o"; };
  app.exec = async (command, args, options) => command === "/usr/bin/trash" ? (trashed.push(args), { code: app.full ? 1 : 0, stdout: "", stderr: "no room" }) : exec(command, args, options);
  const rail = block("rail");
  await openRecent(rail);
  const draw = () => element(rail.render(cx), "recent-notes"), shown = () => [alpha, beta, lost].filter((path) => element(draw(), `trash-${path}`));
  assert.deepEqual(shown(), [], "New note is chosen");
  element(draw(), `note-${beta}`).hovered(true, cx);
  assert.deepEqual(shown(), [beta]);
  element(draw(), `note-${alpha}`).hovered(true, cx);
  element(draw(), `note-${beta}`).hovered(false, cx); // Herdr can say this after the next row
  assert.deepEqual(shown(), [alpha]);
  element(draw(), `note-${alpha}`).hovered(false, cx);
  draw().keyDown({ key: "down" }, cx);
  assert.deepEqual([label(draw()).includes("lost.md (not saved)"), shown()], [true, []], "a note without a file has only its draft");
  draw().keyDown({ key: "down" }, cx);
  assert.deepEqual(shown(), [alpha]);
  let stopped = 0;
  element(draw(), `trash-${alpha}`).click({}, { ...cx, stop_propagation() { stopped++; } });
  assert.deepEqual([stopped, draw(), trashed, app.runs], [1, undefined, [], []], "the row does not open the note, and nothing goes before the answer");
  const { mod, props } = asked[0];
  assert.deepEqual([mod, props.title, props.verb, props.lines], ["workbench-confirm", "Move “Alpha” to the Trash?", "Move to Trash", []]);
  const second = block("rail");
  // Each window has a rail, and each one gets the command.
  const answer = async (command) => { second.recent.trash(command.slice(command.indexOf(":") + 1), cx); app.send(command.replace("workbench-notes.", "")); await Promise.resolve(); await until(() => trashed.length || app.notices.length); };
  // The next character in its open tab would make the note again.
  app.others = [{ pane: "e1", mod: "workbench-editor", tab: "t9", name: `a.md · ${alpha}` }, { pane: "e2", mod: "workbench-editor", tab: "t9", name: `b.md · ${beta}` }];
  await answer(props.command.name);
  await until(() => app.runs.length);
  assert.deepEqual([trashed, app.runs, app.notices], [[[alpha]], [["pane.close", { pane: "e1" }]], []]);
  // Unsaved edits are named, and their tab stays with the last copy.
  app.shared["workbench-editor.dirty"] = { [`b.md · ${beta}`]: true };
  Object.assign(app, { runs: [] });
  trashed.length = 0;
  rail.recent.closedAt = 0;
  await openRecent(rail);
  element(draw(), `note-${beta}`).hovered(true, cx);
  click(draw(), `trash-${beta}`);
  assert.deepEqual(asked[1].props.lines, ["It has unsaved edits"]);
  await answer(asked[1].props.command.name);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual([trashed, app.runs], [[[beta]], []]);
  trashed.length = 0;
  app.full = true;
  await answer(asked[1].props.command.name);
  await until(() => app.notices.length);
  assert.deepEqual([app.notices[0].title, app.notices[0].body], ["Cannot move this note to the Trash", "no room"]);
  // Only a note of the folder can go.
  for (const path of [join(app.home, "other.md"), join(app.home, "herdr-app", "notes", "..", "x.md")]) {
    app.notices = [];
    trashed.length = 0;
    app.send(`trash-note:${path}`);
    await until(() => app.notices.length);
    assert.deepEqual(trashed, []);
  }
  app.full = false;
});

test("the dates of recent notes", () => {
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
  assert.equal(app.keyboard, input);
  assert.equal(app.revealed, 0);
  input.type(text, cx);
  await settle();
  return input;
}
test("New sticky in the palette shows the stack and gives the keyboard to one new card, also when the stack is open", async () => {
  const rail = block("rail"), view = block("stickies");
  assert.equal((await render(view)).length, 0);
  const ask = async () => { app.send("new-sticky"); await Promise.resolve(); return fields(cards(await render(view))[0])[0]; };
  const first = await ask();
  assert.deepEqual([cards(view.render(cx)).length, app.keyboard], [1, first]);
  first.type("one", cx);
  await settle();
  const second = await ask();
  assert.deepEqual([values(await render(view)), app.keyboard], [["", "one"], second]);
  await render(view);
  assert.equal(cards(view.render(cx)).length, 2, "one request adds one card");
  app.space = "s2";
  assert.equal(cards(await render(view)).length, 2, "a tab change adds nothing");
  // Two windows have a copy each, and only one adds the card, also if no window is in front.
  const other = block("stickies");
  assert.equal(cards(await render(other)).length, 2, "a new copy finds no old request");
  for (app.active of [true, false]) {
    const before = cards(await render(view)).length;
    app.send("new-sticky");
    await Promise.resolve();
    view.render(cx);
    other.render(cx);
    await settle();
    assert.equal(JSON.parse(storage.get("stack")).cards.length, before + 1);
    app.space = `s ${app.active}`;
    assert.equal(cards(await render(view)).length, before + 1);
    await render(other);
  }
  app.shared["workbench-notes.new-sticky"] = Date.now() - 6000;
  assert.equal(cards(await render(view)).length, 4, "an old request does nothing");
  assert.ok(active(rail).includes("toggle-stickies"));
});
const latest = async () => values(await render(stickies()));

test("rapid edits save the latest sticky without a flush or redraw per keystroke", async () => {
  const sizes = [];
  for (const count of [1, 100]) {
    storage.clear();
    const ids = Array.from({ length: count }, (_, i) => "card" + i);
    for (const id of ids) storage.set(`card:${id}`, JSON.stringify({ id, text: "x".repeat(512), color: 0 }));
    storage.set("stack", JSON.stringify({ cards: ids, copied: [] }));
    const list = storage.get("stack"), view = stickies(), [input] = fields(await render(view));
    Object.assign(app, { writes: [], stackReads: 0, redraws: 0 });
    const flush = delayFirstFlush();
    for (let i = 1; i <= 100; i++) input.type(`Revision ${i}`, cx);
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

test("Stickies shows the same cards in every folder, space and tab, also remote and without a terminal", async () => {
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

test("Stickies floats at a size that fits, and hides in one click", async () => {
  const rail = block("rail"), stack = block("stickies");
  app.viewport.width = 1584;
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
  assert.equal(app.keyboard, null);
  text.type("late", cx);
  assert.deepEqual(app.shared, { "workbench-notes.stickies": false });
  click(rail.render(cx), "toggle-stickies");
  assert.deepEqual(values(await render(stack)), ["Still editing"]);
  app.viewport.width = 816;
  app.viewport.height = 478;
  app.sidebar.hidden = true;
  const narrow = stack.render(cx);
  assert.equal(cards(narrow).scrollMode, "overflow_y_scroll", "the native scrollbar clips the last card in a capped list");
  assert.equal(cards(narrow).bound, 232, "the list must fit below the 30 px button and 8 px gap");
  action(cards(await render(stack))[0], "remove");
  await add(stack, "Again");
  assert.equal(cards(stack.render(cx)).bound, 188, "and above the Undo row");
  app.viewport.width = 300;
  app.zoom = 1.5;
  assert.ok(stack.render(cx).width <= 300 / 1.5 - 36 - 26, "the float stays clear of the rail");
});

test("the text, order and colors survive a restart", async () => {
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

test("the close button deletes at once, and Undo brings back the text, color and place", async () => {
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
  fields(view.render(cx))[1].type("a again", cx);
  await settle();
  assert.deepEqual(await latest(), ["new", "a again", "b", "c", "d"]);
});

test("Undo that cannot save keeps the card with Retry", async () => {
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

test("two windows add, edit and delete different stickies without overwriting the stack", async () => {
  const a = stickies(), b = stickies();
  await render(b);
  await add(a, "first");
  await add(b, "second");
  const one = stickies(), two = stickies();
  const left = cards(await render(one)), right = cards(await render(two));
  assert.equal(left.length, 2);
  fields(left[0])[0].type("edited B", cx);
  fields(right[1])[0].type("edited A", cx);
  assert.deepEqual(await latest(), ["edited B", "edited A"]);
  action(left[0], "remove");
  action(right[1], "remove");
  assert.deepEqual(await latest(), []);
});

test("a stale edit gets a separate editable copy, even after deletion", async () => {
  const a = stickies(), b = stickies(), c = stickies();
  const input = await add(a, "start");
  const [other] = fields(await render(b)), [stale] = fields(await render(c));
  const original = cards(a.render(cx))[0].name;
  input.type("newer", cx);
  other.type("my draft", cx);
  other.type("continued", cx);
  assert.deepEqual(await latest(), ["continued", "newer"]);
  const last = stickies();
  action(cards(await render(last))[1], "remove");
  stale.type("after deletion", cx);
  const recovered = await render(stickies());
  assert.deepEqual(values(recovered), ["after deletion", "continued"]);
  assert.ok(cards(recovered).every((card) => card.name !== original));
});

test("a stale close button cannot delete a newer edit", async () => {
  const a = stickies(), b = stickies();
  const input = await add(a, "old");
  const card = cards(await render(b))[0];
  input.type("updated", cx);
  action(card, "remove");
  assert.deepEqual(values(await render(b)), ["updated"]);
  assert.equal(element(b.render(cx), "undo-sticky"), undefined);
  assert.deepEqual(await latest(), ["updated"]);
  assert.match(app.notices.at(-1).body, /changed/i);
  assert.doesNotMatch(app.notices.at(-1).body, /updated/);
});

test("a late change cannot restore a sticky while its deletion flushes", async () => {
  const view = stickies(), input = await add(view, "original");
  action(cards(view.render(cx))[0], "remove");
  input.type("late", cx);
  assert.deepEqual(await latest(), []);
});

test("a failed deletion offers Retry and never deletes a newer edit on retry", async () => {
  const a = stickies(), b = stickies(), input = await add(a, "before"), card = cards(await render(b))[0];
  app.writeError = true;
  action(card, "remove");
  const failed = await render(b);
  assert.match(label(failed), /Not saved.*Retry/);
  assert.equal(element(failed, "undo-sticky"), undefined);
  app.writeError = false;
  input.type("changed", cx);
  action(cards(failed)[0], "retry");
  assert.deepEqual(values(await render(b)), ["changed"]);
});

test("an unchanged Retry button saves the newest edit but cannot retry a later deletion", async () => {
  const view = stickies(), input = await add(view, "original");
  app.writeError = true;
  input.type("one", cx);
  const first = cards(view.render(cx))[0];
  app.redraws = 0;
  input.type("two", cx);
  assert.equal(app.redraws, 0);
  app.writeError = false;
  action(first, "retry");
  assert.deepEqual(await latest(), ["two"]);
  app.writeError = true;
  input.type("three", cx);
  const failed = cards(view.render(cx))[0];
  action(failed, "remove");
  app.writeError = false;
  action(failed, "retry");
  assert.deepEqual(await latest(), ["two"]);
});

test("failed saves keep their text while hidden and retry against the latest version", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "before");
  const [newer] = fields(await render(other));
  app.writeError = true;
  input.type("mine", cx);
  await add(view, "another draft");
  app.shared["workbench-notes.stickies"] = false;
  assert.equal(fields(view.render(cx)).length, 0);
  app.writeError = false;
  app.shared["workbench-notes.stickies"] = true;
  newer.type("theirs", cx);
  const restored = await render(view);
  assert.deepEqual(values(restored), ["another draft", "mine"]);
  assert.match(label(restored), /Not saved.*Retry/);
  for (const card of cards(restored)) action(card, "retry");
  assert.equal(label(await render(view)).trim(), "");
  assert.deepEqual(await latest(), ["mine", "another draft", "theirs"]);
});

test("a failed edit stays recoverable after another window deletes the card and the tab changes", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "before");
  const card = cards(await render(other))[0];
  app.writeError = true;
  input.type("mine", cx);
  app.writeError = false;
  action(card, "remove");
  await settle();
  assert.deepEqual([...storage.keys()], ["stack"]);
  app.space = "s2";
  action(cards(await render(view))[0], "retry");
  assert.deepEqual(await latest(), ["mine"]);
});

test("out-of-order flushes cannot clear newer errors and final flush failures are reported", async () => {
  const view = stickies(), text = await add(view, "pending");
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  text.type("older", cx);
  app.flush = async () => { throw Error("Flush failed"); };
  text.type("latest", cx);
  finish();
  await settle();
  assert.match(label(view.render(cx)), /Not saved.*Retry/);
  await assert.rejects(view.close(), /Flush failed/);
  assert.match(app.notices.at(-1).body, /Flush failed/);
  assert.deepEqual(await latest(), ["latest"]);
});

test("Retry after a failed flush respects a later deletion of the accepted edit", async () => {
  const view = stickies(), other = stickies(), text = await add(view, "draft");
  app.flush = async () => { throw Error("Flush failed"); };
  text.type("reviewed", cx);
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

test("closing while a flush is pending respects a later deletion of that edit", async () => {
  const view = stickies(), text = await add(view, "draft");
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  text.type("reviewed", cx);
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

test("closing retries failed edits, rejects late changes and never writes over another window", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "original"), [newer] = fields(await render(other));
  app.writeError = true;
  input.type("draft", cx);
  app.writeError = false;
  newer.type("theirs", cx);
  const closing = view.close();
  input.type("late", cx);
  await closing;
  assert.deepEqual(await latest(), ["draft", "theirs"]);
});

test("closing saves the other cards even after one write fails, and shows no text", async () => {
  const view = stickies();
  const first = await add(view, "one"), blocked = [...storage.keys()].find((key) => key.startsWith("card:"));
  const second = await add(view, "two");
  app.writeError = true;
  first.type("Secret one", cx);
  second.type("Secret two", cx);
  app.writeError = blocked;
  await assert.rejects(view.close(), /^Error: Disk full$/);
  assert.equal(app.notices.at(-1).body, "Disk full");
  assert.deepEqual(await latest(), ["Secret two", "one"]);
});

test("a damaged or unreadable stack cannot be overwritten, not even by a pending edit, and no error shows its text", async () => {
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
    input.type("draft", cx);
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

test("check mode writes nothing and never starts a command", async () => {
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

test("one Sharpen icon opens the panel, and its card sharpens the text in the terminal", async () => {
  const { rail, draw, card, hover, press } = typed("claude", { states: [{ state: "running" }, { state: "done" }] });
  assert.equal(railButtons(rail).filter((el) => /sharpen/i.test(el.label)).length, 1);
  element(draw(), "panel-sharpen").click({}, cx);
  assert.ok(app.runs.some(([name, args]) => name === "layout.select" && args.child === "sharpen"), "a click still opens the panel");
  assert.deepEqual(app.calls, [], "nothing looks at the session before the pointer is there");
  await hover();
  assert.match(card(), /^Sharpen what I typed Uses Claude with your text and the session “Orders”\. .*Nothing presses Enter\. You can also hold the icon for a second\.$/);
  assert.deepEqual(app.calls, ["session"]);
  app.runs.length = 0;
  press();
  assert.deepEqual(app.runs, [["pane.focus", { pane: "p" }]], "Enter goes to the terminal, and not to the card");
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

test("the card says what goes where for a tool with no readable session, and why a click does nothing", async () => {
  const grok = typed("grok");
  await grok.hover();
  assert.match(grok.card(), /Uses Claude with your text and the instructions, README and file names of shop/);
  const outside = typed("antigravity", { repo: false });
  await outside.hover();
  assert.match(outside.card(), /Uses Claude with your text alone/);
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

test("a run that did not replace the text says so, and Stop ends one", async () => {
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

test("the command looks again at each run, waits for the answer and says what the run sends", async () => {
  const { rail } = typed("claude", { repo: false });
  app.readable = false;
  /** One use of the command: the request and the only notice. */
  const use = async () => {
    Object.assign(app, { files: {}, notices: [] });
    app.send("sharpen-typed");
    await until(() => Object.keys(app.files).length && !rail.quick.running.size);
    const [{ session, repo }] = Object.values(app.files);
    assert.equal(app.notices.length, 1);
    assert.deepEqual([app.notices[0].level, app.notices[0].title], ["info", "Sharpening your text with Claude"]);
    return [session?.name, repo?.name, app.notices[0].body];
  };
  const [none, outside, said] = await use();
  assert.deepEqual([none, outside], [undefined, undefined]);
  assert.match(said, /^Uses Claude with your text alone\./);
  app.repo = true; // git init, in the same folder
  const [, repo, more] = await use();
  assert.equal(repo, "shop");
  assert.match(more, /^Uses Claude with your text and the instructions, README and file names of shop\./);
  app.readable = true; // the agent answers
  const [session, , all] = await use();
  assert.equal(session, "Orders");
  assert.match(all, /^Uses Claude with your text and the session “Orders”\./);
});

test("the card, a hold and the command use the scope that the user chose in the panel, and never another one", async () => {
  const modes = globalThis[Symbol.for("workbench-sharpen.modes")];
  const run = async ({ rail }, start) => {
    Object.assign(app, { files: {}, notices: [] });
    start();
    await until(() => (Object.keys(app.files).length || app.notices.length) && !rail.quick.running.size);
    const [request] = Object.values(app.files);
    return request ? [request.session?.name, request.repo?.name] : app.notices.at(-1).body;
  };
  try {
    for (const [mode, says, reads] of [
      ["session", /and the session “Orders”/, ["Orders", "shop"]], ["repo", /and the instructions, README and file names of shop/, [undefined, "shop"]], ["global", /with your text alone/, [undefined, undefined]],
    ]) {
      const quick = typed(), panel = new Sharpen();
      panel.init({}, { ...cx, bind_keys() {}, spawn() {} }); // without its reads of the history
      quick.draw();
      panel.setMode(mode, cx); // a click on the scope in the panel
      assert.equal(modes.get("t1"), mode);
      await quick.hover();
      const { session, repo } = quick.rail.quick;
      await until(() => session.found.state === "ready" && repo.found.state === "ready", "Sharpen found both, and must still send only the scope");
      assert.match(quick.card(), says);
      assert.deepEqual(await run(quick, quick.press), reads, mode);
      assert.deepEqual(await run(quick, () => app.send("sharpen-typed")), reads, `${mode}, the command`);
    }
    // The chosen scope cannot be read: nothing goes, and the card says why.
    for (const [mode, more, why] of [["session", {}, /This session has no reply to continue yet\. Choose another scope in Sharpen\./], ["repo", { repo: false }, /This folder is not in a Git repo\. Choose another scope/]]) {
      const quick = typed("claude", more);
      app.readable = false;
      modes.set("t1", mode);
      await quick.hover();
      assert.match(quick.card(), why);
      assert.ok(element(quick.draw(), "quick-sharpen").off);
      assert.match(await run(quick, () => app.send("sharpen-typed")), why);
      assert.deepEqual(app.files, {});
    }
    // Without a choice, both have the same scope, also for a tool whose sessions Sharpen cannot read.
    for (const [tool, more, readable, mode, reads] of [
      ["claude", {}, true, "session", ["Orders", "shop"]], ["claude", {}, false, "repo", [undefined, "shop"]], ["claude", { repo: false }, false, "global", [undefined, undefined]],
      ["grok", {}, true, "repo", [undefined, "shop"]], ["grok", { repo: false }, true, "global", [undefined, undefined]],
    ]) {
      modes.clear();
      const quick = typed(tool, more), panel = new Sharpen(), at = `${tool} ${mode}`;
      app.readable = readable;
      panel.init({}, { ...cx, bind_keys() {}, spawn() {} });
      await quick.hover();
      for (const source of ["source", "repo"]) panel[source].now(cx);
      await until(() => panel.source.found.state !== "looking" && panel.repo.found.state !== "looking", "the panel found both");
      assert.deepEqual([panel.mode(), quick.rail.quick.mode()], [mode, mode], at);
      assert.deepEqual(await run(quick, quick.press), reads, at);
    }
    // The choice is for one terminal.
    const other = typed();
    modes.clear();
    modes.set("t2", "global");
    await other.hover();
    assert.match(other.card(), /and the session “Orders”/);
  } finally {
    modes.clear();
  }
});

test("the card sends nothing before it says what, also when the pointer comes back", async () => {
  const { draw, card, hover, press, rail } = typed("claude", { repo: false });
  app.readable = false;
  await hover();
  assert.match(card(), /Uses Claude with your text alone/);
  element(draw(), "quick-sharpen-spot").hovered(false, cx);
  app.readable = app.repo = true;
  element(draw(), "quick-sharpen-spot").hovered(true, cx);
  assert.match(card(), /Looking at this terminal…$/);
  const button = element(draw(), "quick-sharpen");
  assert.ok(button.off && !("click" in button));
  await looked(card);
  assert.match(card(), /and the session “Orders”/);
  press();
  await until(() => !rail.quick.running.size);
  assert.equal(Object.values(app.files)[0].session.name, "Orders");
  assert.deepEqual(app.notices, [], "the card said it");
});

test("a card from before a switch to another terminal sends nothing", async () => {
  const { draw, card, hover, press, rail } = typed();
  await hover();
  element(draw(), "quick-sharpen-spot").hovered(false, cx); // the pointer is on the card now
  app.pane = { ...app.pane, terminal: "t2", title: "Payroll" };
  app.terminals[0] = { ...app.terminals[0], address: "t2", name: "Payroll" };
  app.live = { ...app.live, id: "bbbbbbbb-0000-4000-8000-000000000001" };
  assert.match(card(), /and the session “Orders”/);
  press();
  await until(() => !rail.quick.running.size);
  assert.match(app.notices.at(-1).body, /nothing was sent/);
  assert.deepEqual(app.files, {});
  const now = /and the session “([^”]+)”/.exec(card())[1];
  assert.notEqual(now, "Orders", "the card says the new one");
  press();
  await until(() => !rail.quick.running.size);
  assert.equal(Object.values(app.files)[0].session.name, now);
});

test("the command during a run says so and offers to stop it, also from another terminal", async () => {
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

/** The Sharpen panel beside `typed`. Its helper lists the files of the runs, with the text that it took. */
async function sharpenPanel() {
  const { exec } = app, folder = `${app.home}/state/workbench/sharpen`;
  app.exec = async (cmd, args, options) => {
    if (args[2] === "models") return { code: 0, stdout: JSON.stringify({ groups: [] }), stderr: "" };
    if (args[2] !== "list") return exec(cmd, args, options);
    const entries = Object.entries(app.files).map(([path, entry]) => ({ ...entry, id: path.slice(9, -5), at: Date.now(), state: "done", prompt: "fix login pls", result: "Fix the login bug.", title: "Fix login" }));
    return { code: 0, stdout: JSON.stringify({ folder, entries }), stderr: "" };
  };
  const own = { ...cx, bind_keys() {}, spawn(fn) { fn(own); }, timer: { after(_ms, fn) { setImmediate(() => fn(own)); } } };
  const view = new Sharpen();
  view.init({}, own);
  const shows = () => label(view.render(own));
  await until(() => /No prompts yet/.test(shows()) && view.source.found.state === "ready");
  return { shows, mode: (name) => element(view.render(own), `sharpen-mode-${name}`).click({}, own), close: () => view.close() };
}

/** What a pointer does on the Sharpen icon. As in Herdr, a release on it also clicks, after the window has seen it. */
function pointer(draw) {
  const bounds = { x: 0, y: 0, width: 28, height: 28 }, on = { local_position: { x: 9, y: 9 }, bounds }, off = { local_position: { x: -9, y: 9 }, bounds };
  const spot = () => element(draw(), "quick-sharpen-spot"), icon = () => element(draw(), "panel-sharpen");
  return {
    down() { icon().down(on, cx); },
    move(there = true, pressed_button = "left") { spot().windowMove({ ...there ? on : off, pressed_button }, cx); },
    up(there = true) { spot().windowUp(there ? on : off, cx); if (there) icon().click({}, cx); },
    click() { icon().click({}, cx); }, // also Enter on the icon
    /** The time of a hold goes by. */
    wait() { for (const timer of [...app.timers]) { assert.ok(timer.ms >= 700 && timer.ms <= 1300, "about a second"); app.timers.delete(timer); timer.run(cx); } },
  };
}
const panelOpened = () => app.runs.some(([name, args]) => name === "layout.select" && args.child === "sharpen");

test("a hold of the Sharpen icon sharpens the text at once, does not open the panel, and is in its history", async () => {
  const { rail, draw } = typed("claude", { states: [{ state: "running" }, { state: "done" }] }), mouse = pointer(draw), panel = await sharpenPanel();
  app.calls.length = 0;
  mouse.down();
  mouse.move(); // a hand is not still
  assert.equal(rail.quick.running.size, 0);
  mouse.wait();
  assert.equal(rail.quick.running.size, 1, "before the release");
  await until(() => app.calls.includes("run"));
  mouse.up();
  await until(() => !rail.quick.running.size);
  assert.deepEqual(app.runs, [["pane.focus", { pane: "p" }]], "no panel opens, and Enter goes to the terminal again");
  assert.equal(app.calls.filter((call) => call === "run").length, 1);
  assert.deepEqual(app.notices.map(({ title }) => title), ["Sharpening your text with Claude"], "a hold can come before the card, so a notice says what it uses");
  assert.match(app.notices[0].body, /^Uses Claude with your text and the session “Orders”\./);
  assert.deepEqual(Object.values(app.files)[0].draft, { terminal: "t1", tool: "claude", pid: 77 }, "the result takes the place of the text there");
  await until(() => /fix login pls .*Fix the login bug\./.test(panel.shows()), "the open panel shows the run");
  for (const name of ["repo", "global"]) {
    panel.mode(name);
    assert.match(panel.shows(), /fix login pls/, name);
  }
  panel.close();
  mouse.down();
  mouse.up();
  assert.ok(panelOpened(), "the next click opens the panel");
});

test("a click, or a press that leaves the Sharpen icon, sharpens nothing", async () => {
  const { rail, draw } = typed(), mouse = pointer(draw);
  mouse.down();
  mouse.up();
  assert.ok(panelOpened());
  for (const end of [() => mouse.move(false), () => mouse.up(false), () => mouse.move(true, null)]) {
    app.runs.length = 0;
    mouse.down();
    end();
    assert.equal(app.timers.size, 0);
    assert.deepEqual(app.runs, [["pane.focus", { pane: "p" }]], "Enter goes to the terminal again");
    mouse.move(false, null);
    assert.equal(app.runs.length, 1, "a later move takes the keyboard from nothing");
  }
  mouse.down();
  await rail.close();
  assert.equal(app.timers.size, 0, "nothing runs after the rail closes");
  assert.deepEqual([app.calls, app.files, app.notices, rail.quick.running.size], [[], {}, [], 0]);
});

test("a hold that ends outside the icon does not take the next click, and one during a run starts no second one", async () => {
  const states = [{ state: "running" }], { rail, draw } = typed("claude", { states }), mouse = pointer(draw);
  mouse.down();
  mouse.wait();
  mouse.up(false);
  await until(() => app.calls.includes("state"));
  mouse.click();
  assert.ok(panelOpened());
  app.notices.length = 0;
  mouse.down();
  mouse.wait();
  assert.deepEqual(app.notices.map(({ title }) => title), ["Sharpen already runs in “Orders”"]);
  assert.equal(app.calls.filter((call) => call === "run").length, 1);
  states[0] = { state: "done" };
  await until(() => !rail.quick.running.size);
});
