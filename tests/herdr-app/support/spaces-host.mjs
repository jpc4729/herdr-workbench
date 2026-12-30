// The fake Herdr app and the scratch Git repos that the tests of the Spaces mod share.
// The dialogs of the Confirm and Git mods are drawn in it too.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../../herdr-app/mods/spaces/list/model.js";
import { fakeHerdr, realExec } from "./herdr.mjs";

export const home = "/Users/me";
export const root = "/Volumes/Test Disk/Private Workbench";
export const appDir = `${root}/herdr-app`;
export const src = `${root}/projects/`;
export const bin = `${root}/bin/workbench`;
export const aspen = `${src}kit/aspen`;
export const main = `${aspen}/main`;
export const feat = `${aspen}/feat-x`;
export const setup = `${src}kit/setup/main`;
// Pins of two repos, as StartData gives them.
export const aspenPin = { key: "kit/aspen", path: main };
export const setupPin = { key: "kit/setup", path: setup };

// Herdr reports a space's tabs and its terminal panes separately.
export function space(id, tabList, { activeTab = 0, ...props } = {}) {
  const ps = [];
  const tabs = tabList.map((panes, index) => {
    const tab = `${id}-tab${index}`;
    for (const { agent, ...pane } of panes) {
      const n = ps.length;
      ps.push({
        tab, pane: `${id}-p${n}`, terminal: `${id}-t${n}`, status: null,
        program: { agent, name: agent ? "Claude Code" : "zsh" },
        ...pane,
      });
    }
    return { id: tab, active: index === activeTab };
  });
  return { s: { id, name: id, tabs, ...props }, ps };
}

export function agent(id, cwd, { branch = "main", status = null, ...props } = {}) {
  return space(id, [[{ cwd, branch, status, title: id, agent: true }]], props);
}

// A Claude session in its own space, in `terminal`.
export const claudeIn = (id, cwd, terminal, props = {}) =>
  space(id, [[{ cwd, branch: "main", title: id, agent: true, terminal, program: { agent: true, key: "claude", name: "Claude Code" } }]], props);

// A Codex session in its own space, in `terminal`.
export const codexIn = (id, cwd, terminal, props = {}) =>
  space(id, [[{ cwd, branch: "main", title: id, agent: true, terminal, program: { agent: true, key: "codex", name: "Codex" } }]], props);

// A recently closed record of the session `id`, closed at `at`.
export const closedRec = (id, at, { repo = "kit/aspen", path = main } = {}) => ({
  id, kind: "r", target: `${root}/accounts/claude-default/.claude/projects/x/${id}.jsonl`, tool: "claude", profile: "claude-default",
  title: id, folder: path, path, repo, checkout: path.split("/").pop(), at,
});

export const sidebar = (list, ts = [], order, pins, workers) => build(list.map((x) => x.s), list.flatMap((x) => x.ps), ts, home, appDir, order, pins, [], workers);
export const run = (list, ts) => sidebar(list, ts).items;

// The app provides these modules. Run Git and file operations in an isolated home.
export const warningIcon = "mods/workbench-spaces/icons/toast-warning.svg";

// A sidebar row at `path` with one working agent, whose live folder is `cwd`.
export const working = (path, cwd = path) => ({ place: { path, machine: "", label: "main", entries: [{ status: "working", title: "Fix", terminal: "fix", program: { name: "Claude Code" }, kids: [], cwd }] } });

export const app = { env: null, home: null, notes: [], overlays: [], runs: [], starts: [], requests: {} };
globalThis.window = { viewport_size: () => app.viewport ?? { width: 1200, height: 900 } };

