#!/usr/bin/env node
// Commands that go from the Git panel to the sidebar and back.
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, cx, openPanel, repo } from "../../../support/hosts/changes.mjs";
import { find, texts, until } from "../../../support/herdr.mjs";

/** Wait for the request to finish before sending the next one. */
async function clickFinish(get) {
  let request;
  get("changes-finish").$on_click({}, { ...cx, spawn(fn) { request = fn(cx); } });
  assert.ok(request, "the button sent its request");
  await request;
}

test("the row of the branch pushes the commits, also with no changed file, and the form opens the dialog for the changed ones", async () => {
  const { root, git, write, at } = repo(), remote = `${root} remote.git`;
  git("clone", "-q", "--bare", root, remote);
  git("remote", "add", "origin", remote);
  git("fetch", "-q");
  const { view, settle, get } = await openPanel(at), look = async () => { view.checkout.refresh(cx, true); await settle(); };
  const parts = () => ["changes-pull", "changes-push", "changes-finish"].filter((id) => get(id));
  assert.deepEqual([texts(get("changes-branch-name")), parts(), texts(get("changes-push")), get("changes-push").$tooltip], [["main"], ["changes-push"], ["Publish branch"], "Publish main to origin as a new branch"]);
  assert.match(get("changes-branch-name").$tooltip, /No upstream branch yet/);
  git("branch", "-qu", "origin/main");
  await look();
  assert.match(get("changes-branch-name").$tooltip, /Follows origin\/main/);
  git("commit", "-qm", "one", "--allow-empty");
  git("commit", "-qm", "two", "--allow-empty");
  await look();
  assert.deepEqual([view.checkout.files, parts(), texts(get("changes-push")), get("changes-push").$tooltip], [[], ["changes-push"], ["Push ↑2"], "Push 2 commits to origin/main"]);
  app.layout = { children: [{ id: "sidebar", hidden: true }] };
  // The bar beside a closed sidebar answers. At the start of the app it can miss the first command.
  let ready, asks;
  const waits = { ...cx, spawn: (fn) => { asks = fn(waits); }, sleep: () => new Promise((resolve) => { ready = resolve; }) };
  Object.assign(app, { deaf: true, keyboard: "push" });
  get("changes-push").$on_mouse_down.left({}, waits); // it ends outside the button
  get("changes").$on_key_down({}, waits);
  get("changes-push").$on_click({}, waits);
  const first = asks;
  app.layout = null;
  get("changes-push").$on_click({}, waits);
  assert.deepEqual([app.runs, app.taken, app.keyboard], [[["workbench-spaces.git"]], null, "list"], "a second click does nothing, and the button goes away with the commits, so the list has the keyboard");
  app.deaf = false;
  ready();
  await until(() => app.runs.length > 1);
  ready();
  await first;
  const { at: asked, ...request } = app.taken;
  assert.deepEqual([request, asked <= Date.now(), app.runs], [{ path: root, branch: "main", upstream: "origin/main", op: "push" }, true, [["workbench-spaces.git"], ["workbench-spaces.git"]]]);
  // The button for the files is in the form, beside the other one.
  app.layout = null;
  app.runs = [];
  write("a", "changed");
  await look();
  assert.deepEqual([parts(), find(get("changes-branch"), "changes-finish"), texts(get("changes-finish"))], [["changes-push", "changes-finish"], undefined, ["Commit changes…"]]);
  get("changes-finish").$on_mouse_down.left({}, cx);
  await clickFinish(get);
  assert.deepEqual([app.taken.path, app.runs], [root, [["pane.focus", { pane: "p1" }], ["workbench-spaces.finish"]]], "a click leaves the keyboard in the terminal");
  assert.equal("message" in app.taken, false, "nothing was typed");
  // Without an answer, the request does not stay for later, and the user hears about it.
  Object.assign(app, { deaf: true, runs: [] });
  get("changes-push").$on_click({}, cx);
  await until(() => app.notices.length, "a message");
  assert.deepEqual([app.notices[0].title, app.runs.length, app.shared["workbench-changes.git"]], ["The sidebar did not answer", 8, null]);
  // A window that closes never ends its request, and the next one works after the time of that one.
  get("changes-push").$on_click({}, { ...cx, spawn: (fn) => { fn({ ...cx, sleep: () => new Promise(() => {}) }); } });
  const { now } = Date;
  Date.now = () => now() + 3000;
  Object.assign(app, { deaf: false, runs: [] });
  get("changes-push").$on_click({}, cx);
  Date.now = now;
  assert.deepEqual(app.runs, [["workbench-spaces.git"]]);
  // Another folder is on screen before the panel knows it: a click there does nothing.
  const finish = get("changes-finish");
  app.panes[0].cwd = app.focused.cwd = "/other";
  app.runs = [];
  finish.$on_click({}, cx);
  assert.deepEqual(app.runs, []);
});

