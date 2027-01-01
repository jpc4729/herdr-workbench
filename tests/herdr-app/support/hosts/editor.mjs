// The editor of a file over a fake Herdr with a disk, tabs and a clock, for its tests. They drive it through its text, keys and buttons.
import assert from "node:assert/strict";
import { afterEach, beforeEach } from "node:test";
import { all, element, fakeHerdr, fakeStorage, find, focusHandle, hear, inputState, takeKeyboard } from "../herdr.mjs";

export const app = {};
export const storage = fakeStorage();
Object.assign(localStorage, {
  setItem(key, value) {
    if (app.storageError) throw Error("Disk full");
    // Herdr 0.1.21 measures the JSON of a value and of the whole store.
    const size = (text) => Buffer.byteLength(JSON.stringify(text));
    if (size(value) > 2 ** 20) throw Error("over the per-value limit");
    if (size(Object.fromEntries([...storage, [key, value]])) > 2 ** 23) throw Error("over the store limit");
    if (key === "draft") app.draftWrites++;
    storage.set(key, value);
  },
  flush: async () => { if (app.flushError) throw Error("Flush failed"); app.flushed = new Map(storage); },
});
/** The text of the file. `edit` changes it as the user does, and the cursor stays. */
function editorState({ value: first, ...options }) {
  const state = inputState({ value: first, ...options }, app), { value, set_value, selected_range, set_selected_range: move } = state;
  move({ start: 0, end: 0 });
  return Object.assign(state, {
    value() { if (state.released) throw Error("released"); return value(); },
    set_value(text) { set_value(text); move({ start: 0, end: 0 }); },
    set_selected_range(next) { takeKeyboard(); if (next.end > value().length) throw Error("outside"); move(next); },
    // The editor takes the keyboard from its render, so `takeKeyboard` is not used here.
    focus() { app.keyboard = state; },
    replace(text) {
      if (options.readonly) throw Error("read-only");
      const old = value(), { start, end } = selected_range(), at = start + text.length;
      app.undo.push(old);
      app.replaced = [start, end, text];
      state.type(old.slice(0, start) + text + old.slice(end), app.cx, at);
    },
    edit(text) { const range = selected_range(); set_value(text); move(range); state.emit("change", app.cx); },
  });
}
const filesIn = (folder) => [...app.disk.keys()].filter((path) => path.startsWith(`${folder}/`)).map((path) => path.slice(folder.length + 1));
fakeHerdr(app, {
  EditorState: { new: editorState }, InputState: { new: (options) => app.jump = inputState(options, app) }, TextView: { markdown: (id, text) => element(id).markdown(text) },
  settings: () => ({ font_family: "Mono", font_size: 15, dark: true }), appHome: () => "/private root/herdr-app",
  setShared: (key, value) => { app.shared[key] = value; app.shares.push(key); }, run: (...args) => app.run(...args),
  // As in Herdr, each call gives new objects.
  spaces: () => app.spaces.map((s) => ({ ...s, tabs: s.tabs.map((t) => ({ ...t })) })),
  panes: () => app.panes.map((pane) => ({ ...pane })),
  exists: (path) => filesIn(path).length > 0, readdir: (path) => filesIn(path),
});
const { default: Editor } = await import("../../../../herdr-app/mods/editor/main.js");
export const FileEditor = Editor;
export const { NEW_NOTE, noteTitle } = await import("../../../../herdr-app/shared/notes/model.js");
export const { openNote } = await import("../../../../herdr-app/mods/notes/state/new-note.js");
export const { globalFiles, isPreview, keepOpen, replaceTab, replacedTabs, saveAll, setGlobal } = await import("../../../../herdr-app/shared/window/files/editors.js");
export const { AUTOSAVE, DIRTY, GOTO, PREVIEW, SAVE_ALL, TROUBLE } = await import("../../../../herdr-app/shared/window/files/shared-keys.js");
export const { EDITOR, fileKey, isKey, keyPath, keyPlace } = await import("../../../../herdr-app/shared/window/files/key.js");
export const { keptForMove } = await import("../../../../herdr-app/shared/window/files/move.js");
export const { openFile, showFile } = await import("../../../../herdr-app/shared/window/files/open.js");
export const { Drafts } = await import("../../../../herdr-app/mods/editor/state/draft.js");
export const { handleLink } = await import("../../../../herdr-app/mods/editor/link.js");
export const { indentOf, syntaxOf } = await import("../../../../herdr-app/mods/editor/model/syntax.js");

