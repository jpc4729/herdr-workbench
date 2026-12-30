#!/usr/bin/env node
// The Checks panel, with real Git and a fake reader of the session.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { FIELDS } from "../../../../herdr-app/shared/pr.js";
import { everythingPrompt, recipePrompt, reviewPrompt } from "../../../../herdr-app/mods/checks/prompts.js";
import { at, edited, agent, testRun, step, work, tree, changed, A, pull, ran } from "../../support/checks.mjs";
import { all, drawsAsHerdr, fakeHerdr, fakeStorage, find as findIn, focusHandle, inputState, takeKeyboard, text } from "../../support/herdr.mjs";
import { scratch as temp } from "../../support/scratch.mjs";

const repo = new URL("../../../../", import.meta.url), mods = new URL("herdr-app/mods/", repo);

const app = {};
fakeHerdr(app, {
  // The box to edit a recipe says to `app` that it has the keyboard.
  TextareaState: { new: (options) => { const state = inputState(options); return Object.assign(state, { focus() { takeKeyboard(); app.keyboard = state; } }); } },
  theme: () => ({ foreground: "ink", muted: "muted", selected: "selected" }), home: () => "/home/me", appHome: () => app.home,
  spaces: () => { app.looks++; return app.spaces; }, machines: () => [{ name: null, layout: "ready" }, { name: "box", layout: app.offline ? "unavailable" : "ready" }],
  run: (name, args) => {
    if (name === "tab.new") { // the tab of a file opens, with its key as the name
      const { path, on } = args.props;
      app.tabs.push(args);
      return void app.panes.push({ pane: `e${app.tabs.length}`, tab: "e", mod: "workbench-editor", name: `${path.split("/").pop()} · ${on ? `${on}:` : ""}${path}` });
    }
    if (/^(tab|pane)\./.test(name)) return;
    const find = (node) => node.id === (args.id ?? args.stack) ? node : node.children?.map(find).find(Boolean);
    const node = find(app.layout);
    if (name === "layout.select") node.active = args.child;
    else node.hidden = name === "layout.hide";
  },
});
const kept = fakeStorage();
localStorage.flush = async () => { app.flushed = new Map(kept); };
const { default: Panel } = await import(new URL("checks/main.js", mods));
drawsAsHerdr(Panel);
const { alarm } = await import(new URL("checks/parts.js", mods));
const { SessionData } = await import(new URL("../shared/session.js", mods));
const { openPanel, togglePanel } = await import(new URL("../shared/panels.js", mods));
const store = globalThis[Symbol.for("workbench-checks.session.v1")];

const find = (view, id) => findIn(view.render(cx), id);
const realNow = Date.now;
Date.now = () => app.now ?? realNow();

