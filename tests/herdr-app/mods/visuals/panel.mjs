#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { aboutOf, filesOf, look, otherOf, readSet } from "../../../../herdr-app/mods/visuals/sets.js";
import { all, drawsAsHerdr, element, fakeHerdr, fakeStorage, focusHandle, text } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";

const repo = new URL("../../../../", import.meta.url), mods = new URL("herdr-app/mods/", repo);
const T = new Date(2026, 0, 2, 10, 0).getTime();
/** The time `n` minutes after 10:00. */
const at = (n) => T + n * 60_000;

/** A set as visuals.py saves it. A higher `n` is newer. */
const idOf = (n) => `${1700000000000 + n}-${"ab".repeat(8)}`;
const NAMES = ["set.json", ...[1, 2, 3, 4, 5, 6].flatMap((n) => [`${n}.png`, `${n}-thumb.png`])];
const picture = (n, more = {}) => ({ kind: "picture", when: "after", label: `${n}`, caption: `Caption ${n}`, at: at(20), files: ["/repo/a.js"], source: "/tmp/x.png", image: `${n}.png`, thumb: `${n}-thumb.png`, width: 1024, height: 640, ...more });
const box = (name, column, more = {}) => ({ name, state: "new", column, row: 1, file: null, ...more });
const flow = (more = {}) => ({ kind: "flow", when: "after", label: "flow", caption: "A flow", at: at(20), files: ["/repo/b.js"], boxes: [box("A", 1, { file: "/repo/b.js" }), box("B", 2)], arrows: [{ from: "A", to: "B", label: null }], ...more });
const VIEWS = ["light", "dark"].flatMap((look) => [500, 680, 900, 1760].map((width) => [width, look]));
const page = (more = {}) => ({ kind: "page", when: "after", label: "summary", caption: "A page", at: at(20), files: ["/repo/a.js"], page: "1.html", text: "Shop: Sends it\nIf it fails: Waits", lead: null, language: "en", blocks: [], views: VIEWS.map(([width, look]) => ({ image: `1-${width / 2}-${look}.png`, width, height: 2 * width, look })), ...more });
const PAGE_NAMES = ["set.json", "1.html", ...page().views.map(({ image }) => image)];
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

test("a set of the helper is taken as it is", () => {
  const run = { step: "x", agent: "", folder: "/repo", here: true, at: at(1), end: at(2), exit: 0, masked: false };
  const saved = read(1, { visuals: [picture(1), flow(), flow({ kind: "table", label: "t", boxes: [box("T", 3, { row: 4, fields: [{ name: "id", state: "changed" }] })], arrows: [] })], claims: [claim({ visual: 1 }), claim({ command: "npm test\n\tx", run })] });
  assert.deepEqual([saved.problem, saved.lost, saved.owner.branch], ["", { visuals: 0, claims: 0 }, "feat/x"]);
  assert.deepEqual(saved.visuals.map(({ key, place, kind }) => [key, place, kind]), [[`${idOf(1)}/1`, 1, "picture"], [`${idOf(1)}/2`, 2, "flow"], [`${idOf(1)}/3`, 3, "table"]]);
  assert.deepEqual(saved.visuals[1].boxes[0], { name: "A", state: "new", column: 1, row: 1, file: "/repo/b.js", fields: [] });
  assert.deepEqual([saved.visuals[2].boxes[0].fields, saved.claims[1].run, saved.claims[0].visual], [[{ name: "id", state: "changed" }], run, 1]);
  assert.equal(read(1, { repo: null, checkout: null, branch: null, commit: null }).problem, "");
});

test("each damaged visual is left out, and the others stay with their places", () => {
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
});