// An element is an array of its children, with the values that these tests read.
const div = () => new Proxy([], {
  // Without `then`, a test can await an element.
  get: (row, key, self) => key in row || key === "then" ? row[key] : (arg, handler) => {
    if (key === "when" && arg) return handler(self);
    if (key === "id") row.id = arg;
    if (key === "child" || key === "trigger") row.push(arg);
    if (key === "on_click") row.click = arg;
    if (key === "tooltip") row.tip = arg;
    if (key === "accessibility_label") row.label = arg;
    if (key === "on_key_down") row.keyDown = arg;
    if (key === "on_key_up") row.keyUp = arg;
    if (key === "on_scroll_wheel") row.wheel = arg;
    if (key === "on_hover") row.hovered = arg;
    if (key === "on_size_change") row.resize = arg;
    if (key === "on_window_mouse_move") row.move = arg;
    if (key === "tab_index") row.tabIndex = arg;
    if (key === "track_focus") row.focusHandle = arg;
    if (key === "selected") row.selected = arg;
    if (key === "aria_active_descendant") row.highlight = true;
    if (key === "focus") row.ring = arg;
    if (key === "text_color") row.color = arg;
    if (key === "children") { row.kids = arg; row.push(...arg); }
    if (key === "content") row.popup = arg;
    if (key === "size") row.pxSize = arg;
    if (key === "h") row.height = arg;
    if (key === "w") row.width = arg;
    if (key === "pl") row.left = arg;
    if (key === "max_h") row.maxHeight = arg;
    if (key === "mode") row.scrollMode = arg;
    if (key === "overflow_y_scroll" || key === "overflow_y_scrollbar") row.overflow = key;
    if (key === "track_scroll") row.scroll = arg;
    if (key === "bg") row.fillColor = arg;
    if (key === "on_mouse_down") row.presses = { ...row.presses, [arg]: [...(row.presses?.[arg] ?? []), handler] };
    return self;
  },
});
const image = (file) => Object.assign(div(), { file }), button = { new: (id) => div().id(id) };

globalThis.herdrStandIn = fakeHerdr(app, {
  div, image, svg: image, Button: button, Tabs: button, Tab: button, RadioGroup: button, Radio: button, Switch: button, HoverCard: button,
  Popup: { new: (id, trigger) => div().id(id).child(trigger) }, Input: { new: (state) => Object.assign(div(), { state }) },
  Scrollbar: { vertical: (id) => div().id(`bar-${id}`) },
  ScrollHandle: { new: () => ({
    scroll_to_item(index) { this.at = index; }, release() { this.released = true; },
    offset() { return { y: this.y ?? 0 }; }, viewport_size() { return { height: 96 }; },
  }) },
  InputState: { new: () => ({
    text: "", handlers: {}, on(event, fn) { this.handlers[event] = fn; },
    value() { return this.text; }, set_value(text) { this.text = text; },
    edit(text, cx) { this.text = text; this.handlers.change({}, cx); },
    focus() { this.focused = true; }, release() { this.released = true; },
  }) },
  theme: () => ({ selected: "selected", working: "gray", idle: "gray" }),
  keys: () => [{ section: "global", action: "app.palette", keys: "cmd-shift-p" }],
  exec: realExec(app),
  readTextFile: (path) => readFile(path, "utf8").catch((e) => (e.code === "ENOENT" || e.code === "ENOTDIR" ? null : Promise.reject(e))),
  writeTextFile: async (path, text, expected) => {
    const now = await globalThis.herdrStandIn.readTextFile(path);
    if (now !== expected) throw new Error(`${path} changed since it was read`);
    writeFileSync(path, text);
    return null;
  },
  watchFolder: () => {
    const watch = Promise.reject(new Error("no watch here"));
    watch.catch(() => {});
    return Object.assign(watch, { cancel() {} });
  },
  notify: (n) => { app.notes.push(n); },
  openOverlay: (spec) => { app.overlays.push(spec); return "overlay"; },
  run: (command, args) => { app.runs.push([command, args]); },
  setAgentOrder: (list) => { app.order = list; },
  home: () => app.home,
  appHome: () => app.home && app.home !== home ? join(app.home, "herdr-app") : `${root}/test-app`,
  layout: () => layoutTree(),
  shared: (key) => KEPT.includes(key) ? JSON.parse(storage.get(key) ?? "null") : app.requests?.[key],
  setShared: (key, value) => { if (KEPT.includes(key)) storage.set(key, JSON.stringify(value)); else app.requests[key] = value; },
});

/** The bar and the sidebar, as in the layout of Workbench. `active`: the block that the sidebar shows. `noAgents`: whether the Agents block below it is hidden. */
export const layoutTree = ({ hidden = false, active = "spaces", noAgents = true } = {}) => ({ id: "root", children: [
  { id: "workbench-bar", size: { px: 44 }, children: [{ id: "bar-views" }] },
  { id: "sidebar", hidden, size: { px: globalThis.sidebarWidth }, children: [{ id: "sidebar-view", active, children: [{ id: "spaces" }, { id: "files" }] }, { id: "agents", hidden: noAgents }] },
] });

/** Shows Spaces or Sessions in the list, as the bar does. */
export const setView = (view) => { app.requests["workbench-spaces.view"] = view; };

// The view's localStorage, which Node has only behind a flag. It also has the shared values of KEPT, so that a
// test finds all that Spaces saves in one place. bar.mjs gives each part its own localStorage, as Herdr does.
export const storage = new Map();
const KEPT = ["workbench-spaces.order", "workbench-spaces.closed", "workbench-spaces.reopen"];

globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)), removeItem: (key) => storage.delete(key) };

export const { GitEngine } = await import("../../../herdr-app/mods/spaces/git/engine.js");
export const { SessionHistory } = await import("../../../herdr-app/mods/spaces/list/sessions.js");
export const { default: RepoSpaces } = await import("../../../herdr-app/mods/spaces/main.js");

// The view's cx as the engine uses it; settle waits until every task, also
// those that tasks started, has ended, and throws the first failure.
export function context() {
  const tasks = [];
  const cx = {
    notify() {},
    spawn(fn) {
      const task = Promise.resolve().then(() => fn(cx));
      tasks.push(task);
      return task;
    },
    // Lets the other tasks run; a test that needs time to pass moves Date.now.
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
    async settle() {
      while (tasks.length) for (const r of await Promise.allSettled(tasks.splice(0))) if (r.status === "rejected") throw r.reason;
    },
  };
  return cx;
}

// Runs `fn` with the herdr stand-in `name` replaced by `standIn`.
export async function withStandIn(name, standIn, fn) {
  const original = globalThis.herdrStandIn[name];
  globalThis.herdrStandIn[name] = standIn;
  try {
    return await fn();
  } finally {
    globalThis.herdrStandIn[name] = original;
  }
}

let lastPanel = null;
// Initialize the list without starting its background tasks. The one before leaves, or both would share a host.
export function panelOf(copyId = "c1") {
  if (lastPanel) {
    lastPanel.host.engine = { close() {}, confirmations: [], notifications: [] }; // a test can have put less there
    lastPanel.host.leave(lastPanel);
  }
  const panel = lastPanel = new RepoSpaces();
  panel.init({}, {
    focus_handle: () => ({ focus() {}, is_focused: () => false, release() { this.released = true; } }),
    timer: { every() {} }, spawn() {},
  });
  panel.host.sessions = new SessionHistory(copyId);
  return panel;
}

export function drawPanel() {
  const panel = panelOf();
  Object.assign(panel.host, { startData: { pins: [], refreshPins() {} }, engine: { git: new Map(), show() {} } });
  return Object.assign(panel, {
    folded: new Set(), herds: new Set(),
    scroll: { scroll_to_item() {}, offset: () => ({ y: 0 }), viewport_size: () => ({ height: 0 }) },
  });
}

export function* nodes(row) {
  if (!Array.isArray(row)) return;
  yield row;
  for (const child of row) yield* nodes(child);
  if (row.popup) yield* nodes(row.popup);
}

export const images = (row) => [...nodes(row)].filter((x) => typeof x.file === "string").map((x) => x.file.split("/").at(-1).slice(0, -4));

export function assertSpacesIcon(path) {
  assert.match(path, /^mods\/workbench-spaces\/icons\/[^/]+\.svg$/);
  assert.ok(existsSync(new URL(`../../../herdr-app/${path.replace("workbench-", "")}`, import.meta.url)), path);
}

/** The item of a menu, which an element test finds as a row of the drawn menu. */
export const itemOf = (groups, id) => groups.flat().find((item) => item.id === id);

export const getRow = (tree, id) => [...nodes(tree)].find((r) => r.id === id);

// The cx of a press, whose 0 ms timers run when the test calls `cx.timers.run()`.
export function pressContext() {
  const timers = [];
  return { notify() {}, stop_propagation() {}, timer: { after: (_ms, fn) => timers.push(fn) }, timers: { run: () => timers.splice(0).forEach((fn) => fn()) } };
}

export function frameContext(events) {
  const timers = new Set();
  const cx = {
    ...events,
    timer: { after(ms, fn) {
      const task = { ms, fn, cancel: () => timers.delete(task) };
      timers.add(task);
      return task;
    } },
  };
  const tick = (ms = Infinity) => {
    for (const task of [...timers]) if (task.ms <= ms && timers.delete(task)) task.fn(cx);
  };
  return { cx, tick };
}

// The view publishes paths during render. Run the periodic tick immediately.
export function refreshSidebar(engine, paths, events) {
  const { cx } = frameContext(events);
  engine.show(paths, cx);
  engine.refreshDue(cx);
}

