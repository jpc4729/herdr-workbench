// The blocks of Notes with real files for its notes and a fake store for its stickies. Each test of a file that imports this has its own home.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach } from "node:test";
import { all, element, fakeHerdr, fakeStorage, find, focusHandle, until } from "../../../support/herdr.mjs";
import { scratch } from "../../../support/scratch.mjs";

export const app = {};
export const storage = fakeStorage(), { getItem, setItem } = localStorage;
Object.assign(localStorage, {
  getItem(key) {
    if (app.readError) throw Error("Cannot read notes");
    if (key === "stack") app.stackReads++;
    return getItem(key) ?? null;
  },
  setItem(key, value) {
    if (app.writeError === true || app.writeError === key) throw Error("Disk full");
    app.writes.push({ key, bytes: Buffer.byteLength(value) });
    setItem(key, value);
  },
  flush: () => app.flush?.(),
});

/** The width of the bar at the left edge, and of the rail at the right one. */
export const EDGE = 44;
export const COLORS = { selected: "#sel", accent: "#acc", blocked: "#c0392b", foreground: "#fff", muted: "#999", dim: "#666" };
fakeHerdr(app, {
  TextView: { markdown: (id, source) => element(id).child(source.replaceAll("\\", "")) },
  theme: () => COLORS, home: () => app.home, appHome: () => `${app.home}/herdr-app`, focused: () => app.pane,
  window: () => ({ visible: true, active: app.active, platform: "macos", titlebar: "none", fullscreen: Boolean(app.fullscreen) }),
  layout: () => ({ traffic_lights: [12, 13], children: [{ id: "workbench-bar", size: { px: EDGE } }, app.sidebar, app.panel, app.tools, { id: "rail", size: { px: EDGE } }] }),
  openOverlay: (spec) => { if (!app.openOverlay) throw Error("Nothing here opens an overlay"); return app.openOverlay(spec); },
  spaces: () => [{ id: app.space, active: true, machine: app.machine, tabs: app.tabs }], panes: () => [app.pane, ...app.others],
});
const { default: Notes } = await import("../../../../../herdr-app/mods/notes/main.js");

const tasks = [];
export const cx = {
  notify() { app.redraws++; }, stop_propagation() {}, spawn(fn) { tasks.push(fn(cx)); },
  sleep: async (ms) => app.sleep?.(ms),
  focus_handle: () => focusHandle(app),
  timer: { after(ms, run) { const timer = { ms, run, cancel() { app.timers.delete(timer); } }; app.timers.add(timer); return timer; }, every() {} }, // only a Sharpen panel has `every`
};
export const nextTask = () => tasks.shift();
export async function settle() {
  while (tasks.length) await Promise.all(tasks.splice(0));
}
/** The opened note waits for its tab, which these tests do not make. */
export async function openedNote() {
  app.sleep = () => new Promise(() => {});
  await until(() => app.runs.length);
  tasks.length = 0;
}

/** @param {"rail" | "tools" | "stickies" | undefined} part */
export function block(part) {
  app.props = { part };
  const view = new Notes();
  // The rail listens for commands for its lifetime. Don't wait for it to close.
  view.init(app.props, part === "rail" ? { ...cx, spawn(fn) { fn(cx); } } : cx);
  return view;
}
export async function render(view) {
  view.render(cx);
  await settle();
  return view.render(cx);
}
export function click(row, id) {
  const button = find(row, id);
  assert.ok(button, `Missing ${id}`);
  button.$on_click({}, cx);
}
export const fields = (row) => all(row).flatMap(({ $state }) => $state ? [$state] : []);
export const values = (row) => fields(row).map((input) => {
  assert.ok(!input.released, "a field on screen is not free");
  return input.value();
});

/** The buttons of the rail, and the gap between its two groups as null. */
export const railRow = (view) => find(view.render(cx), "rail").kids.map((el) => all(el).find((one) => one.$accessibility_label) ?? null);
export const railButtons = (view) => railRow(view).filter(Boolean);
/** What the rail shows as open: by its tile, by its filled icon and to a screen reader. */
export function active(view) {
  return railButtons(view).flatMap((el) => {
    const marks = [el.$bg === COLORS.selected, Boolean(find(el, `mods/workbench-notes/filled/${el.$id}.svg`)), el.$selected];
    assert.equal(new Set(marks).size, 1, `${el.$id}: ${marks}`);
    return el.$selected ? [el.$id] : [];
  });
}

export function addNote(name, text, at) {
  const folder = join(app.home, "herdr-app", "notes");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), text);
  if (at) utimesSync(join(folder, name), at / 1000, at / 1000);
  return join(folder, name);
}

// The commands for the notes folder run for real.
const MOD = join(import.meta.dirname, "../../../../../herdr-app/mods/notes");
const command = (name, args) => new Promise((resolve) => {
  const env = { PATH: process.env.PATH, HOME: app.home };
  execFile(name, args, { env, cwd: app.home }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) || 1 : 0, stdout, stderr }));
});
async function read(path) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    if (e.code === "EISDIR") throw Error("Not a regular file");
    throw e.code === "ERR_ENCODING_INVALID_ENCODED_DATA" ? Error("stream did not contain valid UTF-8") : e;
  }
}
let homes = 0;
beforeEach(() => {
  storage.clear();
  const home = join(scratch, `home ${++homes}`); // the folder's name has a space
  mkdirSync(join(home, "herdr-app"), { recursive: true });
  Object.assign(app, {
    home, read,
    exec: async (cmd, args, { cwd } = {}) => {
      if (cmd !== "env") return command(cmd, args.map((arg) => arg.replace(`${home}/herdr-app/mods/workbench-notes`, MOD)));
      assert.deepEqual([cmd, args], ["env", ["LC_ALL=C", "git", "rev-parse", "--show-toplevel"]]);
      return { code: 0, stdout: cwd.replace(/\/src$/, "") + "\n" };
    },
    pane: { pane: "p", terminal: "t", tab: "a", focused: true, cwd: "/repo/main/src", branch: "main" }, others: [], space: "s1", machine: null, terminals: [],
    tabs: [{ id: "a", name: "zsh", active: true }], viewport: { width: 1720, height: 690 }, zoom: 1, dark: true, active: true, tools: { id: "repo-tools", size: { px: 208 } },
    placement: null, sidebar: { id: "sidebar", size: { px: 363 } }, panel: { id: "panel", hidden: true, children: [{ id: "panel-body", active: "changes", children: ["changes", "sharpen"].map((id) => ({ id })) }] },
    runs: [], notices: [], shared: {}, timers: new Set(), checking: false, keyboard: null, revealed: null, openOverlay: null, sleep: null,
    readError: false, writeError: false, flush: null, writes: [], redraws: 0, stackReads: 0,
  });
});
afterEach(async ({ passed }) => {
  if (passed) return settle();
  // What a failed test left waits for ever, else its file would never end.
  app.sleep = () => new Promise(() => {});
  tasks.length = 0;
});
