// The fake Herdr app and the scratch Git repos that the tests of the Spaces mod share.
// The dialogs of the Confirm and Git mods are drawn in it too.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../../../herdr-app/mods/spaces/model/sidebar.js";
import { seedRemote } from "../git.mjs";
import { SIGNED_OUT, draw, fakeHerdr, handler, hear, realExec } from "../herdr.mjs";

export const home = "/Users/me";
const disk = realpathSync(mkdtempSync(join(tmpdir(), "workbench test disk-")));
process.on("exit", () => rmSync(disk, { recursive: true, force: true }));
const root = `${disk}/Private Workbench`;
export const appDir = `${root}/herdr-app`;
export const src = `${root}/projects/`;
/** Another Workbench, with accounts. Only there the terminals get a look for their sessions. */
export const accountsApp = `${disk}/With accounts/herdr-app`;
mkdirSync(`${disk}/With accounts/accounts`, { recursive: true });
for (const home of [appDir, accountsApp]) {
  mkdirSync(`${home}/mods/workbench-accounts/scripts`, { recursive: true });
  writeFileSync(`${home}/mods/workbench-accounts/scripts/session.py`, "");
}
/** The ID of a session that can reopen. @param {number} n */
export const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** What starts a closed session again. */
export const reopened = ({ id, profile }, home = appDir) => ["/usr/bin/python3", "-ISB", `${home}/mods/workbench-accounts/scripts/session.py`, "resume", profile, id];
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
        program: agent ? { agent, name: "Claude Code" } : { name: "zsh", shell: true },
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
  id, tool: "claude", profile: "claude-default",
  title: id, folder: path, path, repo, checkout: path.split("/").pop(), at,
});

/** A saved session, as the session search gives it. */
export const savedRow = (profile, id, name, cwd = feat) => ({ key: `${profile}:${id}`, tool: profile.split("-")[0], profile, id, cwd, name, time: 1 });
/** Whether the arguments of a command ask the session search. */
export const asksIndex = (args) => args[1]?.endsWith("/search.py");
/** What the session search answers if only `rows` are saved and ended. */
export function indexAnswer(args, rows) {
  const { op, keys, key, live } = JSON.parse(args.at(-1)), row = rows.find((one) => one.key === key);
  const answer = op === "refresh" ? { changed: false, more: false, warnings: [] }
    : op === "identify" ? { live }
    : op !== "validate" ? { rows: rows.filter((one) => keys.includes(one.key)) }
    : row ? { row, argv: ["/usr/bin/python3", "-ISB", args[1].replace("search.py", "session.py"), "resume", row.profile, row.id] }
    : { error: "Check the session, its owner and folder. It may already be open." };
  return { code: 0, stdout: JSON.stringify(answer), stderr: "" };
}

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
  get: (row, key, self) => key in row || key === "then" ? row[key] : (arg, fn) => {
    if (key === "when" && arg) return fn(self);
    if (/^on_/.test(String(key))) typeof fn === "function" ? fn = handler(fn) : arg = handler(arg);
    // What the user sees of it: a native state paints itself.
    if (key === "toJSON") return { ...row, focusHandle: undefined, scroll: undefined, state: undefined };
    if (key === "id") row.id = arg;
    if (key === "child" || key === "trigger") row.push(arg);
    if (key === "on_click") row.click = arg;
    if (key === "on_change") row.change = arg;
    if (key === "tooltip") row.tip = arg;
    if (key === "accessibility_label") row.label = arg;
    if (key === "role") row.role = arg;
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
    if (key === "on_mouse_down") row.presses = { ...row.presses, [arg]: [...(row.presses?.[arg] ?? []), fn] };
    return self;
  },
});
const image = (file) => Object.assign(div(), { file }), button = { new: (id) => div().id(id) };

