#!/usr/bin/env node
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { all, element, fakeHerdr, find, focusHandle, picture, text } from "../../support/herdr.mjs";

// Draw the tab row and its popup through a fake Herdr, and send its commands.
const app = {};
globalThis.localStorage = { getItem: (key) => app.storage[key] ?? null, setItem(key, value) { app.storage[key] = value; } };
globalThis.window = { viewport_size: () => ({ width: 1000, height: 800 }), paint_path: element };
const chain = new Proxy({}, { get: (_, key) => key === "build" ? () => "path" : () => chain });
fakeHerdr(app, {
  PathBuilder: { fill: () => chain }, Background: { linear_gradient: () => "fade" },
  ScrollHandle: { new: () => ({ offset: () => ({ x: 0 }), viewport_size: () => ({ width: app.view }), scroll_to_item() {} }) },
  // As in Herdr, each call gives new objects.
  spaces: () => app.spaces.map((s) => ({ ...s, tabs: s.tabs.map((t, i) => ({ ...t, index: i + 1 })) })), props: () => app.props,
  focused: () => app.pane, window: () => ({ platform: app.platform ?? "macos", visible: app.visible ?? true, titlebar: "system", buttons: false }), appHome: () => "/app", keys: () => app.keys ?? [],
  run: (...args) => { app.log.push(args); app.onRun?.(...args); }, openOverlay: (spec) => `o${app.log.push(["overlay", spec])}`, closeOverlay: (id) => { app.log.push(["close", id]); },
  nextCommand: () => new Promise((resolve) => { app.listeners++; app.send = resolve; }),
  pickFiles: (options) => { app.picks.push(options); return new Promise((resolve, reject) => Object.assign(app, { pick: resolve, fail: reject })); },
  exec: async (command, args, options) => {
    const path = command === "sh" ? args[3] : args[0]; // openFile looks up the real path
    if (command === "git") return { code: 0, stdout: "/repo\n", stderr: "" };
    app.execs.push(command === "sh" ? [path, options] : [command, ...args]);
    return { code: app.missing ? 1 : 0, stdout: `${path}\n`, stderr: "" };
  },
  readTextFile: async (path) => app.disk[path] ?? null,
  writeTextFile: async (path, text, expected) => {
    if ((app.disk[path] ?? null) !== expected) throw Error("stale");
    app.disk[path] = text;
  },
});
const { default: Tabs } = await import("../../../../herdr-app/mods/tabs/main.js");
const { globalFiles, replaceTab, setGlobal } = await import("../../../../herdr-app/shared/window/files/editors.js");
const { DIRTY, TROUBLE } = await import("../../../../herdr-app/shared/window/files/shared-keys.js");
const { fileKey } = await import("../../../../herdr-app/shared/window/files/key.js");
const { label } = await import("../../../../herdr-app/shared/window/layout/tab-names.js");
const { tabsWidth } = await import("../../../../herdr-app/shared/window/layout/tabs.js");
const { widthOf } = await import("../../../../herdr-app/shared/ui/text-width.js");
const { ask } = await import("../../../../herdr-app/shared/sessions/close.js");
const { endCommand } = await import("../../../../herdr-app/shared/sessions/menu.js");
const { fileIcon } = await import("../../../../herdr-app/shared/ui/icons/file-icons.js");
const { ICON } = await import("../../../../herdr-app/shared/ui/icon.js");

const turn = () => new Promise((resolve) => setImmediate(resolve));
const cx = {
  notify() { app.redraws++; }, stop_propagation() {}, sleep: () => app.onRun ? turn() : new Promise(() => {}), focus_handle: () => focusHandle(app),
  spawn(fn) { fn(cx)?.catch((e) => { app.crash = e; }); }, write_to_clipboard(text) { app.copied = text; },
  timer: { after(_ms, fn) { app.timers.push(fn); return { cancel() {} }; } },
};
const TS = "/repo/main.ts", MD = "/repo/README.md";
const claude = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true };
const zsh = { key: "shell", name: "zsh", icon: "icons/shell.svg", tint: true, agent: false, shell: true };
const tab = (id, name, extra = {}) => ({ id, name, named: true, active: false, status: null, zoomed: false, ...extra });
const file = (id, path, on = null) => ({ pane: `p-${path}`, tab: id, mod: "workbench-editor", name: fileKey(path, on), title: "workbench-editor", terminal: null, program_background: null });
const terminal = (id, program, extra = {}) => ({ pane: `p-${id}`, tab: id, terminal: `t-${id}`, program, title: "", name: null, program_background: null, ...extra });

beforeEach(() => {
  const tabs = [
    tab("a", "main.ts", { active: true }), tab("b", "1", { named: false }), tab("c", "README.md"), tab("d", "Claude Code", { named: false, status: "working" }),
  ];
  Object.assign(app, {
    storage: {}, shared: {}, log: [], notices: [], listeners: 0, picks: [], execs: [], timers: [], redraws: 0, crash: null,
    props: null, dark: true, missing: false, view: 0, layout: { id: "root", children: [] }, send: null, tabs,
    spaces: [{ id: "s1", active: true, tabs }, { id: "s2", active: false, tabs: [] }],
    panes: [file("a", TS), terminal("b", zsh), file("c", MD), terminal("d", claude, { status: "working" })],
    terminals: [], copied: null, keyboard: null, pane: { pane: "p-b" },
  });
});
afterEach(async () => {
  await turn();
  if (app.crash) throw app.crash;
});

const pictures = (el) => all(el).map(picture).filter(Boolean);
const icon = (el) => { const found = all(el).find(picture); return { path: picture(found), color: found.$text_color }; };
const close = (el) => find(el, "close-a");
const dots = (el) => all(el).filter((e) => e.$bg && e.$rounded && e.$size === 8).map((e) => e.$bg);
const CLOSE = "mods/workspace-chrome/x.svg";
/** The rows of the list of these hidden tabs. */
const hidden = (...ids) => all(start({ hidden: ids, overlay: "o1" }).draw()).filter((el) => el.$role === "menu_item");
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

test("files and terminals share the row, in the order of their tabs", () => {
  const ui = start(), row = find(ui.draw(), "tab-scroll");
  assert.deepEqual(row.kids.map((slot) => slot.$id), ["tab-slot-a", "tab-slot-b", "tab-slot-c", "tab-slot-d"]);
  assert.deepEqual(["a", "b", "c", "d"].map((id) => text(ui.tab(id))), ["main.ts", "zsh", "README.md", "Claude Code"]);
});

test("names come from the person, then the file, and icons from the file", () => {
  const ui = start();
  app.tabs[0].name = "My notes.md";
  assert.equal(text(ui.tab("a")), "My notes.md");
  assert.equal(icon(ui.tab("a")).path, fileIcon("main.ts", true).path);
  Object.assign(app.tabs[0], { name: "1", named: false });
  assert.equal(text(ui.tab("a")), "main.ts");
  // A new pane has no name yet, but its tab has the file's name.
  Object.assign(app.tabs[0], { name: "main.ts", named: true });
  app.panes[0].name = null;
  assert.equal(icon(ui.tab("a")).path, fileIcon("main.ts", true).path);
  app.panes[0] = file("a", "/srv/x.py", "vps");
  assert.equal(icon(ui.tab("a")).path, fileIcon("x.py", true).path);
});

test("files with the same name show the folder that tells them apart", () => {
  const place = (path, on) => ({ ...file("", path, on), tab: undefined });
  const show = (...files) => {
    app.tabs.splice(0, 9, ...files.map(([path], i) => tab(`f${i}`, path.split("/").at(-1), { active: !i })));
    app.panes = files.map(([path, on], i) => ({ ...place(path, on), tab: `f${i}` }));
    const ui = start();
    return files.map((_, i) => text(ui.tab(`f${i}`)));
  };
  assert.deepEqual(show(["/r/a/index.js"], ["/r/b/index.js"], ["/r/b/x.js"]), ["index.js a", "index.js b", "x.js"]);
  assert.deepEqual(show(["/r/a/src/index.js"], ["/r/b/src/index.js"]), ["index.js a/src", "index.js b/src"]);
  const [here, there] = show(["/r/a/index.js"], ["/r/a/index.js", "vps"]);
  assert.notEqual(here, there);
  assert.match(there, /vps:/);
  assert.equal(text(hidden("f1")[0]), there, "also in the list of hidden tabs");
  app.tabs[0].name = "mine";
  assert.deepEqual([text(start().tab("f0")), text(start().tab("f1"))], ["mine", "index.js"], "a tab with the person's name needs no folder");
});

