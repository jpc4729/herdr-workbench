#!/usr/bin/env node
// The verify recipe in the Rules & skills panel, with real Git, real files and the script of the skill.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, test } from "node:test";
import { all, fakeHerdr, fakeStorage, find as findIn, focusHandle, realExec, text, until } from "../../../support/herdr.mjs";
import { scratch as temp } from "../../../support/scratch.mjs";

const repo = new URL("../../../../../", import.meta.url);
const app = {}, realNow = Date.now;
Date.now = () => app.now ?? realNow();
fakeHerdr(app, {
  home: () => "/home/me", appHome: () => app.home, focused: () => ({ pane: "p" }),
  spaces: () => [{ id: "s", active: true, tabs: [{ id: "t", active: true }] }],
  layout: () => ({ id: "root", children: [{ id: "panel", hidden: app.hidden, children: [{ id: "panel-body", active: "sources", children: [{ id: "sources" }] }] }] }),
});
const kept = fakeStorage();
localStorage.flush = async () => { app.flushed = new Map(kept); };
const { default: Panel } = await import("../../../../../herdr-app/mods/sources/main.js");

const cx = {
  notify() {}, stop_propagation() {}, sleep: () => new Promise((resolve) => setImmediate(resolve)), focus_handle: () => focusHandle(app),
  timer: { every() {}, after() {} },
  spawn(fn) { void fn(cx); },
};
const run = realExec(app);
/** What sources.py gives. */
const SOURCES = { tool: "claude", account: "claude-default", state: "loaded", stale: false, groups: [{ id: "tool", name: "Your tool folder", folder: "/t", shown: "~/t", items: [{ kind: "rules", name: "CLAUDE.md", source: "/t/CLAUDE.md", note: "", about: "" }] }] };

let repos = 0;
function folder({ git = true } = {}) {
  const root = join(temp, `repo "${++repos}"`);
  mkdirSync(root);
  if (git) execFileSync("git", ["init", "-q", "--template="], { cwd: root });
  return root;
}
const fileOf = (root) => join(app.home, "data/verify-recipes", `${encodeURIComponent(join(root, ".git"))}.md`);
function put(root, value) {
  mkdirSync(dirname(fileOf(root)), { recursive: true });
  writeFileSync(fileOf(root), value);
}
const show = (cwd, terminal = "t1") => {
  app.panes = [{ pane: "p", tab: "t", focused: true, terminal, cwd, title: "Fix it", program: { key: "claude", shell: false } }];
  app.terminals = [{ address: terminal, foreground: { pid: 7 } }];
};
const reading = (view) => view.recipe.reading || view.recipe.busy;
/** Some seconds pass, and the reads end. */
async function pass(view, seconds = 11) {
  app.now += seconds * 1000;
  view.follow(cx);
  await until(() => !reading(view), "the read of the recipe did not end");
}
const start = () => { const view = new Panel(); view.init({}, cx); return view; };
async function open(root) {
  show(root);
  const view = start();
  await pass(view);
  return view;
}
const find = (view, id) => findIn(view.render(cx), id);
const row = (view) => text(find(view, "recipe"));
const click = (view, id) => { const node = find(view, id); if (!node.$disabled) node.$on_click({}, cx); };
const press = (view, key, more = {}) => view.render(cx).$on_key_down({ key, ...more }, cx);
/** Asks to drop the edits of the window that started last, and says yes. */
async function discard(view) {
  click(view, "recipe-discard");
  const { title, detail, destructive, command } = app.overlays.at(-1).props;
  assert.deepEqual([title, destructive], ["Discard your edits?", true]);
  assert.match(detail, /Workbench keeps no copy/);
  app.send(command.name.replace("workbench-sources.", ""));
  await new Promise(setImmediate);
}
const ended = (view) => until(() => !reading(view));
const drafts = () => [...kept.values()].map((raw) => JSON.parse(raw).text).sort();

