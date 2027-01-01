#!/usr/bin/env node
// "Changing now" of the Explorer: which files the sessions at work edit, and what it reads for that.
import assert from "node:assert/strict";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { app, cx, FILE_TAB, fileKey, focus, forget, open, repository, reset, settle } from "../support/host.mjs";
import { all, find, text, until } from "../../../support/herdr.mjs";
import { reads } from "../../../support/hosts/session.mjs";

beforeEach(forget);
const MINUTE = 60_000;
const program = (key) => ({ key, name: { claude: "Claude Code", codex: "Codex" }[key] ?? key, agent: true, icon: `${key}.svg`, tint: true });
const layout = (hidden) => ({ id: "root", children: [{ id: "sidebar", hidden, children: [{ id: "sidebar-view", active: "files", children: [{ id: "spaces" }, { id: "files" }] }] }] });

/** The Explorer in `cwd` with sessions at work. `edits`: the files of each one as [path, minutes ago]. */
async function startWith(cwd, sessions) {
  reset(cwd);
  const shell = app.exec, start = Date.now();
  app.asked = [];
  app.layout = layout(false);
  app.shared["workbench-spaces.projects"] = [{ key: "alpha", name: "alpha", places: [{ path: cwd, on: null, branch: "main", label: "main" }] }];
  app.panes = sessions.map(({ name, tool = "claude", status = "working", machine = "" }, i) => ({ pane: `p${i}`, terminal: `${machine && `${machine}/`}a${i}`, tab: i ? "t2" : "t1", cwd, name, status, program: program(tool), focused: !i }));
  app.terminals = sessions.map(({ machine, since = 60 }, i) => ({ address: app.panes[i].terminal, state: "live", machine, created_ms: start - since * MINUTE, foreground: { pid: 100 + i } }));
  focus(app.panes[0]);
  app.sessions = sessions;
  app.exec = async (command, args, options) => {
    if (!reads([command, args])) return shell(command, args, options);
    const { live } = JSON.parse(args.at(-1)), session = app.sessions[live.pid - 100];
    app.asked.push([live.tool, live.pid]);
    if (session.fails) return { code: 1, stdout: "", stderr: "" };
    const files = (session.edits ?? []).map(([path, ago]) => ({ path, checkout: path.startsWith(cwd) ? cwd : null, last: start - ago * MINUTE }));
    return { code: 0, stderr: "", stdout: JSON.stringify(session.unknown ? { status: "unknown", reason: "session" } : { status: "ok", session: { id: session.id ?? `id${live.pid}` }, files }) };
  };
  const ui = open();
  await settle();
  /** What the timer does once all waits are over. */
  ui.look = async () => {
    Object.assign(ui.view.live, { lookAt: 0, readAt: 0 });
    ui.view.live.refresh(cx);
    await until(() => !ui.view.live.reading, "the live edits load");
  };
  ui.live = () => find(ui.draw(), "files-live");
  ui.edited = () => all(ui.live()).filter((one) => one.$id?.startsWith("live-"));
  await ui.look();
  return ui;
}

test("the files of the sessions at work show with their project, their age and a mark in the tree", async () => {
  const root = repository("a.js", "b.js", "c.js"), path = (name) => join(root, name);
  const ui = await startWith(root, [{ name: "Parser", edits: [[path("a.js"), 0], [path("b.js"), 3], [path("old.js"), 6]] }, { name: "Docs", tool: "codex", edits: [["/other/place/x.md", 1]] }]);
  assert.deepEqual(ui.edited().map(text), ["a.js alpha just now", "x.md place 1 min ago", "b.js alpha 3 min ago"]);
  assert.equal(ui.live().$accessibility_label, "Changing now: 3 files");
  assert.equal(ui.edited()[0].$accessibility_label, "a.js in alpha. Parser (Claude Code), just now");
  assert.equal(ui.row("a.js").$accessibility_label, "a.js · Changing now: Parser");
  assert.deepEqual(all(ui.row("a.js")).filter((one) => one.$id === "claude.svg").length, 1);
  assert.equal(ui.row("c.js").$accessibility_label, "c.js");
  assert.deepEqual(app.asked, [["claude", 100], ["codex", 101]]);
});

test("a file that two sessions edit comes first with a warning", async () => {
  const root = repository("a.js", "b.js"), both = join(root, "b.js");
  const ui = await startWith(root, [{ name: "Parser", edits: [[join(root, "a.js"), 0], [both, 4]] }, { name: "Docs", tool: "codex", edits: [[both, 2]] }]);
  assert.deepEqual(ui.edited().map(text), ["b.js alpha 2 sessions", "a.js alpha just now"]);
  assert.equal(ui.edited()[0].$accessibility_label, "b.js in alpha. 2 sessions edit this file. Docs (Codex), 2 min ago. Parser (Claude Code), 4 min ago");
  assert.deepEqual(all(ui.edited()[0]).map((one) => one.$id).filter((id) => /^(claude|codex)\.svg$/.test(id)), ["codex.svg", "claude.svg"], "one logo for each tool");
  const drawn = ui.edited().map((row) => row.kids.map((kid) => kid.$id ?? "").filter((id) => id.endsWith(".svg")).length);
  assert.deepEqual([drawn, ui.edited().every((row) => row.kids[0].$id.endsWith("javascript.svg"))], [[1, 1], true], "the icons and the names stand in one column");
  assert.equal(ui.row("b.js").$accessibility_label, "b.js · Changing now: Docs and Parser");
});

