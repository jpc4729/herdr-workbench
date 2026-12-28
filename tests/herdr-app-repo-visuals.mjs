#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aboutOf, filesOf, look, otherOf, readSet } from "../herdr-app/mods/repo-visuals/sets.js";
import { drawsAsHerdr, takeKeyboard } from "./fake-keyboard.mjs";

const repo = new URL("../", import.meta.url), mods = new URL("herdr-app/mods/", repo);
const T = new Date(2026, 0, 2, 10, 0).getTime();
/** The time `n` minutes after 10:00. */
const at = (n) => T + n * 60_000;
let cases = 0;

/** A set as visuals.py saves it. A higher `n` is newer. */
const idOf = (n) => `${1700000000000 + n}-${"ab".repeat(8)}`;
const NAMES = ["set.json", ...[1, 2, 3, 4, 5, 6].flatMap((n) => [`${n}.png`, `${n}-thumb.png`])];
const picture = (n, more = {}) => ({ kind: "picture", when: "after", label: `${n}`, caption: `Caption ${n}`, at: at(20), files: ["/repo/a.js"], source: "/tmp/x.png", image: `${n}.png`, thumb: `${n}-thumb.png`, width: 1024, height: 640, ...more });
const box = (name, column, more = {}) => ({ name, state: "new", column, row: 1, file: null, ...more });
const flow = (more = {}) => ({ kind: "flow", when: "after", label: "flow", caption: "A flow", at: at(20), files: ["/repo/b.js"], boxes: [box("A", 1, { file: "/repo/b.js" }), box("B", 2)], arrows: [{ from: "A", to: "B", label: null }], ...more });
const claim = (more = {}) => ({ text: "It works", visual: null, command: null, run: null, ...more });
const set = (more = {}) => ({ schema: 1, at: at(20), session: { tool: "claude", profile: "claude", id: "s" }, repo: "/repo/.git", checkout: "/repo", branch: "feat/x", commit: "a".repeat(40), visuals: [picture(1)], claims: [], ...more });
const read = (n, more, names = NAMES) => readSet(idOf(n), typeof more === "string" ? more : JSON.stringify(set(more)), names);

const TARGET = { name: "Invoices", title: "", terminal: "t1", machine: "", status: "idle", live: { tool: "claude", pid: 1, cwd: "/repo" } };
const work = (more = {}) => ({ status: "ok", session: { id: "s", tool: "claude", profile: "claude", start: at(0), end: at(30) }, steps: [], agents: [], tests: [], cut: { steps: 0, files: 0 },
  files: ["a.js", "b.js", "c.js"].map((path) => ({ path: `/repo/${path}`, checkout: "/repo", added: 3, removed: 1, last: at(10) })), checkouts: [{ path: "/repo", files: 3, added: 9, removed: 3, last: at(10) }], ...more });
const changed = (path) => ({ path, added: 3, removed: 1, changed: at(10) });
const tree = (more = {}) => ({ root: "/repo", repo: "/repo/.git", head: "a".repeat(40), ref: "refs/heads/feat/x", files: ["a.js", "b.js", "c.js", "outside.js"].map(changed), ...more });
const shown = (more = {}) => ({ target: TARGET, work: work(), tree: tree(), ...more });
const looked = (sets, more, scope = "session") => look({ sets, failed: false }, shown(more), scope);
const keys = ({ visuals }) => visuals.map(({ key }) => key);

