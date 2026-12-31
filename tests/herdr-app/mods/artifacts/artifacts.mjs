#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { all, drawsAsHerdr, fakeHerdr, fakeStorage, find as findIn, focusHandle, picture, text } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";

const app = {};
const colors = Object.fromEntries(["background", "foreground", "muted", "border", "raised", "accent", "hover", "selected", "terminal_foreground", "ansi2", "ansi3", "ansi9"].map((name) => [name, name]));
const herdr = fakeHerdr(app, {
  appHome: () => app.home, theme: () => colors, openOverlay: (spec) => { app.overlays.push(spec); }, readTextFile: async (path) => {
    app.files.push(path);
    if (app.holdFile) await app.holdFile;
    if (app.unreadable) throw Error("no");
    return (await import("node:fs")).readFileSync(path, "utf8");
  },
  settings: () => ({ zoom: app.zoom, dark: true, font_family: "Menlo", font_size: 11, terminal_line_height: 1 }),
  run: (...args) => {
    app.runs.push(args);
    if (args[0] === "pane.split") app.panes.push({ pane: "v", tab: "t", mod: args[1].mod, terminal: null, cwd: null, name: null, focused: true });
    if (args[0] === "pane.close") app.panes = app.panes.filter(({ pane }) => pane !== args[1].pane);
    if (args[0] === "pane.rename") app.panes.find(({ pane }) => pane === args[1].pane).name = args[1].name;
  },
});
fakeStorage();
const { default: Pane } = await import("../../../../herdr-app/mods/artifacts/main.js");
const { SavedArtifacts, artifactsOf, readArtifact } = await import("../../../../herdr-app/mods/artifacts/store.js");
const { artifactPane, toggleArtifacts } = await import("../../../../herdr-app/shared/window/artifact-pane.js");
const { shownTerminal } = await import("../../../../herdr-app/shared/sessions/last-terminal.js");
drawsAsHerdr(Pane);

const store = globalThis[Symbol.for("workbench-checks.session.v1")], terminals = globalThis[Symbol.for("workbench-files.terminals")];
const SESSION = { tool: "claude", profile: "claude-work", id: "s" };
/** A higher `n` is newer. */
const idOf = (n) => `${1700000000000 + n}-${"ab".repeat(8)}`;
const content = (name, more = {}) => ({ schema: 1, at: 1, session: SESSION, repo: null, checkout: null, branch: null, commit: null, name: `${name}.html`, title: `The ${name}`, text: `The ${name}\nAll words`, videos: [], ...more });
const SPOTS = [
  { kind: "link", x: 10, y: 20, width: 50, height: 13, to: "https://example.com/a", label: "the rules" },
  { kind: "image", x: 10, y: 50, width: 100, height: 60, to: "1.png", label: "A screen" },
  { kind: "video", x: 10, y: 200, width: 100, height: 60, to: "2.mp4", label: "A film" },
];

const cx = {
  notify() {}, stop_propagation() { app.stopped++; }, write_to_clipboard(value) { app.copied = value; }, focus_handle: () => focusHandle(app),
  // `pass` ends the long ones.
  sleep: (ms) => new Promise((resolve) => ms < 100 ? setImmediate(resolve) : app.sleeps.push({ until: app.now + ms, resolve })),
  timer: { every(_ms, fn) { app.timers.push(fn); }, after(_ms, fn) { setImmediate(() => fn(cx)); return { cancel() {} }; } },
  spawn(fn) {
    let done = false;
    Promise.resolve(fn(cx)).finally(() => { done = true; });
    return { is_done: () => done, cancel() {} };
  },
};
Date.now = () => app.now;
async function settle() { for (let i = 0; i < 12; i++) await new Promise(setImmediate); }
/** Some seconds pass, and the window draws after each step. */
async function pass(seconds, view = null) {
  for (let i = 0; i < seconds * 2; i++) {
    app.now += 500;
    for (const tick of app.timers) tick(cx);
    const due = app.sleeps.filter(({ until }) => until <= app.now);
    app.sleeps = app.sleeps.filter(({ until }) => until > app.now);
    for (const { resolve } of due) resolve();
    await settle();
    view?.render(cx);
    await settle();
  }
}