test("the dialog gets the message of the field, which stays until the dialog commits with it", async () => {
  const { write, at } = repo();
  write("a", "changed");
  const { view, get, type, settle } = await openPanel(at), field = () => view.checkout.draft.input.value();
  const ask = async () => {
    await clickFinish(get);
    return app.taken;
  };
  const committed = ({ ticket }) => { globalThis.fakeHerdr.call("setShared", ["workbench-changes.committed", ticket]); view.command("refresh", cx); };
  type("fix: a\n\nbody");
  const first = await ask();
  assert.deepEqual([first.message, field()], ["fix: a\n\nbody", "fix: a\n\nbody"]);
  view.checkout.refresh(cx, true);
  await settle();
  assert.equal(field(), "fix: a\n\nbody", "the dialog can be closed without a commit");
  committed(await ask());
  assert.equal(field(), "");
  // The user can write the next message while the commit runs, and an old answer counts for no later request.
  type("fix: b");
  const second = await ask();
  view.command("refresh", cx);
  assert.equal(field(), "fix: b");
  type("fix: c");
  committed(second);
  assert.equal(field(), "fix: c");
  // Another window commits after this one asked and the user closed the dialog here.
  await ask();
  committed({ ticket: `${Date.now() + 1}-other` });
  assert.equal(field(), "fix: c");
});

test("the row of the branch says why a push cannot go, and on another machine it has no buttons", async () => {
  const { root, git, write, at } = repo(), remote = `${root} remote.git`;
  git("commit", "-qm", "theirs", "--allow-empty");
  git("clone", "-q", "--bare", root, remote);
  git("remote", "add", "origin", remote);
  git("fetch", "-q");
  git("branch", "-qu", "origin/main");
  git("reset", "-q", "--hard", "HEAD~1");
  git("commit", "-qm", "ours", "--allow-empty");
  write("a", "changed");
  const { view, settle, get } = await openPanel(at);
  assert.deepEqual([texts(get("changes-pull")), texts(get("changes-push")), get("changes-push").$disabled, get("changes-push").$tooltip], [["Pull ↓1"], ["Push ↑1"], true, "Pull first: origin/main has 1 commit this branch lacks"]);
  assert.equal(get("changes-push").$on_click, undefined);
  view.checkout.on = "vps";
  cx.notify();
  assert.deepEqual([texts(get("changes-behind")), texts(get("changes-ahead")), ...["pull", "push", "actions", "finish"].map((id) => get(`changes-${id}`))], [["↓1"], ["↑1"], undefined, undefined, undefined, undefined]);
  // A local branch as the upstream has no remote to push to.
  git("branch", "-q", "base", "HEAD~1");
  git("branch", "-qu", "base");
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual([get("changes-push").$disabled, get("changes-push").$tooltip], [true, "The upstream is not a remote branch."]);
  // A new branch from origin/main follows it. One click must not change main.
  git("switch", "-qc", "feat", "--track", "origin/main");
  git("commit", "-qm", "mine", "--allow-empty");
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual([get("changes-push").$disabled, get("changes-push").$tooltip], [true, "The upstream, origin/main, has a different branch name. Push it in a terminal."]);
  git("switch", "-q", "--detach");
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual([texts(get("changes-branch-name")), get("changes-push"), get("changes-finish")], [["No branch"], undefined, undefined]);
});