beforeEach(() => {
  kept.clear();
  const home = join(mkdtempSync(join(temp, "private root-")), "herdr-app");
  mkdirSync(home);
  Object.assign(app, {
    home, notices: [], now: 1e12, keyboard: null, hidden: false, visible: true, calls: [], sent: [], env: process.env,
    hc: async (args) => { app.sent.push(args); return { code: 0, stdout: "", stderr: "" }; },
    read: async (path) => existsSync(path) ? readFileSync(path, "utf8") : null,
    write: async (path, value, expected) => {
      if (await app.read(path) !== expected) throw Error("stale");
      writeFileSync(path, value);
    },
    exec: async (command, args, options) => {
      app.calls.push([command, ...args]);
      return command === "/usr/bin/python3" ? { code: 0, stdout: JSON.stringify(SOURCES), stderr: "" } : run(command, args, options);
    },
  });
});

test("an agent writes the first recipe with the script, and the user edits it here", async () => {
  const root = folder(), view = await open(root);
  assert.match(row(view), /^Verify recipe None for this repository Write one, or ask a session: “write a verify recipe”\. Write…$/);
  assert.deepEqual(all(find(view, "recipe")).filter((one) => one.$on_click).map((one) => one.$id), ["recipe-edit"], "no button writes to the session");
  for (const [from, to] of [["skills/verify-recipe", "sources/skills/verify-recipe"], ["scripts/workbench_skills", "sources/scripts/workbench_skills"], ["herdr-app/mods/accounts/scripts", "accounts/scripts"]]) {
    cpSync(new URL(from, repo), join(app.home, `mods/workbench-${to}`), { recursive: true }); // as pack-layout does
  }
  const script = join(app.home, "mods/workbench-sources/skills/verify-recipe/scripts/recipe.py");
  const recipe = (...args) => execFileSync("python3", ["-I", script, ...args], { cwd: root, input: "1. Start it.\n", encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] });
  recipe("save");
  assert.ok(existsSync(fileOf(root)), "the panel and the script name the same file");
  await pass(view, 5);
  assert.match(row(view), /None/, "the last read is good for some seconds");
  await pass(view, 6);
  assert.match(row(view), /Saved for this repository Agents follow it when they try a change\. Edit…$/);
  click(view, "recipe-edit");
  const input = app.keyboard;
  assert.equal(input.value(), "1. Start it.\n");
  for (const id of ["sources-list", "sources-tools", "filter-open"]) assert.equal(find(view, id), undefined, id);
  assert.ok(find(view, "recipe-save").$disabled, "nothing to save");
  press(view, "down");
  input.type("1. Start mine.\n", cx);
  click(view, "recipe-save");
  await ended(view);
  assert.deepEqual([recipe("show"), input.released, kept.size, app.keyboard === view.handle], ["1. Start mine.\n", true, 0, true]);
  assert.match(row(view), /Saved for this repository/);
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }), "", "nothing in the repository");
  assert.deepEqual(app.sent, []);
});

test("no text removes the recipe", async () => {
  const root = folder();
  put(root, "old");
  const view = await open(root);
  click(view, "recipe-edit");
  app.keyboard.type("", cx);
  click(view, "recipe-save");
  await ended(view);
  assert.match(row(view), /None for this repository/);
});