globalThis.herdrStandIn = fakeHerdr(app, {
  div, image, svg: image, Button: button, Tabs: button, Tab: button, RadioGroup: button, Radio: button, Checkbox: button, HoverCard: button,
  Popup: { new: (id, trigger) => div().id(id).child(trigger) }, Input: { new: (state) => Object.assign(div(), { state }) },
  Scrollbar: { vertical: (id) => div().id(`bar-${id}`) },
  ScrollHandle: { new: () => ({
    scroll_to_item(index) { this.at = index; }, release() { this.released = true; },
    offset() { return { y: this.y ?? 0 }; }, viewport_size() { return { height: 96 }; },
  }) },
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
  appHome: () => app.home && app.home !== home ? join(app.home, "herdr-app") : appDir,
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

export const { GitEngine } = await import("../../../../herdr-app/mods/spaces/git/state/engine.js");
export const { SessionHistory } = await import("../../../../herdr-app/mods/spaces/state/history.js");
export const { default: Spaces } = await import("../../../../herdr-app/mods/spaces/main.js");
const { List } = await import("../../../../herdr-app/mods/spaces/list/view/list.js");

// The view's cx as the engine uses it; settle waits until every task, also
// those that tasks started, has ended, and throws the first failure.
export function context() {
  const tasks = [];
  const cx = hear({
    notify() {}, timer: { after() {} },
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
  });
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
    lastPanel.host.leave(lastPanel.part);
  }
  const view = new Spaces();
  view.init({}, {
    focus_handle: () => ({ focus() {}, is_focused: () => false, release() { this.released = true; } }),
    timer: { every() {} }, spawn() {},
  });
  const panel = lastPanel = view.part;
  panel.host.sessions = new SessionHistory(copyId);
  return panel;
}

export function drawPanel() {
  const panel = panelOf();
  Object.assign(panel.host, { startData: { pins: [], refreshPins() {} }, engine: { git: new Map(), show() {} } });
  Object.assign(panel.folds, { folded: new Set(), herds: new Set() });
  return Object.assign(panel, {
    scroll: { scroll_to_item() {}, offset: () => ({ y: 0 }), viewport_size: () => ({ height: 0 }) },
  });
}

/** A list with only a Git engine, for its menus. */
export const listOn = (engine) => Object.assign(Object.create(List.prototype), { host: { engine, sessions: { history: null } }, stash: { known: null } });

export const drawn = (panel, cx) => draw(panel, cx, () => panel.render(cx, globalThis.herdrStandIn.theme()), app);

export function* nodes(row) {
  if (!Array.isArray(row)) return;
  yield row;
  for (const child of row) yield* nodes(child);
  if (row.popup) yield* nodes(row.popup);
}

export const images = (row) => [...nodes(row)].filter((x) => typeof x.file === "string").map((x) => x.file.split("/").at(-1).slice(0, -4));

export function assertSpacesIcon(path) {
  assert.match(path, /^mods\/workbench-spaces\/icons\/[^/]+\.svg$/);
  assert.ok(existsSync(new URL(`../../../../herdr-app/${path.replace("workbench-", "")}`, import.meta.url)), path);
}

/** The item of a menu, which an element test finds as a row of the drawn menu. */
export const itemOf = (groups, id) => groups.flat().find((item) => item.id === id);

export const getRow = (tree, id) => [...nodes(tree)].find((r) => r.id === id);

// The cx of a press, whose 0 ms timers run when the test calls `cx.timers.run()`.
export function pressContext() {
  const timers = [];
  return hear({ notify() {}, stop_propagation() {}, timer: { after: (_ms, fn) => timers.push(fn) }, timers: { run: () => timers.splice(0).forEach((fn) => fn()) } });
}

export function frameContext(events) {
  const timers = new Set();
  const cx = hear({
    ...events,
    timer: { after(ms, fn) {
      const task = { ms, fn, cancel: () => timers.delete(task) };
      timers.add(task);
      return task;
    } },
  });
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
    writeFileSync(join(made, "gh"), '#!/bin/sh\necho "$*" >> "$HOME/gh-args"\n[ -f "$HOME/prs.json" ] || { printf "%s" "' + SIGNED_OUT + '" >&2; exit 4; }\ncat "$HOME/prs.json"\n', { mode: 0o755 });
    seedRemote(git, repos, "a", { "f": "1\n" }, "1");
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