test("terminals with the same name show their folder, or the place of their tab if they share it", () => {
  const show = (...shells) => {
    app.tabs.splice(0, 9, ...shells.map(([, name], i) => tab(`t${i}`, name ?? String(i + 1), { active: !i, named: Boolean(name) })));
    app.panes = shells.map(([cwd], i) => terminal(`t${i}`, zsh, { cwd }));
    const ui = start();
    return shells.map((_, i) => text(ui.tab(`t${i}`)));
  };
  assert.deepEqual(show(["/r/api"], ["/r/web"]), ["zsh api", "zsh web"]);
  assert.deepEqual(show(["/r/api"], ["/r/api"], ["/r/web"], [null]), ["zsh 1", "zsh 2", "zsh web", "zsh 4"]);
  assert.deepEqual(show(["/r/a/src"], ["/r/b/src"], ["/"], ["/home/me"], ["/home/me/b"]), ["zsh a/src", "zsh b/src", "zsh /", "zsh ~", "zsh b"]);
  assert.deepEqual(show(["/r/api", "server"], ["/r/api"]), ["server", "zsh"], "one that the person named, and a lone one");
  show(["/r/api"], ["/r/web"]);
  assert.equal(text(hidden("t1")[0]), "zsh web", "also in the list of hidden tabs");
  const ui = start();
  ui.view.width = 230;
  assert.deepEqual([text(ui.tab("t0")), text(ui.tab("t1"))], ["zsh", "zsh web"], "a small active tab keeps the room for its name");
});

test("the toolbar reserves the size that each tab draws, with all its marks", () => {
  const drawn = (el) => {
    if (typeof el === "string") return widthOf(el);
    if ("$absolute" in el) return 0;
    if (el.$size) return el.$size;
    const inner = el.kids.reduce((sum, child) => sum + drawn(child), 0);
    const width = inner + 2 * (el.$px ?? 0) + ("$border_1" in el ? 2 : 0) + (el.$gap ?? 0) * Math.max(0, el.kids.length - 1);
    return Math.min(el.$max_w ?? Infinity, width);
  };
  const busy = { status: "working" }, long = "x".repeat(40), twins = ["/r/a/index.js", `/r/${long}/index.js`];
  app.tabs.splice(0, 9, tab("a", "zsh", { ...busy, active: true }), tab("b", long, busy), tab("c", "修复登录页面的错误", { ...busy, zoomed: true }),
    tab("d", "index.js", busy), tab("e", "index.js", { ...busy, active: true }), tab("f", "agent and file", busy),
    tab("g", "1", { ...busy, named: false }), tab("h", "2", { ...busy, named: false }), tab("i", "README.md", busy));
  app.panes = [terminal("a", zsh), terminal("b", { ...zsh, icon: null }), terminal("c", claude), file("d", twins[0]), file("e", twins[1]), terminal("f", claude), file("f", TS),
    terminal("g", { ...zsh, name: "npm" }, { cwd: "/r/api" }), terminal("h", { ...zsh, name: "npm" }, { cwd: `/r/${long}` }), file("i", MD)];
  app.shared["workbench-editor.preview"] = { s1: fileKey(MD) };
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start({ workbench: true });
  let sum = 0;
  for (const { id } of app.tabs) sum += drawn(find(ui.draw(), `tab-slot-${id}`));
  assert.equal(tabsWidth(globalThis.fakeHerdr.spaces()[0].tabs, app.panes), sum);
  assert.ok(widthOf("修复") >= 25, "wide letters");
});

