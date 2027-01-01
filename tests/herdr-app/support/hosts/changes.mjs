// The fake Herdr and the real Git repositories that the tests of the Git panel share.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixtureCommit } from "../git.mjs";
import { fakeHerdr, find, trashRefuses, until } from "../herdr.mjs";
import { scratch } from "../scratch.mjs";

export const app = {
  spaces: [{ id: "s1", active: true, machine: null, folder: "/main", tabs: [{ id: "t1", active: true }, { id: "t2" }] }],
  panes: [{ pane: "p1", terminal: "a1", tab: "t1", cwd: "/worktree", focused: true }, { pane: "e1", mod: "workbench-editor", tab: "t2", cwd: null }],
};
/** The state between two tests. */
export const reset = (more = {}) => Object.assign(app, { layout: null, screen: null, scrolled: 0, active: true, props: { bare: true }, read: async () => "", redraws: 0, runs: [], shared: {}, overlays: [], terminals: [], notices: [], deaf: false, taken: null, keyboard: null, handles: 0, ...more });
reset();
/** What moves a file of a repository to the Trash, by the root of it. */
const trashes = new Map();
fakeHerdr(app, {
  exec: (command, args, options) => command === "/usr/bin/trash" ? trashes.get([...trashes.keys()].find((root) => args[0].startsWith(`${root}/`)))(...args) : app.exec(command, args, options),
  // The sidebar takes a request of the panel at its command, unless it is `deaf`.
  run: (...args) => {
    app.runs.push(args);
    const key = args[0].replace(/^workbench-spaces\./, "workbench-changes.");
    if (key === args[0] || app.deaf) return;
    app.taken = app.shared[key];
    app.shared[key] = null;
  },
});
export const { default: Changes } = await import("../../../../herdr-app/mods/changes/main.js");
export const { discard, planDiscard } = await import("../../../../herdr-app/mods/changes/data/discard.js");

export const cx = {
  notify() { app.redraws++; }, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))), timer: { every() {}, after() {} },
  // The first handle of a panel is that of its list.
  focus_handle: () => ({ name: app.handles++ ? `handle ${app.handles}` : "list", focus() { app.keyboard = this.name; }, is_focused() { return app.keyboard === this.name; } }),
  bind_keys(keys) { app.bound = keys; }, propagate() { app.propagated++; }, stop_propagation() {},
  spawn(fn) {
    let done = false;
    Promise.resolve(fn(cx)).finally(() => { done = true; });
    return { is_done: () => done };
  },
};
export const focus = (pane) => { app.focused = { space: "s1", tab: pane.tab, pane: pane.pane, terminal: pane.terminal ?? null, cwd: pane.cwd }; };
/** A panel in this checkout, with the keyboard in its list. */
export async function openPanel(at, more) {
  globalThis[Symbol.for("herdr.repoStatus.v2")].clear();
  globalThis[Symbol.for("workbench.pulls.v1")].clear();
  reset({ exec: at.exec, keyboard: "list", ...more });
  app.panes[0].cwd = at.root;
  focus(app.panes[0]);
  const view = new Changes();
  view.init({}, cx);
  const settle = () => until(() => !view.checkout.busy && !view.checkout.loading, "the panel ends its work");
  await settle();
  const get = (id) => find(view.render(cx), id);
  return {
    view, settle, get, cursor: () => view.stops()[view.cursorIndex()],
    key: (keystroke, more) => get("changes-body").$on_key_down({ key: keystroke, keystroke, ...more }, cx),
    type: (text) => view.checkout.draft.input.type(text, cx),
  };
}

export const env = {
  PATH: process.env.PATH, HOME: scratch, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: "Ann", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
};
/** A repository of its own for each test. Only the Trash is a folder of the test. Git makes the first of each kind, and the others are copies. */
const made = new Map();
export function repo({ empty = false, on = null } = {}) {
  const root = join(scratch, `repo ${made.size} ${Math.random()}`), trash = `${root} trash`;
  mkdirSync(trash);
  const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8", stdio: "pipe" });
  const write = (name, text) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text); };
  const read = (name) => readFileSync(join(root, name), "utf8");
  const status = () => git("status", "--porcelain", "-z", "--no-renames", "--untracked-files=all").split("\0").filter(Boolean).sort();
  const trashed = [];
  trashes.set(root, async (file) => {
    if (at.broken) return trashRefuses("The volume has no Trash.");
    renameSync(file, join(trash, String(trashed.push(file.slice(root.length + 1)))));
    return { code: 0, stdout: "", stderr: "" };
  });
  const at = { root, on, exec: async (command, args, options) => {
    at.before?.(args);
    return new Promise((resolve, reject) => {
      execFile(command, args, { cwd: options.cwd ?? root, env, encoding: "utf8", maxBuffer: 1 << 24 }, (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") reject(error);
        else resolve({ code: error?.code ?? 0, stdout, stderr });
      }).stdin.end();
    });
  } };
  if (!made.has(empty)) {
    const first = join(scratch, `first ${empty}`);
    mkdirSync(root);
    git("init", "-qb", "main", "--template=");
    if (!empty) {
      write("a", "one\ntwo\nthree\n");
      write("dir/b", "b\n");
      git("add", "-A");
      git(...fixtureCommit, "first");
    }
    renameSync(root, first);
    made.set(empty, first);
  }
  cpSync(made.get(empty), root, { recursive: true, preserveTimestamps: true });
  return { root, git, write, read, status, at, trashed, inTrash: (n) => readFileSync(join(trash, String(n)), "utf8") };
}
export const staged = (path, status = "M") => ({ group: "staged", path, status }), changes = (path, status = "M") => ({ group: "changes", path, status });
export const drop = async (at, row) => discard(at, row, (await planDiscard(at, row)).stamp);
/** The files of the disk, as the diff reads and writes them. */
export const disk = { read: async (path) => existsSync(path) ? readFileSync(path, "utf8") : null, write: async (path, text, expected) => {
  if (readFileSync(path, "utf8") !== expected) throw Error("stale");
  writeFileSync(path, text);
} };