test("two windows keep their own edits", async () => {
  const one = await open(folder()), two = start();
  await pass(two);
  const edit = (view, value) => {
    click(view, "recipe-edit");
    if (value) app.keyboard.type(value, cx);
    return app.keyboard;
  };
  // A window with no edits closes, and the other one keeps its own.
  edit(two);
  edit(one, "one");
  assert.ok(find(two, "recipe-discard").$disabled, "nothing to discard");
  click(two, "panel-back");
  assert.deepEqual(drafts(), ["one"]);
  // The second window starts from that draft, and drops its copy. The first one still has its text.
  await ended(two);
  assert.equal(edit(two).value(), "one");
  app.keyboard.type("two", cx);
  await one.close();
  assert.deepEqual(drafts(), ["one", "two"]);
  assert.deepEqual(app.flushed, kept, "a quit waits for the disk");
  // A save takes only its own edits, and nobody can discard them while it runs.
  click(two, "recipe-save");
  assert.ok(find(two, "recipe-discard").$disabled);
  assert.deepEqual([text(find(two, "recipe-save")), find(two, "recipe-save").$disabled], ["Saving…", true]);
  await ended(two);
  assert.deepEqual(drafts(), ["one"]);
  assert.match(row(two), /Saved for this repository .* Your last edits are not saved/);
  assert.equal(edit(two).value(), "one");
  await discard(two);
  assert.deepEqual([drafts(), find(two, "recipe-editor")], [[], undefined]);
});

test("no edit gets lost, and a change by an agent is named before anything is replaced", async () => {
  const root = folder(), view = await open(root);
  put(root, "old");
  await pass(view);
  click(view, "recipe-edit");
  app.keyboard.type("mine", cx);
  // Escape keeps the edits, and so does a panel that closes.
  press(view, "escape");
  assert.equal(app.keyboard, view.handle);
  await ended(view);
  assert.match(row(view), /Your last edits are not saved/);
  click(view, "recipe-edit");
  await view.close();
  const next = await open(root);
  click(next, "recipe-edit");
  assert.equal(app.keyboard.value(), "mine");
  // The first save says that the file changed, and the second one replaces it.
  put(root, "agent");
  click(next, "recipe-save");
  await ended(next);
  assert.match(text(find(next, "recipe-error")), /changed on disk/);
  assert.deepEqual([readFileSync(fileOf(root), "utf8"), app.keyboard.value()], ["agent", "mine"]);
  click(next, "recipe-save");
  await ended(next);
  assert.deepEqual([readFileSync(fileOf(root), "utf8"), kept.size], ["mine", 0]);
  click(next, "recipe-edit");
  app.keyboard.type("bad", cx);
  click(next, "recipe-discard");
  app.send("discard-recipe:\"another editor\"");
  await new Promise(setImmediate);
  assert.equal(app.keyboard.value(), "bad", "it asks first, and a yes for another editor does nothing");
  await discard(next);
  assert.deepEqual([readFileSync(fileOf(root), "utf8"), kept.size], ["mine", 0]);
});

test("another folder during an edit does not change the editor, and then its own recipe shows", async () => {
  const root = folder(), other = folder(), view = await open(root), name = root.split("/").pop();
  put(other, "of the other one");
  click(view, "recipe-edit");
  app.keyboard.type("mine", cx);
  show(other);
  await pass(view);
  assert.match(text(view.render(cx)), new RegExp(`^Verify recipe For ${name} `));
  click(view, "recipe-save");
  await ended(view);
  assert.deepEqual([readFileSync(fileOf(root), "utf8"), readFileSync(fileOf(other), "utf8")], ["mine", "of the other one"]);
  assert.match(row(view), /Saved for this repository/);
  click(view, "recipe-edit");
  assert.equal(app.keyboard.value(), "of the other one");
  press(view, "escape");
  // Until the next read, the row says nothing of the last folder.
  show(root);
  assert.match(row(view), /^Verify recipe Loading…$/);
  // An answer for a folder that is no longer shown does not count.
  const { exec } = app;
  let late;
  app.exec = () => new Promise((resolve) => { late = resolve; });
  view.follow(cx);
  app.exec = exec;
  show(other);
  await pass(view);
  late({ code: 0, stdout: `${join(root, ".git")}\n`, stderr: "" });
  await new Promise(setImmediate);
  assert.equal(view.recipe.path, fileOf(other));
});

test("a worktree and a folder inside have the recipe of their repository", async () => {
  const root = folder(), tree = `${root} tree`, git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: root });
  git("commit", "-q", "--allow-empty", "-m", "first");
  git("worktree", "add", "-q", "--detach", tree);
  mkdirSync(join(tree, "src"));
  put(root, "1. Start it.");
  const view = await open(join(tree, "src"));
  assert.match(row(view), /Saved for this repository/);
  assert.equal(view.recipe.path, fileOf(root));
});

