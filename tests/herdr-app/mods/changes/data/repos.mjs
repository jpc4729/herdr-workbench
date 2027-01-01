#!/usr/bin/env node
// The Git panel in a folder with several repositories below it, all of them real.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { app, cx, env, focus, openPanel, repo } from "../../../support/hosts/changes.mjs";
import { texts, until } from "../../../support/herdr.mjs";
import { scratch } from "../../../support/scratch.mjs";

let folders = 0;
/** A folder with these repositories below it, such as { "kit/api": repo }. */
function parent(...names) {
  const root = join(scratch, `parent ${folders++}`), repos = {};
  mkdirSync(root);
  for (const name of names) {
    const made = repo(), at = join(root, name);
    mkdirSync(join(at, ".."), { recursive: true });
    renameSync(made.root, at);
    const git = (...args) => execFileSync("git", args, { cwd: at, env, encoding: "utf8", stdio: "pipe" });
    repos[name] = { root: at, git, write: (file, text) => execFileSync("sh", ["-c", 'printf %s "$2" > "$1"', "sh", join(at, file), text]), head: () => git("log", "-1", "--format=%s").trim() };
  }
  return { root, repos, at: { root, on: null, exec: repo().at.exec } };
}
const names = (view) => view.checkout.repos?.repos.map(({ name, files }) => [name, files]);

test("a folder with repositories below it lists them with their changed files, and opens one at a time", async () => {
  const { root, repos: { api, web, "libs/ui": ui }, at } = parent("web", "api", "libs/ui");
  api.write("a", "api edit\n");
  api.write("new", "x\n");
  web.write("a", "web edit\n");
  const { view, settle, get, key, type, cursor } = await openPanel(at);
  assert.deepEqual([names(view), view.checkout.root, view.checkout.error], [[["api", 2], ["libs/ui", 0], ["web", 1]], null, null]);
  assert.ok(texts(view.render(cx)).includes("3 repositories"));
  for (const id of ["commit", "commit-message", "changes-branch", "changes-back", "changes-rows"]) assert.equal(get(id), undefined, id);
  assert.match(get("changes-body").$accessibility_label, /Repositories in this folder/);

  // The keyboard opens the second, and Escape comes back to it.
  key("down");
  assert.equal(cursor(), ui.root);
  key("end");
  key("enter");
  await settle();
  assert.deepEqual([view.checkout.root, view.checkout.files.map((f) => f.path), view.checkout.branch.branch, view.checkout.repos], [web.root, ["a"], "main", null]);
  assert.match(get("changes-back").$tooltip, /Back to the repositories in parent \d+ \(Esc\)/);
  assert.deepEqual(texts(get("changes-back")), ["web"]);
  key("escape");
  await settle();
  assert.deepEqual([view.checkout.root, cursor(), names(view).length, app.keyboard], [null, web.root, 3, "list"]);

  // A commit in one leaves each byte of the others.
  const before = web.git("status", "--porcelain");
  view.openRepo(api.root, cx);
  await settle();
  type("feat: api");
  get("commit").$on_click({}, cx);
  await settle();
  assert.deepEqual([api.head(), api.git("status", "--porcelain"), web.head(), web.git("status", "--porcelain")], ["feat: api", "", "first", before]);

  // The choice stays while the user is in another folder.
  const other = repo();
  app.panes[0].cwd = other.root;
  focus(app.panes[0]);
  view.render(cx);
  await settle();
  assert.equal(view.checkout.root, other.root);
  app.panes[0].cwd = root;
  focus(app.panes[0]);
  view.render(cx);
  await settle();
  assert.equal(view.checkout.root, api.root);

  // The button leaves the keyboard where it was before a click, and in the list after Enter on it.
  app.keyboard = "back";
  get("changes").$on_key_down({}, cx);
  get("changes-back").$on_click({}, cx);
  await settle();
  assert.deepEqual([names(view), app.keyboard], [[["api", 0], ["libs/ui", 0], ["web", 1]], "list"]);
});

test("the list leaves out hidden folders, packages, links and repositories inside another one", async () => {
  const { root, repos: { app: outer }, at } = parent("app", "app/vendor/lib", ".cache/x", "node_modules/y", "a/b/c", "a/b/c2/d");
  symlinkSync(outer.root, join(root, "link"));
  const { view } = await openPanel(at);
  assert.deepEqual(names(view).map(([name]) => name), ["a/b/c", "app"], "three folders deep at most");
});