// The layout as Herdr changes it, with the panel that the toolbar opened.
function panels(active, hidden) {
  const body = { id: "panel-body", type: "stack", active, children: ["changes", "sharpen"].map((id) => ({ id, type: "block" })) };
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

test("a saved Notes panel opens nothing, from the layout or from a space's choice", () => {
  app.shared["workspace.panels"] = ["changes", "notes"];
  app.storage.panels = JSON.stringify({ s1: "notes", s2: "notes" });
  const bar = panels("notes", false), ui = start({ workbench: true });
  ui.draw();
  assert.deepEqual(bar.apply(), [["layout.hide", { id: "panel" }]]);
  ui.draw();
  assert.deepEqual(bar.apply(), []);
  bar.open("changes");
  ui.draw();
  select("s2");
  ui.draw();
  assert.deepEqual(bar.apply(), [["layout.hide", { id: "panel" }]]);
  assert.deepEqual(saved().s1, ["changes"]);
});

test("a panel that a narrow window closed stays the choice for its space after a restart", () => {
  app.storage.panels = JSON.stringify({ s1: ["changes"] });
  const bar = panels("changes", true), side = (open, px) => ({ open, px, min: 200 }), size = (px) => ({ size: { px }, min: 200 });
  Object.assign(app.layout.children[0], size(368));
  app.layout.children.push({ id: "sidebar", ...size(268) }, { id: "main", min: 320 }, { id: "rail", ...size(44) });
  app.shared["workbench-tabs.room"] = { want: { sidebar: side(true, 268), panel: side(true, 368) }, last: "sidebar" };
  const { viewport_size: wide } = window;
  window.viewport_size = () => ({ width: 700, height: 800 });
  const ui = start({ workbench: true });
  ui.draw();
  assert.deepEqual(saved().s1, ["changes"]);
  select("s2");
  ui.draw();
  bar.commands();
  select("s1");
  ui.draw();
  assert.ok(bar.commands().some(([name]) => name === "layout.show"), "and it comes back with the space");
  window.viewport_size = wide;
});

test("each tab and its row in the hidden list tell the whole name, the place and the state", () => {
  const long = "Fix the login redirect after a sign out in another window";
  Object.assign(app.tabs[1], { name: long, named: true, status: "blocked" });
  app.tabs[2].status = "done";
  app.panes[1].cwd = "/home/me/api";
  const ui = start(), list = hidden("a", "b", "c", "d");
  const says = (id) => {
    const el = ui.tab(id), row = list["abcd".indexOf(id)];
    assert.deepEqual([row.$tooltip, row.$accessibility_label], [el.$tooltip, el.$accessibility_label]);
    return [el.$tooltip.split("\n"), el.$accessibility_label];
  };
  assert.deepEqual(says("a"), [["/repo/main.ts"], "/repo/main.ts"]);
  assert.deepEqual(says("b"), [[long, "~/api", "Needs you"], `${long}, ~/api, Needs you`]);
  assert.deepEqual(says("c")[0], ["/repo/README.md", "Done, unread"]);
  assert.deepEqual(says("d")[0], ["Claude Code", "Working"]);
  assert.deepEqual(["a", "b"].map((id) => ui.tab(id).$aria_selected), [true, false]);
  // A given name stands beside the place of the file, and a folder of another machine keeps its own home.
  app.tabs[0].name = "mine";
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  app.shared["workbench-tabs.pinned"] = { a: true };
  app.spaces[0].machine = "vps";
  assert.equal(ui.tab("a").$tooltip, "/repo/main.ts\nmine\nPinned");
  assert.equal(ui.tab("a").$accessibility_label, "/repo/main.ts, mine, Pinned, unsaved edits");
  assert.match(ui.tab("b").$tooltip, /\/home\/me\/api/);
});

test("another mod's tab stays as shipped", () => {
  app.panes[0].mod = "other";
  Object.assign(app.tabs[0], { named: false });
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const el = start().tab("a");
  assert.equal(text(el), "Terminal");
  assert.deepEqual(pictures(el), [CLOSE]);
});

test("on the active tab the unsaved dot gives way to the × under the pointer", () => {
  const ui = start();
  assert.deepEqual(pictures(close(ui.tab("a"))), [CLOSE]);
  assert.equal(close(ui.tab("a")).$accessibility_label, "Close tab");
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  assert.deepEqual(pictures(close(ui.tab("a"))), []);
  assert.deepEqual(dots(ui.tab("a")), ["strong"], "one dot, in the tab's ink");
  assert.equal(close(ui.tab("a")).$accessibility_label, "Close tab, unsaved edits");
  const before = app.redraws;
  close(ui.tab("a")).$on_hover(true, cx);
  assert.equal(app.redraws, before + 1);
  assert.deepEqual(pictures(close(ui.tab("a"))), [CLOSE]);
  assert.deepEqual(dots(ui.tab("a")), []);
  close(ui.tab("a")).$on_hover(false, cx);
  assert.deepEqual(dots(ui.tab("a")), ["strong"]);
  close(ui.tab("a")).$on_click({}, cx);
  assert.deepEqual(app.log.at(-1), ["tab.close", { id: "a", confirmed: true }]);
});

test("a tab that hid under the pointer comes back with its dot", () => {
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start();
  close(ui.tab("a")).$on_hover(true, cx);
  const show = (id) => { for (const t of app.tabs) t.active = t.id === id; ui.draw(); };
  show("b");
  show("a");
  assert.deepEqual(dots(ui.tab("a")), ["strong"]);
});

test("other tabs have a muted dot at the right", () => {
  app.shared[DIRTY] = { [fileKey(MD)]: true };
  const ui = start(), el = ui.tab("c"), [mark] = el.kids.at(-1).kids;
  assert.deepEqual([mark.$id, mark.$bg, mark.$accessibility_label, mark.$tooltip], ["unsaved-c", "muted", "Unsaved edits", "Unsaved edits"]);
  assert.deepEqual(["a", "b", "d"].flatMap((id) => dots(ui.tab(id))), []);
});

test("a narrow active tab has no × but keeps its dot", () => {
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  const ui = start();
  ui.view.width = 150;
  assert.equal(close(ui.tab("a")), undefined);
  assert.equal(ui.tab("a").kids.at(-1).$id, "unsaved-a");
});

test("beside other tabs, the active one leaves the counts of hidden tabs their room", () => {
  const most = (tabs, rowWidth) => {
    app.spaces[0].tabs = app.tabs.slice(0, tabs);
    const ui = start();
    ui.view.width = rowWidth;
    return ui.tab("a").$max_w;
  };
  assert.equal(most(1, 400) - most(4, 400), 94);
  assert.equal(most(4, 220), 127, "it stays wide enough for its ×");
  assert.ok(most(4, 160) < 127);
});

test("the count of hidden tabs opens this mod's list, with icons and dots", () => {
  app.shared[DIRTY] = { [fileKey(MD)]: true };
  const ui = start();
  app.view = 200;
  ui.draw();
  for (const { id } of app.tabs) find(ui.draw(), `tab-slot-${id}`).$on_size_change({ width: 100 }, cx);
  for (const fn of app.timers.splice(0)) fn(cx);
  const more = find(ui.draw(), "more-right");
  assert.equal(more.$accessibility_label, "2 more tabs");
  more.$on_click({}, cx);
  const [, { at, ...spec }] = app.log.at(-1);
  assert.deepEqual(spec, { mod: "workbench-tabs", props: { hidden: ["c", "d"] }, kind: "popup", width: 320, height: 58 });
  assert.equal(at.y, 32, "below the row");

  app.listeners = 0;
  const rows = hidden(...spec.props.hidden), [row] = rows;
  assert.equal(app.listeners, 0, "the bar alone takes the commands");
  assert.deepEqual(rows.map(text), ["README.md", "Claude Code"]);
  assert.deepEqual(icon(row), fileIcon("README.md", true));
  assert.ok(all(row).some((el) => el.$accessibility_label === "Unsaved edits"));
  assert.deepEqual(pictures(rows[1]), ["icons/claude.svg", "mods/workspace-chrome/spinner.svg"]);
  row.$on_click({}, cx);
  assert.deepEqual(app.log.slice(-2), [["close", "o1"], ["tab.select", { id: "c" }]]);
});

/** Starts the bar with 100 px for each tab, in a view of this width. */
function startSized(view) {
  app.view = view;
  const ui = start(), later = () => { for (const fn of app.timers.splice(0)) fn(cx); };
  ui.draw();
  later();
  for (const { id } of app.tabs) find(ui.draw(), `tab-slot-${id}`).$on_size_change({ width: 100 }, cx);
  later();
  return { ...ui, holds: (id) => app.keyboard !== null && app.keyboard === ui.view.focus.handles.get(id) };
}

test("one hidden tab is one more tab, and the list has the pin and the preview", () => {
  const ui = startSized(300);
  assert.equal(find(ui.draw(), "more-right").$accessibility_label, "1 more tab");
  app.shared["workbench-tabs.pinned"] = { b: true };
  app.shared["workbench-editor.preview"] = { s1: fileKey(MD) };
  const [pinned, preview] = hidden("b", "c");
  assert.ok(pictures(pinned).includes("mods/workspace-chrome/pin.svg"));
  assert.deepEqual([text(preview), "$italic" in preview, "$italic" in pinned], ["README.md preview", true, false]);
});

test("the keys go over the tabs, show one and open its menu below it", async () => {
  const ui = startSized(400);
  const key = (id, keystroke) => { ui.tab(id).$on_key_down({ keystroke }, cx); find(ui.draw(), "tab-scroll").$on_key_down({ keystroke }, cx); };
  await send("focus");
  assert.ok(ui.holds("a"), "the shown tab");
  key("a", "right");
  assert.ok(ui.holds("b"));
  key("b", "end");
  key("d", "right");
  assert.ok(ui.holds("d"), "the last one");
  assert.deepEqual(app.tabs.map(({ id }) => ui.tab(id).$tab_stop), [false, false, false, true], "Tab goes over the row in one step");
  assert.deepEqual(app.log.filter(([name]) => name === "tab.select"), [], "an arrow shows no tab");
  key("d", "enter");
  assert.deepEqual(app.log.at(-1), ["tab.select", { id: "d" }]);
  key("d", "shift-f10");
  const [, { props, at }] = app.log.at(-1);
  assert.deepEqual([props, at.y], [{ menu: ["d"] }, 32]);
  // The popup has the keyboard now, and Herdr says when it gives it back.
  app.keyboard = null;
  await send("focus");
  assert.ok(ui.holds("d"), "not the shown tab");
  key("d", "home");
  assert.ok(ui.holds("a"));
  key("a", "escape");
  assert.deepEqual(app.log.at(-1), ["pane.focus", { pane: "p-b" }], "back to the pane");
});

test("a terminal keeps the keyboard after a popup or a question of the row", async () => {
  /** @type {Record<string, (ui: ReturnType<typeof startSized>) => unknown>} */
  const opens = {
    "the +": (ui) => find(ui.draw(), "tab-new").$on_click({ standard_click: () => true }, cx),
    "Go to file": () => send("find"),
    "the question of a tab": () => send("close:d"),
    "the question of a pane": () => { app.panes.push({ ...app.panes[1], pane: "p-e", tab: "d" }); return send("close-pane:p-d"); },
    "a right-click": (ui) => {
      ui.view.focus.handles.get("b").focus(); // as GPUI does on each press
      ui.tab("b").$on_mouse_down.right({ modifiers: {} }, cx);
      for (const fn of app.timers.splice(0)) fn(cx);
      assert.deepEqual(app.log.pop(), ["pane.focus", { pane: "p-b" }]);
    },
  };
  for (const [what, open] of Object.entries(opens)) {
    const ui = startSized(400);
    app.keyboard = null;
    await open(ui);
    assert.equal(app.log.at(-1)[0], "overlay", what);
    app.keyboard = null;
    await send("focus");
    assert.equal(app.keyboard, null, what);
    await send("focus");
    assert.ok(app.keyboard, `${what}: the next one is of pane navigation`);
  }
});

test("a press of each button on a tab gives the keyboard back to the terminal", () => {
  for (const button of ["left", "middle", "right"]) {
    const ui = startSized(400);
    app.log.length = 0;
    ui.view.focus.handles.get("b").focus();
    ui.tab("b").$on_mouse_down[button]({ click_count: 1, modifiers: {} }, cx);
    for (const fn of app.timers.splice(0)) fn(cx);
    assert.ok(app.log.some(([name]) => name === "pane.focus"), button);
  }
});

test("commands open the + menu and the menu of the shown tab at the row", async () => {
  startSized(400);
  const [[, plus]] = await did("new-tab"), [[, menu]] = await did("menu");
  assert.deepEqual([plus.mod, plus.kind, plus.at.y], ["workbench-menu", "popup", 32]);
  assert.deepEqual([menu.mod, menu.props, menu.at.y], ["workbench-tabs", { menu: ["a"] }, 32]);
  assert.ok(plus.at.x > menu.at.x, "the + is after the tabs");
});

test("a failed save and a deleted file show on the tab and in the list", () => {
  app.shared[TROUBLE] = { [fileKey(TS)]: "unsaved", [fileKey(MD)]: "deleted" };
  const ui = start(), struck = (el) => all(el).some((part) => "$line_through" in part);
  const failed = dots(ui.tab("a"));
  app.shared[DIRTY] = { [fileKey(TS)]: true };
  app.shared[TROUBLE] = { [fileKey(MD)]: "deleted" };
  assert.notDeepEqual(failed, dots(ui.tab("a")), "the dot of a failed save has a color of its own");
  app.shared[TROUBLE] = { [fileKey(TS)]: "unsaved", [fileKey(MD)]: "deleted" };
  assert.deepEqual(["a", "c"].map((id) => struck(ui.tab(id))), [false, true]);
  assert.match(ui.tab("a").$tooltip, /not saved/);
  assert.match(ui.tab("c").$accessibility_label, /deleted/);
  assert.deepEqual(hidden("a", "c").map(struck), [false, true]);
});

test("the tab of Insights has the icon of its button, and a diff has one too", () => {
  for (const [mod, path] of [["workbench-prompt-insights", ICON.insights], ["workbench-changes", ICON.diff]]) {
    app.panes[1] = { ...terminal("b", null), mod, terminal: null };
    assert.deepEqual([start().tab("b"), ...hidden("b")].map((el) => icon(el).path), [path, path]);
  }
});

test("the edge does not fade where the active tab ends", () => {
  const faded = (view) => {
    app.view = view;
    const ui = start();
    ui.draw();
    for (const { id } of app.tabs) find(ui.draw(), `tab-slot-${id}`).$on_size_change({ width: 100 }, cx);
    for (const fn of app.timers.splice(0)) fn(cx);
    const row = ui.draw();
    assert.ok(find(row, "more-right"));
    return all(row).some((el) => "$absolute" in el && el.$right === 0 && el.$h_full);
  };
  assert.deepEqual([100, 200].map(faded), [false, true]);
});

test("open-file opens the picked file in the space of the command", async () => {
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

test("open goes to the line and the space that the command names, as after a click on a link in a terminal", async () => {
  startEmpty();
  await send(`open:${JSON.stringify({ path: TS, space: "s2", line: 2, column: 1 })}`);
  const { key, line, column } = app.shared["workbench-editor.goto"];
  assert.deepEqual([opened(), key, line, column], [[{ mod: "workbench-editor", props: { path: TS }, name: "main.ts", space: "s2" }], fileKey(TS, null), 2, 1]);
});

test("a second open-file is ignored while the picker is open, and reopen-file still works", async () => {
  startEmpty();
  await send("open-file");
  await send("open-file");
  assert.equal(app.picks.length, 1);
  await send(`reopen-file:${JSON.stringify(MD)}`);
  assert.deepEqual(app.execs, [[MD, { on: null }]]);
  assert.deepEqual(opened(), [{ mod: "workbench-editor", props: { path: MD }, name: "README.md", space: "s1" }]);
});

test("each notice opens its own file, also one with odd characters", async () => {
  startEmpty();
  const odd = "/repo/a:b \"c\"\n.md";
  for (const path of [odd, TS]) await send(`reopen-file:${JSON.stringify(path)}`);
  assert.deepEqual(app.execs.map(([path]) => path), [odd, TS]);
});

test("a canceled picker opens nothing, and the next one works", async () => {
  startEmpty();
  await send("open-file");
  app.pick(null);
  await turn();
  assert.deepEqual([app.execs, app.notices], [[], []]);
  await send("open-file");
  assert.equal(app.picks.length, 2);
});

test("errors are shown and the commands keep working", async () => {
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

test("Close others, to the right, saved files and all", async () => {
  const ui = start();
  ui.draw();
  Object.assign(app.panes[3], { status: null, program: zsh });
  assert.deepEqual(closed(await did("close-others:b")), ["a", "c", "d"]);
  assert.deepEqual(closed(await did("close-right:b")), ["c", "d"]);
  app.shared[DIRTY] = { [fileKey(MD)]: true };
  assert.deepEqual(closed(await did("close-files")), ["a"], "an unsaved file and a terminal stay");
  app.panes[1] = { ...terminal("b", null), mod: "workbench-prompt-insights", terminal: null };
  assert.deepEqual(closed(await did("close-files")), ["a"], "Insights is no file");
  app.panes[1] = terminal("b", zsh);
  const all = await did("close-all");
  assert.deepEqual(closed(all), [], "it would close the space, so it asks");
  assert.equal(question(all).props.title, "Close 4 tabs and the space “undefined”?");
  assert.deepEqual(closed(await did(question(all).props.command.name.replace("workbench-tabs.", ""))), ["a", "b", "c", "d"]);
  await did("close-right:d");
  assert.equal(app.notices.at(-1).title, "No tab to close at the right");
});

test("a close asks before it stops a working agent or a program, not an idle agent", async () => {
  const ui = start();
  ui.draw();
  let log = await did("close:d");
  assert.deepEqual(closed(log), []);
  assert.deepEqual([question(log).mod, question(log).props.lines, question(log).props.destructive], ["workbench-confirm", ["Claude Code is working"], true]);
  app.panes[3].status = "blocked";
  assert.deepEqual(question(await did("close:d")).props.lines, ["Claude Code waits for you"]);
  app.panes[3].status = "idle";
  assert.deepEqual(closed(await did("close:d")), ["d"]);
  log = await did("close-others:a");
  assert.deepEqual(question(log).props.lines, ["Claude Code is idle"], "many tabs at once ask about it");
  assert.match(question(log).props.detail, /“Resume a session…” can reopen an idle Claude Code, Codex or Antigravity agent/);
  app.panes[3].status = null;
  assert.deepEqual(question(await did("close:d")).props.lines, ["Claude Code has not reported its state"], "it can work");
  assert.equal(question(await did("close-pane:p-d")).mod, "workbench-confirm");
  app.panes[3].status = "idle";
  app.panes[1].program = { key: "npm", name: "npm", shell: false, agent: false };
  assert.deepEqual(question(await did("close:b")).props.lines, ["npm is running"]);
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: "working" }];
  assert.deepEqual(question(await did("close:d")).props.lines, ["1 sub-agent of Claude Code is busy"]);
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: "error" }];
  assert.deepEqual(question(await did("close:d")).props.lines, ["1 sub-agent of Claude Code is busy"], "it waits for the user, as the lists say");
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: null, program: claude }];
  assert.deepEqual(question(await did("close:d")).props.lines, ["1 sub-agent of Claude Code is busy"], "one that just started has no status yet");
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: "idle" }];
  assert.deepEqual(closed(await did("close:d")), ["d"], "an idle sub-agent alone asks nothing");
  assert.ok(question(await did("close-others:a")).props.lines.includes("1 sub-agent of Claude Code is idle"));
  Object.assign(app.tabs[3], { name: "Billing", named: true });
  app.panes[3].status = "working";
  assert.deepEqual(question(await did("close:d")).props.lines, ["Claude Code, “Billing”, is working"], "by the name that the lists show");
  Object.assign(app.tabs[3], { name: "Claude Code", named: false });
  app.panes[3].status = "idle";
  // A server that the agent started ends with it, and reports no status. A shell at its prompt has no work.
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: null, program: zsh }, { address: "s2", parent: "s1", state: "live", status: null, name: "npm run dev" }];
  assert.deepEqual(question(await did("close:d")).props.lines, ["npm run dev, which Claude Code started, is running"]);
  // One that outlives its parent goes on, so the close does not stop it.
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: "idle" }, { address: "s3", parent: "t-d", state: "live", status: "working", die_with_parent: false }];
  assert.deepEqual(closed(await did("close:d")), ["d"]);
});