const cx = {
  notify() { app.redraws++; }, stop_propagation() {},
  // The look for new claims never ends, so it does not keep the test alive.
  sleep: (ms) => new Promise((resolve) => ms < 1000 ? setImmediate(resolve) : setTimeout(resolve, 1).unref()),
  focus_handle: () => focusHandle(app),
  timer: { every(ms, fn) { app.timers.push(fn); }, after(ms, fn) { setImmediate(() => fn(cx)); return { cancel() {} }; } },
  open_url(url) { app.opened.push(url); },
  spawn(fn) {
    let done = false;
    const task = Promise.resolve(fn(cx)).finally(() => { done = true; app.tasks.delete(task); });
    app.tasks.add(task);
    // As in Herdr, a cancelled task never goes on.
    return { is_done: () => done, cancel() { done = true; } };
  },
};
/** Let the running reads end. The loops that wait for a command never do. */
async function settle() {
  for (let i = 0; i < 2000 && store.task && !store.task.is_done(); i++) await new Promise((resolve) => setTimeout(resolve, 2));
  assert.ok(!store.task || store.task.is_done(), "the read ends");
}
/** Some seconds pass, with the ticks of all panels. */
async function pass(seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    app.now += 500;
    for (const tick of app.timers) tick(cx);
    await settle();
  }
}
const reads = () => app.calls.filter(([command]) => command.endsWith("workbench-search"));
const scans = () => app.calls.filter(([, args]) => args.includes("status"));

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
    git("commit", "-qm", "first");
    made.set(key, `${root} made`);
    cpSync(root, made.get(key), { recursive: true, preserveTimestamps: true });
  }
  return { root, git, write };
}
function setup(root, more = {}) {
  answers.clear();
  Object.assign(store, { key: "", work: null, tree: null, task: null, treeAt: 0, bare: false });
  store.pulls.clear();
  globalThis[Symbol.for("workbench-checks.sends.v1")].clear();
  globalThis[Symbol.for("herdr.repoStatus.v2")]?.clear();
  globalThis[Symbol.for("workbench-files.terminals")]?.clear();
  kept.clear();
  Object.assign(app, {
    home: join(mkdtempSync(join(temp, "private root-")), "herdr-app"),
    read: async (path) => existsSync(path) ? readFileSync(path, "utf8") : null,
    write: async (path, text, expected) => {
      if (await app.read(path) !== expected) throw Error("stale");
      writeFileSync(path, text);
    },
    now: at(59), checking: false, shared: {}, redraws: 0, looks: 0, timers: [], tasks: new Set(), calls: [], keyboard: null, revealed: null, visible: true, focused: null, view: { width: 400, height: 9000 },
    layout: { id: "root", children: [{ id: "panel", children: [{ id: "checks" }, { id: "panel-body", hidden: true, active: "files", children: [{ id: "files" }, { id: "sharpen" }] }] }] },
    spaces: [{ id: "s", active: true, machine: null, tabs: [{ id: "t", active: true, name: "1", named: false }] }],
    panes: [{ pane: "p", terminal: "t1", tab: "t", focused: true, cwd: root, title: "✳ Invoice table", name: null, status: "idle", program: { key: "claude", name: "Claude Code", shell: false } }],
    terminals: [{ address: "t1", foreground: { pid: 72 } }], agents: [{ address: "t1", since: 1, status: "idle" }], sent: [], opened: [], tabs: [], notices: [], pulls: [],
    hc: async (args) => { app.sent.push(args); return { code: 0, stdout: "", stderr: "" }; },
    gh: async () => ({ code: 0, stdout: JSON.stringify(app.pulls), stderr: "" }),
    reply: work({ files: [] }),
    exec: async (command, args, options = {}) => {
      app.calls.push([command, args, options]);
      if (command.endsWith("workbench-search")) {
        if (app.broken) throw Error(`private ${args[0]}`);
        return { code: 0, stdout: JSON.stringify(typeof app.reply === "function" ? app.reply(JSON.parse(args[0])) : app.reply), stderr: "" };
      }
      if (command === "gh") return app.gh();
      const key = JSON.stringify([command, args, options.cwd]);
      if (!answers.has(key)) {
        const { status, stdout } = spawnSync(command, args, { cwd: options.cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
        answers.set(key, { code: status ?? 1, stdout: stdout ?? "", stderr: "" });
      }
      return answers.get(key);
    },
    broken: false, offline: false, ...more,
  });
  mkdirSync(app.home);
}
async function open(root, more) {
  setup(root, more);
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  await settle();
  view.render(cx);
  return view;
}
const own = (root, path, last, added = 40, removed = 0) => edited(path, last, added, removed, root);
/** The calls to GitHub, after the last one ended. */
async function github() {
  for (let i = 0; i < 200 && [...store.pulls.values()].some(({ pull }) => pull.state === "reading"); i++) await new Promise((resolve) => setTimeout(resolve, 2));
  return app.calls.filter(([command]) => command === "gh");
}
/** A checkout of a branch on GitHub, with a session that did 40 lines. */
async function branch(more = {}) {
  const { root, git, write } = checkout();
  git("checkout", "-qb", "feat/x");
  git("remote", "add", "origin", "git@github.com:KIT/aspen.git");
  write("a.js", "1\n".repeat(41), at(10));
  const commit = git("rev-parse", "HEAD").trim();
  const view = await open(root, { reply: work({ files: [own(root, "a.js", 10)] }), pulls: [pull({ headRefOid: commit })], ...more });
  await github();
  return { view, git, commit, root };
}
/** Let what a click started end. */
const sent = () => new Promise((resolve) => setTimeout(resolve, 5));
const click = (view, id) => { const node = find(view, id); if (!node.$disabled) node.$on_click({}, cx); };
const row = (view, id) => text(find(view, `check-${id}`));

test("the verify recipe: the session writes the first one, and the user edits it here", async () => {
  const { root, git } = checkout(), view = await open(root), words = () => row(view, "recipe");
  const file = join(app.home, "data/verify-recipes", `${encodeURIComponent(join(root, ".git"))}.md`);
  await sent();
  assert.match(words(), /^Verify recipe None for this repository .* Edit Write recipe$/);
  click(view, "recipe-action");
  await sent();
  assert.deepEqual(app.sent.map((args) => args.at(-1)), [recipePrompt(root)]);
  // The agent saves it with the script of the skill, and the news of the session shows it.
  const script = join(app.home, "../skills/verify-recipe/scripts/recipe.py");
  mkdirSync(dirname(script), { recursive: true });
  copyFileSync(new URL("skills/verify-recipe/scripts/recipe.py", repo), script);
  const recipe = (...args) => execFileSync("python3", ["-I", script, ...args], { cwd: root, input: "1. Start it.\n", encoding: "utf8" });
  recipe("save");
  assert.ok(existsSync(file), "the panel and the script name the same file");
  const news = async () => { store.version++; view.render(cx); await sent(); };
  await news();
  assert.match(words(), /Saved for this repository .* Edit$/);
  // Edit and save.
  click(view, "recipe-edit");
  const input = app.keyboard;
  assert.equal(input.value(), "1. Start it.\n");
  assert.equal(find(view, "checks-list"), undefined);
  assert.ok(find(view, "recipe-save").$disabled, "nothing to save");
  view.render(cx).$on_key_down({ key: "down" }, cx);
  input.type("1. Start mine.\n", cx);
  click(view, "recipe-save");
  await sent();
  assert.deepEqual([recipe("show"), input.released, kept.size, app.keyboard === view.handle], ["1. Start mine.\n", true, 0, true]);
  assert.match(words(), /Saved for this repository/);
  assert.equal(git("status", "--porcelain"), "", "nothing in the repository");
});

test("the verify recipe: it is of the checkout that the panel shows, also with no commit there", async () => {
  const { root } = checkout(), fresh = join(temp, 'fresh "recipe"');
  mkdirSync(fresh);
  execFileSync("git", ["init", "-q"], { cwd: fresh });
  writeFileSync(join(fresh, "a.js"), "1\n");
  // The terminal is in one repository, and the session edited only the other one.
  const view = await open(root, { reply: work({ files: [own(fresh, "a.js", 10)] }) });
  await sent();
  assert.match(row(view, "recipe"), /None for this repository .* Edit Write recipe$/);
  assert.ok(view.recipe.path.endsWith(`${encodeURIComponent(join(fresh, ".git"))}.md`));
  click(view, "recipe-action");
  await sent();
  assert.ok(app.sent[0].at(-1).includes(`in the folder ${JSON.stringify(fresh)}`));
});

test("the verify recipe: two windows keep their own edits", async () => {
  const { root } = checkout(), one = await open(root), two = new Panel();
  two.init({}, cx);
  two.render(cx);
  await sent();
  const edit = (view, text) => {
    click(view, "recipe-edit");
    const input = app.keyboard;
    if (text) input.type(text, cx);
    return input;
  };
  const texts = () => [...kept.values()].map((raw) => JSON.parse(raw).text).sort();
  // A window with no edits closes, and the other one keeps its own.
  edit(two);
  edit(one, "one");
  click(two, "recipe-close");
  assert.deepEqual(texts(), ["one"]);
  // The second window starts from that draft, and drops its copy. The first one still has its text.
  two.render(cx);
  await sent();
  assert.equal(edit(two).value(), "one");
  app.keyboard.type("two", cx);
  await one.close();
  assert.deepEqual(texts(), ["one", "two"]);
  assert.deepEqual(app.flushed, kept, "a quit waits for the disk");
  // A save takes only its own edits, and nobody can discard them while it runs.
  click(two, "recipe-save");
  assert.ok(find(two, "recipe-close").$disabled);
  await sent();
  assert.deepEqual(texts(), ["one"]);
  assert.match(row(two, "recipe"), /Saved for this repository .* Your last edits are not saved/);
  assert.equal(edit(two).value(), "one");
  click(two, "recipe-close");
  assert.deepEqual(texts(), []);
});

test("the verify recipe: no edit gets lost", async () => {
  const { root } = checkout(), other = checkout().root, view = await open(root);
  const folder = join(app.home, "data/verify-recipes"), file = join(folder, `${encodeURIComponent(join(root, ".git"))}.md`);
  const news = async () => { store.version++; view.render(cx); await sent(); };
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, "old");
  await news();
  click(view, "recipe-edit");
  app.keyboard.type("mine", cx);
  // Another session does not change the open editor.
  app.panes[0].cwd = other;
  view.render(cx);
  await settle();
  assert.match(text(find(view, "recipe-editor")), new RegExp(`Verify recipe for ${root.split("/").pop()}`));
  app.panes[0].cwd = root;
  view.render(cx);
  await settle();
  // Escape keeps the edits, and so does a panel that closes.
  view.render(cx).$on_key_down({ key: "escape" }, cx);
  await news();
  assert.match(row(view, "recipe"), /Your last edits are not saved/);
  click(view, "recipe-edit");
  view.close();
  const next = new Panel();
  next.init({}, cx);
  next.render(cx);
  await sent();
  click(next, "recipe-edit");
  assert.equal(app.keyboard.value(), "mine");
  // An agent changed the file: the first save says so, and the second one replaces it.
  writeFileSync(file, "agent");
  click(next, "recipe-save");
  await sent();
  assert.match(text(find(next, "recipe-error")), /changed on disk/);
  assert.deepEqual([readFileSync(file, "utf8"), app.keyboard.value()], ["agent", "mine"]);
  click(next, "recipe-save");
  await sent();
  assert.deepEqual([readFileSync(file, "utf8"), kept.size], ["mine", 0]);
  // Discard drops the edits.
  store.version++;
  next.render(cx);
  await sent();
  click(next, "recipe-edit");
  app.keyboard.type("bad", cx);
  click(next, "recipe-close");
  assert.deepEqual([readFileSync(file, "utf8"), kept.size], ["mine", 0]);
  // The script cannot reach another machine.
  app.panes[0].terminal = app.terminals[0].address = app.agents[0].address = "box/t1";
  next.render(cx);
  await settle();
  assert.match(row(next, "recipe"), /Only for sessions on this Mac/);
});

test("the rows match the record, and the header names the session, its files and lines", async () => {
  const { root, write } = checkout();
  write("a.js", "1\n".repeat(41), at(10));
  const view = await open(root, { reply: work({ files: [own(root, "a.js", 10)], agents: [agent("reviewer", 5)], tests: [testRun(20, 0, { folder: root })] }) });
  assert.match(text(find(view, "checks")), /^Checks 1 file, \+40 −0 Invoice table Review Not reviewed since the last edit .* Tests Passed at 10:21, after the last edit cargo test Pull request .* Changed files By this session 1 · Hide a\.js \+40 −0 Activity .* Claims None yet .* Save proof All checks .* Verify recipe /);
  // The words say the state, and a screen reader gets all of them.
  for (const node of all(view.render(cx)).filter((node) => String(node.$id).startsWith("check-"))) {
    assert.equal(node.$role, "list_item");
    assert.ok(node.$accessibility_label.includes(text(node.kids[0].kids[1])), node.$accessibility_label);
  }
  // The color only repeats a gap.
  assert.deepEqual(["review", "tests"].map((id) => find(view, `check-${id}`).kids[0].kids[1].$text_color), [alarm({}), "muted"]);
  assert.deepEqual(JSON.parse(reads()[0][1][0]), { op: "work", live: { tool: "claude", pid: 72, cwd: root } });
});

test("Git gives the changes since the start of the session, also those in a commit", async () => {
  const { root, git, write } = checkout({ "a.js": "1\n", "sed.js": "1\n", "gone.js": "1\n", "before.js": "1\n" });
  write("a.js", "2\n2\n", at(10));
  write("sed.js", "2\n", at(20));
  write("new file.js", "1\n", at(20));
  write("line\nbreak", "1\n", at(20));
  write("bin", "\0", at(30));
  rmSync(join(root, "gone.js"));
  utimesSync(root, at(20) / 1000, at(20) / 1000);
  git.date = `@${at(40) / 1000} +0000`;
  git("commit", "-qam", "second");
  write("before.js", "2\n", at(-5));
  const reply = work({ files: [own(root, "a.js", 10)], steps: [step(19, 21)], agents: [agent("reviewer", 15)], tests: [testRun(25, 0, { folder: root })] });
  const view = await open(root, { reply });
  const { files, rows } = view.result.checks;
  assert.deepEqual(files.map(({ path, added, removed, source }) => [path, added, removed, source]).sort(), [
    ["a.js", 2, 1, "session"], ["before.js", 1, 1, "outside"], ["bin", null, null, "outside"], ["gone.js", 0, 1, "unknown"],
    ["line\nbreak", null, null, "unknown"], ["new file.js", null, null, "unknown"], ["sed.js", 1, 1, "unknown"],
  ]);
  // The commit does not hide what a command changed after the review.
  assert.deepEqual(rows.map(({ id, state }) => [id, state]), [["review", "old"], ["tests", "done"]]);
  const content = text(find(view, "checks-list"));
  assert.match(content, /Source unknown 4 · Hide.*Outside this session 2 · Show Activity /s);
  assert.ok(!content.includes("before.js"), "the files of others start folded");
  find(view, "files-outside").$on_click({}, cx);
  assert.ok(text(find(view, "checks-list")).includes("before.js"));
  // Each control has a name.
  for (const node of all(view.render(cx)).filter((node) => node.$on_click)) assert.ok(node.$accessibility_label, node.$id);
});

test("a test in a checkout inside this one does not count, also with no edits there", async () => {
  const { root, git, write } = checkout();
  write("a.js", "2\n", at(10));
  git("worktree", "add", "-qb", "nested", ".wt/x y");
  mkdirSync(join(root, ".wt/x y/cli"));
  mkdirSync(join(root, "cli"));
  /** @param {string} folder */
  const ran = async (folder) => row(await open(root, { reply: work({ files: [own(root, "a.js", 10)], tests: [testRun(20, 0, { folder })] }) }), "tests");
  for (const folder of [".wt/x y", ".wt/x y/cli"]) assert.match(await ran(join(root, folder)), /Not run yet/, folder);
  for (const folder of [root, join(root, "cli"), join(root, ".wt")]) assert.match(await ran(folder), /Passed at 10:21/, folder);
});

test("a checkout with no commit, and a folder outside Git", async () => {
  const root = join(temp, "fresh");
  mkdirSync(root);
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(join(root, "a.js"), "1\n");
  let view = await open(root, { reply: work({ files: [own(root, "a.js", 10, 3)] }) });
  assert.match(row(view, "review"), /Not reviewed yet/);
  view = await open(temp, { reply: work({ files: [] }) });
  assert.match(row(view, "review"), /Unknown Checks needs a Git checkout/);
  // The session can edit a checkout that is not the terminal's.
  view = await open(temp, { reply: work({ files: [own(root, "a.js", 10, 3)] }) });
  assert.match(row(view, "review"), /Not reviewed yet/);
});

test("two sessions in one folder show only their own checks, and a file's tab the last terminal", async () => {
  const { root, write } = checkout();
  write("a.js", "1\n".repeat(50), at(10));
  write("b.js", "1\n".repeat(50), at(12));
  const replies = { 72: work({ files: [own(root, "a.js", 10)], agents: [agent("reviewer", 11)] }), 73: work({ files: [own(root, "b.js", 12)], tests: [testRun(20, 1, { folder: root })] }) };
  const view = await open(root, { reply: ({ live }) => replies[live.pid] });
  const one = [["tests", "missing"], ["review", "done"]], states = () => view.result.checks.rows.map(({ id, state }) => [id, state]);
  assert.deepEqual(states(), one);
  // The second terminal, in its own tab.
  app.terminals.push({ address: "t2", foreground: { pid: 73 } });
  app.panes.push({ ...app.panes[0], pane: "q", terminal: "t2", tab: "u", title: "Split the tests" });
  app.spaces[0].tabs = [{ id: "t", name: "1" }, { id: "u", active: true, name: "2" }];
  assert.equal(text(find(view, "checks-list")), "Reading the session…", "never the checks of the other session");
  await settle();
  view.render(cx);
  assert.equal(text(find(view, "checks-session")), "Split the tests");
  assert.deepEqual(states(), [["tests", "failed"], ["review", "missing"]]);
  // A file's tab has no terminal. Focus the first one before.
  app.focused = { pane: "p" };
  view.render(cx);
  app.focused = null;
  app.panes.push({ pane: "e", mod: "workbench-editor", tab: "f", terminal: null, focused: true, name: "a.js" });
  app.spaces[0].tabs = [{ id: "t", name: "1" }, { id: "u", name: "2" }, { id: "f", active: true, name: "a.js" }];
  view.render(cx);
  await settle();
  view.render(cx);
  assert.equal(text(find(view, "checks-session")), "Invoice table");
  assert.deepEqual(states(), one);
});

test("a slow read of the terminal before does not show", async () => {
  const { root } = checkout(), wait = Promise.withResolvers();
  setup(root);
  const { exec } = app;
  app.exec = async (command, args, options) => {
    const reply = await exec(command, args, options);
    if (args[0].includes('"pid":72')) await wait.promise;
    return reply;
  };
  app.reply = ({ live }) => live.pid === 72 ? work({ files: [], tests: [testRun(20, 9, { folder: root })] }) : work({ files: [] });
  const view = new Panel();
  view.init({}, cx);
  view.render(cx);
  app.terminals = [{ address: "t1", foreground: { pid: 73 } }];
  view.render(cx);
  await settle();
  assert.match(row(view, "tests"), /No changes to test/);
  wait.resolve();
  await Promise.all(reads().length === 2 ? [new Promise((resolve) => setTimeout(resolve, 20))] : []);
  assert.match(row(view, "tests"), /No changes to test/);
});

test("a remote space asks the helper and Git on its own machine", async () => {
  const { root, write } = checkout();
  write("a.js", "2\n", at(10));
  const view = await open(root, {});
  app.panes[0].terminal = app.terminals[0].address = app.agents[0].address = "box/t1";
  app.spaces[0].machine = "box";
  app.calls = [];
  view.render(cx);
  await settle();
  assert.deepEqual([reads()[0][0], reads()[0][2].on], ["workbench-search", "box"]);
  assert.ok(app.calls.some(([command]) => command === "sh"), "it read the times of the changed file");
  assert.ok(app.calls.every(([, , options]) => options.on === "box"));
  // An older helper there does not know the request.
  app.panes[0].cwd = "/elsewhere";
  app.reply = { error: "Unknown operation." };
  view.render(cx);
  await settle();
  for (const id of ["review", "tests"]) assert.match(row(view, id), /Unknown/);
  // An error can quote the request, so the panel does not show it.
  app.broken = true;
  find(view, "checks-retry").$on_click({}, cx);
  await settle();
  assert.ok(!text(view.render(cx)).includes("private"));
  // A failure is not a reason for a read on a timer, but a machine that comes back is.
  await pass(4);
  app.calls = [];
  await pass(40);
  assert.deepEqual(reads(), []);
  Object.assign(app, { broken: false, offline: true });
  await pass(4);
  assert.match(row(view, "review"), /Machine offline/);
  Object.assign(app, { offline: false, reply: work({ files: [] }) });
  await pass(4);
  assert.ok(reads().length >= 1);
  assert.match(row(view, "review"), /needs a Git checkout/);
});

test("a terminal with no agent", async () => {
  const { root } = checkout();
  const view = await open(root);
  app.panes[0].program = { key: "shell", name: "zsh", shell: true };
  assert.match(text(find(view, "checks-list")), /no agent/);
  app.panes = [];
  assert.match(text(find(view, "checks-list")), /no agent/);
  const { calls } = app;
  app.calls = [];
  await pass(20);
  assert.deepEqual([calls.length > 0, app.calls], [true, []]);
});

test("no read starts for a hidden panel or window", async () => {
  const { root } = checkout();
  setup(root);
  app.panes[0].status = "working";
  for (const hide of [() => { app.layout.children[0].hidden = true; }, () => { app.layout.children[0] = { id: "panel", children: [{ id: "checks", hidden: true }] }; }, () => { app.visible = false; }]) {
    const layout = structuredClone(app.layout);
    hide();
    const view = new Panel();
    view.init({}, cx);
    view.render(cx);
    await pass(3);
    app.looks = 0;
    await pass(30);
    assert.deepEqual([app.calls, app.looks], [[], 0], "it does not even look for the session");
    Object.assign(app, { layout, visible: true, timers: [] });
  }
  const view = new Panel();
  view.init({}, cx);
  await pass(3);
  assert.ok(reads().length > 0, "the same panel reads when it shows");
});

test("a working session has at most one read each 2 s, and one at rest has none", async () => {
  const { root, write } = checkout();
  const view = await open(root, {});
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
  app.redraws = 0;
  await pass(60);
  assert.deepEqual([reads().length, app.redraws], [0, 0]);
  assert.ok(scans().length <= 6, `${scans().length} Git scans in a minute`);
  // A change from elsewhere shows, but the session did not change.
  write("b.js", "x\n", at(50));
  await pass(11);
  assert.deepEqual([reads().length, app.redraws > 0], [0, true]);
  assert.ok(view.result.version !== store.version);
  view.render(cx);
  assert.deepEqual(view.result.checks.files.map(({ source }) => source), ["outside", "absent"]);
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
  app.reply.session.end = at(58);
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
  assert.match(row(view, "review"), /No changes to be reviewed/);
});

test("a slow read gets a longer rest", async () => {
  const { root } = checkout();
  setup(root);
  const { exec } = app;
  app.exec = (...args) => { if (args[0].endsWith("workbench-search")) app.now += 3000; return exec(...args); };
  app.panes[0].status = "working";
  const view = new Panel();
  view.init({}, cx);
  await pass(1);
  const first = reads().length;
  await pass(14);
  assert.deepEqual([first, reads().length], [1, 1]);
  await pass(2);
  assert.equal(reads().length, 2);
});

test("two panels share one read and its result", async () => {
  const { root } = checkout();
  setup(root);
  app.layout.children[0].children.push({ id: "visuals" });
  app.panes[0].status = "working";
  const both = ["checks", "visuals"].map((id) => new SessionData(id));
  for (const data of both) { data.follow(cx); data.now(cx); }
  await settle();
  assert.equal(reads().length, 1);
  assert.equal(both[0].now(cx).work, both[1].now(cx).work);
  app.calls = [];
  await pass(10);
  assert.ok(reads().length <= 5, `${reads().length} reads in 10 s`);
  // The panel that did not read redraws too.
  app.reply = work({ files: [], tests: [testRun(20)] });
  app.reply.session.end = at(60);
  app.redraws = 0;
  await pass(2.5);
  assert.ok(app.redraws >= 2);
  // One hides, and the other goes on.
  app.layout.children[0].children[0].hidden = true;
  app.calls = [];
  await pass(10);
  assert.ok(reads().length >= 4);
});

test("only a panel that needs the checkout starts Git, and it never shows the work without it", async () => {
  const { root } = checkout();
  setup(root);
  const [panel] = app.layout.children[0].children;
  app.layout.children[0].children.push({ id: "other" });
  panel.hidden = true;
  const checks = new SessionData("checks"), other = new SessionData("other", { tree: false });
  for (const data of [checks, other]) data.follow(cx);
  await pass(30);
  assert.deepEqual([other.now(cx).work.status, reads().length > 0, scans()], ["ok", true, []]);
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
  app.reply = work({ files: [own(root, "a.js", 20)] });
  app.reply.session.end = at(60);
  await pass(20);
  assert.deepEqual([reads().length > 5, scans(), other.now(cx).work.session.end], [true, [], at(60)]);
  panel.hidden = false;
  assert.equal(checks.now(cx).work, null, "no old look at the checkout with the new work");
  await settle();
  assert.equal(checks.now(cx).work.session.end, at(60), "it does not wait for the next read");
});

test("outside Git, Checks opened after Artifacts shows the work at once", async () => {
  const root = join(temp, `plain ${++repos}`);
  mkdirSync(root);
  setup(root);
  const [panel] = app.layout.children[0].children;
  app.layout.children[0].children.push({ id: "other" });
  panel.hidden = true;
  const other = new SessionData("other", { tree: false });
  other.follow(cx);
  await pass(10);
  panel.hidden = false;
  const checks = new SessionData("checks"), { version } = store;
  checks.follow(cx);
  assert.equal(checks.now(cx).work, null);
  await pass(1);
  assert.ok(store.version > version, "it draws again");
  assert.equal(checks.now(cx).work.status, "ok");
});

test("the session is read again if its agent changed files while no panel needed the checkout", async () => {
  const { root, write } = checkout();
  setup(root);
  const [panel] = app.layout.children[0].children;
  app.layout.children[0].children.push({ id: "other" });
  panel.hidden = true;
  app.reply = work({ files: [], agents: [agent("worker", 50, null, "running")] });
  const checks = new SessionData("checks"), other = new SessionData("other", { tree: false });
  for (const data of [checks, other]) data.follow(cx);
  await pass(10);
  write("b.js", "new\n", at(58));
  app.reply = { ...app.reply, files: [own(root, "b.js", 58)] };
  app.reply.session.end = at(58.5);
  panel.hidden = false;
  await pass(6);
  assert.deepEqual(checks.now(cx).work.files.map(({ path }) => path), [join(root, "b.js")]);
});

test("a read that a closed panel started and did not end runs again", async () => {
  const { root } = checkout();
  setup(root);
  app.layout.children[0].children.push({ id: "visuals" });
  const closed = new SessionData("checks"), other = new SessionData("visuals"), { exec } = app;
  closed.follow(cx);
  await pass(5);
  // The session ends its work, and its last record comes just after that. The read that would show it is the last one.
  app.agents = [{ address: "t1", since: 2, status: "idle" }];
  await pass(1);
  app.reply = work({ files: [], tests: [testRun(20, 0, { folder: root })] });
  app.reply.session.end = at(60);
  app.exec = (...args) => args[0].endsWith("workbench-search") ? (app.calls.push(args), new Promise(() => {})) : exec(...args);
  app.calls = [];
  for (let i = 0; i < 6; i++) { app.now += 500; app.timers[0](cx); }
  assert.equal(reads().length, 1);
  // Herdr ends the tasks of a panel that closes.
  store.task.cancel();
  Object.assign(app, { exec, timers: [], calls: [] });
  app.now += 60_000;
  other.follow(cx);
  await pass(3);
  assert.equal(other.now(cx).work.tests.length, 1);
  app.calls = [];
  await pass(60);
  assert.deepEqual(reads(), [], "a read that ended does not run again");
});

test("the choice stays on its button when the rows sort again", async () => {
  const { root, write } = checkout();
  write("a.js", "1\n".repeat(50), at(10));
  const files = [own(root, "a.js", 10)], view = await open(root, { reply: work({ files, agents: [agent("reviewer", 20)] }) });
  app.keyboard = view.handle;
  const order = () => all(view.render(cx)).map(({ $id }) => $id).filter((id) => /^check-/.test(id)), press = (key) => view.render(cx).$on_key_down({ key }, cx);
  const ringed = () => all(view.render(cx)).filter((node) => node.$border === 2).map((node) => node.$id);
  assert.deepEqual(order(), ["check-tests", "check-review", "check-pr", "check-claims", "check-everything", "check-recipe"]);
  for (const key of ["down", "down"]) press(key);
  assert.deepEqual(ringed(), ["review-action"]);
  // An edit makes the review old, so its row goes up, and all other rows go down.
  app.reply = work({ files: [own(root, "a.js", 30)], agents: [agent("reviewer", 20)], tests: [testRun(40, 0, { folder: root })] });
  app.reply.session.end = at(60);
  app.agents = [{ address: "t1", since: 2, status: "idle" }];
  await pass(4);
  assert.deepEqual([order()[0], ringed()], ["check-review", ["review-action"]]);
  press("enter");
  await sent();
  assert.deepEqual(app.sent.map((args) => args.at(-1)), [reviewPrompt(true)], "Enter pressed the button that the user chose");
  // A choice that is gone goes to the first row, which starts nothing.
  app.sent = [];
  app.now += 60_000;
  app.reply = { status: "unknown", reason: "tool" };
  app.agents = [{ address: "t1", since: 3, status: "idle" }];
  await pass(4);
  press("enter");
  await sent();
  assert.deepEqual(app.sent, []);
});

test("Checks shows with another panel, and opens with the keyboard", async () => {
  const { root, write } = checkout();
  write("a.js", "1\n".repeat(50), at(10));
  const view = await open(root, { reply: work({ files: [own(root, "a.js", 10)] }) });
  app.layout.children[0].hidden = app.layout.children[0].children[0].hidden = true;
  togglePanel("sharpen");
  openPanel("checks");
  view.render(cx);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(app.keyboard, view.handle, "a panel that the user opens takes the keyboard");
  app.keyboard = null;
  app.send("focus");
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(app.keyboard, view.handle, "pane.go gives it too");
  // The arrows go through all rows. Enter folds and opens a group.
  const press = (key) => view.render(cx).$on_key_down({ key }, cx), chosen = () => all(view.render(cx)).filter((node) => node.$bg === "selected").map((node) => node.$id);
  assert.deepEqual(chosen(), ["check-review"]);
  press("enter");
  assert.deepEqual(app.sent, [], "Enter on a row sends nothing");
  press("down");
  assert.deepEqual([chosen(), find(view, "review-action").$border_color, app.revealed], [[], "ink", 0], "the button is a stop of its own");
  const go = (id) => { while (view.lines.chosen !== id) { const { chosen } = view.lines; press("down"); find(view, "checks-list"); assert.notEqual(view.lines.chosen, chosen, id); } };
  press("enter");
  await sent();
  assert.equal(app.sent.length, 1);
  for (const id of ["check-pr", "files-session"]) go(id);
  assert.deepEqual(chosen(), ["files-session"]);
  press("enter");
  assert.equal(find(view, "file-a.js"), undefined);
  press("enter");
  for (const id of ["file-a.js", "activity-none", "check-claims", "claims-action", "everything-action", "check-recipe", "recipe-action"]) go(id);
  press("end");
  assert.equal(view.lines.chosen, "recipe-action", "the recipe is the last row");
  press("home");
  assert.deepEqual(chosen(), ["check-review"]);
  app.keyboard = null;
  assert.deepEqual(chosen(), [], "only a panel with the keyboard has a chosen row");
  assert.equal(JSON.parse(readFileSync(new URL("checks/mod.json", mods), "utf8")).focusable, true);
});

test("a click sends one prompt to the shown session", async () => {
  const { view, commit } = await branch();
  assert.match(row(view, "review"), /Starts one fresh reviewer\. Review$/);
  assert.match(row(view, "everything"), /Runs only the missing or stale checks that the risks require\. Clear your unsent text in the terminal first, or it goes out with the prompt\. Check everything$/);
  assert.deepEqual(app.sent, [], "nothing without a click");
  click(view, "everything-action");
  click(view, "everything-action");
  click(view, "review-action");
  assert.match(row(view, "everything"), /Sending/);
  await sent();
  assert.deepEqual(app.sent, [["send", "--if", "idle", "--", "t1", everythingPrompt({ number: 142, commit })]]);
  // A session whose end the user has not seen: `--if idle` would refuse it.
  app.agents[0].status = "done";
  app.reply = work({ files: [], agents: [agent("reviewer", 20, 21, "done", {}, "P1 form.js:5 clears the input.\nVERDICT: not ready | Input lost")] });
  for (const id of ["review-action", "everything-action"]) {
    app.sent = [];
    assert.match(row(view, "review"), /Sent to the session/);
    click(view, id);
    assert.deepEqual(app.sent, [], "just after a click");
    app.now += 5000;
    click(view, id);
    await sent();
    assert.deepEqual(app.sent.map((args) => args.slice(0, -1)), [["send", "--", "t1"]]);
  }
  await pass(4);
  assert.equal(find(view, "review-action").kids[0], "Review again");
  assert.match(row(view, "review"), /Not ready at 10:21.*Input lost.*form.js:5/);
  assert.match(find(view, "check-review").$accessibility_label, /Input lost.*form.js:5/);
  assert.doesNotMatch(app.sent[0].at(-1), /Input lost|form.js:5/);
});

test("a clear, resume or account switch in the same process invalidates a displayed check", async () => {
  const { view } = await branch(), { $on_click } = find(view, "everything-action");
  const reported = app.reply;
  for (const change of [{ id: "new" }, { profile: "claude-work" }, { tool: "codex" }, { profile: "" }, null]) {
    app.reply = change ? { ...reported, session: { ...reported.session, ...change } } : { status: "unknown" };
    app.calls = [];
    $on_click({}, cx);
    await sent();
    assert.deepEqual(reads().map(([, args]) => JSON.parse(args[0]).op), ["work"]);
    assert.deepEqual(app.sent, []);
    app.now += 15000;
  }
  app.broken = true;
  $on_click({}, cx);
  await sent();
  assert.deepEqual(app.sent, []);
  assert.match(row(view, "everything"), /Not sent/);
});

test("the process or its state can change during the final read", async () => {
  const { view } = await branch(), { $on_click } = find(view, "review-action");
  const { exec } = app;
  for (const change of [() => { app.agents[0].status = "working"; }, () => { app.terminals[0].foreground.pid++; }]) {
    app.agents[0].status = "idle";
    const pending = Promise.withResolvers();
    app.exec = async (...args) => { await pending.promise; return exec(...args); };
    $on_click({}, cx);
    change();
    pending.resolve();
    await sent();
    assert.deepEqual(app.sent, []);
    app.now += 15000;
  }
});

test("a session that cannot take a prompt gets none, and the button says why", async () => {
  const { view } = await branch();
  const off = (reason) => {
    for (const id of ["review", "everything"]) {
      const node = find(view, `${id}-action`);
      assert.equal(node.$disabled, true);
      for (const words of [node.$accessibility_label, node.$tooltip, row(view, id)]) assert.match(words, reason);
      node.$on_click({}, cx); // as Enter does
    }
  };
  const [idle] = app.agents;
  for (const [status, reason] of [["working", /at work/], ["blocked", /your answer/]]) {
    app.agents = [{ ...idle, status }];
    off(reason);
  }
  app.terminals[0].status = "error"; // agents() says `blocked`
  off(/stopped on an error/);
  delete app.terminals[0].status;
  app.agents = [{ ...idle, address: "t2" }];
  off(/has ended/);
  // The state is read again at the click, after the last draw.
  app.agents = [idle];
  const { $on_click } = find(view, "review-action");
  app.agents = [{ ...idle, status: "working" }];
  $on_click({}, cx);
  await sent();
  assert.deepEqual(app.sent, []);
});

test("what `hc` refused or did not answer shows, with none of its words", async () => {
  const { view } = await branch();
  for (const [answer, reason] of [
    [async () => ({ code: 10, stderr: "private" }), /Not sent/], [async () => ({ code: 9, stderr: "private" }), /Not sent/], [async () => ({ code: 1, stderr: "private" }), /may not have arrived/],
    [async () => { throw Error("private"); }, /may not have arrived/],
  ]) {
    app.hc = answer;
    click(view, "review-action");
    await sent();
    assert.match(row(view, "review"), reason);
    assert.ok(!text(view.render(cx)).includes("private"));
    app.now += 15000;
    assert.match(row(view, "review"), /Starts one fresh reviewer/);
  }
});

test("a send that waits says why, until it ends", async () => {
  const { view } = await branch(), sending = Promise.withResolvers();
  app.hc = () => sending.promise;
  click(view, "review-action");
  await sent();
  assert.match(row(view, "review"), /unsent text in the terminal/);
  assert.equal(find(view, "review-action").$disabled, true);
  sending.resolve({ code: 0 });
  await sent();
  assert.match(row(view, "review"), /Sent to the session/);
});

test("the row of the pull request, and its button", async () => {
  const { view, git } = await branch();
  assert.match(row(view, "pr"), /^PR #142 CI passed Fit the invoice table Open PR$/);
  click(view, "pr-action");
  assert.deepEqual([app.opened, app.sent], [["https://github.com/kit/aspen/pull/142"], []]);
  // A new commit here shows with no new read of GitHub.
  app.calls = [];
  git("commit", "-qam", "second");
  await pass(11);
  assert.match(row(view, "pr"), /CI passed, but on another commit .* The PR is at \w{7}, and this checkout is at \w{7}\./);
  assert.deepEqual(await github(), []);
  // Another branch has another answer, and the prompt never names the old one.
  app.pulls = [];
  git("checkout", "-qb", "feat/y");
  await pass(11);
  await github();
  assert.match(row(view, "pr"), /No open pull request$/);
  click(view, "everything-action");
  await sent();
  assert.deepEqual(app.sent.map((args) => args.at(-1)), [everythingPrompt(null)]);
  git("checkout", "-q", "--detach");
  await pass(11);
  assert.match(row(view, "pr"), /no branch on GitHub$/);
});

test("no gh, no login and no network each say so", async () => {
  for (const [gh, reason] of [
    [async () => { throw Error("`herdr.exec`: cannot run gh: No such file or directory (os error 2)"); }, /not installed/],
    [async () => ({ code: 4, stdout: "", stderr: "gh auth login" }), /Not signed in/], [async () => ({ code: 1, stdout: "", stderr: "error connecting to api.github.com" }), /cannot be reached/],
    [async () => ({ code: 0, stdout: "no JSON", stderr: "" }), /did not give/],
  ]) {
    const { view } = await branch({ gh });
    assert.match(row(view, "pr"), reason);
    assert.equal(find(view, "pr-action"), undefined);
    assert.ok(!find(view, "everything-action").$disabled, "the checks need no pull request");
  }
});

test("each read of GitHub names the repo, and there is at most one a minute", async () => {
  const { view } = await branch();
  const calls = await github();
  assert.deepEqual(calls, [["gh", ["pr", "list", "--state", "open", "--head", "feat/x", "--json", FIELDS, "--limit", "30", "--repo", "github.com/kit/aspen"], { timeout: 15000 }]]);
  app.agents[0].status = app.panes[0].status = "working";
  await pass(55);
  view.render(cx);
  assert.equal((await github()).length, 1);
  await pass(15);
  assert.equal((await github()).length, 2);
  // Another terminal of the same checkout uses the same answer.
  app.panes[0].terminal = app.terminals[0].address = app.agents[0].address = "t2";
  await pass(5);
  assert.match(row(view, "pr"), /PR #142/);
  assert.equal((await github()).length, 2);
  // None while the panel or the window is hidden, and then no old answer.
  app.visible = false;
  await pass(150);
  app.visible = true;
  app.layout.children[0].hidden = true;
  await pass(150);
  assert.equal((await github()).length, 2);
  app.layout.children[0].hidden = false;
  const wait = Promise.withResolvers();
  app.gh = () => wait.promise;
  await pass(3);
  assert.match(row(view, "pr"), /Reading GitHub/);
  wait.resolve({ code: 0, stdout: "[]", stderr: "" });
  assert.equal((await github()).length, 3);
  assert.match(row(view, "pr"), /No open pull request/);
});

test("a remote checkout asks its own Git, and `gh` on this computer", async () => {
  const { view } = await branch();
  app.panes[0].terminal = app.terminals[0].address = app.agents[0].address = "box/t1";
  app.spaces[0].machine = "box";
  app.calls = [];
  view.render(cx);
  await settle();
  assert.deepEqual((await github()).map(([, , options]) => options), [{ timeout: 15000 }]);
  assert.ok(app.calls.every(([command, , options]) => command === "gh" || options.on === "box"));
  assert.match(row(view, "pr"), /PR #142/);
  click(view, "review-action");
  await sent();
  assert.equal(app.sent[0][4], "box/t1");
});

test("a failed test runs again alone, only after a click, and once", async () => {
  const { root, write } = checkout();
  write("a.js", "1\n2\n", at(10));
  const reply = work({ files: [own(root, "a.js", 10)], tests: [testRun(20, 101, { folder: root, text: "cargo test private-name" })] });
  const view = await open(root, { reply });
  assert.match(row(view, "tests"), /Failed with exit code 101 at 10:21 .*Runs only the test that failed\. Run again$/);
  assert.deepEqual(app.sent, []);
  click(view, "tests-action");
  click(view, "tests-action");
  await sent();
  const prompt = app.sent[0].at(-1);
  assert.equal(app.sent.length, 1, "a second click sends nothing");
  assert.match(prompt, /^Run again only the test that failed in this session with exit code 101 at 10:21\..*Run no other test and no review\./);
  assert.ok(!prompt.includes("private-name"), "other programs can read the arguments of hc");
  // The same guards as for the other buttons.
  const busy = await open(root, { reply, agents: [{ address: "t1", since: 1, status: "working" }] });
  assert.ok(find(busy, "tests-action").$disabled);
  assert.match(row(busy, "tests"), /The session is at work\./);
  const passed = await open(root, { reply: work({ files: [own(root, "a.js", 10)], tests: [testRun(20, 0, { folder: root })] }) });
  assert.equal(find(passed, "tests-action"), undefined);
});

test("a click or Enter on a file opens it, also on another machine", async () => {
  const { root, write } = checkout();
  write("a.js", "1\n2\n", at(10));
  const view = await open(root, { reply: work({ files: [own(root, "a.js", 10), own(root, "gone.js", 10)] }) });
  click(view, "file-a.js");
  await sent();
  const real = realpathSync(join(root, "a.js"));
  assert.deepEqual(app.tabs.map(({ space, props }) => [space, props]), [["s", { path: real }]]);
  app.keyboard = view.handle;
  view.lines.choose("file-gone.js");
  find(view, "checks-list");
  view.keyPressed({ key: "enter" }, cx);
  await sent();
  assert.match(app.notices[0].body, /no longer exists/);
  const { exec } = app;
  app.exec = async (...args) => { app.calls.push(args); return args[0] === "sh" ? { code: 0, stdout: "/there/b.js\n", stderr: "" } : exec(...args); };
  const shown = { target: { machine: "box" }, tree: { root: "/there" } };
  view.file(shown, { id: "file-b.js", path: "/there/b.js", name: "b.js", added: 1, removed: 0 }, {}).stops[0].press(cx);
  await sent();
  const [command, args, options] = app.calls.at(-1);
  assert.deepEqual([[command, args.at(-1), options], app.tabs.at(-1).props], [["sh", "/there/b.js", { on: "box" }], { on: "box", path: "/there/b.js" }]);
});

test("the filter finds rows and files, also in a folded group", async () => {
  const { root, write } = checkout();
  for (const path of ["a.js", "b.js"]) write(path, "1\n2\n", at(10));
  write("other-panel.css", "1\n", at(-30)); // from before the session
  const view = await open(root, { reply: work({ files: [own(root, "a.js", 10), own(root, "b.js", 10)] }) });
  assert.equal(find(view, "filter"), undefined, "the field shows only when the user wants it");
  app.keyboard = view.handle;
  view.keyPressed({ key: "b", key_char: "b", modifiers: { platform: true } }, cx);
  assert.equal(find(view, "filter"), undefined, "a shortcut is no text");
  view.keyPressed({ key: "b", key_char: "b" }, cx);
  assert.ok(find(view, "filter") && view.filter.query() === "b");
  view.filter.input.type("JS b.", cx);
  assert.ok(find(view, "file-b.js") && !find(view, "file-a.js") && !find(view, "check-review"));
  view.filter.input.type("reviewed", cx);
  assert.ok(find(view, "check-review") && !find(view, "file-b.js") && !find(view, "check-everything"));
  // Enter in the field opens the first file found, and never sends what the user chose before.
  view.lines.choose("everything-action");
  view.filter.input.type("check everything runs", cx);
  find(view, "checks-list");
  view.filter.input.emit("submit", cx);
  view.filter.input.type("b.js", cx);
  find(view, "checks-list");
  view.filter.input.emit("submit", cx);
  await sent();
  assert.deepEqual([app.sent, app.tabs.map(({ props }) => props.path)], [[], [realpathSync(join(root, "b.js"))]]);
  view.filter.input.type("no such thing", cx);
  assert.match(text(find(view, "checks-list")), /^Nothing here has “no such thing”\.$/);
  view.keyPressed({ key: "escape" }, cx);
  assert.ok(!find(view, "filter") && find(view, "file-a.js") && app.keyboard === view.handle);
  click(view, "filter-open");
  assert.equal(view.filter.query(), "", "Escape cleared the words");
});

test("many files of an unknown source start folded, above the activity", async () => {
  const { root, write } = checkout({ "a.js": "1\n" });
  for (let i = 0; i < 21; i++) write(`f-${i}`, "1\n", at(20));
  const view = await open(root, { reply: work({ files: [], steps: [step(19, 21)] }) });
  assert.match(text(find(view, "checks-list")), /Source unknown 21 · Show Activity /);
  find(view, "files-unknown").$on_click({}, cx);
  assert.match(text(find(view, "checks-list")), /Source unknown 21 · Hide.*f-7/s);
});

test("a long list draws a part, and a check of the mod starts nothing", async () => {
  const { root, write } = checkout({ "a.js": "1\n" });
  const paths = Array.from({ length: 102 }, (_, i) => `f-${i}`);
  for (const path of paths) write(path, "1\n", at(10));
  let view = await open(root, { reply: work({ files: paths.map((path) => own(root, path, 10, 1)) }) });
  assert.match(text(find(view, "checks-list")), /And 2 files more\./);
  assert.match(text(find(view, "checks-about")), /^102 files, \+102 −0$/);
  view = await open(root, { checking: true });
  assert.deepEqual([app.calls, app.timers], [[], []]);
});