test("a fork and a second terminal of one session are no second editor", async () => {
  const root = repository("a.js", "b.js"), [a, b] = ["a.js", "b.js"].map((name) => join(root, name));
  // The fork started 2 minutes ago, so its older edits are those of the original.
  const ui = await startWith(root, [{ name: "First", edits: [[a, 0]] }, { name: "Fork", since: 2, edits: [[a, 3], [b, 1]] }]);
  assert.deepEqual(ui.edited().map(text), ["a.js alpha just now", "b.js alpha 1 min ago"]);
  app.sessions = [{ id: "same", edits: [[a, 0]] }, { id: "same", edits: [[a, 0]] }];
  await ui.look();
  assert.deepEqual(ui.edited().map(text), ["a.js alpha just now"]);
});

test("it shows 3 files, all of them on a click, and nothing without edits", async () => {
  const root = repository("a.js"), edits = [1, 2, 3, 4].map((at) => [join(root, `${at}.js`), at]);
  const ui = await startWith(root, [{ name: "Parser", edits: [...edits, [join(root, "0.js"), 0]] }]);
  const more = () => find(ui.live(), "files-live-more"), press = () => { more().$on_mouse_down.left({}, cx); more().$on_click({}, cx); };
  assert.deepEqual([ui.edited().length, text(more())], [3, "and 2 more files"]);
  press();
  assert.deepEqual([ui.edited().length, text(more())], [5, "Show fewer files"]);
  press();
  assert.equal(ui.edited().length, 3);
  app.sessions = [{ edits: [] }];
  await ui.look();
  assert.equal(ui.live(), undefined);
});

test("it asks only for sessions at work on this computer, and only while the Explorer shows", async () => {
  const root = repository("a.js"), edits = [[join(root, "a.js"), 0]];
  const ui = await startWith(root, [{ name: "Idle", status: "idle", edits }, { name: "Far", machine: "mini", edits }, { name: "Grok", tool: "grok", edits }]);
  assert.deepEqual([app.asked, ui.live()], [[], undefined]);
  app.panes[0].status = "working";
  app.layout = layout(true);
  await ui.look();
  assert.deepEqual(app.asked, [], "the sidebar is closed");
  app.layout = layout(false);
  app.visible = false;
  await ui.look();
  assert.deepEqual(app.asked, [], "the window is hidden");
  app.visible = true;
  await ui.look();
  assert.deepEqual([app.asked.length, ui.edited().length], [1, 1]);
  ui.view.live.lookAt = 0;
  ui.view.live.refresh(cx);
  assert.equal(app.asked.length, 1, "the next read waits");
  app.panes[0].status = "done";
  await ui.look();
  assert.equal(ui.live(), undefined, "a session that ends its work changes nothing now");
});

test("a failed read keeps the last answer, and an unknown session has none", async () => {
  const root = repository("a.js");
  const ui = await startWith(root, [{ name: "Parser", edits: [[join(root, "a.js"), 0]] }]);
  app.sessions[0].fails = true;
  await ui.look();
  assert.equal(ui.edited().length, 1);
  Object.assign(app.sessions[0], { fails: false, unknown: true });
  await ui.look();
  assert.equal(ui.live(), undefined);
});

test("the answer about a program is not that of the next one in its terminal, and a hidden Explorer stops reading", async () => {
  const root = repository("a.js"), edits = [[join(root, "a.js"), 0]], ui = await startWith(root, [{ name: "Parser" }, { name: "Docs" }]), { exec } = app, late = Promise.withResolvers();
  app.asked = [];
  app.exec = async (...args) => { const answer = await exec(...args); await late.promise; return answer; };
  app.sessions = [{ edits }, { edits }, { edits: [] }];
  const look = ui.look();
  await until(() => app.asked.length);
  app.terminals[0].foreground.pid = 102;
  app.layout = layout(true);
  late.resolve();
  await look;
  assert.deepEqual(app.asked, [["claude", 100]]);
  app.exec = exec;
  app.layout = layout(false);
  ui.view.live.lookAt = 0;
  ui.view.live.refresh(cx);
  assert.deepEqual(ui.view.live.files(Date.now()), []);
});

test("it draws again only for something new", async () => {
  const root = repository("a.js"), first = [join(root, "a.js"), 0];
  const ui = await startWith(root, [{ name: "Parser", edits: [first] }]);
  ui.draw();
  const before = app.redraws;
  await ui.look();
  assert.equal(app.redraws, before);
  app.sessions[0].edits = [first, [join(root, "b.js"), 0]];
  await ui.look();
  assert.equal(app.redraws, before + 1);
});

test("a click opens a preview and gives the keyboard back to the terminal", async () => {
  const root = repository("a.js"), path = join(root, "a.js");
  const ui = await startWith(root, [{ name: "Parser", edits: [[path, 0]] }]);
  const press = async (pointer) => {
    app.runs = [];
    const [button] = ui.edited();
    if (pointer) button.$on_mouse_down.left({}, cx);
    button.$on_click({}, cx);
    await until(() => app.runs.some(([command]) => command.startsWith("tab.")));
    return app.runs.map(([command]) => command);
  };
  assert.deepEqual(await press(true), ["pane.focus", "tab.new"]);
  assert.equal(app.shared["workbench-editor.preview"].s1, fileKey(path));
  app.panes.push({ ...FILE_TAB, focused: false, name: fileKey(path) }); // Herdr opened the tab
  assert.deepEqual(await press(false), ["tab.select", "pane.focus"], "after Enter, the keyboard goes only to the file");
});