test("a second close takes the place of the open question", async () => {
  start().draw();
  await did("close:d");
  const open = `o${app.log.length}`;
  assert.deepEqual((await did("close:d")).map(([name, what]) => [name, what.mod ?? what]), [["close", open], ["overlay", "workbench-confirm"]]);
});

test("the close of one pane of a split asks for that pane only", async () => {
  start().draw();
  app.panes.push({ ...terminal("d", zsh), pane: "p-e", terminal: "t-e" });
  const { title, lines, command } = question(await did("close-pane:p-d")).props;
  assert.deepEqual([title, lines, command], ["Close this pane?", ["Claude Code is working"], { name: 'workbench-tabs.end-now:{"terminal":"t-d","named":["t-d:Claude Code"],"pane":"p-d"}' }]);
  const answer = command.name.replace("workbench-tabs.", "");
  app.terminals = [{ address: "s1", parent: "t-d", state: "live", status: "working" }];
  assert.match(question(await did(answer)).props.detail, /Its 1 sub-agent is busy/, "work that the question did not name gets a new one");
  app.terminals = [];
  assert.deepEqual(await did(answer), [["pane.close", { pane: "p-d" }]]);
  assert.deepEqual(await did("close-pane:p-e"), [["pane.close", { pane: "p-e" }]], "a shell at its prompt has no work");
  app.panes[3].status = "idle";
  assert.deepEqual(await did("close-pane:p-d"), [["pane.close", { pane: "p-d" }]]);
  // Another program in the same terminal is other work.
  const run = (name, pid) => { app.panes[3].program = { key: name, name, shell: false }; app.panes[3].status = null; app.terminals = [{ address: "t-d", state: "live", foreground: { pid } }]; };
  run("vim", 12);
  const yes = question(await did("close-pane:p-d")).props.command.name.replace("workbench-tabs.", "");
  for (const next of [["npm", 39], ["node", 12]]) {
    run(...next);
    assert.equal(question(await did(yes)).mod, "workbench-confirm", next.join());
  }
  run("vim", 12);
  assert.deepEqual(await did(yes), [["pane.close", { pane: "p-d" }]]);
});