const folder = (id = "") => join(app.home, "data/artifacts", id);
function save(n, about) {
  mkdirSync(folder(idOf(n)), { recursive: true });
  writeFileSync(join(folder(idOf(n)), "set.json"), typeof about === "string" ? about : JSON.stringify(about));
}
const draw = (view) => { const drawn = view.render(cx); return Object.assign(all(drawn), { root: drawn }); };
const find = (view, id) => findIn(draw(view).root, id);
const click = (view, id) => find(view, id).$on_click({}, cx);
const says = (view, id) => text(id ? find(view, id) : draw(view).root);
const pictures = (view) => draw(view).map(({ $image }) => $image).filter(Boolean);
/** The sign on the video. */
const sign = (view) => all(find(view, spot("video"))).map(picture).find((path) => path?.endsWith(".svg"))?.split("/").at(-1);
const spot = (kind) => `artifact-spot-${SPOTS.findIndex((one) => one.kind === kind)}`;
const drawn = () => app.calls.filter(([, args]) => args[2] === "draw");
const measure = (view, width, height = 600) => find(view, "artifact-room").$on_size_change({ width, height }, cx);

let homes = 0;
async function open(more = {}) {
  Object.assign(app, more);
  toggleArtifacts();
  app.props = app.runs.find(([command]) => command === "pane.split")?.[1].props;
  const view = new Pane();
  view.init({}, cx);
  view.render(cx);
  await pass(1, view);
  measure(view, 500);
  await pass(1, view);
  return view;
}

