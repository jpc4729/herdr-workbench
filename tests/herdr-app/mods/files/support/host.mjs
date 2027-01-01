// The Explorer over real folders and repositories, for its tests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { refreshes } from "../../../support/clock.mjs";
import { all, fakeHerdr, find, realExec, until } from "../../../support/herdr.mjs";
import { listsCheckouts } from "../../../support/projects.mjs";
import { scratch } from "../../../support/scratch.mjs";

/** The theme's color of text. */
export const TEXT = "foreground";
export const app = {};
fakeHerdr(app, {
  // The list of all repos is no command of a tree, so `calls` does not have it.
  appHome: () => `${scratch}/herdr-app`, readTextFile: async () => null,
  exec: (command, args, options) => listsCheckouts(command, args) ? app.repos(args.at(-1)) : app.exec(command, args, options) });
export const { default: Files } = await import("../../../../../herdr-app/mods/files/main.js");
export const { fileKey } = await import("../../../../../herdr-app/shared/window/files/key.js");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const cx = {
  // A panel with the keyboard watches it for ever, so a timer must not keep the test file open.
  notify() { app.redraws++; }, sleep: (ms) => sleep(Math.min(ms, 5)), timer: { every() {}, after: (_ms, fn) => setTimeout(() => fn(cx)).unref() },
  stop_propagation() { app.stopped++; }, write_to_clipboard(text) { app.copied.push(text); },
  focus_handle() { const handle = { focus() { app.keys = handle; }, is_focused: () => app.keys === handle, release() {} }; return handle; },
  spawn(fn) {
    let done = false;
    Promise.resolve(fn(cx)).catch((e) => { app.crash = e; }).finally(() => { done = true; });
    return { is_done: () => done };
  },
};
const shell = realExec({});
export const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: ["ignore", "pipe", "ignore"] });
export function write(root, ...paths) {
  for (const path of paths) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), `${path}\n`);
  }
}
let repos = 0;
export const repository = (...paths) => repositoryAt(`repo${++repos}`, ...paths);
/** One in this folder below the scratch folder. */
export function repositoryAt(folder, ...paths) {
  const root = join(scratch, folder);
  write(root, ...paths);
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", "first");
  return root;
}

export const FILE_TAB = { pane: "e1", terminal: null, mod: "workbench-editor", tab: "t2", cwd: null, focused: true };
/** One space with a terminal in `cwd`, which has the focus. */
export function reset(cwd, machine = null) {
  // A command of an older view can end later, and does not count here.
  const running = new Set();
  Object.assign(app, {
    dark: true, active: true, layout: null, props: {}, overlays: [], closed: [], copied: [], view: { width: 200, height: 72 }, stopped: 0, screen: null, running, crash: null, redraws: 0, keys: null, runs: [], notices: [], shared: {}, calls: [], repos: async () => ({ code: 1, stdout: "", stderr: "" }), exec: (command, args, options) => {
      app.calls.push([command, args, options]);
      const work = shell(command, args, options).finally(() => { running.delete(work); });
      running.add(work);
      return work;
    },
    spaces: [{ id: "s1", active: true, machine, folder: "/space-folder", tabs: [{ id: "t1", active: true }, { id: "t2", active: false }] }],
    panes: [{ pane: "p1", terminal: "a1", tab: "t1", cwd, focused: true }],
  });
  focus(app.panes[0]);
}
export function focus(pane) {
  for (const p of app.panes) p.focused = p === pane;
  for (const tab of app.spaces[0].tabs) tab.active = tab.id === pane.tab;
  app.focused = { space: "s1", tab: pane.tab, pane: pane.pane, terminal: pane.terminal, cwd: pane.cwd };
}
export function focusFile(path, on = null) {
  app.panes = app.panes.filter((p) => p.pane !== "e1").concat({ ...FILE_TAB, name: path && fileKey(path, on) });
  focus(app.panes.at(-1));
}