// Timers and sleeps run in order of their time, only when a test advances it.
let now = 0, timers = [];
Date.now = () => now;
/** Goes to a time of the day. */
export const setClock = (time) => { now = time; };
/** How many timers wait. */
export const waiting = () => timers.length;
export const turn = () => new Promise((resolve) => setImmediate(resolve));
export async function advance(ms) {
  const end = now + ms;
  await turn();
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    if (!(timers[0]?.at <= end)) break;
    const { at, fn } = timers.shift();
    now = at;
    fn();
    await turn();
  }
  now = end;
}
const after = (ms, fn) => { timers.push({ at: now + ms, fn }); };
// Lets the tasks run that a draw left for later.
export const settle = () => advance(1);
export const makeCx = (life = { alive: true }) => {
  const cx = hear({
    notify() { app.redraws++; }, stop_propagation() {},
    focus_handle: () => focusHandle(app),
    spawn(fn) { const task = fn(cx); task?.catch((e) => { app.crash = e; }); },
    sleep: (ms) => new Promise((resolve) => after(ms, () => { if (life.alive) resolve(); })),
    timer: {
      after: (ms, fn) => after(ms, () => { if (life.alive) fn(cx); }),
      every(ms, fn) { const tick = () => { if (!life.alive) return; fn(cx); after(ms, tick); }; after(ms, tick); },
    },
  });
  return cx;
};