const RULES = {
  "a set of the helper is taken as it is": () => {
    const run = { step: "x", agent: "", folder: "/repo", here: true, at: at(1), end: at(2), exit: 0, masked: false };
    const saved = read(1, { visuals: [picture(1), flow(), flow({ kind: "table", label: "t", boxes: [box("T", 3, { row: 4, fields: [{ name: "id", state: "changed" }] })], arrows: [] })], claims: [claim({ visual: 1 }), claim({ command: "npm test\n\tx", run })] });
    assert.deepEqual([saved.problem, saved.lost, saved.owner.branch], ["", { visuals: 0, claims: 0 }, "feat/x"]);
    assert.deepEqual(saved.visuals.map(({ key, place, kind }) => [key, place, kind]), [[`${idOf(1)}/1`, 1, "picture"], [`${idOf(1)}/2`, 2, "flow"], [`${idOf(1)}/3`, 3, "table"]]);
    assert.deepEqual(saved.visuals[1].boxes[0], { name: "A", state: "new", column: 1, row: 1, file: "/repo/b.js", fields: [] });
    assert.deepEqual([saved.visuals[2].boxes[0].fields, saved.claims[1].run, saved.claims[0].visual], [[{ name: "id", state: "changed" }], run, 1]);
    assert.equal(read(1, { repo: null, checkout: null, branch: null, commit: null }).problem, "");
  },
  "C43: each damaged visual is left out, and the others stay with their places": () => {
    const bad = [
      null, 7, [], picture(1, { kind: "video" }), picture(1, { when: "later" }), picture(1, { caption: "" }), picture(1, { caption: "a\nb" }), picture(1, { label: 7 }), picture(1, { at: -1 }), picture(1, { at: "now" }),
      picture(1, { files: ["a.js"] }), picture(1, { files: "/a" }), picture(1, { width: 0 }), picture(1, { height: 1601 }), picture(1, { width: 1.5 }),
      ...["../1.png", "/etc/1.png", "a/1.png", "..", ".hidden", "a\\1.png", "", "1.png\n", 5, null, "x".repeat(200)].flatMap((name) => [picture(1, { image: name }), picture(1, { thumb: name })]),
      flow({ boxes: [] }), flow({ boxes: [box("A", 1), box("A", 2)] }), flow({ boxes: [box("A", 1), box("B", 1)] }), flow({ boxes: [box("A", 4), box("B", 1)] }), flow({ boxes: [box("A", 1, { state: "gone" }), box("B", 2)] }),
      flow({ boxes: [box("A", 1, { file: "b.js" }), box("B", 2)] }), flow({ arrows: [{ from: "A", to: "C" }] }), flow({ arrows: [{ from: "A", to: "A" }] }), flow({ arrows: null }), flow({ boxes: [box("A", 1, { fields: Array(9).fill({ name: "x", state: "new" }) }), box("B", 2)] }),
    ];
    for (const visual of bad) {
      const saved = read(1, { visuals: [visual, picture(2)] });
      assert.deepEqual([saved.problem, saved.lost.visuals, saved.visuals.map(({ place }) => place)], ["", 1, [2]], JSON.stringify(visual));
    }
    for (const one of [null, claim({ text: "" }), claim({ visual: 2 }), claim({ visual: 1, command: "x" }), claim({ command: "a\0" }), claim({ command: "x", run: { step: "x", agent: "", at: 1, end: 2, exit: 0 } })]) {
      assert.deepEqual(read(1, { claims: [one, claim()] }).lost, { visuals: 0, claims: 1 }, JSON.stringify(one));
    }
    assert.match(looked([read(1, { visuals: [null, picture(2)] })]).notes[0], /^1 visual cannot be shown, because the list is damaged/);
  },
  "the limits are those of visuals.py": () => {
    const source = readFileSync(new URL("skills/my-skills/demo/scripts/visuals.py", repo), "utf8"), limits = {};
    for (const [, names, values] of source.matchAll(/^([A-Z][A-Z, _]+) = ([\d, _]+)$/gm)) names.split(", ").forEach((name, i) => { limits[name] = Number(values.split(", ")[i].replaceAll("_", "")); });
    const { VISUALS, FILES, BOXES, FIELDS, ARROWS, CLAIMS, COLUMNS, ROWS, LABEL, NAME, ARROW_LABEL, CAPTION, CLAIM, COMMAND, SCHEMA } = limits;
    const grid = (count) => Array.from({ length: count }, (_, i) => box(`${i}`, i % COLUMNS + 1, { row: Math.floor(i / COLUMNS) + 1 }));
    const arrows = (count) => Array.from({ length: count }, (_, i) => ({ from: `${i % 11}`, to: "11", label: null }));
    const fields = (count) => Array(count).fill({ name: "x", state: "new" }), emoji = (count) => "\u{1F600}".repeat(count);
    for (const [name, limit, build] of [
      ["files", FILES, (n) => ({ visuals: [picture(1, { files: Array(n).fill("/a") })] })], ["boxes", BOXES, (n) => ({ visuals: [flow({ boxes: grid(n), arrows: [] })] })],
      ["arrows", ARROWS, (n) => ({ visuals: [flow({ boxes: grid(BOXES), arrows: arrows(n) })] })], ["fields", FIELDS, (n) => ({ visuals: [flow({ boxes: [box("A", 1, { fields: fields(n) })], arrows: [] })] })],
      ["columns", COLUMNS, (n) => ({ visuals: [flow({ boxes: [box("A", n)], arrows: [] })] })], ["rows", ROWS, (n) => ({ visuals: [flow({ boxes: [box("A", 1, { row: n })], arrows: [] })] })],
      ["label", LABEL, (n) => ({ visuals: [picture(1, { label: emoji(n) })] })], ["caption", CAPTION, (n) => ({ visuals: [picture(1, { caption: emoji(n) })] })],
      ["name", NAME, (n) => ({ visuals: [flow({ boxes: [box("x".repeat(n), 1)], arrows: [] })] })], ["arrow label", ARROW_LABEL, (n) => ({ visuals: [flow({ arrows: [{ from: "A", to: "B", label: "x".repeat(n) }] })] })],
      ["claim", CLAIM, (n) => ({ claims: [claim({ text: emoji(n) })] })], ["command", COMMAND, (n) => ({ claims: [claim({ command: "x".repeat(n) })] })],
    ]) {
      const lost = (n) => { const saved = read(1, build(n)); return saved.lost.visuals + saved.lost.claims; };
      assert.deepEqual([lost(limit), lost(limit + 1)], [0, 1], name);
    }
    assert.deepEqual([VISUALS, VISUALS + 1].map((n) => read(1, { visuals: Array.from({ length: n }, (_, i) => picture(i + 1)) }).problem), ["", "damaged"]);
    assert.deepEqual([CLAIMS, CLAIMS + 1].map((n) => read(1, { claims: Array(n).fill(claim()) }).problem), ["", "damaged"]);
    assert.deepEqual([SCHEMA, SCHEMA + 1].map((schema) => read(1, { schema }).problem), ["", "format"]);
  },
  "C43: a damaged set and one of another format give a note, and hide no other set": () => {
    const good = read(1), other = { session: { tool: "claude", profile: "claude", id: "other" } };
    for (const [bad, reason] of [
      [read(2, "{"), /^1 saved set of an unknown session cannot be read/], [read(2, "null"), /unknown session/], [read(2, { session: null }), /unknown session/], [read(2, { repo: "relative" }), /unknown session/],
      [read(2, { visuals: "x" }), /of this work cannot be read, because the list is damaged/], [read(2, { schema: "1" }), /list is damaged/], [read(2, { schema: 2, visuals: 7 }), /format that this panel does not know/],
    ]) {
      const both = looked([bad, good]);
      assert.deepEqual([keys(both), both.why], [keys({ visuals: good.visuals }), ""]);
      assert.equal(both.notes.length, 1);
      assert.match(both.notes[0], reason);
      const alone = looked([bad]);
      assert.deepEqual([alone.visuals, Boolean(alone.why), alone.make], [[], true, true]);
      assert.match(alone.notes[0], reason);
    }
    assert.deepEqual(looked([good, read(0, "{")]).notes, [], "an older one replaces nothing");
    assert.deepEqual(looked([read(2, { ...other, schema: 2 }), good]).notes, [], "nor one of another session");
    assert.match(look({ sets: [], failed: true }, shown(), "session").notes[0], /cannot read the folder/);
    // The file of a picture is gone.
    const [missing] = read(1, {}, ["set.json", "1-thumb.png"]).visuals;
    assert.deepEqual([missing.image, missing.thumb], [null, "1-thumb.png"]);
  },
  "C42: Session shows the newest set of the session, and PR the sets of all sessions of the branch": () => {
    const by = (id, tool = "claude") => ({ session: { tool, profile: tool, id } });
    const sets = [read(6, { ...by("s"), repo: "/other/.git" }), read(5, by("two")), read(4, by("s")), read(3, { ...by("s"), branch: "main" }), read(2, { ...by("two"), branch: null }), read(1, by("s", "codex"))];
    assert.deepEqual(keys(looked(sets)), [`${idOf(6)}/1`]);
    assert.deepEqual(keys(looked(sets, {}, "pr")), [5, 4, 1].map((n) => `${idOf(n)}/1`));
    assert.deepEqual(keys(looked(sets, { work: work(by("s", "codex")) })), [`${idOf(1)}/1`]);
    assert.deepEqual(keys(looked(sets, { work: work({ session: { id: "s", tool: "claude", profile: "claude-work" } }) })), []);
    const none = looked(sets, { tree: tree({ ref: "refs/heads/empty" }) }, "pr");
    assert.deepEqual([none.visuals, none.why, none.make], [[], "No session has saved visuals of this branch.", true]);
    assert.equal(looked([]).why, "This session has no visuals yet.");
  },
  "C43: what the panel cannot show has a reason, and no button": () => {
    const why = (more, scope) => { const { why, make, visuals } = looked([read(1)], more, scope); assert.deepEqual([make, visuals], [false, []]); return why; };
    assert.match(why({ target: null, work: null, tree: null }), /no agent/);
    assert.match(why({ target: { ...TARGET, machine: "box" } }), /runs on box.*this computer/);
    assert.match(why({ work: null, tree: null }), /Reading the session/);
    assert.match(why({ work: { status: "unknown", reason: "tool" }, tree: null }), /only Claude Code and Codex/);
    assert.match(why({ tree: null }, "pr"), /Git checkout/);
    assert.match(why({ tree: tree({ ref: null }) }, "pr"), /no branch/);
    assert.match(look({ sets: null, failed: false }, shown(), "session").why, /Reading the visuals/);
    assert.equal(looked([read(1)], { tree: null }).visuals.length, 1, "a session needs no checkout");
  },
  "C40: the files of a visual with their lines, and the changed files in no visual": () => {
    const sets = [read(1, { visuals: [picture(1, { files: ["/repo/a.js", "/repo/same.js", "/elsewhere/x.js"] }), flow()] })], both = looked(sets);
    assert.deepEqual(filesOf(both.visuals[0], tree()), [{ path: "a.js", added: 3, removed: 1 }, { path: "same.js", added: null, removed: null }, { path: "/elsewhere/x.js", added: null, removed: null }]);
    assert.deepEqual(both.rest.map(({ path }) => path), ["c.js"], "not those of a diagram, nor those that others changed");
    assert.deepEqual(looked([]).rest.map(({ path }) => path), ["a.js", "b.js", "c.js"]);
  },
  "what a visual is and how old, and its other side": () => {
    const about = (more, now = work()) => aboutOf(looked([read(1, { visuals: [more] })], { work: now }, "pr").visuals[0], now, at(59));
    assert.equal(about(picture(1)), "Screenshot, after the last edit");
    assert.equal(about(picture(1, { at: at(10) })), "Screenshot, older than the last edit");
    assert.equal(about(picture(1, { when: "before" })), "Screenshot, before the change");
    assert.equal(about(flow()), "Flow diagram, after the last edit");
    assert.equal(about(flow({ kind: "table" }), work({ checkouts: [] })), "Table diagram at 10:20");
    assert.equal(about(picture(1), work({ session: { id: "z", tool: "claude" } })), "Screenshot at 10:20, from another session");
    assert.equal(about(picture(1, { at: at(9) }), work({ session: { id: "z", tool: "claude" } })), "Screenshot, older than the last edit, from another session");
    const { visuals } = looked([read(2, { visuals: [picture(1), picture(2), picture(3, { label: "1", when: "before" })] }), read(1, { visuals: [picture(1, { label: "2", when: "before" })] })], {}, "pr");
    assert.deepEqual(visuals.map((visual) => visuals.indexOf(otherOf(visuals, visual))), [2, -1, 0, -1]);
  },
};
for (const [name, fn] of Object.entries(RULES)) {
  try { fn(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  cases++;
}

// ---- The panel, with real files and Git, and a fake reader -----------------

const app = globalThis.visualsApp = {};
const host = `
  const app = globalThis.visualsApp;
  export { readdir } from "node:fs/promises";
  import { existsSync, readFileSync } from "node:fs";
  export const exists = async (path) => existsSync(path);
  export class View {}
  const element = (id) => {
    const node = { $id: id, kids: [] };
    const self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "when") { if (arg) fn(self); }
        else if (key !== "hover" && key !== "focus") node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element(), h_flex = div, v_flex = div, Button = { new: (id) => element(id) };
  export const svg = (path) => element().svg(path), image = (path) => { app.images.push(path); return element().image(path); };
  // Diagrams have their own test.
  export const PathBuilder = { stroke: () => element() };
  globalThis.window.paint_path = () => element();
  export const ScrollHandle = { new: () => ({ scroll_to_item: (at) => { app.scrolled = at; }, release() {} }) };
  export const theme = () => ({ foreground: "ink", muted: "muted", selected: "selected", accent: "accent", border: "border" }), checking = () => app.checking, settings = () => ({ zoom: 1 }), home = () => "/home/me", appHome = () => app.home;
  export const shared = (key) => app.shared[key], setShared = (key, value) => { app.shared[key] = value; };
  export const layout = () => app.layout, nextCommand = () => new Promise((resolve) => { app.send = resolve; }), props = () => app.props;
  export const openOverlay = (spec) => { app.overlays.push(spec); return "o1"; }, closeOverlay = (id) => { app.closed.push(id); };
  export const run = (...args) => { app.commands.push(args); };
  export const readTextFile = async (path) => { app.files.push(path); if (app.unreadable) throw Error("private"); return existsSync(path) ? readFileSync(path, "utf8") : null; };
  export const watchFolder = (path) => {
    app.watching++;
    let settle;
    const watch = new Promise((resolve, reject) => { settle = (value) => { app.watching--; settle = () => {}; resolve(value); }; if (!existsSync(path)) { app.watching--; settle = () => {}; reject(Error("no folder")); } });
    app.changed = () => settle([path]);
    return Object.assign(watch, { cancel: () => settle([]) });
  };
  export const spaces = () => app.spaces, panes = () => app.panes, terminals = () => app.terminals, agents = () => app.agents, hc = async (args) => { app.sent.push(args); return { code: 0 }; }, machines = () => [{ name: null, layout: "ready" }];
  export const focused = () => null, window = () => app.window, exec = (...args) => app.exec(...args);
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name) || name === "fs/promises" && ctx.parentURL?.startsWith(mods.href)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
globalThis.window = { viewport_size: () => ({ width: 1440, height: 900 }) };
const { default: Panel } = await import(new URL("repo-visuals/main.js", mods));
drawsAsHerdr(Panel);
const { VISUALS_PROMPT } = await import(new URL("repo-checks/prompts.js", mods));
const store = globalThis[Symbol.for("workbench-checks.session.v1")];

const temp = realpathSync(mkdtempSync(join(tmpdir(), "visuals-")));
process.on("exit", () => rmSync(temp, { recursive: true }));
Date.now = () => app.now;
const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" ");
const draw = (view) => { app.images = []; return all(view.render(cx)); };
const find = (view, id) => draw(view).find((node) => node.$id === id);
const says = (view, id = "visuals") => text(find(view, id));
const click = (view, id) => { const node = find(view, id); assert.ok(node, id); if (!node.$disabled) node.$on_click({}, cx); };
const press = (view, ...keys) => { for (const key of keys) view.render(cx).$on_key_down({ key }, cx); };

const cx = {
  notify() { app.redraws++; }, stop_propagation() { app.stopped++; },
  // The short ones are for a Git scan. The others end in `pass`.
  sleep: (ms) => new Promise((resolve) => ms < 100 ? setImmediate(resolve) : app.sleeps.push({ until: app.now + ms, resolve })),
  focus_handle: () => ({ focus() { takeKeyboard(); app.keyboard = this; }, is_focused() { return app.keyboard === this; }, release() {} }),
  timer: { every(_ms, fn) { app.timers.push(fn); }, after(ms, fn) { if (!ms) setImmediate(() => fn(cx)); return { cancel() {} }; } },
  spawn(fn) {
    let done = false;
    const task = Promise.resolve(fn(cx)).finally(() => { done = true; });
    return { is_done: () => done, cancel() {}, task };
  },
};
/** Let the file reads and commands that run now end. */
async function settle() {
  for (let quiet = 0; quiet < 3;) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    quiet = store.task && !store.task.is_done() ? 0 : quiet + 1;
  }
}
/** Some seconds pass, with the ticks and sleeps of all panels. */
async function pass(seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    app.now += 500;
    for (const tick of app.timers) tick(cx);
    const due = app.sleeps.filter(({ until }) => until <= app.now);
    app.sleeps = app.sleeps.filter(({ until }) => until > app.now);
    for (const { resolve } of due) resolve();
    await settle();
  }
}

let homes = 0;
const root = join(temp, "aspen");
mkdirSync(root);
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8", env: { ...process.env, GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z", GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z" } });
git("init", "-q", "-b", "feat/x");
for (const path of ["a.js", "b.js", "c.js"]) writeFileSync(join(root, path), "1\n");
git("add", "-A");
git("commit", "-qm", "first");
for (const path of ["a.js", "b.js", "c.js"]) writeFileSync(join(root, path), "1\n2\n");

const here = (more = {}) => set({ repo: `${root}/.git`, checkout: root, visuals: [picture(1, { files: [`${root}/a.js`] }), picture(2, { label: "1", when: "before", files: [`${root}/a.js`] }), flow({ files: [`${root}/b.js`] })], ...more });
const folder = () => join(app.home, "data/session-visuals");
function save(n, content = here(), names = NAMES) {
  const path = join(folder(), idOf(n));
  mkdirSync(path, { recursive: true });
  for (const name of names) writeFileSync(join(path, name), name === "set.json" ? typeof content === "string" ? content : JSON.stringify(content) : "");
  return path;
}
const reply = (more = {}) => ({ ...work(), files: ["a.js", "b.js", "c.js"].map((path) => ({ path: join(root, path), checkout: root, added: 1, removed: 0, last: at(10) })), checkouts: [{ path: root, files: 3, added: 3, removed: 0, last: at(10) }], ...more });
function setup(more = {}) {
  Object.assign(store, { key: "", work: null, tree: null, task: null, activity: "", changedAt: 0, readAt: 0, nextAt: 0, pollAt: 0 });
  store.pulls.clear();
  globalThis[Symbol.for("workbench-checks.sends.v1")].clear();
  Object.assign(app, {
    home: join(temp, `home ${++homes}`), now: at(59), checking: false, props: null, shared: {}, redraws: 0, stopped: 0, unreadable: false, timers: [], sleeps: [], calls: [], files: [], images: [], overlays: [], closed: [], commands: [], sent: [], watching: 0, keyboard: null, scrolled: null, window: { visible: true },
    layout: { id: "root", children: [{ id: "panel", children: [{ id: "checks" }, { id: "panel-body", active: "visuals", children: [{ id: "files" }, { id: "visuals" }] }] }] },
    spaces: [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }],
    panes: [{ pane: "p", terminal: "t1", tab: "t", focused: true, cwd: root, title: "Invoices", name: null, status: "idle", program: { key: "claude", name: "Claude Code", shell: false } }],
    terminals: [{ address: "t1", foreground: { pid: 72 } }], agents: [{ address: "t1", since: 1, status: "idle" }], reply: reply(), pulls: "[]",
    exec: async (command, args, options = {}) => {
      app.calls.push([command, args]);
      if (command.endsWith("workbench-search")) return { code: 0, stdout: JSON.stringify(app.reply), stderr: "" };
      if (command === "gh") return { code: 0, stdout: app.pulls, stderr: "" };
      try { return { code: 0, stdout: execFileSync(command, args, { cwd: options.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }), stderr: "" }; }
      catch (e) { return { code: e.status ?? 1, stdout: "", stderr: "" }; }
    }, ...more,
  });
  mkdirSync(app.home);
}
/** The panel on the Pictures tab, which it leaves for Map when there are none. */
async function open(more) {
  Object.assign(app, more);
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await pass(1);
  click(view, "visuals-tab-pictures");
  app.keyboard = null;
  return view;
}

const PANEL = {
  "C40: each kind of visual has the same frame": async () => {
    save(1);
    const view = await open(), parts = ["visuals-preview", "visuals-previous", "visuals-next", "visuals-position", "visuals-open", "visuals-caption", "visuals-about", "visuals-thumbs"];
    for (const [i, caption] of ["Caption 1", "Caption 2", "A flow"].entries()) {
      for (const id of parts) assert.ok(find(view, id), id);
      assert.deepEqual([says(view, "visuals-position"), says(view, "visuals-caption")], [`${i + 1} of 3`, caption]);
      assert.match(says(view, "visuals-pictures"), i < 2 ? /Files in this visual a\.js \+1 −0 Not in any visual c\.js \+1 −0$/ : /Files in this visual b\.js \+1 −0 Not in any visual c\.js/);
      assert.deepEqual(draw(view).filter((node) => String(node.$id).startsWith("visual-") && node.$selected).map((node) => node.$id), [`visual-${idOf(1)}/${i + 1}`]);
      click(view, "visuals-next");
    }
    assert.equal(says(view, "visuals-position"), "1 of 3", "after the last one comes the first");
    click(view, "visuals-previous");
    assert.equal(says(view, "visuals-position"), "3 of 3");
    click(view, `visual-${idOf(1)}/2`);
    assert.equal(says(view, "visuals-caption"), "Caption 2");
    press(view, "end");
    assert.equal(says(view, "visuals-position"), "3 of 3");
    press(view, "home");
    // The panel draws only thumbnails, and each button has a name.
    draw(view);
    assert.ok(app.images.length === 3 && app.images.every((path) => new RegExp(`^data/session-visuals/${idOf(1)}/\\d-thumb\\.png$`).test(path)), app.images.join());
    for (const node of draw(view).filter((node) => node.$on_click)) assert.ok(node.$accessibility_label, node.$id);
  },
  "the arrow keys go through the files, and Enter opens only the visual": async () => {
    save(1);
    const view = await open();
    app.send("focus");
    await settle();
    assert.equal(app.keyboard, view.handle);
    const chosen = () => draw(view).filter((node) => node.$bg === "selected" && /-file-/.test(node.$id)).map((node) => node.$id);
    assert.equal(find(view, "visuals-preview").$border_color, "accent");
    press(view, "down");
    assert.deepEqual([chosen(), app.scrolled], [["visual-file-a.js"], 2]);
    press(view, "enter", "down", "down");
    assert.deepEqual([chosen(), app.overlays], [["other-file-c.js"], []]);
    press(view, "up", "up", "enter");
    assert.equal(app.overlays.length, 1);
    app.keyboard = null; // a button in the panel has it, and presses itself
    press(view, "enter");
    assert.equal(app.overlays.length, 1);
    const { stopped } = app;
    press(view, "x");
    assert.equal(app.stopped, stopped, "other keys go on");
  },
  "C41: a click opens the large view, and after it the panel has the keyboard and the same visual": async () => {
    save(1);
    const view = await open();
    click(view, "visuals-preview");
    const [{ mod, kind, props, width, height }] = app.overlays;
    assert.deepEqual([mod, kind, props], ["workbench-visuals", "dialog", { tab: "pictures", scope: "session", at: `${idOf(1)}/1` }]);
    assert.ok(width >= 900 && width <= 1424 && height <= 884);
    const { send } = app;
    app.props = { ...props, overlay: "o1" };
    const large = new Panel();
    large.init({}, cx);
    assert.equal(app.keyboard, large.handle);
    for (const id of ["visuals-stage", "visuals-when", "visuals-previous", "visuals-next", "visuals-thumbs", "visuals-close"]) assert.ok(find(large, id), id);
    draw(large);
    assert.equal(app.images[0], `data/session-visuals/${idOf(1)}/1.png`, "the full picture");
    assert.match(says(large, "visuals-when"), /After Before/);
    click(large, "visuals-when-before");
    assert.deepEqual([says(large, "visuals-caption"), app.scrolled], ["Caption 2", 2]);
    press(large, "up");
    assert.equal(says(large, "visuals-caption"), "Caption 1");
    press(large, "right", "right");
    assert.deepEqual([says(large, "visuals-position"), says(large, "visuals-caption"), find(large, "visuals-when-before").$disabled], ["3 of 3", "A flow", true]);
    press(large, "down");
    assert.equal(says(large, "visuals-position"), "3 of 3", "it has no other side");
    press(large, "escape");
    assert.deepEqual(app.closed, ["o1"]);
    large.close();
    assert.deepEqual(app.commands, [["workbench-visuals.back"]]);
    app.props = null;
    send("back");
    await settle();
    assert.deepEqual([app.keyboard === view.handle, says(view, "visuals-position")], [true, "3 of 3"]);
  },
  "C42: the PR scope shows the sets of all sessions of the branch, and names the PR": async () => {
    save(1);
    save(2, here({ session: { tool: "codex", profile: "codex", id: "other" }, visuals: [picture(1, { caption: "Of the other one", files: [] })] }));
    save(3, here({ branch: "main" }));
    const view = await open();
    assert.equal(says(view, "visuals-position"), "1 of 3");
    click(view, "visuals-scope-pr");
    assert.deepEqual([says(view, "visuals-position"), says(view, "visuals-caption"), says(view, "visuals-about")], ["1 of 4", "Of the other one", "Screenshot at 10:20, from another session"]);
    assert.match(says(view), /Changed by this session, in no visual c\.js/);
    click(view, "visuals-preview");
    assert.equal(app.overlays[0].props.scope, "pr");
    store.pulls.set(JSON.stringify([null, root, "refs/heads/feat/x"]), { next: Infinity, pull: { state: "open", number: 142 } });
    store.version++;
    assert.match(says(view, "visuals-scope"), /Session PR #142/);
  },
  "C42: with no visuals, Make visuals sends one prompt that names demo": async () => {
    const view = await open();
    assert.match(says(view), /This session has no visuals yet\. Make visuals .* Not in any visual a\.js/);
    app.send("focus");
    await settle();
    press(view, "enter", "enter");
    await settle();
    assert.deepEqual(app.sent, [["send", "--if", "idle", "--", "t1", VISUALS_PROMPT]]);
    assert.match(VISUALS_PROMPT, /demo skill/);
    assert.ok(existsSync(new URL("skills/my-skills/demo/SKILL.md", repo)));
    assert.match(says(view), /Sent to the session/);
    app.now += 5000;
    app.agents[0].status = "working";
    assert.ok(find(view, "visuals-make").$disabled);
    assert.match(says(view), /The session is at work/);
    click(view, "visuals-scope-pr");
    assert.match(says(view), /No session has saved visuals of this branch/);
  },
  "C42: Make visuals refuses a resumed session at the same terminal": async () => {
    const view = await open(), button = find(view, "visuals-make");
    app.reply = { ...app.reply, session: { ...app.reply.session, id: "resumed" } };
    button.$on_click({}, cx);
    await settle();
    assert.deepEqual(app.sent, []);
    assert.match(says(view), /Not sent/);
    await pass(15); // Let the refusal expire before checking for leftover tasks.
    assert.deepEqual(app.sent, []);
  },
  "C43: a damaged list, another format and a missing file each say so beside the rest": async () => {
    save(1, here(), NAMES.filter((name) => !name.startsWith("1")));
    save(2, here({ schema: 9 }));
    save(3, "{");
    mkdirSync(join(folder(), "not-a-set"));
    const view = await open();
    assert.match(says(view, "visuals-preview"), /file of this picture is missing/);
    assert.match(says(view), /1 saved set of this work has a format .* 1 saved set of an unknown session cannot be read/);
    assert.equal(says(view, "visuals-position"), "1 of 3");
    press(view, "right");
    draw(view);
    assert.ok(app.images.includes(`data/session-visuals/${idOf(1)}/2-thumb.png`));
  },
  "C43: no session and a remote space": async () => {
    save(1);
    const view = await open();
    app.panes[0].terminal = app.terminals[0].address = app.agents[0].address = "box/t1";
    assert.match(says(view), /runs on box/);
    assert.equal(find(view, "visuals-make"), undefined);
    app.panes = [];
    assert.match(says(view), /no agent/);
  },
  "a new save shows, and each set is read once": async () => {
    const view = await open();
    assert.equal(app.watching, 0, "there is no folder yet");
    save(1);
    await pass(3);
    assert.equal(says(view, "visuals-caption"), "Caption 1");
    assert.equal(app.watching, 1);
    press(view, "right");
    await pass(10);
    assert.deepEqual(app.files.filter((path) => path.includes(idOf(1))).length, 1);
    rmSync(join(folder(), idOf(1)), { recursive: true });
    save(2, here({ visuals: [picture(1, { caption: "New" })] }));
    app.changed();
    await pass(3);
    assert.deepEqual([says(view, "visuals-caption"), says(view, "visuals-position")], ["New", "1 of 1"]);
    assert.equal(app.files.length, 2);
    app.redraws = 0;
    app.changed();
    await pass(5);
    assert.equal(app.redraws, 0, "no news, no drawing");
  },
  "a set whose read failed is read again, later and later, and then once": async () => {
    save(31, here({ visuals: [picture(1, { caption: "Back again" })] }));
    app.unreadable = true;
    const view = await open(), tries = () => app.files.filter((path) => path.includes(idOf(31))).length;
    assert.match(says(view), /1 saved set of an unknown session cannot be read/);
    assert.equal(tries(), 1);
    app.redraws = 0;
    await pass(120);
    assert.ok(tries() >= 4 && tries() <= 6, `${tries()} reads in 2 minutes`);
    assert.equal(app.redraws, 0, "the same failure is no news");
    app.unreadable = false;
    await pass(120);
    assert.deepEqual([says(view, "visuals-caption"), app.redraws > 0], ["Back again", true]);
    assert.doesNotMatch(says(view), /cannot be read/);
    const { length } = app.files;
    await pass(400);
    assert.equal(app.files.length, length);
  },
  "opening the panel gives it the keyboard, after the frame": async () => {
    save(1);
    app.shared["workbench-visuals.opened"] = app.now;
    const view = new Panel();
    view.init({}, cx);
    view.render(cx);
    assert.equal(app.keyboard, null);
    await settle();
    assert.equal(app.keyboard, view.handle);
    app.keyboard = null;
    view.render(cx);
    await settle();
    assert.equal(app.keyboard, null, "once for each opening");
  },
  "nothing runs while the panel or the window is hidden": async () => {
    save(1);
    const view = await open();
    for (const [i, [hide, show]] of [
      [() => { app.window = { visible: false }; }, () => { app.window = { visible: true }; }],
      [() => { app.layout.children[0].hidden = true; }, () => { app.layout.children[0].hidden = false; }],
      [() => { app.layout.children[0].children[1].active = "files"; }, () => { app.layout.children[0].children[1].active = "visuals"; }],
    ].entries()) {
      hide();
      await pass(4);
      app.calls = [];
      app.files = [];
      save(i + 10);
      app.panes[0].status = "working";
      await pass(20);
      assert.deepEqual([app.watching, app.sleeps, app.calls, app.files], [0, [], [], []]);
      app.panes[0].status = "idle";
      show();
      view.render(cx);
      await pass(3);
      assert.deepEqual([app.watching, app.files.length], [1, 1]);
    }
  },
  "many visuals of a branch draw in parts": async () => {
    const six = (n) => here({ session: { tool: "claude", profile: "claude", id: `${n}` }, visuals: [1, 2, 3, 4, 5, 6].map((i) => picture(i)) });
    for (let n = 1; n <= 10; n++) save(n + 20, six(n)); // other IDs than before, because the panel keeps what it read
    const view = await open(), thumbs = () => { draw(view); return app.images.length - 1; };
    click(view, "visuals-scope-pr");
    assert.deepEqual([says(view, "visuals-position"), thumbs()], ["1 of 60", 24]);
    click(view, "visuals-more");
    assert.equal(thumbs(), 48);
    press(view, "left");
    assert.deepEqual([says(view, "visuals-position"), thumbs(), find(view, "visuals-more")], ["60 of 60", 60, undefined]);
  },
  "a check of the mod starts nothing": async () => {
    app.checking = true;
    const view = new Panel();
    view.init({}, cx);
    view.render(cx);
    await settle();
    assert.deepEqual([app.calls, app.files, app.timers, app.watching], [[], [], [], 0]);
  },
};
for (const [name, fn] of Object.entries(PANEL)) {
  setup();
  try {
    await fn();
    // Its loops end when nothing shows.
    app.window = { visible: false };
    await pass(3);
    assert.deepEqual([app.watching, app.sleeps], [0, []]);
  } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  cases++;
  if (process.env.VERBOSE) console.log(`ok ${name}`);
}
console.log(`herdr-app Visuals: ${cases} cases passed`);
process.exit(0);