test("an idle helper without a pane that starts to work before the answer gets a new question", async () => {
  start().draw();
  const helper = (status) => { app.terminals = [{ address: "h1", name: "docs", parent: "t-d", state: "live", status, program: { key: "claude", name: "Claude Code", agent: true } }]; };
  helper("idle");
  const yes = endCommand("h1").name.replace("workbench-tabs.", "");
  helper("working");
  assert.match(question(await did(yes)).props.detail, /It is working/);
  helper("idle");
  assert.deepEqual(await did(yes), [["terminal.kill", { terminal: "h1" }]]);
});

test("the question grows with its text", () => {
  const height = (detail, ...lines) => {
    app.log = [];
    ask({ title: "Close?", verb: "Close", detail, ends: lines.map((line) => ({ line, busy: true, terminal: "t" })), command: { name: "x" } });
    return question(app.log).height;
  };
  const short = height("It stops.");
  assert.ok(height("It stops what runs there. ".repeat(6)) > short && height("It stops.", "npm is running") > short);
});

test("a late answer closes only the work that the question named", async () => {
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

test("a middle click and the × of another tab close it, and a pinned tab stays", async () => {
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
  assert.deepEqual(await did(`close-pane:p-${MD}`), [], "the × of its only pane leaves it open too");
  Object.assign(app.panes[3], { status: null, program: zsh });
  assert.deepEqual(closed(await did("close-all")), ["a", "b", "d"]);
  assert.deepEqual(closed(app.log.slice(before)), ["a", "b", "d"]);
});

test("the middle button closes the tab on which it goes down and up", () => {
  const ui = start();
  ui.tab("c").$on_mouse_down.middle({}, cx);
  ui.tab("a").$on_mouse_up.middle({}, cx);
  assert.deepEqual(closed(app.log), []);
  ui.tab("c").$on_mouse_down.middle({}, cx);
  ui.tab("c").$on_mouse_up.middle({}, cx);
  assert.deepEqual(closed(app.log), ["c"]);
});

test("a press on the × of another tab does not show that tab", () => {
  const ui = start();
  ui.tab("c").$on_hover(true, cx);
  close(ui.tab("a")); // the active one keeps its own
  find(ui.tab("c"), "close-c").$on_mouse_down.left({}, cx);
  ui.tab("c").$on_mouse_up.left({}, cx);
  assert.deepEqual(app.log.filter(([name]) => name === "tab.select"), []);
});

test("a press on the × that ends outside the row leaves the next click alone", () => {
  const ui = start();
  close(ui.tab("a")).$on_mouse_down.left({}, cx);
  ui.tab("c").$on_mouse_down.left({ click_count: 1 }, cx);
  ui.tab("c").$on_mouse_up.left({}, cx);
  assert.deepEqual(app.log.at(-1), ["tab.select", { id: "c" }]);
});

test("a preview has a slanted name and says so, and a double click keeps it", () => {
  app.shared["workbench-editor.preview"] = { s1: fileKey(MD) };
  const ui = start(), slanted = (id) => all(ui.tab(id)).some((el) => "$italic" in el);
  assert.deepEqual(["a", "c"].map(slanted), [false, true]);
  assert.deepEqual(["a", "c"].map((id) => text(ui.tab(id))), ["main.ts", "README.md preview"]);
  assert.match(ui.tab("c").$tooltip, /\nPreview: /);
  ui.tab("c").$on_mouse_down.left({ click_count: 2 }, cx);
  assert.equal(slanted("c"), false);
  assert.equal(text(ui.tab("c")), "README.md");
  assert.equal(app.log.some(([name]) => name === "tab.rename"), false);
});

test("a pinned preview is no preview any more, so the next one does not close it", async () => {
  start();
  const tab = app.tabs.find((t) => app.panes.some((p) => p.tab === t.id && p.mod === "workbench-editor")), { name } = app.panes.find((p) => p.tab === tab.id);
  app.shared["workbench-editor.preview"] = { s1: name };
  await did(`pin:${tab.id}`);
  assert.deepEqual(app.shared["workbench-editor.preview"], {});
});

test("pinned tabs move to the left and stay there", async () => {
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

test("after a close, the tab that was shown before comes back", async () => {
  const ui = start();
  for (const id of ["c", "a", "d", "b"]) { show(id); ui.draw(); }
  app.panes[3].status = "idle";
  assert.deepEqual(await did("close"), [["tab.select", { id: "d" }], ["tab.close", { id: "b", confirmed: true }]]);
});

test("Ctrl+Tab goes to the latest tab, and again to older ones", async () => {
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

test("Back and Forward follow the shown tabs and skip a closed one", async () => {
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

test("Reopen brings back a file, a shell and an agent, not a moved terminal", async () => {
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

test("Reopen brings back a closed preview, but not one that the next preview replaced", async () => {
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

test("two tabs that others replaced before the bar draws once do not come back, and a tab that opened unseen is not the last one shown", async () => {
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

test("Reopen works after its space closed, and stays on the machine of the tab", async () => {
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

test("a tab loses the name of a file that closes beside a terminal, but not a name of its own", () => {
  /** What the bar renames while tab c has these panes, one list after the other. */
  const renames = (name, ...steps) => {
    app.tabs[2].name = name;
    const ui = start();
    app.log = [];
    for (const panes of steps) {
      app.panes = panes;
      ui.draw();
    }
    ui.draw();
    return app.log.filter(([command]) => command === "tab.rename");
  };
  const readme = file("c", "/work/README.md"), agent = terminal("c", claude);
  const drop = (name, panes) => renames(name, [readme], [readme, agent], panes);
  assert.deepEqual(drop("README.md", [terminal("c", claude)]), [["tab.rename", { id: "c", name: "" }]]);
  assert.deepEqual(drop("My docs", [terminal("c", claude)]), []);
  assert.deepEqual(drop("README.md", [terminal("c", claude), file("c", "/work/README.md")]), [], "a swap closes nothing");
  assert.deepEqual(drop("README.md", []), [], "a list can be empty for a moment");
  assert.deepEqual(renames("README.md", [readme], [file("c", "/work/x.py")], [file("c", "/work/x.py"), agent], [agent]).length, 1, "the tab showed another file since");
  assert.deepEqual(renames("README.md", [agent], [agent, readme], [agent]), [], "a person named the tab of the agent as the file");
  assert.deepEqual(renames("README.md", [agent], [agent, readme], [readme], [agent, readme], [agent]), [], "also when the agent was away");
  assert.deepEqual(renames("README.md", [agent], [agent, readme], [], [readme], [readme, agent], [agent]), [], "also after an empty list");
  assert.deepEqual(renames("README.md", [agent, readme], [agent]), [], "also after a restart");
});

test("a tab loses the name of a note or a diff that closes beside a terminal, also after a restart", () => {
  const note = file("c", "/notes/2026.md"), diff = { ...note, mod: "workbench-changes", name: null }, agent = terminal("c", claude);
  const names = (name) => { app.shared["workbench-changes.diff"] = { s1: { name } }; };
  /** Whether tab c loses `name` when `pane` closes. `before` runs while an agent is beside it. */
  const loses = (name, pane, { restart = false, before = () => {} } = {}) => {
    app.tabs[2].name = name;
    app.panes = restart ? [pane, agent] : [pane];
    const ui = start();
    ui.draw();
    app.panes = [pane, agent];
    before();
    ui.draw();
    app.panes = [agent];
    ui.draw();
    return app.log.splice(0).some(([command]) => command === "tab.rename");
  };
  names("a.ts (diff)");
  app.shared["workbench-editor.titles"] = { [note.name]: "New note" };
  for (const restart of [false, true]) {
    assert.deepEqual([loses("New note", note, { restart }), loses("a.ts (diff)", diff, { restart }), loses("Mine", note, { restart }), loses("Mine", diff, { restart })], [true, true, false, false], `restart ${restart}`);
  }
  assert.equal(loses("Buy milk", note, { before() { app.shared["workbench-editor.titles"] = { [note.name]: "Buy milk" }; } }), true, "the person typed its first line beside the agent");
  assert.equal(loses("README.md", file("c", "/work/README.md"), { before() { app.tabs[2].name = "My docs"; } }), false, "the person renamed the tab after it opened");
});

test("Cmd and Shift mark tabs, and the menu closes the marked ones", () => {
  const ui = start();
  const click = (id, modifiers) => { ui.tab(id).$on_mouse_down.left({ click_count: 1, modifiers }, cx); ui.tab(id).$on_mouse_up.left({ modifiers }, cx); };
  ui.draw();
  click("c", { platform: true });
  assert.deepEqual(ui.view.pointer.group("c"), ["a", "c"]);
  click("d", { shift: true });
  assert.deepEqual(ui.view.pointer.group("d"), ["c", "d"]);
  assert.deepEqual(ui.view.pointer.group("a"), ["a"], "a tab without a mark is alone");
  const menu = start({ menu: ["c", "d"], overlay: "o1" }).draw();
  assert.ok(text(menu).includes("Close 2 tabs"));
  all(menu).find((el) => el.$accessibility_label === "Close 2 tabs").$on_click();
  assert.deepEqual(app.log.slice(-2), [["close", "o1"], ['workbench-tabs.close:["c","d"]']]);
  app.shared["workbench-tabs.pinned"] = { c: true };
  assert.ok(text(start({ menu: ["b", "c", "d"], overlay: "o1" }).draw()).includes("Close 2 tabs"), "a pinned tab stays");
  app.shared["workbench-tabs.pinned"] = {};
  click("b", {});
  assert.deepEqual(ui.view.pointer.group("c"), ["c"]);
});

test("the menu of a tab has what fits it", () => {
  const labels = (props) => all(start({ ...props, overlay: "o" }).draw()).map((el) => el.$accessibility_label).filter(Boolean);
  const file = labels({ menu: ["a"] });
  for (const label of ["Close", "Close others", "Close to the right", "Close saved files", "Close all", "Pin", "Rename tab…", "New terminal", "Reopen closed tab", "Split right", "Copy path", "Copy relative path", "Reveal in Finder", "Show in Explorer"]) assert.ok(file.includes(label), label);
  assert.ok(!file.some((label) => label.startsWith("Join")), "a file has no terminal to move");
  all(start({ menu: ["a"], overlay: "o" }).draw()).find((el) => el.$accessibility_label === "Reopen closed tab").$on_click();
  assert.deepEqual(app.log.at(-1), ["workbench-tabs.reopen-closed"]);
  assert.ok(!labels({ menu: ["a", "b"] }).includes("Reopen closed tab"));
  assert.ok(labels({ menu: ["b"] }).includes("Join the tab at the left"));
  assert.ok(!labels({ menu: ["d"] }).includes("Close to the right"));
  app.terminals = [{ address: "t-b", state: "live" }];
  assert.deepEqual(labels({ tab: "pane", target: { pane: "p-b", terminal: "t-b" } }), ["Rename pane…", "Split right", "Split down", "Send right-clicks to pane", "Close pane"]);
  app.terminals = [{ address: "t-b", state: "live", parent: "t-d" }, { address: "t-d", state: "live", name: "Lead" }];
  assert.ok(labels({ target: { pane: "p-b", terminal: "t-b" } }).includes("Send back to parent"));
  // A tab that just opened has no pane for a moment, and is no saved file.
  app.panes = app.panes.filter((p) => !p.mod);
  assert.ok(!labels({ menu: ["b"] }).includes("Close saved files"));
});

test("on a pinned tab Close keeps its place, says why it cannot run and does nothing", () => {
  app.shared["workbench-tabs.pinned"] = { c: true };
  const [first, second] = all(start({ menu: ["c"], overlay: "o1" }).draw()).filter((el) => el.$role === "menu_item");
  assert.deepEqual([text(first), first.$tooltip, first.$on_click, text(second)], ["Close pinned", "Unpin this tab to close it", undefined, "Close others"]);
});

test("a pane gets its own tab and a tab joins its neighbor", async () => {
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

test("paths go to the clipboard and Finder shows the file", async () => {
  start().draw();
  await did("copy-path:a");
  assert.equal(app.copied, TS);
  await did("copy-relative-path:a");
  await turn();
  assert.equal(app.copied, "main.ts");
  await did("reveal:a");
  assert.deepEqual(app.execs.at(-1), ["/usr/bin/open", "-R", TS]);
});

test("Show in Explorer opens that view first, also in a closed sidebar", async () => {
  const stack = { id: "sidebar-view", type: "stack", active: "spaces", children: [{ id: "spaces" }, { id: "files" }] };
  const sidebar = { id: "sidebar", hidden: true, size: { px: 268 }, children: [stack] };
  app.layout = { id: "root", children: [sidebar] };
  start({ workbench: true }).draw();
  app.log = [];
  app.onRun = (name, args) => { // and the wait goes on
    if (name === "layout.select") stack.active = args.child;
    if (name === "layout.show") sidebar.hidden = false;
  };
  await send("show-in-files:a");
  for (let i = 0; i < 10; i++) await turn();
  assert.deepEqual(app.log.filter(([name]) => name !== "tab.select"), [["layout.select", { stack: "sidebar-view", child: "files" }], ["layout.show", { id: "sidebar" }], ["workbench-files.reveal"]]);
  app.log = [];
  await send("show-in-files:a");
  assert.deepEqual(app.log.at(-1), ["workbench-files.reveal"], "a view that shows needs no wait");
  assert.ok(!app.log.some(([name]) => name.startsWith("layout.")));
  app.onRun = null;
});

test("focus mode hides the sidebar and the panel, then brings both back", async () => {
  const bar = panels("changes"), ui = start({ workbench: true });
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

test("find opens the finder at the top middle, and open sends its file to a tab", async () => {
  start().draw();
  const [[, spec]] = await did("find");
  assert.deepEqual([spec.mod, spec.at, spec.width, spec.props.start], ["workbench-find", { x: 180, y: 40 }, 640, ""]);
  assert.equal((await did("find-text:a:b"))[0][1].props.start, "%a:b");
  await send(`open:${JSON.stringify({ path: TS, on: null, preview: true })}`);
  await turn();
  assert.deepEqual(app.log.at(-1), ["pane.focus", { pane: `p-${TS}` }]);
});

test("find gets the tabs of all spaces, the last used one first", async () => {
  const ui = start();
  for (const id of ["c", "d", "b"]) { show(id); ui.draw(); }
  assert.deepEqual((await did("find"))[0][1].props.recent, ["b", "d", "c"]);
});

test("Save, Go to line and Preview Markdown go to the editor of the shown tab, or say why they cannot", async () => {
  start().draw();
  const told = async (command) => { app.notices = []; return [(await did(command)).map(([name]) => name), app.notices.map(({ title }) => title)]; };
  assert.deepEqual(await told("save"), [["workbench-editor.save"], []]);
  assert.deepEqual(await told("go-to-line"), [["workbench-editor.go-to-line"], []]);
  assert.deepEqual(await told("preview-markdown"), [[], ["This file is not Markdown"]]);
  app.panes.push({ ...file("a", MD, "vps"), focused: true });
  assert.deepEqual(await told("preview-markdown"), [["workbench-editor.preview-markdown"], []], "the one with the keyboard, also on another machine");
  show("b");
  for (const command of ["save", "go-to-line", "preview-markdown"]) assert.deepEqual(await told(command), [[], ["No file is open in this tab"]]);
});

const { KEYS, planKeys } = await import("../../../../herdr-app/mods/tabs/model/keys.js");
const SHIPPED = { global: { "cmd-t": "tab.new", "cmd-p": "mod.open:picker", "cmd-w": "tab.close", "ctrl-tab": "tab.next", "ctrl-shift-tab": "tab.prev", "cmd-shift-w": "pane.close" }, terminal: { "alt-left": "send:\u001bb" } };

test("the menu shows the key of the Workbench layout, not the global one that it replaces", async () => {
  const { shortcut } = await import("../../../../herdr-app/shared/ui/shortcut.js");
  const bind = (section, keys, action) => ({ section, keys, action });
  app.keys = [bind("global", "cmd-w", "tab.close"), bind("global", "cmd-t", "tab.new"), bind("layout:other", "cmd-j", "workbench-tabs.pin"), bind("layout:workbench", "cmd-w", "workbench-tabs.close")];
  assert.deepEqual(["workbench-tabs.close", "tab.close", "tab.new", "workbench-tabs.pin"].map(shortcut), ["⌘W", "", "⌘T", ""]);
  app.keys = null;
});

test("the keys change only after the question, with a copy of the old file", async () => {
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

test("the question about the keys that close changes only those, and says which ones stay as they are", async () => {
  start().draw();
  /** What the command does with this file, and what the answer to its question then does. */
  const choose = async (file) => {
    const text = JSON.stringify(file);
    Object.assign(app, { disk: { "/app/keys.json": text }, log: [], notices: [] });
    await send("use-close-keys");
    await turn();
    const spec = app.log[0]?.[1], first = app.notices.at(-1);
    assert.equal(app.disk["/app/keys.json"], text, "nothing changes before the answer");
    if (spec) await send(spec.props.command.name.replace("workbench-tabs.", ""));
    await turn();
    return { text, spec, notice: first ?? app.notices.at(-1), keys: JSON.parse(app.disk["/app/keys.json"])["layout:workbench"] };
  };
  const ours = { "cmd-w": "workbench-tabs.close", "cmd-shift-w": "workbench-tabs.close-pane", "cmd-shift-t": "workbench-tabs.reopen-closed" };
  const all = await choose(SHIPPED);
  assert.deepEqual([all.spec.mod, all.spec.props.title, all.spec.props.destructive, all.keys], ["workbench-confirm", "Make ⌘W and ⇧⌘W ask first?", false, ours]);
  assert.match(all.spec.props.detail, /⇧⌘T reopens.*stays in keys\.json\.before-ask\.$/);
  assert.deepEqual([app.disk["/app/keys.json.before-ask"], all.notice.title], [all.text, "⌘W and ⇧⌘W ask first now"]);
  assert.equal(planKeys(app.disk["/app/keys.json"]).added.length, KEYS.length - 3, "the VS Code keys add the rest later");
  const mine = await choose({ ...SHIPPED, global: { ...SHIPPED.global, "cmd-w": "mine", "cmd-T": "tab.new" } });
  assert.deepEqual([mine.spec.props.title, mine.spec.props.lines, mine.notice.title, mine.keys], ["Make ⇧⌘W ask first?", ["Stays yours: cmd-w: mine", "Stays yours: cmd-T: tab.new"], "⇧⌘W asks first now", { "cmd-shift-w": ours["cmd-shift-w"] }]);
  assert.match(mine.spec.props.detail, /^⇧⌘W then asks before it stops/, "no promise for the key that stays");
  assert.doesNotMatch(mine.spec.props.detail, /reopens/);
  for (const [keys, title] of [
    [{ "cmd-w": "mine", "cmd-shift-w": "mine" }, "Your own keys stay"], [{ ...ours, "cmd-shift-t": "mine" }, "⌘W and ⇧⌘W already ask first"],
  ]) {
    const none = await choose({ ...SHIPPED, "layout:workbench": keys });
    assert.deepEqual([none.spec, none.notice.title, none.keys], [undefined, title, keys]);
  }
});

test("the key to talk changes only after the question, and a key of the user stays", async () => {
  start().draw();
  const text = JSON.stringify(SHIPPED);
  Object.assign(app, { disk: { "/app/keys.json": text }, log: [], notices: [] });
  await send("use-voice-key");
  await turn();
  assert.equal(app.log[0][1].props.title, "Hold ⌃Space to talk?");
  assert.ok(app.log[0][1].height > 220, "the dialog has room for all of its text");
  assert.equal(app.disk["/app/keys.json"], text);
  await send(app.log[0][1].props.command.name.replace("workbench-tabs.", ""));
  await turn();
  assert.deepEqual(JSON.parse(app.disk["/app/keys.json"])["layout:workbench"], { "ctrl-space": "workbench-notes.voice" });
  assert.equal(app.disk["/app/keys.json.before-voice"], text);
  Object.assign(app, { disk: { "/app/keys.json": JSON.stringify({ ...SHIPPED, terminal: { "ctrl-space": "mine" } }) }, log: [], notices: [] });
  await send("use-voice-key");
  await turn();
  assert.deepEqual([app.log, app.notices.at(-1).title], [[], "Your own key stays"]);
});

test("⌘W as Herdr ships it brings an offer to ask, once in a start and three times in all", async () => {
  const bind = (keys, action, section = "global") => ({ section, keys, action }), shipped = [bind("cmd-w", "tab.close")];
  /** How many offers a new start shows. `change` runs before it. */
  const offers = (change = () => {}, keys = shipped, later = () => {}) => {
    Object.assign(app, { keys, notices: [], timers: [] });
    app.tabs.forEach((t) => { t.active = t.id === "d"; });
    app.panes[3].status = "working";
    change();
    const ui = start();
    for (let i = 0; i < 3; i++) {
      ui.draw();
      later();
      for (const fn of app.timers.splice(0)) fn(cx);
    }
    return app.notices.filter((n) => n.action?.name === "workbench-tabs.use-close-keys").length;
  };
  const idle = () => { app.panes[3].status = "idle"; };
  assert.equal(offers(idle), 0, "nothing would be lost");
  assert.equal(offers(undefined, shipped, idle), 0, "it was over after a moment");
  for (const [key, value, usual] of [["platform", "linux", "macos"], ["visible", false, true], ["checking", true, false]]) {
    app[key] = value;
    assert.equal(offers(), 0, key);
    app[key] = usual;
  }
  assert.equal(app.shared["workbench-tabs.close-keys-offers"], undefined, "none of these used an offer up");
  let looks = 0;
  assert.equal(offers(() => { app.visible = false; }, shipped, () => { app.visible = looks++ > 0; }), 1, "it waits for a window that shows");
  app.shared["workbench-tabs.close-keys-offers"] = 0;
  for (const keys of [[], [bind("cmd-w", "mine")], [...shipped, bind("cmd-w", "workbench-tabs.close", "layout:workbench")], [...shipped, bind("cmd-w", "send:x", "terminal")], [...shipped, bind("cmd-w y", "mine")]]) assert.equal(offers(undefined, keys), 0, JSON.stringify(keys));
  assert.equal(offers(undefined, [...shipped, bind("cmd-w", "mine", "layout:other")]), 1);
  assert.equal(offers(() => { idle(); app.shared["workbench-tabs.pinned"] = { d: true }; }), 1, "a pinned tab");
  app.shared["workbench-tabs.pinned"] = {};
  assert.deepEqual([offers(), offers()], [1, 0]);
  // The question ends the offers, also if the answer is no.
  app.shared["workbench-tabs.close-keys-offers"] = 0;
  assert.equal(offers(), 1);
  app.disk = { "/app/keys.json": JSON.stringify(SHIPPED) };
  await send("use-close-keys");
  await turn();
  assert.equal(offers(), 0);
  app.keys = null;
});

test("a bad list stops no later command", async () => {
  start().draw();
  await did("close:[");
  assert.equal(app.notices.at(-1).title, "That did not work");
  await did("open:{");
  assert.match(String(app.crash), /JSON/, "Herdr logs it");
  app.crash = null;
  assert.deepEqual(closed(await did("close:a")), ["a"]);
});

const FAR = "/else/plan.md", KEY = fileKey(FAR), ENTRY = `all-spaces:${KEY}`;
/** A file of all spaces in tab z of the space s2, which also has tab y. */
function elsewhere(name = "plan.md") {
  app.spaces[1].tabs = [tab("z", name, { active: true }), tab("y", "1", { named: false })];
  app.panes.push(file("z", FAR), terminal("y", zsh));
  setGlobal(KEY, name);
}
/** Lets the timers of the bar run. */
const later = () => { for (const fn of app.timers.splice(0)) fn(cx); };
const inRow = (ui) => find(ui.draw(), "tab-scroll").kids.map((slot) => slot.$id.replace("tab-slot-", ""));

test("a file of all spaces stands after the tabs of each space, with its marks", () => {
  elsewhere("My plan");
  app.shared[DIRTY] = { [KEY]: true };
  const ui = start();
  assert.deepEqual(inRow(ui), ["a", "b", "c", "d", ENTRY]);
  const drawn = ui.tab(ENTRY);
  assert.equal(text(drawn), "My plan");
  assert.equal(icon(drawn).path, fileIcon("plan.md", true).path);
  assert.deepEqual(dots(drawn), ["muted"]);
  assert.match(drawn.$tooltip, /\nShows in all spaces\. Click to bring it to this one\.$/);
  app.shared[DIRTY] = {};
  assert.ok(pictures(ui.tab(ENTRY)).includes(ICON.spaces));
  assert.equal(text(hidden(ENTRY)[0]), "My plan");
  hidden(ENTRY)[0].$on_click({}, cx);
  assert.ok(app.log.some(([name]) => name === `workbench-tabs.bring:${ENTRY}`), "the list brings it too");
  app.spaces.forEach((s) => { s.active = s.id === "s2"; });
  assert.deepEqual(inRow(start()), ["z", "y"], "in its own space it is a tab");
  assert.match(start().tab("z").$tooltip, /\nShows in all spaces$/);
});

test("the toolbar leaves a file of all spaces its room", async () => {
  const { rowTabs } = await import("../../../../herdr-app/shared/window/files/global.js"), width = () => { const row = rowTabs(app.spaces[0]); return tabsWidth(row.tabs, row.panes); };
  const before = width();
  elsewhere();
  assert.ok(width() > before + widthOf("plan.md"));
});

test("a click brings a file of all spaces here, and it is not marked, dragged or renamed", async () => {
  elsewhere();
  const ui = start(), press = (id, event = {}) => { ui.tab(id).$on_mouse_down.left({ click_count: 1, ...event }, cx); ui.tab(id).$on_mouse_up.left(event, cx); };
  ui.draw();
  press(ENTRY, { modifiers: { platform: true } });
  assert.deepEqual([app.log, ui.view.pointer.group(ENTRY)], [[], [ENTRY]]);
  press(ENTRY, { click_count: 2 });
  assert.deepEqual(app.log, [[`workbench-tabs.bring:${ENTRY}`]]);
  ui.tab("a").$on_mouse_down.left({ click_count: 1 }, cx);
  ui.tab(ENTRY).$on_mouse_up.left({}, cx);
  assert.deepEqual(app.log.at(-1), ["tab.move", { id: "a", index: 4 }], "a tab that is dropped on it goes to the end");
  assert.deepEqual((await did(`bring:${ENTRY}`)).filter(([name]) => name.startsWith("tab.")), [["tab.close", { id: "z", confirmed: true }]]);
});

test("a file of all spaces without a tab opens again, or says that it is gone", async () => {
  setGlobal(KEY, "My plan");
  const ui = start();
  assert.deepEqual(inRow(ui).at(-1), ENTRY);
  await did(`bring:${ENTRY}`);
  assert.deepEqual(opened(), [{ mod: "workbench-editor", props: { path: FAR }, name: "My plan", space: "s1" }]);
  assert.deepEqual(inRow(ui), ["a", "b", "c", "d"], "its entry makes room for the tab that comes");
  app.shared["workbench-editor.opening"] = null;
  app.missing = true;
  await did(`bring:${ENTRY}`);
  assert.equal(app.notices.at(-1).body, "This file no longer exists.");
});

test("the menu and the command show a file in all spaces, and take it back", async () => {
  start().draw();
  app.tabs[2].name = "Read me";
  await did("all-spaces:c");
  assert.deepEqual(globalFiles(), { [fileKey(MD)]: "Read me" });
  const labels = (id) => all(start({ menu: [id], overlay: "o" }).draw()).map((el) => el.$accessibility_label).filter(Boolean);
  assert.ok(labels("c").includes("Show only in this space") && labels("a").includes("Show in all spaces"));
  assert.ok(!labels("b").some((label) => label.endsWith("spaces")), "a terminal stays in its space");
  start().draw();
  await did("all-spaces:c");
  assert.deepEqual(globalFiles(), {});
  await did("all-spaces:b");
  assert.equal(app.notices.at(-1).title, "Only a file can show in all spaces");
  elsewhere();
  assert.deepEqual(labels(ENTRY), ["Close", "Bring to this space", "Show only in its space", "Copy path", "Copy relative path", "Reveal in Finder"]);
  start().draw();
  await did(`copy-path:${ENTRY}`);
  assert.equal(app.copied, FAR);
  await did(`all-spaces:${ENTRY}`);
  assert.deepEqual([globalFiles(), closed(app.log)], [{}, []]);
});

test("the closes of many tabs leave a file of all spaces, and its own × closes it in each space", async () => {
  setGlobal(fileKey(MD), "README.md");
  elsewhere();
  const ui = start();
  ui.draw();
  Object.assign(app.panes[3], { status: null, program: zsh });
  assert.deepEqual(closed(await did("close-all")), ["a", "b", "d"]);
  ui.tab(ENTRY).$on_hover(true, cx);
  find(ui.tab(ENTRY), `close-${ENTRY}`).$on_click({}, cx);
  assert.deepEqual([closed(app.log).at(-1), globalFiles()], ["z", { [fileKey(MD)]: "README.md" }]);
  apply(await did("close:c"));
  app.panes = app.panes.filter((p) => p.tab !== "c");
  assert.deepEqual([inRow(ui).includes(`all-spaces:${fileKey(MD)}`), globalFiles()], [false, {}], "no entry takes the place of the closed tab");
});

test("the close of a file never closes another space, and a pin holds there too", async () => {
  elsewhere();
  app.spaces[1].name = "api";
  start().draw();
  app.shared["workbench-tabs.pinned"] = { z: true };
  await did(`close:${ENTRY}`);
  assert.deepEqual([app.notices.at(-1).title, closed(app.log)], ["This tab is pinned", []]);
  await did(`pin:${ENTRY}`);
  assert.deepEqual(app.shared["workbench-tabs.pinned"], {});
  app.spaces[1].tabs.pop();
  await did(`close:${ENTRY}`);
  assert.deepEqual([app.notices.at(-1).title, closed(app.log), globalFiles()], ["plan.md is still open in api", [], {}]);
});

test("a file of all spaces outlives its space, but not the close of its tab with a key of Herdr", () => {
  elsewhere();
  const ui = start(), drop = () => { app.panes = app.panes.filter((p) => p.tab !== "z"); app.spaces[1]?.tabs.shift(); };
  ui.draw();
  const [, space] = app.spaces, before = { panes: app.panes, tabs: [...space.tabs] };
  app.spaces.pop();
  app.panes = app.panes.filter((p) => !["z", "y"].includes(p.tab));
  assert.equal(inRow(ui).at(-1), ENTRY);
  later();
  assert.equal(inRow(ui).at(-1), ENTRY);
  const back = () => { app.spaces[1] = { ...space, tabs: [...before.tabs] }; app.panes = before.panes; ui.draw(); };
  back();
  drop();
  assert.ok(!inRow(ui).includes(ENTRY), "it goes at once");
  back();
  later();
  assert.deepEqual(globalFiles(), { [KEY]: "plan.md" }, "a list can be empty for a moment");
  drop();
  ui.draw();
  later();
  assert.deepEqual(globalFiles(), {});
});

test("beside a terminal, the closes of many tabs leave a file of all spaces, and the command knows it", async () => {
  app.panes.unshift(terminal("c", zsh));
  setGlobal(fileKey(MD), "README.md");
  start().draw();
  Object.assign(app.panes.find((p) => p.tab === "d"), { status: null, program: zsh });
  assert.deepEqual(closed(await did("close-others:a")), ["b", "d"]);
  await did("all-spaces:c");
  assert.deepEqual(globalFiles(), {});
});

test("beside another file, the tab and its menu speak of the file with the keyboard", async () => {
  app.panes.push({ ...file("c", FAR), focused: true });
  setGlobal(fileKey(MD), "README.md");
  const ui = start(), says = () => /Shows in all spaces/.test(ui.tab("c").$tooltip);
  assert.equal(says(), false);
  assert.deepEqual(closed(await did("close-others:a")).includes("c"), false, "the other one still stays");
  await did("all-spaces:c");
  assert.equal(says(), true);
});

test("the only tab of a space asks here, and only a yes takes the file from all spaces", async () => {
  app.tabs.splice(0, 9, tab("c", "README.md", { active: true }));
  app.panes = [file("c", MD)];
  app.spaces[0].name = "shop";
  setGlobal(fileKey(MD), "README.md");
  const ui = start();
  ui.draw();
  const asks = question(await did("close:c")).props;
  assert.deepEqual([asks.title, asks.detail], ["Close “README.md” and the space “shop”?", "This is the only tab of the space."]);
  const drop = () => { app.spaces.shift(); app.panes = []; app.spaces[0].active = true; ui.draw(); }, [space] = app.spaces;
  drop();
  assert.deepEqual(globalFiles(), { [fileKey(MD)]: "README.md" }, "no answer, and later the space closes");
  Object.assign(app, { spaces: [space, ...app.spaces], panes: [file("c", MD)] });
  ui.draw();
  assert.deepEqual(closed(await did(asks.command.name.replace("workbench-tabs.", ""))), ["c"]);
  drop();
  assert.deepEqual(globalFiles(), {});
});

test("a file that comes to another space keeps its pin and the name of its tab", () => {
  elsewhere();
  app.shared["workbench-tabs.pinned"] = { z: true };
  const ui = start();
  app.spaces[1].tabs[0].name = "The plan";
  ui.draw();
  assert.deepEqual(globalFiles(), { [KEY]: "The plan" });
  app.spaces[1].tabs.shift();
  app.panes = [...app.panes.filter((p) => p.tab !== "z"), { ...file("n", FAR), pane: "p-n" }];
  app.tabs.push(tab("n", "The plan"));
  ui.draw();
  assert.deepEqual([app.shared["workbench-tabs.pinned"], app.log.at(-1)], [{ n: true }, ["tab.move", { id: "n", index: 1 }]]);
});

test("a draw looks at each pane a few times, however many tabs there are", () => {
  /** The looks at the tab of a pane, for each pane. */
  const looks = (count) => {
    let reads = 0;
    app.tabs = app.spaces[0].tabs = Array.from({ length: count }, (_, i) => tab(`t${i}`, String(i + 1), { named: false, active: !i }));
    app.panes = app.tabs.map(({ id }) => Object.defineProperty(terminal(id, zsh), "tab", { enumerable: true, get() { reads++; return id; } }));
    start().draw();
    return reads / count;
  };
  assert.deepEqual([10, 100].map((count) => looks(count) <= 20), [true, true], `${looks(10)} and ${looks(100)} looks`);
});