test("without a repository below it, a folder says so and offers no commit, and a home folder is never searched", async () => {
  const empty = parent();
  mkdirSync(join(empty.root, "docs"));
  const { view, get } = await openPanel(empty.at);
  assert.deepEqual([view.checkout.repos, view.checkout.outside, texts(get("changes-list"))[0]], [null, true, "Not a Git repository"]);
  assert.deepEqual([get("commit"), get("commit-message"), get("changes-branch")], [undefined, undefined, undefined], "there is nothing to commit");
  const { root, at } = parent("api");
  for (const home of [root, join(root, "api")]) {
    const exec = (command, args, options) => command === "sh" ? at.exec("env", [`HOME=${home}`, command, ...args], options) : at.exec(command, args, options);
    assert.equal((await openPanel({ ...at, exec })).view.checkout.outside, true, home);
  }
});

test("a repository that goes away while it is open goes back to the list and says why", async () => {
  const { repos: { api, web }, at } = parent("api", "web");
  for (const remove of [() => rmSync(join(api.root, ".git"), { recursive: true }), () => rmSync(web.root, { recursive: true })]) {
    const gone = remove.toString().includes("api") ? api : web;
    const { view, settle, get } = await openPanel(at);
    view.openRepo(gone.root, cx);
    await settle();
    assert.equal(view.checkout.root, gone.root);
    remove();
    view.checkout.refresh(cx, true);
    await settle();
    assert.equal(view.checkout.root, null);
    assert.match(texts(get("changes-note")).join(" "), /Git cannot open (api|web) any more/);
  }
  // The folder can become a repository itself. Then an open one that lost its own must not show the outer one.
  const { root, repos, at: outer } = parent("in");
  const { view, settle } = await openPanel(outer);
  view.openRepo(repos.in.root, cx);
  await settle();
  execFileSync("git", ["init", "-q", root], { env });
  rmSync(join(repos.in.root, ".git"), { recursive: true });
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual([view.checkout.root, view.checkout.location().above], [root, undefined]);
});

test("a write that still runs when the user goes back ends in its own repository", async () => {
  const { repos: { api, web }, at } = parent("api", "web");
  api.write("a", "api edit\n");
  web.write("a", "web edit\n");
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const exec = async (command, args, options) => {
    if (args.includes("commit")) await held;
    return at.exec(command, args, options);
  };
  const { view, settle, type } = await openPanel({ ...at, exec });
  view.openRepo(api.root, cx);
  await settle();
  type("feat: slow");
  view.actions.commit(cx);
  assert.equal(view.checkout.doing, "commit changes");
  view.checkout.closeRepo(cx);
  await settle();
  view.openRepo(web.root, cx);
  await settle();
  assert.deepEqual([view.checkout.busy, view.checkout.root, view.checkout.draft.message], [false, web.root, ""]);
  release();
  await until(() => api.head() !== "first", "the background commit finished");
  assert.deepEqual([api.head(), web.head(), web.git("status", "--porcelain")], ["feat: slow", "first", " M a\n"]);
});

test("an agent in the folder above counts for each repository below it, but not one in a sibling", async () => {
  const { root, repos: { api, "libs/ui": ui }, at } = parent("api", "libs/ui");
  const { view, settle, get, type } = await openPanel(at);
  api.write("a", "edit\n");
  const helper = "An agent, “helper”, is working", agent = (cwd) => { app.terminals = [{ address: "a9", state: "live", status: "working", title: "helper", cwd }]; };
  view.openRepo(api.root, cx);
  await settle();
  view.checkout.refresh(cx, true);
  await settle();
  for (const [cwd, there] of [[root, [helper]], [api.root, [helper]], [ui.root, []], [join(root, "libs"), []], [join(root, ".."), []], [`${root}x`, []]]) {
    agent(cwd);
    assert.deepEqual(view.checkout.agents(), there, cwd);
  }
  agent(root);
  type("feat: api");
  view.actions.commit(cx);
  assert.equal(app.overlays.at(-1).props.title, "Commit while 1 agent works here?");
  assert.equal(api.head(), "first");
  // The sidebar gets the folder too, for the same check.
  app.terminals = [];
  view.checkout.asked.pending = null;
  get("changes-finish").$on_click({}, cx);
  await until(() => app.taken, "the sidebar got the request");
  assert.deepEqual([app.taken.path, app.taken.branch, app.taken.above, app.taken.cwd], [api.root, "main", root, api.root]);
});