test("a folder with no repository and one that is gone say why, with no button", async () => {
  const plain = folder({ git: false }), view = await open(plain);
  assert.match(row(view), /^Verify recipe Only for a folder in a Git repository$/);
  execFileSync("git", ["init", "-q"], { cwd: plain });
  await pass(view);
  assert.match(row(view), /None for this repository/, "a new repository shows after some seconds");
  show(join(temp, "gone"));
  await pass(view);
  assert.match(row(view), /^Verify recipe Cannot read it The folder of this terminal is gone\.$/);
  assert.equal(find(view, "recipe-edit"), undefined);
});

test("a session on another machine has no recipe here, but an open edit stays", async () => {
  const root = folder(), view = await open(root);
  click(view, "recipe-edit");
  app.keyboard.type("mine", cx);
  app.calls = [];
  show(root, "box/t1");
  await pass(view);
  assert.ok(find(view, "recipe-editor"));
  press(view, "escape");
  await pass(view);
  assert.ok(!find(view, "recipe") && /Rules & skills reads only the folders of this computer/.test(text(view.render(cx))));
  assert.deepEqual([app.calls, drafts()], [[], ["mine"]]);
});

test("the list and the recipe do not wait for each other", async () => {
  const exec = app.exec;
  let answer;
  app.exec = (command, ...args) => command === "env" ? new Promise((resolve) => { answer = resolve; }) : exec(command, ...args);
  show(folder());
  const view = start();
  view.follow(cx);
  await until(() => view.session.result.sources);
  assert.ok(find(view, "group-tool") && /Loading…/.test(row(view)));
  answer({ code: 0, stdout: "/x/.git\n", stderr: "" });
  await ended(view);
  assert.match(row(view), /None/);
  app.exec = (command, ...args) => command === "/usr/bin/python3" ? new Promise(() => {}) : exec(command, ...args);
  show(folder());
  await pass(view);
  assert.match(row(view), /None/, "also while sources.py reads");
  const calls = app.calls.length;
  app.hidden = true;
  await pass(view);
  assert.equal(app.calls.length, calls, "a hidden panel reads nothing");
});

test("a save that ends after Escape shows, also if a read came before it", async () => {
  const root = folder(), view = await open(root), write = app.write;
  let go;
  app.write = async (...args) => { await new Promise((resolve) => { go = resolve; }); return write(...args); };
  click(view, "recipe-edit");
  app.keyboard.type("mine", cx);
  click(view, "recipe-save");
  press(view, "escape");
  await until(() => go && !view.recipe.reading);
  assert.match(row(view), /None .* Your last edits are not saved/);
  go();
  await ended(view);
  await pass(view, 0.5);
  assert.match(row(view), /Saved for this repository Agents follow it when they try a change\. Edit…$/);
  assert.equal(kept.size, 0);
});

test("an undo during a save stays after Escape", async () => {
  const root = folder(), view = await open(root), write = app.write;
  put(root, "old");
  await pass(view);
  let go;
  app.write = async (...args) => { await new Promise((resolve) => { go = resolve; }); return write(...args); };
  click(view, "recipe-edit");
  app.keyboard.type("new", cx);
  click(view, "recipe-save");
  app.keyboard.type("old", cx);
  press(view, "escape");
  await until(() => go);
  go();
  await ended(view);
  await pass(view);
  assert.match(row(view), /Your last edits are not saved/);
  app.write = write;
  click(view, "recipe-edit");
  assert.equal(app.keyboard.value(), "old");
  click(view, "recipe-save");
  await ended(view);
  assert.deepEqual([readFileSync(fileOf(root), "utf8"), kept.size], ["old", 0], "the text that the undo replaces is known");
});