test("the limits are those of visuals.py", () => {
  const source = readFileSync(new URL("skills/demo/scripts/visuals.py", repo), "utf8"), limits = {};
  for (const [, names, values] of source.matchAll(/^([A-Z][A-Z, _]+) = ([\d, _]+?)(?: *#.*)?$/gm)) names.split(", ").forEach((name, i) => { limits[name] = Number(values.split(", ")[i].replaceAll("_", "")); });
  const { VISUALS, FILES, BOXES, FIELDS, ARROWS, CLAIMS, COLUMNS, ROWS, LABEL, NAME, ARROW_LABEL, CAPTION, CLAIM, COMMAND, SCHEMA, PAGE_PIXELS } = limits;
  const grid = (count) => Array.from({ length: count }, (_, i) => box(`${i}`, i % COLUMNS + 1, { row: Math.floor(i / COLUMNS) + 1 }));
  const arrows = (count) => Array.from({ length: count }, (_, i) => ({ from: `${i % 11}`, to: "11", label: null }));
  const fields = (count) => Array(count).fill({ name: "x", state: "new" }), emoji = (count) => "\u{1F600}".repeat(count);
  for (const [name, limit, build] of [
    ["files", FILES, (n) => ({ visuals: [picture(1, { files: Array(n).fill("/a") })] })], ["boxes", BOXES, (n) => ({ visuals: [flow({ boxes: grid(n), arrows: [] })] })],
    ["arrows", ARROWS, (n) => ({ visuals: [flow({ boxes: grid(BOXES), arrows: arrows(n) })] })], ["fields", FIELDS, (n) => ({ visuals: [flow({ boxes: [box("A", 1, { fields: fields(n) })], arrows: [] })] })],
    ["columns", COLUMNS, (n) => ({ visuals: [flow({ boxes: [box("A", n)], arrows: [] })] })], ["rows", ROWS, (n) => ({ visuals: [flow({ boxes: [box("A", 1, { row: n })], arrows: [] })] })],
    ["label", LABEL, (n) => ({ visuals: [picture(1, { label: emoji(n) })] })], ["caption", CAPTION, (n) => ({ visuals: [picture(1, { caption: emoji(n) })] })],
    ["name", NAME, (n) => ({ visuals: [flow({ boxes: [box("x".repeat(n), 1)], arrows: [] })] })], ["arrow label", ARROW_LABEL, (n) => ({ visuals: [flow({ arrows: [{ from: "A", to: "B", label: "x".repeat(n) }] })] })],
    ["height of a page", PAGE_PIXELS, (n) => ({ visuals: [page({ views: [{ ...page().views[0], height: n }] })] })],
    ["claim", CLAIM, (n) => ({ claims: [claim({ text: emoji(n) })] })], ["command", COMMAND, (n) => ({ claims: [claim({ command: "x".repeat(n) })] })],
  ]) {
    const lost = (n) => { const saved = read(1, build(n)); return saved.lost.visuals + saved.lost.claims; };
    assert.deepEqual([lost(limit), lost(limit + 1)], [0, 1], name);
  }
  assert.deepEqual([VISUALS, VISUALS + 1].map((n) => read(1, { visuals: Array.from({ length: n }, (_, i) => picture(i + 1)) }).problem), ["", "damaged"]);
  assert.deepEqual([CLAIMS, CLAIMS + 1].map((n) => read(1, { claims: Array(n).fill(claim()) }).problem), ["", "damaged"]);
  assert.deepEqual([SCHEMA, SCHEMA + 1].map((schema) => read(1, { schema }).problem), ["", "format"]);
});

test("a page needs its text and its views, and a set of the panel stays beside that of the agent", () => {
  const [good] = read(1, { visuals: [page()] }, PAGE_NAMES).visuals;
  assert.deepEqual([good.kind, good.page, good.text, good.views.length, good.blocks], ["page", "1.html", page().text, 8, undefined]);
  const [gone] = read(1, { visuals: [page()] }, ["set.json", "1-340-dark.png"]).visuals;
  assert.deepEqual([gone.page, gone.views.map(({ image }) => image)], [null, [...Array(5).fill(null), "1-340-dark.png", null, null]]);
  const view = page().views[0], names = [...PAGE_NAMES, "run.command", "7.html"];
  for (const bad of [{ text: "" }, { text: "a\0" }, { text: null }, { page: "../1.html" }, { page: "run.command" }, { page: "7.html" }, { page: null }, { views: [] }, { views: null }, { views: Array(41).fill(view) }, { views: [{ ...view, look: "blue" }] }, { views: [{ ...view, image: "/etc/x.png" }] }, { views: [{ ...view, height: 6_001 }] }]) {
    assert.deepEqual(read(1, { visuals: [page(bad)] }, names).lost.visuals, 1, JSON.stringify(bad));
  }
  const made = (n) => read(n, { by: "panel", visuals: [page()] }, PAGE_NAMES);
  assert.deepEqual(keys(looked([made(4), read(3), made(2), read(1)])), [4, 3].map((n) => `${idOf(n)}/1`), "the last one of each");
  assert.deepEqual(keys(looked([read(3), made(2)])), [3, 2].map((n) => `${idOf(n)}/1`));
  assert.match(aboutOf(looked([made(1)]).visuals[0], work(), at(59)), /^Page, after the last edit$/);
});

test("a damaged set and one of another format give a note, and hide no other set", () => {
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
});

test("Session shows the newest set of the session, and PR the sets of all sessions of the branch", () => {
  const by = (id, tool = "claude") => ({ session: { tool, profile: tool, id } });
  const sets = [read(6, { ...by("s"), repo: "/other/.git" }), read(5, by("two")), read(4, by("s")), read(3, { ...by("s"), branch: "main" }), read(2, { ...by("two"), branch: null }), read(1, by("s", "codex"))];
  assert.deepEqual(keys(looked(sets)), [`${idOf(6)}/1`]);
  assert.deepEqual(keys(looked(sets, {}, "pr")), [5, 4, 1].map((n) => `${idOf(n)}/1`));
  assert.deepEqual(keys(looked(sets, { work: work(by("s", "codex")) })), [`${idOf(1)}/1`]);
  assert.deepEqual(keys(looked(sets, { work: work({ session: { id: "s", tool: "claude", profile: "claude-work" } }) })), []);
  const none = looked(sets, { tree: tree({ ref: "refs/heads/empty" }) }, "pr");
  assert.deepEqual([none.visuals, none.why, none.make], [[], "No session has saved visuals of this branch.", true]);
  assert.equal(looked([]).why, "This session has no visuals yet.");
});

test("what the panel cannot show has a reason, and no button", () => {
  const why = (more, scope) => { const { why, make, visuals } = looked([read(1)], more, scope); assert.deepEqual([make, visuals], [false, []]); return why; };
  assert.match(why({ target: null, work: null, tree: null }), /no agent/);
  assert.match(why({ target: { ...TARGET, machine: "box" } }), /runs on box.*this computer/);
  assert.match(why({ work: null, tree: null }), /Reading the session/);
  assert.match(why({ work: { status: "unknown", reason: "tool" }, tree: null }), /only Claude Code and Codex/);
  assert.match(why({ tree: null }, "pr"), /Git checkout/);
  assert.match(why({ tree: tree({ ref: null }) }, "pr"), /no branch/);
  assert.match(look({ sets: null, failed: false }, shown(), "session").why, /Reading the visuals/);
  assert.equal(looked([read(1)], { tree: null }).visuals.length, 1, "a session needs no checkout");
});

test("the files of a visual with their lines, and the changed files in no visual", () => {
  const sets = [read(1, { visuals: [picture(1, { files: ["/repo/a.js", "/repo/same.js", "/elsewhere/x.js"] }), flow()] })], both = looked(sets);
  assert.deepEqual(filesOf(both.visuals[0], tree()), [{ path: "a.js", added: 3, removed: 1 }, { path: "same.js", added: null, removed: null }, { path: "/elsewhere/x.js", added: null, removed: null }]);
  assert.deepEqual(both.rest.map(({ path }) => path), ["c.js"], "not those of a diagram, nor those that others changed");
  assert.deepEqual(looked([]).rest.map(({ path }) => path), ["a.js", "b.js", "c.js"]);
});

test("what a visual is and how old, and its other side", () => {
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
});

// ---- The panel, with real files and Git, and a fake reader -----------------

const app = {}, storage = fakeStorage(), terminals = globalThis[Symbol.for("workbench-files.terminals")] ??= new Map();
fakeHerdr(app, {
  props: () => app.props, // null in the panel
  panes: () => app.panes.map((pane) => ({ ...pane })), // as in Herdr, new objects each time
  theme: () => ({ foreground: "ink", muted: "muted", selected: "selected", accent: "accent", border: "border" }), appHome: () => app.home, home: () => "/home/me",
  // Diagrams have their own test.
  PathBuilder: { stroke: () => element() },
  openOverlay: (spec) => { app.overlays.push(spec); return "o1"; },
  writeTextFile: async (path, content, expected) => { assert.equal(expected, null); app.requests.push([path, JSON.parse(content)]); },
  readTextFile: async (path) => { app.files.push(path); if (app.unreadable) throw Error("private"); return existsSync(path) ? readFileSync(path, "utf8") : null; },
  watchFolder: (path) => {
    if (!existsSync(path)) return Object.assign(Promise.reject(Error("no folder")), { cancel() {} });
    app.watching++;
    let settle;
    const watch = new Promise((resolve) => { settle = (value) => { app.watching--; settle = () => {}; resolve(value); }; });
    app.changed = () => settle([path]);
    return Object.assign(watch, { cancel: () => settle([]) });
  },
});
window.paint_path = () => element();
const { default: Panel } = await import(new URL("visuals/main.js", mods));
drawsAsHerdr(Panel);
// As in Herdr, which then keeps the old drawing.
const { new: newScroll } = globalThis.fakeHerdr.ScrollHandle;
globalThis.fakeHerdr.ScrollHandle.new = () => {
  const scroll = newScroll(), { scroll_to_item: go } = scroll;
  return Object.assign(scroll, { scroll_to_item(at) { assert.ok(Number.isInteger(at) && at >= 0, "a whole, non-negative index"); go.call(scroll, at); } });
};
const { shownTerminal } = await import(new URL("../shared/last-terminal.js", mods));
const { shareJobs } = await import(new URL("visuals/jobs.js", mods));
const { VISUALS_PROMPT } = await import(new URL("../shared/prompts.js", mods));
const store = globalThis[Symbol.for("workbench-checks.session.v1")];

Date.now = () => app.now;
const draw = (view) => { const nodes = all(view.render(cx)); app.images = nodes.flatMap(({ $image }) => $image ?? []); return nodes; };
const find = (view, id) => draw(view).find((node) => node.$id === id);
const says = (view, id = "visuals") => text(find(view, id));
const click = (view, id) => { const node = find(view, id); assert.ok(node, id); if (!node.$disabled) node.$on_click({}, cx); };
const press = (view, ...keys) => { for (const key of keys) view.render(cx).$on_key_down({ key }, cx); };

const cx = {
  notify() { app.redraws++; }, stop_propagation() { app.stopped++; },
  // The short ones are for a Git scan. The others end in `pass`.
  sleep: (ms) => new Promise((resolve) => ms < 100 ? setImmediate(resolve) : app.sleeps.push({ until: app.now + ms, resolve })),
  focus_handle: () => focusHandle(app),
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
    await new Promise(setImmediate);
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
/** What a command says. The repository never changes, so each one runs once. */
const answers = new Map();
function said(command, args, cwd) {
  const key = JSON.stringify([command, args, cwd]);
  if (!answers.has(key)) {
    const { status, stdout } = spawnSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    answers.set(key, { code: status ?? 1, stdout: status ? "" : stdout, stderr: "" });
  }
  return answers.get(key);
}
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
  storage.clear();
  terminals.clear();
  Object.assign(store, { key: "", work: null, tree: null, task: null, activity: "", changedAt: 0, readAt: 0, nextAt: 0, pollAt: 0 });
  store.pulls.clear();
  globalThis[Symbol.for("workbench-checks.sends.v1")].clear();
  Object.assign(app, {
    home: join(temp, `home ${++homes}`), now: at(59) + homes * 1000, checking: false, props: null, shared: {}, redraws: 0, stopped: 0, unreadable: false, timers: [], sleeps: [], calls: [], files: [], images: [], overlays: [], closed: [], runs: [], sent: [], requests: [], jobs: [], helper: ([, script, action, id]) => {
      assert.equal(script, `${temp}/bin/workbench-visuals.py`);
      if (action === "run") app.jobs.push({ ...app.requests.at(-1)[1], id, at: app.now, state: "running" });
      if (action === "stop") Object.assign(app.jobs.find((job) => job.id === id), { state: "failed", error: "You stopped this run." });
      return { stdout: action === "list" ? JSON.stringify({ folder: `${temp}/state/workbench/visuals`, entries: app.jobs }) : "" };
    }, hc: async (args) => { app.sent.push(args); return { code: 0 }; }, watching: 0, keyboard: null, revealed: null, visible: true,
    layout: { id: "root", children: [{ id: "panel", children: [{ id: "checks" }, { id: "panel-body", active: "visuals", children: [{ id: "files" }, { id: "visuals" }] }] }] },
    spaces: [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }],
    panes: [{ pane: "p", terminal: "t1", tab: "t", focused: true, cwd: root, title: "Invoices", name: null, status: "idle", program: { key: "claude", name: "Claude Code", shell: false } }],
    terminals: [{ address: "t1", foreground: { pid: 72 } }], agents: [{ address: "t1", since: 1, status: "idle" }], reply: reply(), pulls: "[]",
    exec: async (command, args, options = {}) => {
      app.calls.push([command, args]);
      if (command.endsWith("workbench-search")) return { code: 0, stdout: JSON.stringify(app.reply), stderr: "" };
      if (command === "python3") return { stderr: "", code: 0, ...app.helper(args) };
      if (command === "gh") return { code: 0, stdout: app.pulls, stderr: "" };
      if (command === "/usr/bin/osascript") return { code: 0, stdout: "/Applications/Fox.app\n", stderr: "" };
      if (command === "open") return { code: 0, stdout: "", stderr: "" }; // else each run opens a tab in the browser
      return said(command, args, options.cwd);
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

describe("the panel", () => {
  beforeEach(() => setup());
  afterEach(async () => {
    // The loops of the panel end when nothing shows.
    app.visible = false;
    await pass(3);
    assert.deepEqual([app.watching, app.sleeps], [0, []]);
  });

  test("each kind of visual has the same frame", async () => {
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
  });

  test("the arrow keys go through the files, and Enter opens only the visual", async () => {
    save(1);
    const view = await open();
    app.send("focus");
    await settle();
    assert.equal(app.keyboard, view.handle);
    const chosen = () => draw(view).filter((node) => node.$bg === "selected" && /-file-/.test(node.$id)).map((node) => node.$id);
    assert.equal(find(view, "visuals-preview").$border_color, "accent");
    press(view, "down");
    assert.deepEqual([chosen(), app.revealed], [["visual-file-a.js"], 2]);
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
  });

  test("a click opens the large view, and after it the panel has the keyboard and the same visual", async () => {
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
    assert.deepEqual([says(large, "visuals-caption"), app.revealed], ["Caption 2", 2]);
    press(large, "up");
    assert.equal(says(large, "visuals-caption"), "Caption 1");
    press(large, "right", "right");
    assert.deepEqual([says(large, "visuals-position"), says(large, "visuals-caption"), find(large, "visuals-when-before").$disabled], ["3 of 3", "A flow", true]);
    press(large, "down");
    assert.equal(says(large, "visuals-position"), "3 of 3", "it has no other side");
    press(large, "escape");
    assert.deepEqual(app.closed, ["o1"]);
    large.close();
    assert.deepEqual(app.runs, [["workbench-visuals.back"]]);
    app.props = null;
    send("back");
    await settle();
    assert.deepEqual([app.keyboard === view.handle, says(view, "visuals-position")], [true, "3 of 3"]);
  });

  test("the PR scope shows the sets of all sessions of the branch, and names the PR", async () => {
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
  });

  test("with no visuals, Make visuals sends one prompt that names demo", async () => {
    const view = await open();
    assert.match(says(view), /This session has no visuals yet\. Make visuals .* Not in any visual a\.js/);
    app.send("focus");
    await settle();
    press(view, "enter", "enter");
    await settle();
    assert.deepEqual(app.sent, [["send", "--if", "idle", "--", "t1", VISUALS_PROMPT]]);
    assert.match(VISUALS_PROMPT, /demo skill/);
    assert.ok(existsSync(new URL("skills/demo/SKILL.md", repo)));
    assert.match(says(view), /Sent to the session/);
    app.now += 5000;
    app.agents[0].status = "working";
    assert.ok(find(view, "visuals-make").$disabled);
    assert.match(says(view), /The session is at work/);
    click(view, "visuals-scope-pr");
    assert.match(says(view), /No session has saved visuals of this branch/);
  });

  test("Make visuals refuses a resumed session at the same terminal", async () => {
    const view = await open(), button = find(view, "visuals-make");
    app.reply = { ...app.reply, session: { ...app.reply.session, id: "resumed" } };
    button.$on_click({}, cx);
    await settle();
    assert.deepEqual(app.sent, []);
    assert.match(says(view), /Not sent/);
    await pass(15); // Let the refusal expire before checking for leftover tasks.
    assert.deepEqual(app.sent, []);
  });

  test("a damaged list, another format and a missing file each say so beside the rest", async () => {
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
  });

  test("no session and a remote space", async () => {
    save(1);
    const view = await open();
    app.panes[0].terminal = app.terminals[0].address = app.agents[0].address = "box/t1";
    assert.match(says(view), /runs on box/);
    assert.equal(find(view, "visuals-make"), undefined);
    app.panes = [];
    assert.match(says(view), /no agent/);
  });

  test("a new save shows, and each set is read once", async () => {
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
  });

  test("a set whose read failed is read again, later and later, and then once", async () => {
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
  });

  test("opening the panel gives it the keyboard, after the frame", async () => {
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
  });

  test("nothing runs while the panel or the window is hidden", async () => {
    save(1);
    const view = await open();
    for (const [i, [hide, show]] of [
      [() => { app.visible = false; }, () => { app.visible = true; }],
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
  });

  test("many visuals of a branch draw in parts", async () => {
    const six = (n) => here({ session: { tool: "claude", profile: "claude", id: `${n}` }, visuals: [1, 2, 3, 4, 5, 6].map((i) => picture(i)) });
    for (let n = 1; n <= 10; n++) save(n + 20, six(n)); // other IDs than before, because the panel keeps what it read
    const view = await open(), thumbs = () => { draw(view); return app.images.length - 1; };
    click(view, "visuals-scope-pr");
    assert.deepEqual([says(view, "visuals-position"), thumbs()], ["1 of 60", 24]);
    click(view, "visuals-more");
    assert.equal(thumbs(), 48);
    press(view, "left");
    assert.deepEqual([says(view, "visuals-position"), thumbs(), find(view, "visuals-more")], ["60 of 60", 60, undefined]);
  });

  /** What the user types in the field below the visual, with Enter. */
  const ask = async (view, question) => {
    draw(view);
    view.pictures.ask.input.focus();
    view.pictures.ask.input.type(question, cx);
    view.pictures.ask.input.emit("submit", cx);
    await settle();
  };

  test("a page shows in the view of the panel and in the wide one, in the theme of the window", async () => {
    save(41, here({ visuals: [page(), picture(2)] }), [...PAGE_NAMES, "2.png", "2-thumb.png"]);
    const view = await open();
    const shown = (view) => draw(view).filter(({ $image }) => /\/1-\d/.test($image)).map(({ $image, $w, $h }) => [$image.split("/").at(-1), $w, $h]);
    // It fills each width with the next larger view, and is never enlarged.
    for (const [width, ...fit] of [[200, "1-250-dark.png", 200, 400], [250, "1-250-dark.png", 250, 500], [251, "1-340-dark.png", 251, 502], [340, "1-340-dark.png", 340, 680], [450, "1-450-dark.png", 450, 900], [700, "1-880-dark.png", 700, 1400], [1200, "1-880-dark.png", 880, 1760]]) {
      find(view, "visuals-view").$on_size_change({ width, height: 300 }, cx);
      assert.deepEqual(shown(view), [["1-250-dark.png", 102, 204], fit]);
      assert.equal(find(view, "visuals-preview").$h, fit[2] + 4);
    }
    app.dark = false;
    assert.equal(shown(view)[1][0], "1-880-light.png");
    app.dark = true;
    assert.match(find(view, "visuals-preview").$accessibility_label, /A page\. After, summary\. Shop: Sends it\nIf it fails: Waits/);
    click(view, "visuals-browser");
    await settle();
    assert.deepEqual(app.calls.at(-1), ["open", ["-a", "/Applications/Fox.app", join(folder(), idOf(41), "1.html")]], "the browser, also if macOS would start the file");
    const { exec } = app;
    app.exec = async (command, ...rest) => command === "open" ? { code: 1, stdout: "", stderr: "The file does not exist.\n" } : exec(command, ...rest);
    click(view, "visuals-browser");
    await settle();
    assert.equal(app.notices?.at(-1)?.body, "The file does not exist.");
    app.exec = exec;
    app.props = { tab: "pictures", scope: "session", at: `${idOf(41)}/1`, overlay: "o1" };
    const large = new Panel();
    large.init({}, cx);
    find(large, "visuals-stage").$on_size_change({ width: 1000, height: 700 }, cx);
    assert.deepEqual(shown(large).find(([, width]) => width > 200), ["1-880-dark.png", 880, 1760]);
    press(large, "pagedown", "pagedown", "pagedown", "pagedown");
    assert.deepEqual([large.pictures.screen, large.pictures.screens()], [2, [0, 700, 1060]]);
    app.props = null;
  });

  test("the panel makes a page of the session with no prompt to it, and shows the page when it is done", async () => {
    save(1);
    const view = await open();
    app.platform = "linux";
    assert.deepEqual([find(view, "visuals-page-flow").$disabled, find(view, "visuals-page-flow").$tooltip], [true, "Pages need macOS."], "before it uses quota");
    delete app.platform;
    click(view, "visuals-page-flow");
    await settle();
    assert.deepEqual(app.requests.map(([path, request]) => [path.replace(/\d+-[0-9a-f]{8}/, "ID"), request]),
      [[`${temp}/state/workbench/visuals/ID.json`, { kind: "page", page: "flow", prompt: "User flow", session: { profile: "claude", id: "s" }, cwd: root, state: "queued" }]]);
    assert.match(says(view, "visuals-maker"), /Claude is making “User flow”.*Stop/);
    assert.ok(find(view, "visuals-page-summary").$disabled, "one at a time");
    press(view, "right");
    save(2, here({ by: "panel", visuals: [page({ label: "user flow", caption: "The flow" })] }), PAGE_NAMES);
    app.changed();
    Object.assign(app.jobs[0], { state: "done", set: idOf(2) });
    await pass(4);
    draw(view); // it asks for the new set
    await pass(2);
    assert.deepEqual([says(view, "visuals-position"), find(view, "visuals-caption"), app.sent], ["1 of 4", undefined, []]);
    assert.match(find(view, "visuals-preview").$accessibility_label, /^The flow\. /, "the page itself has its caption");
    assert.doesNotMatch(says(view, "visuals-maker"), /making/);
    // A failure stays on screen, and Stop asks the helper.
    click(view, "visuals-page-summary");
    await settle();
    click(view, `visuals-stop-${app.jobs[1].id}`);
    await pass(2);
    assert.match(says(view, "visuals-page-error"), /“Summary” was not made\. You stopped this run\./);
  });

  test("pages with no picture beside them have small names, and the age of a page is never cut", async () => {
    save(42, here({ visuals: [page(), page({ label: "user flow", caption: "The flow" })] }), [...PAGE_NAMES]);
    const view = await open(), parts = () => draw(view).map(({ $id }) => $id).filter((id) => ["visuals-position", "visuals-about", "visuals-thumbs", "visuals-preview"].includes(id));
    assert.equal(says(view, "visuals-thumbs"), "summary user flow");
    assert.deepEqual(parts(), ["visuals-position", "visuals-thumbs", "visuals-about", "visuals-preview"]);
    assert.equal(find(view, "visuals-about").$truncate, undefined);
    find(view, "visuals-view").$on_size_change({ width: 500, height: 300 }, cx);
    assert.deepEqual(parts(), ["visuals-position", "visuals-about", "visuals-thumbs", "visuals-preview"]);
    click(view, `visual-${idOf(42)}/2`);
    assert.match(find(view, "visuals-preview").$accessibility_label, /^The flow\. /);
  });

  test("no page of another session that took the terminal", async () => {
    const view = await open();
    app.reply = { ...app.reply, session: { ...app.reply.session, id: "resumed" } };
    click(view, "visuals-page-summary");
    await settle();
    assert.deepEqual(app.requests, []);
    assert.match(says(view, "visuals-maker"), /another session now, so nothing was made/);
  });

  test("a question goes to the helper and never to the session, and its answer stays with the visual", async () => {
    save(1);
    const view = await open();
    assert.match(says(view, "visuals-ask-note"), /Not sent to the session\. Claude knows only the caption of this picture/);
    assert.ok(find(view, "visuals-ask-send").$disabled);
    await ask(view, "  Why a queue?  ");
    const about = { set: idOf(1), place: 1, when: "after", label: "1", at: at(20) };
    assert.deepEqual(app.requests[0][1], { kind: "question", prompt: "Why a queue?", session: { profile: "claude", id: "s" }, visual: about, state: "queued" });
    assert.ok(!app.calls.some(([, args]) => args.join().includes("Why a queue")), "no question in an argument");
    assert.match(says(view, "visuals-thread"), /Why a queue\? Claude is answering… Stop/);
    await ask(view, "Another one");
    assert.deepEqual([app.requests.length, view.pictures.ask.input.value()], [1, "Another one"], "it waits, and the text stays");
    Object.assign(app.jobs[0], { state: "done", result: "Because a send can fail." });
    await pass(2);
    assert.match(says(view, "visuals-thread"), /^Why a queue\? Because a send can fail\.$/);
    assert.deepEqual([app.sent, app.shared], [[], {}]);
    // The keys belong to the field until Escape gives the keyboard back to the panel.
    press(view, "right");
    assert.equal(says(view, "visuals-position"), "1 of 3");
    press(view, "escape", "right");
    assert.deepEqual([says(view, "visuals-position"), find(view, "visuals-thread")], ["2 of 3", undefined], "the other visual has no question");
    press(view, "left");
    click(view, "visuals-answers");
    assert.equal(find(view, "visuals-thread"), undefined, "folded");
  });

  test("a double click on a page starts one run", async () => {
    const view = await open(), { $on_click: first } = find(view, "visuals-page-summary");
    first({}, cx);
    assert.ok(find(view, "visuals-page-summary").$disabled, "also while it looks at the session");
    first({}, cx);
    await settle();
    assert.equal(app.requests.length, 1);
    app.jobs[0].state = "done";
    await pass(2);
  });

  test("a question goes on when the large view that asked it closes at once", async () => {
    save(1);
    const view = await open(), { send } = app;
    app.props = { tab: "pictures", scope: "session", at: `${idOf(1)}/1`, overlay: "o1" };
    const large = new Panel();
    large.init({}, cx);
    draw(large);
    // As in Herdr, nothing of an overlay goes on after it closes, also not a task with no owner. Here it closes before the first step.
    const closed = { ...cx, spawn: () => ({ is_done: () => true }) };
    large.pictures.ask.input.set_value("Why?");
    large.pictures.ask.submit(closed);
    large.close();
    app.props = null;
    assert.deepEqual(app.runs, [["workbench-visuals.work"], ["workbench-visuals.back"]]);
    send("work");
    await settle();
    app.send("back");
    await settle();
    draw(view);
    assert.equal(app.requests.length, 1);
    Object.assign(app.jobs[0], { state: "done", result: "So." });
    await pass(3);
    assert.equal(says(view, "visuals-thread"), "Why? So.");
  });

  test("a panel that was hidden when the large view asked starts the question when it shows", async () => {
    save(1);
    const view = await open();
    app.props = { tab: "pictures", scope: "session", at: `${idOf(1)}/1`, overlay: "o1" };
    const large = new Panel();
    large.init({}, cx);
    draw(large);
    large.pictures.ask.input.set_value("Why?");
    large.pictures.ask.submit(cx);
    draw(large);
    await settle();
    assert.equal(app.requests.length, 0);
    app.props = null;
    draw(view);
    draw(view);
    await settle();
    assert.equal(app.requests.length, 1);
    app.jobs[0].state = "done";
    await pass(2);
  });

  test("Stop waits until there is a run to stop", async () => {
    save(1);
    const { helper } = app, order = [];
    app.helper = (args) => { order.push(args[2]); return helper(args); };
    const view = await open();
    order.length = 0;
    view.pictures.ask.input.set_value("Why?");
    view.pictures.ask.submit(cx);
    const [job] = draw(view).filter(({ $id }) => String($id).startsWith("visuals-stop-"));
    job.$on_click({}, cx);
    await settle();
    assert.ok(order.indexOf("stop") > order.indexOf("run"), order.join());
    await pass(2);
    assert.match(says(view, "visuals-thread"), /You stopped this run/);
  });

  test("an answer scrolls into view when it comes", async () => {
    save(1);
    const view = await open();
    await ask(view, "Why?");
    draw(view);
    app.revealed = null;
    Object.assign(app.jobs[0], { state: "done", result: "So." });
    await pass(2);
    draw(view);
    assert.notEqual(app.revealed, null);
  });

  test("the large view also draws in a window that is too low for it", async () => {
    save(43, here({ visuals: [page(), flow()] }), PAGE_NAMES);
    app.props = { tab: "pictures", scope: "session", at: `${idOf(43)}/1`, overlay: "o1" };
    const large = new Panel();
    large.init({}, cx);
    draw(large);
    await pass(2);
    for (const height of [0, 0.4, 300]) {
      find(large, "visuals-stage").$on_size_change({ width: 800, height }, cx);
      draw(large);
      press(large, "right");
      draw(large);
      press(large, "pagedown", "left");
    }
    app.props = null;
  });

  test("a question that cannot start says why, and can go again", async () => {
    save(1);
    const { helper } = app, view = await open();
    app.helper = (args) => args[2] === "run" ? { code: 1, stderr: "There is no room." } : helper(args);
    await ask(view, "Why?");
    assert.match(says(view, "visuals-thread"), /Why\? There is no room\. Ask again/);
    app.helper = helper;
    const [again] = draw(view).filter(({ $id }) => String($id).startsWith("visuals-again-"));
    again.$on_click({}, cx);
    await settle();
    assert.equal(app.jobs.length, 1);
    app.jobs[0].state = "done";
    await pass(2);
  });

  test("a start or a stop that fails later shows by itself, and the reason stays", async () => {
    save(1);
    const view = await open(), { exec } = app;
    /** @type {() => void} */
    let fail;
    app.exec = (command, args, options) => args[2] === "run"
      ? new Promise((resolve) => { fail = () => resolve({ code: 1, stdout: "", stderr: "There is no room." }); }) : exec(command, args, options);
    await ask(view, "Why?");
    const [[path, request]] = app.requests;
    app.jobs.push({ ...request, id: path.match(/([^/]+)\.json$/)[1], at: app.now }); // the file is there, still queued
    await pass(2);
    draw(view);
    fail();
    await settle();
    app.redraws = 0;
    await pass(1);
    assert.ok(app.redraws > 0, "a failed start");
    await pass(3);
    assert.match(says(view, "visuals-thread"), /Why\? There is no room\. Ask again/);
    Object.assign(app, { exec, jobs: [] });
    await ask(view, "And now?");
    await pass(2);
    const { helper } = app;
    app.helper = (args) => args[2] === "stop" ? { code: 1, stderr: "no" } : helper(args);
    const [button] = draw(view).filter(({ $id }) => String($id).startsWith("visuals-stop-"));
    button.$on_click({}, cx);
    await settle();
    app.redraws = 0;
    await pass(1);
    assert.ok(app.redraws > 0, "a failed stop");
    app.jobs[0].state = "done";
    await pass(2);
  });

  /** What Herdr does with the pane that the panel asked for. */
  const openPane = async () => {
    const [, { mod, props }] = app.runs.findLast(([name]) => name === "pane.split");
    app.panes[0].focused = false;
    app.panes.push({ pane: "v", tab: "t", mod, focused: true, terminal: null, cwd: null, name: null });
    app.props = props;
    const view = new Panel();
    view.init({}, cx);
    app.props = null;
    draw(view);
    await pass(1);
    return view;
  };

  test("a page opens in one pane beside its terminal, and the next one comes in the same pane", async () => {
    save(51, here({ visuals: [page(), picture(2), page({ label: "user flow", caption: "The flow" })] }), [...PAGE_NAMES, "2.png", "2-thumb.png"]);
    const view = await open(), key = (n) => `${idOf(51)}/${n}`;
    app.runs = [];
    click(view, "visuals-open");
    click(view, "visuals-preview"); // a second click, before Herdr shows the pane
    assert.deepEqual([app.runs, app.overlays], [[["pane.split", { direction: "right", pane: "p", mod: "workbench-visuals", props: { part: "page" } }]], []]);
    const pane = await openPane(), { send } = app;
    assert.deepEqual([app.keyboard, app.runs.at(-1)], [pane.handle, ["pane.rename", { pane: "v", name: "Page" }]]);
    assert.match(find(pane, "visuals-stage").$accessibility_label, /^A page\./);
    // Only pages, with no part of the panel.
    assert.deepEqual([says(pane, "visuals-thumbs"), ...["visuals-tabs", "visuals-scope", "visuals-preview"].map((id) => find(pane, id))], ["summary user flow", undefined, undefined, undefined]);
    // The panel shows only the top of the page then, and one field takes the questions.
    find(view, "visuals-view").$on_size_change({ width: 340, height: 300 }, cx);
    assert.deepEqual([find(view, "visuals-preview").$h, find(view, "visuals-ask"), Boolean(find(pane, "visuals-ask"))], [232, undefined, true]);
    press(view, "right");
    assert.ok(find(view, "visuals-ask"), "a picture is not in the pane");
    press(view, "right");
    app.runs = [];
    click(view, "visuals-open");
    assert.deepEqual(app.runs, [["workbench-visuals.page"], ["pane.focus", { pane: "v" }]]);
    app.redraws = 0;
    send("page");
    await settle();
    assert.ok(app.redraws > 0);
    assert.match(find(pane, "visuals-stage").$accessibility_label, /^The flow\./);
    press(pane, "left");
    assert.match(find(pane, "visuals-stage").$accessibility_label, /^A page\./, "it stays with what the user chose there");
    // When the pane closes, the panel has all of the page again.
    app.panes.pop();
    app.panes[0].focused = true;
    assert.ok(find(view, "visuals-ask") && find(view, "visuals-preview").$h > 232);
  });

  test("a page opened from the tab of a file comes in the tab of its terminal", async () => {
    save(56, here({ visuals: [page()] }), PAGE_NAMES);
    const view = await open(), [tab] = app.spaces[0].tabs;
    tab.active = false;
    app.spaces[0].tabs.push({ id: "f", active: true, name: "2", named: false });
    app.panes[0].focused = false;
    app.panes.push({ pane: "e", tab: "f", mod: "workbench-editor", focused: true, terminal: null, cwd: null, name: null });
    app.runs = [];
    click(view, "visuals-open");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "p" }], ["pane.split", { direction: "right", pane: "p", mod: "workbench-visuals", props: { part: "page" } }]]);
  });

  test("a page opened from the tab of a file belongs to the terminal that the panel shows, not to the first one of its tab", async () => {
    save(57, here({ visuals: [page()] }), PAGE_NAMES);
    const [a] = app.panes, [tab] = app.spaces[0].tabs, file = { id: "f", active: true, name: "2", named: false };
    const b = { ...a, pane: "pb", terminal: "t2", focused: false }, editor = { pane: "e", tab: "f", mod: "workbench-editor", focused: true, terminal: null, cwd: null, name: join(root, "a.js") };
    Object.assign(a, { cwd: "/elsewhere", focused: false });
    tab.active = false;
    app.spaces[0].tabs.push(file);
    app.panes.push(b, editor);
    app.terminals.push({ address: "t2", foreground: { pid: 73 } });
    const view = await open();
    /** Herdr shows the pane beside the terminal. Later the user goes back to the file. */
    const show = (page) => {
      app.panes = page ? [a, b, editor, { pane: "v", tab: "t", mod: "workbench-visuals", focused: true, terminal: null, cwd: null, name: "Page" }] : [a, b, editor];
      Object.assign(tab, { active: page });
      file.active = !page;
    };
    // After a restart, and when the tab remembers another terminal, such as one that the user left or closed.
    for (const before of [null, "t1", "gone"]) {
      terminals.clear();
      if (before) terminals.set("tab t", before);
      show(false);
      assert.equal(shownTerminal().pane.pane, "pb", "the nearest to the file");
      click(view, "visuals-open");
      show(true);
      assert.equal(shownTerminal().pane.pane, "pb", `${before}`);
    }
  });

  test("a page stays with its own terminal, also after another tab, a closed terminal and a restart", async () => {
    const [a] = app.panes, pick = (pane) => {
      for (const one of app.panes) if (one.tab === pane.tab) one.focused = one === pane;
      for (const tab of app.spaces[0].tabs) tab.active = tab.id === pane.tab;
      app.focused = { pane: pane.pane, terminal: pane.terminal, cwd: pane.cwd };
    };
    const b = { ...a, pane: "pb", terminal: "t2" }, c = { ...a, pane: "pc", terminal: "t3", tab: "u" }, pane = { pane: "v", tab: "t", mod: "workbench-visuals", terminal: null, cwd: null, name: "Page" };
    app.panes.push(b, c, pane);
    app.spaces[0].tabs.push({ id: "u", name: "2" });
    for (const one of [b, pane]) { pick(one); shownTerminal(); }
    assert.equal(shownTerminal().pane.pane, "pb");
    const start = () => { app.props = { part: "page" }; const view = new Panel(); view.init({}, cx); app.props = null; return view; };
    const first = start();
    first.pictures.at = "x/1";
    first.scope = "pr";
    draw(first);
    for (const one of [c, pane]) { pick(one); shownTerminal(); }
    assert.equal(shownTerminal().pane.pane, "pb", "not the first one of the tab");
    // After a restart, with the keyboard in the terminal.
    terminals.clear();
    pick(a);
    app.focused = null;
    app.keyboard = null;
    const again = start();
    assert.deepEqual([again.pictures.at, again.scope, app.keyboard], ["x/1", "pr", null]);
    pick(pane);
    draw(again);
    assert.equal(shownTerminal().pane.pane, "pb");
    app.panes = [c, pane];
    assert.equal(shownTerminal(), null, "no session of another tab");
    draw(again);
    assert.match(says(again, "visuals-none"), /no agent/);
    app.focused = null;
  });

  test("a zoomed terminal hides the pane of a page, so the panel shows all of it", async () => {
    save(55, here({ visuals: [page()] }), PAGE_NAMES);
    const view = await open();
    app.panes.push({ pane: "v", tab: "t", mod: "workbench-visuals", terminal: null, cwd: null, name: "Page" });
    assert.equal(find(view, "visuals-ask"), undefined);
    app.panes[0].zoomed = true;
    assert.ok(find(view, "visuals-ask"));
    Object.assign(app.panes[1], { zoomed: true });
    app.panes[0].zoomed = false;
    assert.equal(find(view, "visuals-ask"), undefined);
  });

  test("a page that runs shows in the pane and the panel, and so does its question", async () => {
    const view = await open();
    app.runs = [];
    click(view, "visuals-page-summary");
    assert.deepEqual(app.runs.map(([name, { props }]) => [name, props]), [["pane.split", { part: "page" }]]);
    const pane = await openPane();
    assert.match(says(pane, "visuals-maker"), /Claude is making “Summary”/);
    assert.equal(find(pane, "visuals-none"), undefined);
    save(52, here({ by: "panel", visuals: [page()] }), PAGE_NAMES);
    app.changed?.();
    Object.assign(app.jobs[0], { state: "done", set: idOf(52) });
    await pass(4);
    for (const one of [pane, view]) draw(one);
    await pass(3);
    assert.ok(find(pane, "visuals-stage") && find(view, "visuals-preview"));
    for (const one of [pane, view]) assert.doesNotMatch(says(one, "visuals-maker"), /making/);
    await ask(pane, "Why?");
    Object.assign(app.jobs[1], { state: "done", result: "So." });
    await pass(3);
    assert.deepEqual([says(pane, "visuals-thread"), app.sent], ["Why? So.", []]);
  });

  test("each copy of the mod draws what another one reads, also when that one closes", async () => {
    const view = await open();
    click(view, "visuals-page-summary");
    await settle();
    const drawn = [], ticks = app.timers.splice(0), other = { ...cx, notify: () => { drawn.push(1); }, timer: { ...cx.timer, every: (_ms, fn) => { app.timers.push(() => fn(other)); } } };
    app.timers.push(...ticks);
    shareJobs(other);
    await pass(2);
    drawn.length = 0;
    app.jobs[0].state = "done";
    await pass(3);
    assert.equal(drawn.length, 1, "once for each change");
  });

  test("the keys scroll a page in its pane, and an empty pane says what to do", async () => {
    app.props = { part: "page" };
    app.panes.push({ pane: "v", tab: "t", mod: "workbench-visuals", focused: true, terminal: null, cwd: null, name: "Page" });
    app.panes[0].focused = false;
    const pane = new Panel();
    pane.init({}, cx);
    app.props = null;
    draw(pane);
    await pass(1);
    assert.match(says(pane, "visuals-none"), /no page yet/);
    press(pane, "down", "pagedown"); // nothing to scroll
    save(53, here({ visuals: [page()] }), PAGE_NAMES);
    await pass(3);
    find(pane, "visuals-stage").$on_size_change({ width: 340, height: 400 }, cx); // the page is 680 high
    draw(pane);
    assert.deepEqual(pane.pictures.stops(), [0, 100, 200, 280]);
    app.scrolled = 0;
    press(pane, "down");
    assert.equal(app.revealed, 2);
    press(pane, "pagedown");
    assert.equal(app.revealed, 4);
    app.scrolled = 200;
    press(pane, "up");
    assert.equal(app.revealed, 2);
    find(pane, "visuals-stage").$on_size_change({ width: 340, height: 0.4 }, cx);
    press(pane, "down");
    app.scrolled = 0;
  });

  test("a run that never starts, because its pane closed, ends as a failure", async () => {
    save(54);
    const view = await open();
    view.pictures.ask.input.set_value("Why?");
    view.pictures.ask.submit({ ...cx, spawn: () => ({ is_done: () => true }) });
    draw(view);
    await pass(100);
    draw(view);
    assert.match(says(view, "visuals-thread"), /is answering/);
    await pass(60);
    assert.match(says(view, "visuals-thread"), /This run did not start\. Ask again/);
  });

  test("in the large view, Escape leaves the field first and closes the view next", async () => {
    save(1);
    app.props = { tab: "pictures", scope: "session", at: `${idOf(1)}/1`, overlay: "o1" };
    const large = new Panel();
    large.init({}, cx);
    draw(large);
    large.pictures.ask.input.focus();
    press(large, "escape");
    assert.deepEqual(app.closed, []);
    press(large, "escape");
    assert.deepEqual(app.closed, ["o1"]);
    app.props = null;
  });

  test("a check of the mod starts nothing", async () => {
    app.checking = true;
    const view = new Panel();
    view.init({}, cx);
    view.render(cx);
    await settle();
    assert.deepEqual([app.calls, app.files, app.timers, app.watching], [[], [], [], 0]);
  });
});