export const PATH = "/repo/main.ts";
export const NOTES = "/private root/herdr-app/notes", NOTE = `${NOTES}/2026-12-25-090807.md`;
const reindex = () => { for (const s of app.spaces) s.tabs.forEach((t, i) => { t.index = i + 1; }); };
/** Adds a tab whose only pane is a mod, and shows it. */
export function addTab({ mod = EDITOR, props, name = null, space = "s1" }, paneName = null) {
  const id = `tab${++app.ids}`;
  for (const s of app.spaces) for (const t of s.tabs) t.active = false;
  for (const s of app.spaces) s.active = s.id === space;
  app.spaces.find((s) => s.id === space).tabs.push({ id, name, named: Boolean(name), active: true });
  reindex();
  app.panes.push({ pane: `pane${app.ids}`, terminal: null, mod, tab: id, name: paneName, focused: true, props });
  return app.panes.at(-1);
}
beforeEach(() => {
  storage.clear();
  timers = [];
  const disk = new Map([[PATH, "one\ntwo\n"]]);
  Object.assign(app, {
    ids: 0, overlays: [], checking: false, active: true, props: null, shared: {}, shares: [], notices: [], commands: [], redraws: 0,
    draftWrites: 0, reads: 0, keyboard: null, undo: [], replaced: null, storageError: false, flushError: false, crash: null, disk, cx: makeCx(),
    spaces: [{ id: "s1", active: true, tabs: [] }, { id: "s2", active: false, tabs: [] }], panes: [], delay: 50, lost: false,
    links: {}, folders: new Set(["/home/me", "/private root/herdr-app"]),
    locked: false,
    exec: async (command, args, options) => {
      const [path] = args;
      if (command === "test") {
        if (path === "!") {
          assert.deepEqual(args.slice(0, 3), ["!", "-L", NOTES]);
          if (args.length > 3) assert.deepEqual(args.slice(3, 6), ["-a", "!", "-L"]);
          return { code: args.some((arg) => app.links[arg]) ? 1 : 0 };
        }
        if (path === "-f") return { code: disk.has(args[1]) ? 0 : 1 };
        assert.deepEqual(args, ["-e", args[1], "-a", "!", "-w", args[1]]);
        return { code: disk.has(args[1]) && app.locked ? 0 : 1, stdout: "", stderr: "" };
      }
      if (command === "mkdir") {
        assert.deepEqual(args.slice(0, -1), ["-p", "-m", "700"]);
        app.folders.add(args.at(-1));
        return { code: 0, stdout: "", stderr: "" };
      }
      assert.equal(command, "sh");
      assert.match(args[1], /realpath/);
      app.execOptions = options;
      const real = app.links[args[3]] ?? args[3];
      return disk.has(real) || app.folders.has(real) ? { code: 0, stdout: `${real}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "No such file" };
    },
    read: async (path, options) => {
      app.reads++;
      app.readOptions = options;
      const text = disk.get(path) ?? null;
      if (text instanceof Error) throw text;
      return text;
    },
    write: async (path, text, expected) => {
      if ((disk.get(path) ?? null) !== expected) throw Error("The file changed outside Herdr.");
      disk.set(path, text);
    },
    run(command, args) {
      app.commands.push([command, args]);
      if (command === "tab.new" && !app.lost) after(app.delay, () => addTab(args));
      if (command === "pane.rename") after(app.delay, () => { const p = app.panes.find((p) => p.pane === args.pane); if (p) p.name = args.name; });
      if (command === "tab.rename") after(app.delay, () => {
        for (const t of app.spaces.flatMap((s) => s.tabs)) if (t.id === args.id) Object.assign(t, { name: args.name, named: true });
      });
      if (command === "tab.select") app.selected = args.id;
      if (command === "pane.split") after(app.delay, () => {
        const { tab } = app.panes.find((p) => p.pane === args.pane);
        app.panes.push({ pane: `pane${++app.ids}`, terminal: null, mod: args.mod, tab, name: null, focused: true, props: args.props });
      });
      if (command === "tab.move") {
        const { tabs } = app.spaces.find((s) => s.tabs.some((t) => t.id === args.id)), [tab] = tabs.splice(tabs.findIndex((t) => t.id === args.id), 1);
        tabs.splice(args.index - 1, 0, tab);
        reindex();
      }
      if (command === "tab.close") {
        for (const s of app.spaces) s.tabs = s.tabs.filter((t) => t.id !== args.id);
        app.panes = app.panes.filter((p) => p.tab !== args.id);
        reindex();
      }
    },
  });
});
afterEach(async () => {
  await turn();
  if (app.crash) throw app.crash;
});

/** The words of an element without its choices of how to show and save the text. */
const plain = (node) => typeof node === "string" ? node : ["rendered", "autosave"].includes(node.$id) ? "" : node.kids.map(plain).filter(Boolean).join(" ");
/** Starts the editor of a file, in its own tab unless the test made one. */
export async function start({ path = PATH, on = null, tab = true } = {}) {
  app.props = { path, on };
  if (tab) app.panes = [], addTab({ props: app.props }, fileKey(path, on));
  const life = { alive: true }, cx = makeCx(life), view = new FileEditor();
  view.init(app.props, cx);
  await turn();
  const draw = () => view.render(cx);
  return {
    view, draw,
    text: () => plain(draw()).replace(`${keyPlace(fileKey(path, on), "/home/me")} `, ""),
    get field() { return all(draw()).find((node) => node.$state?.edit)?.$state; },
    get save() { return find(draw(), "save"); },
    async click(id) { find(draw(), id).$on_click({}, cx); await turn(); },
    /** Says yes to the question of “Overwrite…”. */
    async overwrite() {
      await this.click("overwrite");
      const { verb, destructive, command: { name } } = app.overlays.at(-1).props;
      assert.deepEqual([verb, destructive], ["Overwrite", true]);
      view.command(name.replace("workbench-editor.", ""), cx);
      await turn();
    },
    async key(modifiers = { platform: true }, key = "s") { draw().$on_key_down({ key, modifiers }, cx); await turn(); },
    async close() {
      const done = view.close(makeCx());
      life.alive = false;
      await advance(200);
      await done;
    },
    crash() { life.alive = false; },
  };
}
export const draft = () => new Drafts().read();
export const opened = () => app.commands.filter(([name]) => name === "tab.new").length;
export const names = () => app.panes.map((p) => [p.props.path, p.name]);
/** The paths of the space's tabs, from left to right. */
export const tabs = (space = 0) => app.spaces[space].tabs.map((t) => app.panes.find((p) => p.tab === t.id)?.props?.path ?? t.id);
export const select = (path) => { for (const t of app.spaces[0].tabs) t.active = t.id === app.panes.find((p) => p.props?.path === path).tab; };
export async function show(file, cx = app.cx) {
  if (!app.disk.has(file.path)) app.disk.set(file.path, "text");
  openFile({ space: "s1", ...file }, cx);
  await advance(500);
}