test("each editor says that the file changed, before its own second save replaces it", async () => {
  const root = folder(), view = await open(root);
  click(view, "recipe-edit");
  app.keyboard.type("mine", cx);
  put(root, "agent");
  click(view, "recipe-save");
  await ended(view);
  press(view, "escape");
  const next = await open(root);
  click(next, "recipe-edit");
  assert.equal(app.keyboard.value(), "mine");
  click(next, "recipe-save");
  await ended(next);
  assert.equal(readFileSync(fileOf(root), "utf8"), "agent");
  assert.match(text(find(next, "recipe-error")), /changed on disk/);
});

test("edits that have no place keep their editor open and say so", async () => {
  const view = await open(folder()), { setItem } = localStorage, { flush } = localStorage;
  click(view, "recipe-edit");
  const field = app.keyboard;
  localStorage.setItem = () => { throw Error("Storage is full"); };
  try {
    field.type("mine", cx);
    press(view, "escape");
    assert.ok(find(view, "recipe-editor"), "the only copy of the text");
    assert.match(text(find(view, "recipe-error")), /Cannot keep a draft .* Storage is full/);
    const { write } = app;
    app.write = async () => { throw Error("Read-only disk"); };
    click(view, "recipe-save");
    await ended(view);
    app.write = write;
    assert.match(text(find(view, "recipe-error")), /Storage is full\s+Cannot save the recipe\. Read-only disk/, "neither hides the other");
    await view.close();
    assert.match(app.notices.at(-1).title, /^Cannot keep your edits/);
  } finally { localStorage.setItem = setItem; }
  field.type("mine and more", cx);
  assert.doesNotMatch(text(find(view, "recipe-error")), /Cannot keep/);
  localStorage.flush = async () => { throw Error("No disk"); };
  try { await view.close(); } finally { localStorage.flush = flush; }
  assert.equal(app.notices.at(-1).body, "No disk");
  press(view, "escape");
  assert.deepEqual([find(view, "recipe-editor"), drafts()], [undefined, ["mine and more"]]);
});

test("the keys and the filter find the row, and Enter on its button opens the editor", async () => {
  const view = await open(folder());
  await until(() => view.session.result.sources);
  view.handle.focus();
  view.render(cx);
  press(view, "home");
  assert.equal(view.lines.chosen, "recipe");
  press(view, "enter");
  assert.equal(find(view, "recipe-editor"), undefined, "Enter on the row starts nothing");
  press(view, "down");
  assert.equal(view.lines.chosen, "recipe-edit");
  press(view, "enter");
  assert.ok(find(view, "recipe-editor") && app.keyboard === view.recipe.input);
  view.focus(cx);
  assert.equal(app.keyboard, view.recipe.input, "the panel gives the keyboard to the open editor");
  press(view, "escape");
  assert.ok(find(view, "sources-list") && app.keyboard === view.handle);
  press(view, "v", { key_char: "v" });
  view.filter.input.type("recipe verify", cx);
  assert.ok(find(view, "recipe") && !find(view, "group-tool") && !/Nothing here/.test(text(view.render(cx))));
  view.filter.input.type("claude.md", cx);
  assert.ok(!find(view, "recipe") && find(view, "group-tool"));
  view.filter.input.type("nowhere", cx);
  assert.match(text(find(view, "sources-list")), /^Nothing here has “nowhere”\.$/);
});

test("drawing does not scan storage, and the next read finds edits from another window", async () => {
  const root = folder(), view = await open(root);
  for (let i = 0; i < 100; i++) kept.set("other-" + i, "{}");
  const key = localStorage.key;
  let reads = 0;
  localStorage.key = (i) => { reads++; return key(i); };
  try {
    for (let i = 0; i < 10; i++) row(view);
    assert.equal(reads, 0);
    kept.set(fileOf(root) + "#other", JSON.stringify({ text: "test", base: null }));
    await pass(view);
    assert.match(row(view), /last edits are not saved/);
  } finally { localStorage.key = key; }
});