// The Git commands that make the repos of a test take longer than most tests, so they run once
// and each test gets a copy, with its own folder in the remote URLs.
let made;
function scratchRepos(dir, git) {
  if (!made) {
    made = realpathSync(mkdtempSync(join(tmpdir(), "workbench-spaces-made-")));
    process.on("exit", () => rmSync(made, { recursive: true, force: true }));
    const repos = join(made, "repos");
    mkdirSync(repos);
    writeFileSync(join(made, "gh"), '#!/bin/sh\necho "$*" >> "$HOME/gh-args"\n[ -f "$HOME/prs.json" ] || { echo "To get started with GitHub CLI, please run: gh auth login" >&2; exit 4; }\ncat "$HOME/prs.json"\n', { mode: 0o755 });
    const a = join(repos, "a");
    git(repos, ["init", "-q", "--bare", "-b", "main", "remote.git"]);
    git(repos, ["clone", "-q", "remote.git", "a"]);
    writeFileSync(join(a, "f"), "1\n");
    git(a, ["add", "f"]);
    git(a, ["commit", "-qm", "1"]);
    git(a, ["push", "-q", "-u", "origin", "main"]);
    git(repos, ["clone", "-q", "remote.git", "b"]);
  }
  cpSync(join(made, "repos"), dir, { recursive: true });
  // A link, as macOS checks each new executable at its first run, which takes 0.15 s.
  linkSync(join(made, "gh"), join(dir, "bin/gh"));
  return ["a", "b"].map((name) => {
    const cwd = join(dir, name);
    git(cwd, ["remote", "set-url", "origin", join(dir, "remote.git")]);
    return cwd;
  });
}

// A scratch bare remote, its clone `a` with one pushed commit of the file f,
// and a second clone `b`, all with their own HOME and git config, never a
// repo of the user's or the network; and a GitEngine whose sidebar shows `view` and whose
// popups go to app.starts. gh is a stand-in that prints $HOME/prs.json, and
// fails as signed out without it.
export async function engineRepos(fn) {
  const previous = { ...app };
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "workbench-spaces-engine-")));
  Object.assign(app, { home: dir, notes: [], overlays: [], runs: [], starts: [], requests: {} });
  mkdirSync(join(dir, "bin"));
  app.env = { PATH: `${join(dir, "bin")}:${process.env.PATH}`, HOME: dir, GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const git = (cwd, args) => execFileSync("git", args, { cwd, env: app.env, encoding: "utf8", stdio: "pipe" });
  const write = (cwd, text) => writeFileSync(join(cwd, "f"), `${text}\n`);
  const commit = (cwd, text) => {
    write(cwd, text);
    git(cwd, ["commit", "-qam", text]);
  };
  const view = { items: [], shown: null };
  const engine = new GitEngine(() => view, () => {}, (props) => app.starts.push(props), (spec) => app.overlays.push(spec));
  const cx = context();
  try {
    const [a, b] = scratchRepos(dir, git);
    // The sidebar reads a shown checkout before any action on it.
    refreshSidebar(engine, [a], cx);
    await cx.settle();
    await fn({ dir, a, b, git, write, commit, engine, cx, view });
  } finally {
    Object.assign(app, previous);
    rmSync(dir, { recursive: true, force: true });
  }
}

// Hold the initial scan after Git read the refs, before the sidebar can
// publish the checkout or watch its repo. Commands use their own context.
export async function duringFirstScan(engine, paths, operation) {
  const { exec } = globalThis.herdrStandIn, scan = context();
  const waiting = new Set(paths), ready = Promise.withResolvers(), release = Promise.withResolvers();
  refreshSidebar(engine, [], scan);
  await withStandIn("exec", async (cmd, args, opts) => {
    const result = await exec(cmd, args, opts);
    if (args.includes("for-each-ref") && waiting.delete(opts.cwd) && !waiting.size) ready.resolve();
    if (args.includes("status") && args.includes("--untracked-files=no")) await release.promise;
    return result;
  }, async () => {
    refreshSidebar(engine, paths, scan);
    await ready.promise;
    try {
      await operation();
    } finally {
      release.resolve();
      await scan.settle();
    }
  });
}

export const answer = (overlay) => overlay.props.command.name.slice("workbench-spaces.".length);

// The app's spaces, panes and live terminals as `list` (of space) and `live` give them, while `fn` runs.
export const withSpaces = (list, live, fn) => withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => live, fn)));

export function confirmFinish(engine, cx, action, branch, overlay = app.overlays.at(-1)) {
  const command = answer(overlay);
  app.requests["workbench-spaces.finish"] = { command, action, message: "fix(test): private title", branch };
  engine.gitCommand(command, cx);
  assert.equal(app.requests["workbench-spaces.finish"], null);
  return command;
}