describe("the pane", () => {
  beforeEach(() => {
    Object.assign(store, { key: "", work: null, tree: null, task: null, activity: "", changedAt: 0, readAt: 0, nextAt: 0, pollAt: 0, treeAt: 0, bare: false });
    terminals.clear();
    Object.assign(app, {
      home: join(temp, `home ${++homes}`), now: 1_800_000_000_000 + homes * 1_000_000, zoom: 1, checking: false, visible: true, platform: "macos", unreadable: false, keyboard: null, revealed: null, scrolled: 0, copied: "", stopped: 0,
      focused: null, files: [], holdFile: null, timers: [], sleeps: [], calls: [], runs: [], notices: [], overlays: [], layout: null, props: null, clip: "clip-2.gif", failure: "", spots: SPOTS,
      spaces: [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }],
      panes: [{ pane: "p", terminal: "t1", tab: "t", focused: true, cwd: "/repo", title: "Work", name: null, status: "idle", program: { key: "claude", name: "Claude Code", shell: false } }],
      terminals: [{ address: "t1", foreground: { pid: 72 } }], agents: [{ address: "t1", since: 1, status: "idle" }],
      reply: { status: "ok", session: { ...SESSION, start: 1, end: 2 }, steps: [], agents: [], files: [], checkouts: [], cut: { steps: 0, files: 0 } },
      exec: async (command, args) => {
        app.calls.push([command, args]);
        const said = (value) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
        if (command.endsWith("workbench-search")) return said(app.reply);
        if (command === "/usr/bin/osascript") return { code: 0, stdout: "/Applications/Fox.app\n", stderr: "" };
        if (command === "/usr/bin/open") return { code: 0, stdout: "", stderr: "" };
        if (command !== "python3") return { code: 1, stdout: "", stderr: "" };
        if (app.failure) return { code: 1, stdout: "", stderr: `x\n${app.failure}\n` };
        if (args[2] === "clip") return said({ clip: app.clip });
        const width = Number(args[4]);
        return said({ width, height: 1500, tiles: [{ image: `view-${width}-1.png`, height: 1000 }, { image: `view-${width}-2.png`, height: 500 }], spots: app.spots });
      },
    });
    mkdirSync(app.home, { recursive: true });
  });
  afterEach(async () => {
    app.visible = false; // the loops of the pane end when nothing shows
    await pass(3);
    assert.deepEqual(app.sleeps, []);
  });

  test("the button opens it beside the terminal, and closes it", () => {
    toggleArtifacts();
    assert.deepEqual(app.runs, [["pane.split", { direction: "right", pane: "p", mod: "workbench-artifacts", props: { terminal: "t1" } }]]);
    toggleArtifacts();
    assert.deepEqual(app.runs.at(-1), ["pane.close", { pane: "v" }]);
    app.panes = [];
    toggleArtifacts();
    assert.match(app.notices[0].title, /No terminal/);
  });

  test("a double click opens one pane, and a click from a file goes to its session first", () => {
    toggleArtifacts();
    app.panes = app.panes.filter(({ pane }) => pane !== "v"); // Herdr shows it a moment later
    toggleArtifacts();
    assert.equal(app.runs.length, 1);
    app.now += 5000;
    const file = { id: "f", active: true, name: "2", named: false }, [tab] = app.spaces[0].tabs;
    app.spaces[0].tabs.push(file);
    tab.active = false;
    app.panes[0].focused = false;
    app.panes.push({ pane: "e", tab: "f", mod: "workbench-editor", focused: true, terminal: null, cwd: null, name: "/repo/a.js" });
    app.runs = [];
    toggleArtifacts();
    assert.deepEqual(app.runs.map(([command, { pane }]) => [command, pane]), [["pane.focus", "p"], ["pane.split", "p"]]);
    // The tab already has the pane, so there is no second one.
    app.runs = [];
    toggleArtifacts();
    assert.deepEqual(app.runs, [["pane.focus", { pane: "p" }], ["pane.focus", { pane: "v" }]]);
  });

  test("the pane opened from a file belongs to the terminal nearest to it, not to the first one of the tab", () => {
    const [a] = app.panes, [tab] = app.spaces[0].tabs, file = { id: "f", active: true, name: "2", named: false };
    const b = { ...a, pane: "pb", terminal: "t2", focused: false }, editor = { pane: "e", tab: "f", mod: "workbench-editor", focused: true, terminal: null, cwd: null, name: "/repo/a.js" };
    Object.assign(a, { cwd: "/elsewhere", focused: false });
    tab.active = false;
    app.spaces[0].tabs.push(file);
    // After a restart, and when the tab remembers another terminal, such as one that the user left or closed.
    for (const before of [null, "t1", "gone"]) {
      app.now += 5000;
      terminals.clear();
      if (before) terminals.set("tab t", before);
      app.panes = [a, b, editor];
      Object.assign(tab, { active: false });
      file.active = true;
      toggleArtifacts();
      Object.assign(tab, { active: true });
      file.active = false;
      assert.equal(shownTerminal().pane.pane, "pb", `${before}`);
    }
  });

  test("the pane stays with its own terminal, also after another tab, a closed terminal and a restart", async () => {
    const [a] = app.panes, b = { ...a, pane: "pb", terminal: "t2", focused: false }, c = { ...a, pane: "pc", terminal: "t3", tab: "u", focused: false };
    const pick = (pane) => {
      for (const one of app.panes) if (one.tab === pane.tab) one.focused = one === pane;
      for (const tab of app.spaces[0].tabs) tab.active = tab.id === pane.tab;
      app.focused = { pane: pane.pane, terminal: pane.terminal, cwd: pane.cwd };
      return shownTerminal()?.pane.pane;
    };
    app.panes.push(b, c);
    app.spaces[0].tabs.push({ id: "u", name: "2" });
    pick(b);
    toggleArtifacts();
    const pane = app.panes.find(({ pane }) => pane === "v"), { props } = app.runs[0][1];
    assert.deepEqual([props, pick(pane)], [{ terminal: "t2" }, "pb"]);
    pick(c);
    assert.equal(pick(pane), "pb", "not the first one of the tab");
    // After a restart, with the keyboard in the other terminal.
    terminals.clear();
    pick(a);
    terminals.clear();
    [app.props, app.keyboard] = [props, null];
    const view = new Pane();
    view.init({}, cx);
    await settle();
    assert.equal(app.keyboard, null, "it stays where the user has it");
    assert.equal(pick(pane), "pb");
    app.panes = [c, pane];
    assert.equal(shownTerminal(), null, "no session of another tab");
    assert.match(says(view), /No session beside this/);
  });

  test("a zoomed terminal hides the pane, which then does nothing", async () => {
    save(1, content("plan"));
    const view = await open();
    app.panes[0].zoomed = true;
    assert.equal(artifactPane(), undefined);
    await pass(5, view);
    app.calls = [];
    app.agents = [{ address: "t1", since: 9, status: "idle" }];
    await pass(5, view);
    assert.deepEqual(app.calls, []);
    app.panes[0].zoomed = false;
    app.panes[1].zoomed = true;
    assert.equal(artifactPane().pane, "v");
  });

  test("a document whose read failed is read again, later and later, and then once", async () => {
    save(31, content("plan"));
    const view = await open({ unreadable: true }), tries = () => app.files.length;
    assert.match(says(view), /No artifacts yet/);
    assert.equal(tries(), 1);
    await pass(120, view);
    assert.ok(tries() >= 4 && tries() <= 6, `${tries()} reads in 2 minutes`);
    app.unreadable = false;
    await pass(120, view);
    assert.equal(pictures(view).length, 2);
    const before = tries();
    save(32, content("report"));
    app.change();
    await pass(400, view);
    assert.equal(tries(), before + 1, "each set is read once");
  });

  test("a successful retry while hidden replaces the failed read when the pane returns", async () => {
    save(44, content("report"));
    const view = await open({ unreadable: true }), hold = Promise.withResolvers();
    assert.match(says(view), /No artifacts yet/);
    app.unreadable = false;
    app.holdFile = hold.promise;
    await pass(6, view);
    assert.equal(app.files.length, 2);
    app.visible = false;
    hold.resolve();
    await pass(3, view);
    app.visible = true;
    await pass(3, view);
    app.change();
    await pass(3, view);
    assert.deepEqual(view.artifacts.map(one => one.title), ["The report"]);
    assert.equal(app.files.length, 2);
  });

  test("the saved folder loads a few sets at once and leaves the rest until it shows again", async () => {
    for (let i = 1; i <= 15; i++) save(100 + i, content(`page ${i}`));
    let view;
    for (let i = 0; i < 2; i++) {
      const hold = Promise.withResolvers(), before = app.files.length;
      app.visible = true;
      app.holdFile = hold.promise;
      if (!view) view = await open();
      else await pass(3, view);
      const batch = app.files.length - before;
      assert.ok(batch > 0 && batch <= 6, `${batch} concurrent file reads`);
      app.visible = false;
      hold.resolve();
      await pass(3, view);
      assert.equal(app.files.length, before + batch);
    }
    app.visible = true;
    await pass(3, view);
    assert.match(find(view, "artifact").$accessibility_label, /^The page 15/);
    assert.equal(view.artifacts.length, 15);
    assert.equal(app.files.length, 15);
  });

  for (const failure of [false, true]) test(`a late ${failure ? "failure" : "read"} cannot evict a current set or schedule another retry`, async t => {
    const base = failure ? 1000 : 500, old = Promise.withResolvers(), next = Promise.withResolvers();
    const other = { ...SESSION, id: "other" };
    for (let i = 1; i <= 200; i++) save(base + i, content(`page ${i}`, { session: i === 200 ? SESSION : other }));
    const path = n => join(folder(idOf(base + n)), "set.json");
    const { readTextFile } = herdr;
    t.after(() => { herdr.readTextFile = readTextFile; });
    herdr.readTextFile = async file => {
      const json = await readTextFile(file);
      if (file === path(1)) {
        await old.promise;
        if (failure) throw Error("old read failed");
      }
      if (file === path(201)) await next.promise;
      return json;
    };
    let first = true;
    const a = new SavedArtifacts(() => first), b = new SavedArtifacts(() => !first);
    a.now(cx);
    await settle();
    assert.equal(app.files.length, 200);
    first = false;
    // Leave the failed read's folder on disk, outside the 200 newest sets.
    if (!failure) rmSync(folder(idOf(base + 1)), { recursive: true });
    save(base + 201, content("latest", { session: other }));
    b.now(cx);
    await settle();
    assert.equal(app.files.at(-1), path(201));
    const watch = app.change;
    old.resolve();
    await settle();
    next.resolve();
    await pass(10);
    const saved = b.now(cx);
    assert.equal(app.change, watch, "the removed ID cannot cause retries");
    assert.equal(saved.sets.length, 200);
    assert.deepEqual(artifactsOf(saved, { target: { machine: "" }, work: app.reply }).artifacts.map(one => one.title), ["The page 200"]);
    assert.equal(app.files.length, 201);
  });

  test("two visible panes share the reads and both learn when the documents are ready", async () => {
    for (let i = 1; i <= 12; i++) save(1500 + i, content(`page ${i}`));
    const hold = Promise.withResolvers(), panes = [new SavedArtifacts(() => true), new SavedArtifacts(() => true)];
    app.holdFile = hold.promise;
    const notices = [0, 0];
    panes.forEach((pane, i) => {
      const own = { ...cx, notify() { notices[i]++; }, spawn(fn) { return cx.spawn(() => fn(own)); },
        timer: { after(ms, fn) { return cx.timer.after(ms, () => fn(own)); } } };
      pane.now(own);
    });
    await settle();
    const pending = app.files.length;
    hold.resolve();
    await pass(3);
    assert.ok(pending > 0 && pending <= 4, `${pending} simultaneous file reads`);
    assert.equal(app.files.length, 12);
    assert.ok(notices.every(count => count > 0));
    for (const pane of panes) assert.equal(pane.now(cx).sets.length, 12);
    notices.fill(0);
    save(1513, content("next"));
    app.change();
    await pass(5);
    assert.ok(notices.every(count => count > 0));
    assert.equal(app.files.length, 13);
    panes[0].close();
    save(1514, content("latest"));
    await pass(3);
    assert.equal(panes[1].now(cx).sets[0].title, "The latest");
    assert.equal(app.files.length, 14);
  });

  test("a pane cannot start a drawing in render or after a zoomed terminal has hidden it", async () => {
    save(1, content("plan"));
    save(2, content("report"));
    const view = await open();
    click(view, "artifact-plan.html");
    view.render(cx);
    const immediate = drawn().length;
    app.panes[0].zoomed = true;
    await pass(2, view);
    assert.deepEqual([immediate, drawn().length], [1, 1]);
    app.panes[0].zoomed = false;
    await pass(1, view);
    assert.match(find(view, "artifact").$accessibility_label, /^The plan/);
  });

  test("a late drawing or video cannot copy pictures or open another document's video", async () => {
    const { home, exec } = app, copies = [], waiting = [];
    app.home = join(home, ".local/share/herdr-workbench/herdr-app");
    save(1, content("plan"));
    save(2, content("report", { videos: ["2.mp4"] }));
    const view = await open({ home: join(home, ".config/herdr-app"), clip: null, exec: async (cmd, args) => {
      if (args[1]?.endsWith("/workbench-sets.py")) {
        copies.push(args[3]);
        return { code: 0 };
      }
      const reply = await exec(cmd, args);
      if (args[2] === "clip" || args[2] === "draw" && args[4] === "600") {
        return new Promise(resolve => waiting.push(() => resolve(reply)));
      }
      return reply;
    } });
    click(view, spot("video"));
    measure(view, 600);
    await pass(1, view);
    assert.equal(waiting.length, 2);
    click(view, "artifact-plan.html");
    measure(view, 500);
    view.render(cx);
    waiting.forEach(finish => finish());
    await pass(1, view);
    assert.deepEqual(copies, [idOf(2), idOf(1)]);
    assert.equal(app.calls.some(([command]) => command === "/usr/bin/open"), false);
  });

  test("a terminal switch before the next frame prevents stale media and display copies", async () => {
    const { home, exec } = app, hold = Promise.withResolvers();
    app.home = join(home, ".local/share/herdr-workbench/herdr-app");
    save(1, content("plan", { videos: ["2.mp4"] }));
    const view = await open({ home: join(home, ".config/herdr-app") });
    click(view, spot("video"));
    await settle();
    const outside = find(view, "artifact-open-2").$on_click, picture = find(view, spot("image")).$on_click;
    click(view, spot("video")); // stop the short clip
    app.calls = [];
    app.clip = null;
    app.exec = async (cmd, args) => {
      const reply = await exec(cmd, args);
      if (args[2] === "clip" || args[2] === "draw") await hold.promise;
      return reply;
    };
    click(view, spot("video"));
    measure(view, 600);
    await pass(1, view);
    assert.equal(app.calls.filter(([, args]) => ["clip", "draw"].includes(args[2])).length, 2);
    for (const pane of app.panes) pane.focused = false;
    app.panes.push({ ...app.panes[0], pane: "other", terminal: "t2", focused: true });
    app.terminals.push({ address: "t2", foreground: { pid: 81 } });
    assert.equal(shownTerminal().pane.terminal, "t2");
    hold.resolve();
    await settle();
    outside({}, cx);
    picture({}, cx);
    await settle();
    assert.deepEqual(app.calls.filter(([cmd, args]) => cmd === "/usr/bin/open" || args[1]?.endsWith("/workbench-sets.py")), []);
  });

  test("a drawing that comes after a newer one was asked for is dropped", async () => {
    save(1, content("plan"));
    const view = await open(), { exec } = app, waiting = [];
    app.exec = async (command, args) => {
      const reply = await exec(command, args);
      return args[2] === "draw" ? new Promise((resolve) => { waiting.push(() => resolve(reply)); }) : reply;
    };
    for (const width of [600, 700]) {
      measure(view, width);
      await pass(1, view);
    }
    assert.equal(waiting.length, 2);
    waiting[1]();
    await settle();
    waiting[0]();
    await settle();
    assert.equal(pictures(view)[0], `data/artifacts/${idOf(1)}/view-700-1.png`);
  });

  test("it reads the session, and never its checkout or GitHub", async () => {
    app.panes[0].status = "working";
    const file = { path: "/repo/a.js", checkout: "/repo", added: 1, removed: 0, edits: 1, last: 2 };
    Object.assign(app.reply, { files: [file], checkouts: [{ path: "/repo", files: 1, added: 1, removed: 0, last: 2 }] });
    const view = await open();
    await pass(30, view);
    assert.ok(app.calls.filter(([command]) => command.endsWith("workbench-search")).length > 5);
    assert.deepEqual(app.calls.filter(([command]) => /git$|gh$/.test(command)), []);
  });

  test("it shows the document in the look and the width of the pane, and nothing around it", async () => {
    save(1, content("plan", { videos: ["2.mp4"] }));
    const view = await open();
    const [, args] = drawn()[0];
    assert.deepEqual(args.slice(0, 5), ["-I", join(temp, "skills/artifact/scripts/artifact.py"), "draw", idOf(1), "500"]);
    assert.deepEqual(JSON.parse(args[5]), { font: "Menlo", size: 11, line: 1, scale: 2, colors: { background: "background", foreground: "terminal_foreground", muted: "muted", border: "border", raised: "raised", accent: "accent", green: "ansi2", red: "ansi9", yellow: "ansi3" } });
    assert.deepEqual(pictures(view), ["view-500-1.png", "view-500-2.png"].map((name) => `data/artifacts/${idOf(1)}/${name}`));
    assert.deepEqual([says(view), sign(view)], ["", "play.svg"], "only the mark of the video is no part of the page");
    assert.equal(find(view, "artifact").$accessibility_label, "The plan. The plan\nAll words");
    assert.equal(app.panes.find(({ pane }) => pane === "v").name, "The plan");
    assert.equal(drawn().length, 1);
    for (const node of draw(view).filter((node) => node.$on_click)) assert.ok(node.$accessibility_label, node.$id);
  });

  test("a new width or zoom draws once, and the old picture stays until then", async () => {
    save(1, content("plan"));
    const view = await open();
    for (const width of [520, 560, 600]) measure(view, width), view.render(cx);
    assert.deepEqual(pictures(view)[0], `data/artifacts/${idOf(1)}/view-500-1.png`);
    assert.equal(find(view, "artifact").$w, 600);
    await pass(1, view);
    assert.deepEqual(drawn().map(([, args]) => args[4]), ["500", "600"]);
    // Also while the first drawing runs, or after one that failed.
    save(2, content("report"));
    app.change();
    app.failure = "No.";
    await pass(3, view);
    const calls = drawn().length;
    for (const width of [610, 620, 630]) measure(view, width), view.render(cx);
    await pass(1, view);
    assert.equal(drawn().length, calls + 1);
    app.failure = "";
    app.zoom = 2;
    measure(view, 1200);
    await pass(1, view);
    assert.deepEqual([drawn().at(-1)[1][4], JSON.parse(drawn().at(-1)[1][5]).scale], ["600", 4]);
  });

  test("a new save shows in the same place, and other documents are below", async () => {
    save(1, content("plan"));
    const view = await open();
    assert.equal(find(view, "artifact-others"), undefined);
    app.revealed = null;
    rmSync(folder(idOf(1)), { recursive: true });
    save(2, content("plan", { title: "The new plan" }));
    app.change();
    await pass(3, view);
    assert.deepEqual([find(view, "artifact").$accessibility_label.slice(0, 12), app.revealed], ["The new plan", null], "it keeps the place");
    save(3, content("report"));
    app.change();
    await pass(3, view);
    assert.deepEqual([app.panes.find(({ pane }) => pane === "v").name, app.revealed], ["The report", 1]);
    assert.equal(says(view, "artifact-others"), "Also in this session The new plan");
    click(view, "artifact-plan.html");
    await pass(1, view);
    assert.match(find(view, "artifact").$accessibility_label, /^The new plan/);
    view.keyPressed({ key: "left" }, cx);
    await pass(1, view);
    assert.match(find(view, "artifact").$accessibility_label, /^The report/);
    view.command("next", cx);
    await pass(1, view);
    assert.match(find(view, "artifact").$accessibility_label, /^The new plan/, "as the menu does");
    view.command("menu", cx);
    assert.deepEqual(app.overlays.at(-1).props, { menu: true, several: true }, "as the button in the header of the pane does");
  });

  test("a click opens a link in the browser and a picture in its app", async () => {
    save(1, content("plan"));
    const view = await open();
    click(view, spot("link"));
    click(view, spot("image"));
    await settle();
    assert.deepEqual(app.calls.filter(([command]) => command === "/usr/bin/open").map(([, args]) => args), [["https://example.com/a"], [join(folder(idOf(1)), "1.png")]]);
    app.spots = [{ ...SPOTS[0], to: "file:///etc/passwd" }, { ...SPOTS[1], to: "../../x.png" }];
    measure(view, 620);
    await pass(1, view);
    for (const id of ["artifact-spot-0", "artifact-spot-1"]) click(view, id);
    await settle();
    assert.equal(app.calls.filter(([command]) => command === "/usr/bin/open").length, 2);
    assert.equal(app.notices.length, 2);
  });

  test("a video plays in the pane, a second click stops it, and a long one opens in its app", async () => {
    save(1, content("plan", { videos: ["2.mp4"] }));
    const view = await open();
    click(view, spot("video"));
    assert.deepEqual([find(view, spot("video")).$tooltip, sign(view)], ["Preparing the video…", "spinner.svg"]);
    await settle();
    const clip = draw(view).find(({ $image }) => $image?.endsWith("clip-2.gif"));
    assert.equal(clip.$id, "artifact-clip-2", "Herdr plays only a picture with an ID");
    assert.equal(sign(view), undefined);
    find(view, "artifact-place-2").$on_hover(true, cx);
    assert.equal(sign(view), "circle-stop.svg", "it says how to stop");
    assert.equal(says(view, "artifact-open-2"), "Open in its app");
    click(view, "artifact-open-2");
    await settle();
    assert.deepEqual(app.calls.at(-1), ["/usr/bin/open", [join(folder(idOf(1)), "2.mp4")]]);
    assert.equal(pictures(view).some((path) => path.endsWith(".gif")), false);
    click(view, spot("video"));
    await settle();
    click(view, spot("video"));
    assert.equal(sign(view), "play.svg");
    app.clip = null;
    click(view, spot("video"));
    await settle();
    assert.deepEqual(app.calls.at(-1), ["/usr/bin/open", [join(folder(idOf(1)), "2.mp4")]]);
    assert.equal(sign(view), "play.svg");
  });

  test("the keys scroll, copy the text and go back to the terminal", async () => {
    save(1, content("plan"));
    const view = await open();
    const press = (key, more = {}) => view.keyPressed({ key, ...more }, cx);
    assert.equal(app.keyboard, view.handle);
    press("down");
    assert.equal(app.revealed, 2);
    press("end");
    const last = app.revealed;
    assert.ok(last > 20);
    press("home");
    assert.equal(app.revealed, 1);
    app.scrolled = 900;
    press("pageup");
    assert.ok(app.revealed > 1 && app.revealed < last);
    press("c");
    assert.equal(app.copied, "");
    press("c", { modifiers: { platform: true } });
    assert.deepEqual([app.copied, app.notices.map(({ title }) => title)], ["The plan\nAll words", ["Text copied"]]);
    press("o", { modifiers: { platform: true } });
    await settle();
    assert.equal(app.calls.at(-1)[1].at(-1), join(folder(idOf(1)), "index.html"));
    press("escape");
    assert.deepEqual(app.runs.at(-1), ["pane.focus", { pane: "p" }]);
    const { stopped } = app;
    press("x");
    assert.equal(app.stopped, stopped);
  });

  test("the menu copies the text and opens the page in the browser", async () => {
    save(1, content("plan"));
    const view = await open();
    find(view, "artifact-room").$on_mouse_down.right({}, cx);
    const { props } = app.overlays[0], { send } = app;
    app.props = { ...props, overlay: "o" };
    const menu = new Pane();
    menu.init({}, cx);
    const labels = () => all(menu.render(cx)).filter(({ $role }) => $role === "menu_item").map(({ $accessibility_label }) => $accessibility_label);
    assert.deepEqual(labels(), ["Copy the text, ⌘C", "Open in the browser, ⌘O"]);
    app.props = { ...app.props, several: true };
    assert.deepEqual(labels().slice(2), ["Previous artifact, ←", "Next artifact, →"]);
    send("copy");
    await settle();
    assert.equal(app.copied, "The plan\nAll words");
    app.send("browser");
    await settle();
    assert.deepEqual(app.calls.at(-1), ["/usr/bin/open", ["-a", "/Applications/Fox.app", join(folder(idOf(1)), "index.html")]]);
  });

  test("a failed display copy cannot leave another document or its links under the new title", async () => {
    const home = app.home, exec = app.exec;
    app.home = join(home, ".local/share/herdr-workbench/herdr-app");
    save(1, content("plan"));
    save(2, content("report"));
    const view = await open({ home: join(home, ".config/herdr-app"), exec: async (cmd, args) => {
      if (args[1]?.endsWith("/workbench-sets.py")) return { code: args[3] === idOf(1) ? 1 : 0 };
      return exec(cmd, args);
    } });
    assert.match(find(view, "artifact").$accessibility_label, /^The report/);
    click(view, "artifact-plan.html");
    await pass(1, view);
    assert.match(says(view), /Cannot load these pictures/);
    assert.equal(Boolean(find(view, "artifact")), false);
    assert.equal(Boolean(find(view, spot("link"))), false);
    view.command("copy", cx);
    assert.equal(app.copied, "The plan\nAll words");
  });

  test("a drawing that fails says why, and can be tried again", async () => {
    save(1, content("plan"));
    const view = await open({ failure: "macOS could not draw the page." });
    assert.equal(says(view), "Cannot draw the page macOS could not draw the page. Try again");
    find(view, "artifact-room").$on_mouse_down.right({}, cx);
    assert.equal(app.overlays.length, 1);
    view.keyPressed({ key: "c", modifiers: { platform: true } }, cx);
    assert.equal(app.copied, "The plan\nAll words", "the text is still there");
    app.failure = "";
    click(view, "artifact-retry");
    await pass(1, view);
    assert.equal(pictures(view).length, 2);
  });

  test("the text and the browser are those of the document that the header names", async () => {
    save(1, content("plan"));
    const view = await open();
    rmSync(folder(idOf(1)), { recursive: true });
    save(2, content("plan", { title: "The new plan", text: "New words" }));
    app.failure = "No.";
    app.change();
    await pass(3, view);
    assert.equal(app.panes.find(({ pane }) => pane === "v").name, "The new plan");
    view.command("copy", cx);
    view.command("browser", cx);
    await settle();
    assert.deepEqual([app.copied, app.calls.at(-1)[1].at(-1)], ["New words", join(folder(idOf(2)), "index.html")]);
  });

  test("another session in the terminal never shows the document of the first one", async () => {
    save(1, content("plan"));
    const view = await open();
    assert.equal(pictures(view).length, 2);
    app.reply = { ...app.reply, session: { ...app.reply.session, id: "other", end: 3 } };
    app.agents = [{ address: "t1", since: 9, status: "idle" }];
    await pass(6, view);
    assert.equal(pictures(view).length, 0);
    assert.match(says(view), /No artifacts yet/);
    assert.equal(app.panes.find(({ pane }) => pane === "v").name, "Artifacts");
  });

  test("the page comes back where it was after another session or a chosen document", async () => {
    save(1, content("plan"));
    save(2, content("report"));
    save(3, content("plan", { title: "The other plan", session: { ...SESSION, id: "third" } }));
    const view = await open(), first = [app.reply, app.agents];
    click(view, "artifact-plan.html");
    await pass(1, view);
    const calls = drawn().length, third = { ...app.reply, session: { ...app.reply.session, id: "third", end: 4 } };
    for (const reply of [third, { ...app.reply, session: { ...app.reply.session, id: "other", end: 3 } }, { status: "unknown", reason: "Gone." }]) {
      app.scrolled = 400;
      app.reply = reply;
      app.agents = [{ address: "t1", since: app.now, status: "idle" }];
      await pass(6, view);
      if (reply === third) {
        assert.match(find(view, "artifact").$accessibility_label, /^The other plan/);
        assert.equal(app.revealed, 1, "it starts at the top");
      } else {
        assert.equal(pictures(view).length, 0);
        view.command("copy", cx);
        assert.equal(app.copied, "", "nothing of the hidden page");
      }
      [app.revealed, app.scrolled] = [null, 0];
      app.reply = first[0];
      app.agents = [{ address: "t1", since: app.now, status: "idle" }];
      await pass(20, view);
      assert.equal(pictures(view).length, 2, says(view));
      assert.match(find(view, "artifact").$accessibility_label, /^The plan/);
      assert.ok(app.revealed > 5, "it scrolls back");
    }
    assert.equal(drawn().length, calls + 4, "each document that comes back looks if its drawing is still there");
  });

  test("only recent choices and scroll positions stay in memory", async () => {
    const view = await open();
    for (let i = 0; i < 260; i++) {
      const page = readArtifact(idOf(i), JSON.stringify(content("plan", { session: { ...SESSION, id: String(i) } })));
      view.artifacts = [page];
      view.keepPlace(view.chosen());
    }
    assert.ok(view.choices.size > 0 && view.choices.size <= 200);
    assert.ok(view.places.size > 0 && view.places.size <= 200);
  });

  test("Herdr gives it the keyboard with a command", async () => {
    const view = await open();
    app.keyboard = null;
    app.send("focus");
    await settle();
    assert.equal(app.keyboard, view.handle, "also with no page");
  });

  test("elsewhere than on macOS it says what is missing", async () => {
    const view = await open({ platform: "linux" });
    assert.match(says(view), /need macOS/);
    assert.equal(drawn().length, 0);
  });
});

test("why a session has no document", () => {
  const target = { machine: "" }, work = { status: "ok", session: SESSION }, why = (sets, shown = { target, work }, failed = false) => Object.values(artifactsOf({ sets, failed }, shown).why).join(" ");
  assert.match(why([], { target: null, work: null }), /No session beside this/);
  assert.match(why([], { target: { machine: "box" }, work }), /runs on box/);
  assert.match(why(null), /Reading/);
  assert.match(why(null, undefined, true), /Cannot read the saved artifacts/);
  assert.match(why([], { target, work: { status: "unknown", reason: "Gone." } }), /Gone/);
  assert.match(why([readArtifact(idOf(1), JSON.stringify(content("a", { schema: 2 })))]), /newer version/);
  assert.match(why([readArtifact(idOf(1), JSON.stringify(content("a", { title: "" })))]), /damaged/);
  for (const other of [{ tool: "codex" }, { profile: "x" }, { id: "x" }]) assert.match(why([readArtifact(idOf(1), JSON.stringify(content("a", { session: { ...SESSION, ...other } })))]), /No artifacts yet/);
  for (const bad of ["", "[]", "null", "{}"]) assert.equal(readArtifact(idOf(1), bad).owner, null);
});
