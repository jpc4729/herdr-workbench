#!/usr/bin/env node
// What the panels know of the shown session: when it is read, by which panel, and what changed in its checkout.
// With real Git and a fake reader of the session.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fixtureCommit } from "../../support/git.mjs";
import { counted, fakeHerdr, until } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";
import { agent, at, edited, reads as isRead, step, work } from "../../support/hosts/session.mjs";

const app = {};
fakeHerdr(app, {
  machines: () => [{ name: null, layout: "ready" }, { name: "box", layout: app.offline ? "unavailable" : "ready" }],
});
const { SessionData } = await import("../../../../herdr-app/shared/sessions/session.js");
const { unknownNote } = await import("../../../../herdr-app/shared/sessions/record.js");
const store = globalThis[Symbol.for("workbench-checks.session.v2")];
Date.now = () => app.now;

const cx = {
  notify() { app.redraws++; }, sleep: () => new Promise(setImmediate),
  timer: { every(ms, fn) { app.timers.push(fn); }, after(ms, fn) { setImmediate(() => fn(cx)); return { cancel() {} }; } },
  spawn(fn) {
    let done = false;
    const task = Promise.resolve(fn(cx)).finally(() => { done = true; app.tasks.delete(task); });
    app.tasks.add(task);
    // As in Herdr, a cancelled task never goes on.
    return { is_done: () => done, cancel() { done = true; } };
  },
};
/** Let the running read end. */
async function settle() {
  await until(() => !store.task || store.task.is_done(), "the session read ends");
}
/** Some seconds pass, with the ticks of all panels. */
async function pass(seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    app.now += 500;
    for (const tick of app.timers) tick(cx);
    await settle();
  }
}
const reads = () => app.calls.filter(isRead);
const gitCalls = () => app.calls.filter(([command]) => command === "git");
const scans = () => app.calls.filter(([, args]) => args.includes("status"));

/** Start a read and hold one reply until the test releases it. */
async function hold(data, command = "/work.py") {
  const { exec } = app, wait = Promise.withResolvers();
  app.exec = async (...args) => {
    const reply = await exec(...args);
    if (args[1].some((arg) => arg.endsWith(command))) {
      app.exec = exec;
      await wait.promise;
    }
    return reply;
  };
  data.now(cx);
  await until(() => app.exec === exec, `waiting for ${command}`);
  return wait.resolve;
}