export async function settle() {
  await until(() => !app.loads() && !app.running.size, "the panel still loads");
  if (app.crash) throw app.crash;
}
export function open() {
  const view = new Files();
  view.init({}, cx);
  app.loads = () => view.projects.readingRepos || [...view.projects.trees.values()].some((tree) => tree.loading || tree.scanning || tree.pending.size > 0);
  const ui = {
    view,
    draw: () => view.render(cx),
    list: () => find(ui.draw(), "files-rows"),
    boxes: () => ui.list()?.kids ?? [],
    /** The rows of files, without those of projects and messages. `items` has all. */
    rows: () => ui.items().filter((row) => row.$id.startsWith("file-")),
    items: () => ui.boxes().map((box) => box.kids[0]),
    /** What a screen reader says of each project. */
    projects: () => ui.items().filter((row) => row.$id === "project").map((row) => row.$accessibility_label),
    /** The tree of the project with the focused terminal. */
    here: () => view.projects.here(),
    /** The key of the first row with this path, or of a project by its name. */
    key: (path, project) => (ui.draw(), view.files.rows.find((row) => project ? row.kind === "project" && row.label === project : row.path === path && !row.kind)?.key),
    tree: () => find(ui.draw(), "files-tree"),
    row: (path) => ui.rows().find((row) => row.$id === `file-${path}`),
    names: () => ui.rows().map((row) => row.$id.slice(5)),
    // The name's color, then the letter, and "gone" for a struck row.
    look(path) {
      const [, name, mark] = ui.row(path).kids;
      return [name.$text_color, mark ? mark.kids[0] : "", ...(name.$line_through ? ["gone"] : [])].join(" ").trim();
    },
    text: () => JSON.stringify(ui.draw()),
    /** What Herdr does for a command of this mod. */
    async send(command) {
      ui.draw();
      const { send } = app;
      send(command.replace(/^workbench-files\./, ""));
      await until(() => app.send !== send, "the Explorer took the command");
      await settle();
    },
    /** The menu that a right-click on the row opens, as its labels and as what each one does. */
    menu(path, project) {
      ui.list().$on_item_secondary_click(ui.key(path, project), {}, cx);
      app.props = { ...app.overlays.pop().props, overlay: "o1" };
      const popup = new Files();
      popup.init({}, cx);
      const items = all(popup.render(cx)).filter((node) => node.$role === "menu_item");
      app.props = {};
      return { labels: items.map((item) => item.$accessibility_label), choose(label) {
        app.props = { overlay: "o1" };
        items.find((item) => item.$accessibility_label === label).$on_click({}, cx);
        app.props = {};
        return app.runs.pop();
      } };
    },
    async click(path, project) { ui.draw(); await settle(); ui.list().$on_item_click(ui.key(path, project), cx); await settle(); },
    async refresh() {
      await settle();
      const tree = ui.here();
      tree.context.dirtyAt = Date.now() + 1;
      tree.context.watchAt = 0;
      await until(() => Date.now() >= tree.context.dirtyAt);
      tree.refresh(cx);
      await settle();
    },
  };
  return ui;
}
export async function start(cwd, machine) {
  reset(cwd, machine);
  const ui = open();
  await settle();
  return ui;
}

/** A panel on /w, whose commands take the ms in `app.took`. `nested`: /w holds the repositories one and two. */
export async function startOnClock(pass, nested) {
  globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
  reset("/w");
  app.took = { list: 100, status: 100 };
  app.exec = async (command, args, { cwd }) => {
    const kind = args.includes("status") ? "status" : args.includes("rev-parse") ? "root" : args[1].includes("check-ignore") ? "ignored" : "list";
    app.calls.push([kind, cwd]);
    if (app.took[kind]) await app.wait(app.took[kind]);
    const stdout = { status: "", ignored: "", root: `${cwd}\n`, list: `${args[3]}\n\0${nested && args[3] === "/w" ? "d\0dir\0r\0one\0r\0two\0" : "f\0a\0"}` }[kind];
    return { code: kind === "root" && nested ? 128 : 0, stdout, stderr: "" };
  };
  const ui = open();
  await pass(5000);
  assert.deepEqual([ui.here().loading, ui.here().error], [false, null]);
  return { ui, runs: refreshes(ui.here()) };
}
/** The colors of the names in a dark window. */
export const MODIFIED = "#e5ba7d", ADDED = "#73c991", DELETED = "#f48771";
/** Forget what the panels remember. */
export function forget() {
  for (const memory of ["herdr.repoStatus.v2", "workbench-files.terminals"]) globalThis[Symbol.for(memory)].clear();
}