let repos = 0;
/** What the commands of the panel said. A change by the test clears it, because each Git command takes 10 ms. */
const answers = new Map();
/** The repositories that Git made, by their files. Each test gets a copy. */
const made = new Map();
/** A checkout with a commit from before the session, which starts at `app.now - 1 hour`. */
function checkout(files = { "a.js": "1\n", "b.js": "1\n" }) {
  const root = join(temp, `repo ${++repos}`), key = JSON.stringify(files);
  const git = (...args) => {
    answers.clear();
    return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8", env: { ...process.env, GIT_COMMITTER_DATE: git.date, GIT_AUTHOR_DATE: git.date } });
  };
  git.date = "2020-01-01T00:00:00Z";
  const write = (path, value, when) => {
    answers.clear();
    writeFileSync(join(root, path), value);
    utimesSync(join(root, path), when / 1000, when / 1000);
  };
  if (made.has(key)) cpSync(made.get(key), root, { recursive: true, preserveTimestamps: true });
  else {
    mkdirSync(root);
    git("init", "-q", "--template=");
    for (const [path, value] of Object.entries(files)) write(path, value, at(-60));
    git("add", "-A");
    git(...fixtureCommit, "first");
    made.set(key, `${root} made`);
    cpSync(root, made.get(key), { recursive: true, preserveTimestamps: true });
  }
  return { root, git, write };
}
/** `panels` are the ones of the layout beside Checks. */
function setup(root, more = {}, panels = []) {
  answers.clear();
  Object.assign(store, { key: "", work: null, tree: null, task: null, treeAt: 0, bare: false });
  globalThis[Symbol.for("herdr.repoStatus.v2")]?.clear();
  globalThis[Symbol.for("workbench-files.terminals")]?.clear();
  Object.assign(app, {
    now: at(59), redraws: 0, timers: [], tasks: new Set(), calls: [], visible: true, focused: null,
    layout: { id: "root", children: [{ id: "panel", children: [{ id: "checks" }, ...panels.map((id) => ({ id })), { id: "panel-body", hidden: true, active: "files", children: [{ id: "files" }] }] }] },
    spaces: [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }],
    panes: [{ pane: "p", terminal: "t1", tab: "t", focused: true, cwd: root, title: "✳ Invoice table", name: null, status: "idle", program: { key: "claude", name: "Claude Code", shell: false } }],
    terminals: [{ address: "t1", foreground: { pid: 72 } }], agents: [{ address: "t1", since: 1, status: "idle" }],
    reply: work({ files: [] }),
    exec: async (command, args, options = {}) => {
      app.calls.push([command, args, options]);
      if (isRead([command, args])) {
        if (app.broken) throw Error(`private ${args.at(-1)}`);
        return { code: 0, stdout: JSON.stringify(typeof app.reply === "function" ? app.reply(JSON.parse(args.at(-1))) : app.reply), stderr: "" };
      }
      const key = JSON.stringify([command, args, options.cwd]);
      if (!answers.has(key)) {
        const { status, stdout } = spawnSync(command, args, { cwd: options.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
        answers.set(key, { code: status ?? 1, stdout: stdout ?? "", stderr: "" });
      }
      return answers.get(key);
    },
    broken: false, offline: false, ...more,
  });
  return app.layout.children[0].children;
}
/** The data of one panel, as its mod gets it. */
function follow(panel, needs = { look: ({ work, tree }) => [work?.files, tree] }) {
  const data = new SessionData(panel, needs);
  data.follow(cx);
  return data;
}
async function open(root, more) {
  setup(root, more);
  const data = follow("checks");
  data.now(cx);
  await settle();
  data.now(cx);
  return data;
}
const own = (root, path, last) => edited(path, last, root);
const idOf = (data) => data.now(cx).work?.session?.id;

test("Git gives the changes since the start of the session, also those in a commit", async () => {
  const { root, git, write } = checkout({ "a.js": "1\n", "sed.js": "1\n", "gone.js": "1\n", "before.js": "1\n" });
  write("a.js", "2\n2\n", at(10));
  write("sed.js", "2\n", at(20));
  write("new file.js", "1\n", at(20));
  write("line\nbreak", "1\n", at(20));
  write("bin", "\0", at(30));
  rmSync(join(root, "gone.js"));
  utimesSync(root, at(22) / 1000, at(22) / 1000);
  git.date = `@${at(40) / 1000} +0000`;
  git("commit", "-qam", "second");
  write("before.js", "2\n", at(-5));
  const { tree } = (await open(root)).now(cx);
  assert.equal(tree.root, root);
  // A deleted file, or one with a line break in its name, has the time of its folder.
  assert.deepEqual(tree.files.map(({ path, changed }) => [path, changed]).sort(), [
    ["a.js", at(10)], ["before.js", at(-5)], ["bin", at(30)], ["gone.js", at(22)], ["line\nbreak", at(22)], ["new file.js", at(20)], ["sed.js", at(20)],
  ]);
});

test("a checkout with no commit, and a folder outside Git", async () => {
  const root = join(temp, "fresh");
  mkdirSync(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(join(root, "a.js"), "1\n");
  const files = (data) => data.now(cx).tree?.files.map(({ path }) => path);
  assert.deepEqual(files(await open(root)), ["a.js"]);
  const outside = await open(temp);
  assert.deepEqual([outside.now(cx).work.status, outside.now(cx).tree], ["ok", null]);
  // The session can edit a checkout that is not the terminal's.
  assert.deepEqual(files(await open(temp, { reply: work({ files: [own(root, "a.js", 10)] }) })), ["a.js"]);
});

test("a reason in words: only a failure is red, and the words of the helper stay", () => {
  const note = (/** @type {string} */ reason) => unknownNote({ status: "unknown", reason });
  assert.equal(note("tool").title, "Only for Claude Code and Codex");
  assert.equal(note("tool").kind, undefined, "nothing failed");
  assert.equal(note("session").kind, undefined, "a new session has no ID yet");
  assert.equal(note("unreadable").kind, "failed");
  assert.deepEqual(note("Machine offline."), { title: "Cannot read this session", text: "Machine offline.", kind: "failed" });
});

test("two sessions in one folder never mix, and a file's tab shows the last terminal", async () => {
  const { root } = checkout();
  const replies = { 72: work({ files: [] }), 73: { ...work({ files: [] }) } };
  replies[73].session.id = "two";
  const data = await open(root, { reply: ({ live }) => replies[live.pid] });
  assert.equal(idOf(data), "s");
  // The second terminal, in its own tab.
  app.terminals.push({ address: "t2", foreground: { pid: 73 } });
  app.panes.push({ ...app.panes[0], pane: "q", terminal: "t2", tab: "u", title: "Split the tests" });
  app.spaces[0].tabs = [{ id: "t", name: "1" }, { id: "u", active: true, name: "2" }];
  assert.equal(data.now(cx).work, null, "never the other session");
  await settle();
  assert.deepEqual([idOf(data), data.now(cx).target.name], ["two", "Split the tests"]);
  // A file's tab has no terminal. Focus the first one before.
  app.focused = { pane: "p" };
  data.now(cx);
  app.focused = null;
  app.panes.push({ pane: "e", mod: "workbench-editor", tab: "f", terminal: null, focused: true, name: "a.js" });
  app.spaces[0].tabs = [{ id: "t", name: "1" }, { id: "u", name: "2" }, { id: "f", active: true, name: "a.js" }];
  data.now(cx);
  await settle();
  assert.deepEqual([idOf(data), data.now(cx).target.name], ["s", "Invoice table"]);
});

test("each read gets the label of the terminal, and a label that comes later is no other terminal", async () => {
  const { root } = checkout(), asked = [], label = "claude-work:00000000-0012-0034-0056-000000000001:73";
  const data = await open(root, { reply: ({ live }) => { asked.push(live.label); return work({ files: [] }); } }), shown = data.now(cx).work;
  app.terminals[0].labels = { "workbench.session": label };
  assert.equal(data.now(cx).work, shown, "the work stays");
  data.retry(cx);
  await settle();
  assert.deepEqual(asked, ["", label]);
});

test("a slow read of the terminal before does not show", async () => {
  const { root } = checkout(), wait = Promise.withResolvers();
  setup(root);
  const { exec } = app, old = work({ files: [] });
  old.session.id = "old";
  app.exec = async (command, args, options) => {
    const reply = await exec(command, args, options);
    if (args[0].includes('"pid":72')) await wait.promise;
    return reply;
  };
  app.reply = ({ live }) => live.pid === 72 ? old : work({ files: [] });
  const data = follow("checks");
  data.now(cx);
  await cx.sleep(0);
  assert.equal(reads().length, 1, "the first read is already running");
  app.terminals = [{ address: "t1", foreground: { pid: 73 } }];
  data.now(cx);
  await settle();
  assert.equal(idOf(data), "s");
  wait.resolve();
  await until(() => reads().length >= 2, "the next session read started");
  await settle();
  assert.deepEqual([idOf(data), reads().length], ["s", 2]);
});

test("a remote space asks the helper and Git on its own machine", async () => {
  const { root, write } = checkout();
  write("a.js", "2\n", at(10));
  const data = await open(root), reason = () => data.now(cx).work.reason;
  app.panes[0].terminal = app.terminals[0].address = app.agents[0].address = "box/t1";
  app.spaces[0].machine = "box";
  app.calls = [];
  data.now(cx);
  await settle();
  const [name, , { on }] = reads()[0];
  assert.deepEqual([name, on], ["sh", "box"]);
  assert.ok(app.calls.some(([command]) => command === "sh"), "it read the times of the changed file");
  assert.ok(app.calls.every(([, , options]) => options.on === "box"));
  app.panes[0].cwd = "/elsewhere";
  app.reply = { error: "An account changed." };
  data.now(cx);
  await settle();
  assert.equal(reason(), "An account changed.");
  // An error can quote the request, so nobody sees it.
  app.broken = true;
  data.retry(cx);
  await settle();
  assert.equal(reason(), "Session history is unavailable.");
  // A failure is not a reason for a read on a timer, but a machine that comes back is.
  await pass(4);
  app.calls = [];
  await pass(40);
  assert.deepEqual(reads(), []);
  Object.assign(app, { broken: false, offline: true });
  await pass(4);
  assert.equal(reason(), "Machine offline.");
  Object.assign(app, { offline: false, reply: work({ files: [] }) });
  await pass(4);
  assert.ok(reads().length >= 1);
  assert.equal(data.now(cx).work.status, "ok");
});

test("with no agent, nothing is read", async () => {
  const { root } = checkout(), data = await open(root);
  assert.ok(app.calls.length > 0);
  app.panes[0].program = { key: "shell", name: "zsh", shell: true };
  assert.deepEqual([data.now(cx).target, data.now(cx).work, data.now(cx).tree], [null, null, null]);
  app.panes = [];
  app.calls = [];
  assert.equal(data.now(cx).target, null);
  await pass(20);
  assert.deepEqual(app.calls, []);
});

test("no read starts for a hidden panel or window", async () => {
  const { root } = checkout();
  setup(root);
  app.panes[0].status = "working";
  for (const hide of [() => { app.layout.children[0].hidden = true; }, () => { app.layout.children[0] = { id: "panel", children: [{ id: "checks", hidden: true }] }; }, () => { app.visible = false; }]) {
    const layout = structuredClone(app.layout);
    hide();
    follow("checks").now(cx);
    await pass(3);
    const looks = counted("spaces");
    await pass(30);
    assert.deepEqual([app.calls, looks()], [[], 0], "it does not even look for the session");
    Object.assign(app, { layout, visible: true, timers: [] });
  }
  follow("checks");
  await pass(3);
  assert.ok(reads().length > 0, "the same panel reads when it shows");
});

test("what is no panel of the layout says itself whether it shows", async () => {
  setup("/repo");
  let shows = false;
  const data = new SessionData("artifacts", { tree: false, visible: () => shows });
  data.now(cx);
  await settle();
  assert.equal(reads().length, 0);
  shows = true;
  data.now(cx);
  await settle();
  assert.equal(reads().length, 1);
});

test("a working session has at most one read each 2 s, and one at rest has none", async () => {
  const { root, write } = checkout();
  const data = await open(root);
  app.panes[0].status = "working";
  app.calls = [];
  await pass(20);
  assert.ok(reads().length >= 9 && reads().length <= 10, `${reads().length} reads in 20 s`);
  assert.ok(scans().length <= 3, `${scans().length} Git scans with no news`);
  // It ends. The last records can come a little later.
  Object.assign(app.panes[0], { status: "idle" });
  app.agents = [{ address: "t1", since: 2 }];
  app.calls = [];
  app.reply = { ...work({ files: [own(root, "a.js", 10)] }) };
  await pass(4);
  assert.ok(reads().length >= 1 && reads().length <= 2, `${reads().length} reads after the end`);
  app.calls = [];
  data.now(cx);
  app.redraws = 0;
  await pass(60);
  assert.deepEqual([reads().length, app.redraws], [0, 0]);
  assert.ok(scans().length <= 6, `${scans().length} Git scans in a minute`);
  // A change from elsewhere shows, but the session did not change.
  write("b.js", "x\n", at(50));
  await pass(11);
  assert.deepEqual([reads().length, app.redraws > 0], [0, true]);
  assert.deepEqual(data.now(cx).tree.files.map(({ path }) => path), ["b.js"]);
  // An agent still at work can have made it.
  app.reply.agents = [agent("worker", 50, null, "running")];
  app.agents = [{ address: "t1", since: 3 }];
  await pass(5);
  app.calls = [];
  write("b.js", "y\ny\n", at(55));
  await pass(13);
  assert.ok(reads().length >= 1);
  // With no report of a status, a change in the checkout can come from the session.
  await pass(5);
  app.reply.agents = [];
  app.panes[0].status = null;
  app.agents = [];
  await pass(5);
  app.calls = [];
  await pass(30);
  assert.deepEqual(reads(), []);
  write("b.js", "z\n", at(56));
  await pass(13);
  assert.ok(reads().length >= 1);
  // A new session in the same terminal, as after /clear.
  await pass(5);
  app.calls = [];
  app.panes[0].title = "✳ Claude Code";
  app.reply = work({ files: [] });
  app.reply.session.id = "new";
  await pass(3);
  assert.ok(reads().length >= 1);
  assert.equal(idOf(data), "new");
});

test("a later time alone draws nothing and starts no Git, and the end of a command or an agent does only the second", async () => {
  const { root } = checkout();
  setup(root, {}, ["artifacts"]);
  app.panes[0].status = "working";
  app.reply = work({ files: [own(root, "a.js", 10)] });
  // Each answer can have a later time.
  const steps = [];
  const { reply } = app;
  app.reply = () => ({ ...reply, session: { ...reply.session, end: app.now }, steps: [...steps, { kind: "tool", at: app.now, end: app.now, state: "done" }] });
  const both = [follow("checks"), follow("artifacts", { tree: false })];
  await pass(5);
  for (const data of both) data.now(cx);
  Object.assign(app, { calls: [], redraws: 0 });
  await pass(60);
  assert.equal(app.redraws, 0);
  assert.ok(reads().length > 25, "Checks shows, so the work is read");
  assert.ok(scans().length <= 6, `${scans().length} Git scans in a minute with no news`);
  // The poll after 10 s would also look, so wait until just after one.
  await pass(1);
  while (!scans().length) await pass(0.5);
  Object.assign(app, { calls: [], redraws: 0 });
  steps.push(step(58, 59));
  await pass(2.5);
  assert.deepEqual([app.redraws, scans().length], [0, 1], "a command ended");
  Object.assign(app, { calls: [] });
  reply.agents = [agent("worker", 50, 58)];
  await pass(2.5);
  assert.deepEqual([app.redraws, scans().length], [0, 1], "an agent ended");
  Object.assign(app, { calls: [] });
  steps.push(step(59, null));
  reply.agents[0].runs.push(...agent("worker", 59, null, "running").runs);
  await pass(2.5);
  assert.deepEqual([app.redraws, scans().length], [0, 0], "a command and an agent began");
});

test("a slow read gets a longer rest", async () => {
  const { root } = checkout();
  setup(root);
  const { exec } = app;
  app.exec = (...args) => { if (isRead(args)) app.now += 3000; return exec(...args); };
  app.panes[0].status = "working";
  follow("checks");
  await pass(1);
  const first = reads().length;
  await pass(14);
  assert.deepEqual([first, reads().length], [1, 1]);
  await pass(2);
  assert.equal(reads().length, 2);
});

test("two panels share one read and its result", async () => {
  const { root } = checkout();
  const [checks] = setup(root, {}, ["other"]);
  app.panes[0].status = "working";
  const both = ["checks", "other"].map((id) => follow(id));
  for (const data of both) data.now(cx);
  await settle();
  assert.equal(reads().length, 1);
  assert.equal(both[0].now(cx).work, both[1].now(cx).work);
  app.calls = [];
  await pass(10);
  assert.ok(reads().length <= 5, `${reads().length} reads in 10 s`);
  // The panel that did not read redraws too.
  app.reply = work({ files: [own(root, "a.js", 20)] });
  app.redraws = 0;
  await pass(2.5);
  assert.ok(app.redraws >= 2);
  // One hides, and the other goes on.
  checks.hidden = true;
  app.calls = [];
  await pass(10);
  assert.ok(reads().length >= 4);
});

test("only a panel that needs the checkout starts Git, and it never shows the work without it", async () => {
  const { root } = checkout();
  const [panel] = setup(root, {}, ["other"]);
  panel.hidden = true;
  const checks = follow("checks"), other = follow("other", { tree: false });
  await pass(30);
  assert.deepEqual([other.now(cx).work.status, reads().length > 0, scans()], ["ok", true, []]);
  assert.ok(reads().length <= 2, "it knows which session this is");
  // The user opens Checks: the work waits for the look at the checkout.
  panel.hidden = false;
  app.calls = [];
  assert.equal(checks.now(cx).work, null);
  await settle();
  const { work: shown, tree: found } = checks.now(cx);
  assert.deepEqual([shown.status, found.root, reads().length], ["ok", root, 0], "the session is not read again");
  assert.ok(scans().length > 0);
  // It closes again, and the session goes on.
  panel.hidden = true;
  await pass(3);
  app.calls = [];
  app.panes[0].status = "working";
  await pass(20);
  app.reply = work({ files: [own(root, "a.js", 20)] });
  assert.deepEqual([reads().length <= 2, scans()], [true, []], "the terminal changed, and then only its work");
  panel.hidden = false;
  assert.equal(checks.now(cx).work, null, "no old look at the checkout with the new work");
  await settle();
  assert.deepEqual(checks.now(cx).work.files, app.reply.files, "it does not wait for the next read");
});

test("outside Git, Checks opened after Artifacts shows the work at once", async () => {
  const root = join(temp, `plain ${++repos}`);
  mkdirSync(root);
  const [panel] = setup(root, {}, ["other"]);
  panel.hidden = true;
  follow("other", { tree: false });
  await pass(10);
  panel.hidden = false;
  const checks = follow("checks");
  assert.equal(checks.now(cx).work, null);
  app.redraws = 0;
  await pass(1);
  assert.ok(app.redraws > 0, "it draws again");
  assert.equal(checks.now(cx).work.status, "ok");
});

test("the session is read again if its agent changed files while no panel needed the checkout", async () => {
  const { root, write } = checkout();
  const [panel] = setup(root, {}, ["other"]);
  panel.hidden = true;
  app.reply = work({ files: [], agents: [agent("worker", 50, null, "running")] });
  const checks = follow("checks");
  follow("other", { tree: false });
  await pass(10);
  write("b.js", "new\n", at(58));
  app.reply = { ...app.reply, files: [own(root, "b.js", 58)] };
  panel.hidden = false;
  await pass(6);
  assert.deepEqual(checks.now(cx).work.files.map(({ path }) => path), [join(root, "b.js")]);
});

test("a read that a closed panel started and did not end runs again", async () => {
  const { root } = checkout();
  setup(root, {}, ["other"]);
  follow("checks");
  const { exec } = app;
  await pass(5);
  // The session ends its work, and its last record comes just after that. The read that would show it is the last one.
  app.agents = [{ address: "t1", since: 2, status: "idle" }];
  await pass(1);
  app.reply = work({ files: [], agents: [agent("worker", 20)] });
  app.exec = (...args) => isRead(args) ? (app.calls.push(args), new Promise(() => {})) : exec(...args);
  app.calls = [];
  for (let i = 0; i < 6; i++) { app.now += 500; app.timers[0](cx); }
  await cx.sleep(0);
  assert.equal(reads().length, 1);
  // Herdr ends the tasks of a panel that closes.
  store.task.cancel();
  Object.assign(app, { exec, timers: [], calls: [] });
  app.now += 60_000;
  const other = follow("other");
  await pass(3);
  assert.equal(other.now(cx).work.agents.length, 1);
  app.calls = [];
  await pass(60);
  assert.deepEqual(reads(), [], "a read that ended does not run again");
});

test("a draw starts no reader and closing the panel before dispatch cancels the read", async () => {
  const panels = setup(checkout().root), data = follow("checks");
  data.now(cx);
  assert.equal(reads().length, 0);
  panels[0].hidden = true;
  await settle();
  assert.equal(reads().length, 0);
  panels[0].hidden = false;
  data.now(cx);
  await settle();
  assert.equal(reads().length, 1);
});

test("going away and back cannot publish an earlier answer for the same terminal", async () => {
  const wait = Promise.withResolvers();
  setup(checkout().root);
  const data = follow("checks", { tree: false }), { exec } = app;
  app.exec = () => wait.promise;
  data.now(cx);
  await cx.sleep(0);
  app.exec = exec;
  app.terminals[0].foreground.pid++;
  data.now(cx);
  app.terminals[0].foreground.pid--;
  data.now(cx);
  await settle();
  assert.equal(idOf(data), "s");
  wait.resolve({ code: 0, stdout: JSON.stringify({ status: "unknown", reason: "late failure" }) });
  await Promise.all(app.tasks);
  assert.equal(idOf(data), "s");
});

test("a visit to a shell tab retires a held read even when the user returns to the same terminal", async () => {
  setup(checkout().root, { reply: { status: "unknown", reason: "late failure" } });
  const data = follow("checks"), release = await hold(data);
  const [tab] = app.spaces[0].tabs;
  app.panes.push({ ...app.panes[0], pane: "q", terminal: "t2", tab: "u", program: { key: "shell", shell: true } });
  app.spaces[0].tabs = [{ ...tab, active: false }, { id: "u", active: true }];
  app.now += 3000;
  assert.equal(data.now(cx).target, null);
  app.spaces[0].tabs = [tab];
  app.now += 3000;
  app.reply = work({ files: [] });
  data.now(cx);
  await cx.sleep(0);
  const started = reads().length;
  release();
  await Promise.all(app.tasks);
  assert.deepEqual([started, idOf(data)], [2, "s"]);
  app.reply.session.id = "new";
  await pass(3);
  assert.equal(idOf(data), "new", "the late failure did not delay the next read");
});

for (const hidden of ["panel", "window"]) test(`hiding the ${hidden} during a session read prevents the checkout scan`, async () => {
  const { root } = checkout(), [panel] = setup(root);
  const data = follow("checks"), release = await hold(data);
  if (hidden === "panel") panel.hidden = true;
  else app.visible = false;
  app.now += 5000;
  release();
  await settle();
  assert.deepEqual([gitCalls().length, scans().length], [0, 0]);
  panel.hidden = false;
  app.visible = true;
  data.now(cx);
  await settle();
  assert.deepEqual([idOf(data), data.now(cx).tree?.root, scans().length], ["s", root, 1]);
});

test("a terminal change before the next tick stops a held read before Git", async () => {
  setup(checkout().root);
  const data = follow("checks"), release = await hold(data);
  app.terminals[0].foreground.pid++;
  release();
  await settle();
  assert.deepEqual([gitCalls().length, store.work], [0, null]);
  data.now(cx);
  await settle();
  assert.equal(idOf(data), "s");
});

for (const step of ["rev-parse", "diff"]) test(`a hidden panel starts no more commands after git ${step}`, async () => {
  const { root, write } = checkout(), [panel] = setup(root);
  write("a.js", "2\n", at(10));
  const data = follow("checks"), release = await hold(data, step);
  const count = app.calls.length;
  panel.hidden = true;
  release();
  await settle();
  assert.equal(app.calls.length - count, 0);
  panel.hidden = false;
  await pass(3);
  assert.equal(data.now(cx).tree?.root, root);
});

test("reopening Checks resumes an interrupted checkout poll before the session reader can run again", async () => {
  const { root, write } = checkout();
  const reply = work({ files: [], steps: [{ ...step(58, null), names: "format a.js" }] });
  const checks = await open(root, { reply }), [panel] = app.layout.children[0].children;
  await pass(3);
  const changes = ({ tree }) => tree.files.filter(({ changed }) => changed > at(59)).map(({ path }) => path);
  assert.deepEqual(changes(checks.now(cx)), []);
  app.calls = [];
  app.now += 10000;
  write("a.js", "2\n", app.now);
  const release = await hold(checks, "rev-parse");
  panel.hidden = true;
  app.now += 5000;
  release();
  await settle();
  assert.equal(scans().length, 0);
  panel.hidden = false;
  assert.equal(checks.now(cx).work, null, "Checks waits for the missed scan");
  await settle();
  assert.deepEqual([scans().length, changes(checks.now(cx))], [1, ["a.js"]]);
  await pass(24.5);
  assert.equal(reads().length, 0, "only Git runs during the rest after a slow read");
  await pass(0.5);
  assert.equal(reads().length, 1, "the running command can have changed the session too");
});

test("hiding Checks during the shared scan delay prevents git status", async (t) => {
  const { root } = checkout(), [panel] = setup(root), data = follow("checks");
  const { sleep } = cx;
  const delay = t.mock.method(cx, "sleep", async (ms) => {
    await sleep(ms);
    if (ms === 25) panel.hidden = true;
  });
  data.now(cx);
  await settle();
  await Promise.all(app.tasks);
  assert.equal(panel.hidden, true);
  assert.equal(scans().length, 0);
  delay.mock.restore();
  panel.hidden = false;
  await pass(3);
  assert.equal(data.now(cx).tree?.root, root);
});

test("waiting on git status does not repeatedly look up the shown terminal", async () => {
  setup(checkout().root);
  const data = follow("checks"), release = await hold(data, "status");
  const looks = counted("spaces");
  for (let i = 0; i < 5; i++) await cx.sleep(0);
  assert.equal(looks(), 0);
  release();
  await settle();
  assert.equal(idOf(data), "s");
});

for (const step of ["/work.py", "rev-parse"]) test(`Artifacts keeps the shared session when Checks closes during ${step}`, async () => {
  const { root } = checkout(), [panel] = setup(root, {}, ["artifacts"]);
  const checks = follow("checks"), artifacts = follow("artifacts", { tree: false });
  const held = hold(artifacts, step);
  checks.now(cx);
  const release = await held, count = gitCalls().length;
  panel.hidden = true;
  release();
  await settle();
  assert.deepEqual([idOf(artifacts), gitCalls().length], ["s", count]);
  panel.hidden = false;
  checks.now(cx);
  await settle();
  assert.deepEqual([checks.now(cx).tree?.root, reads().length], [root, 1], "Checks reuses the session that Artifacts just read");
});
