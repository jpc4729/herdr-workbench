#!/usr/bin/env node
// What the Git panel shows of a checkout: conflicts, new files, the row of the branch with its menu, and the room of the list and the preview.
import assert from "node:assert/strict";
import { chmodSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { app, cx, disk, openPanel, repo } from "../../../support/hosts/changes.mjs";
import { all, text, texts, until } from "../../../support/herdr.mjs";

const { stoppedIn } = await import("../../../../../herdr-app/mods/changes/data/status.js");
const { readFile } = await import("../../../../../herdr-app/mods/changes/diff/data/diff.js");
const { markedLines } = await import("../../../../../herdr-app/mods/changes/diff/model/marks.js");

/** A merge that stopped at a conflict in `a`, with another file that is staged. */
function conflicted() {
  const made = repo(), { git, write } = made;
  git("switch", "-qc", "side");
  write("a", "theirs\n");
  write("side", "x\n");
  git("add", "side");
  git("commit", "-qam", "side");
  git("switch", "-q", "main");
  write("a", "ours\n");
  git("commit", "-qam", "ours");
  assert.throws(() => git("merge", "-q", "side"));
  return made;
}
/** The words of the question that is open. */
const asked = async () => {
  await until(() => app.overlays.length, "a question");
  return app.overlays.pop().props;
};
/** The items of the menu “…”. */
const items = (get) => all(get("changes-actions-popup")).filter((node) => node.$role === "menu_item");
const label = (item) => item.$accessibility_label.split(", ")[0];
/** The pointer goes to this row. */
const point = (view, key) => { view.list.hovered = key; cx.notify(); };

test("a conflict has a group of its own, and no commit runs before it is resolved", async () => {
  const { git, status, at } = conflicted(), { view, get, key, settle, type } = await openPanel(at, disk);
  assert.deepEqual(get("changes-files").$keys, ["#conflicts", "conflicts:a", "#staged", "staged:side"]);
  type("merge side");
  assert.deepEqual([get("commit").$disabled, get("commit").$tooltip, get("changes-finish")], [true, "Resolve the conflicts first.", undefined]);
  view.checkout.draft.input.emit("submit", cx, { secondary: true });
  assert.deepEqual([view.checkout.writes.note, git("log", "-1", "--format=%s").trim()], ["Cannot commit changes: Resolve the conflicts first.", "ours"], "the keyboard gets the reason too");
  // The lines with the marks do not look like code.
  const look = (sign) => all(get("changes-diff")).find((node) => texts(node)[0]?.startsWith(sign) && node.kids.length === 1)?.$text_color;
  assert.ok(look("<<<<<<<"));
  assert.notEqual(look("<<<<<<<"), look("ours"));
  // No button marks all of them, and the question says that the marks are still there.
  point(view, "#conflicts");
  assert.equal(get("change-actions"), undefined);
  point(view, "conflicts:a");
  assert.deepEqual([get("change-discard"), get("change-stage").$tooltip], [undefined, "Mark as resolved…"]);
  key("home");
  key("space");
  const { title, detail, lines } = await asked();
  assert.deepEqual([title, detail, lines], ["Mark “a” as resolved?", "This file still has conflict marks in lines 1 to 5. Git takes it as resolved with them.", [{ text: "a", as: "!" }]]);
  writeFileSync(join(at.root, "a"), "both\n");
  key("space");
  const { detail: clean, command } = await asked();
  assert.match(clean, /The file has no conflict marks\.$/);
  assert.ok(status().includes("UU a"), "nothing before the answer");
  view.command(command.name.replace("workbench-changes.", ""), cx);
  await settle();
  assert.deepEqual([status(), get("commit").$disabled], [["A  side", "M  a"], false]);
});

test("a file can be marked as resolved while another change is written, and a line of = is no mark of a conflict", async () => {
  const { write, status, at } = conflicted(), { view, get, key, settle } = await openPanel(at, disk);
  write("a", "Title\n=======\n<<<<<<< ours\nx\n=======\ny\n>>>>>>> theirs\n");
  assert.deepEqual(markedLines("Title\n=======\n<<<<<<< ours\nx\n=======\ny\n>>>>>>> theirs\n"), { first: 3, last: 7 });
  write("a", "Title\n=======\n");
  let end;
  view.checkout.writes.start(cx, "wait", () => new Promise((resolve) => { end = resolve; }));
  key("home");
  key("space");
  const { detail, command } = await asked();
  assert.match(detail, /has no conflict marks/);
  view.command(command.name.replace("workbench-changes.", ""), cx);
  assert.ok(status().includes("UU a"));
  end();
  await settle();
  assert.deepEqual([status(), view.checkout.writes.note, get("commit").$disabled], [["A  side", "M  a"], null, true]);
});

test("while a merge waits, the row of the branch and the Commit dialog are off, and say why", async () => {
  const { root, git, at } = conflicted(), remote = `${root} remote.git`;
  git("clone", "-q", "--bare", root, remote);
  git("remote", "add", "origin", remote);
  git("fetch", "-q");
  git("branch", "-qu", "origin/side");
  const { view, settle, get } = await openPanel(at, disk);
  for (const id of ["changes-pull", "changes-push"]) assert.deepEqual([get(id).$disabled, get(id).$tooltip], [true, "Merge stopped: 1 file with conflicts"]);
  git("add", "a");
  view.checkout.refresh(cx, true);
  await settle();
  app.layout = null;
  assert.deepEqual([get("changes-pull").$tooltip, get("changes-finish")?.$disabled ?? true], ["Merge not finished, with no conflicts left", true]);
  // A pull that may only fast-forward cannot join two lines of commits.
  git("merge", "--abort");
  git("config", "pull.ff", "only");
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual([get("changes-pull").$disabled, get("changes-pull").$tooltip], [true, "Cannot fast-forward: 1 local commit isn't on origin/side. Change the pull strategy in the Git settings."]);
  for (const [args, off] of [[["pull.rebase", "true"], true], [["--unset", "pull.ff"], false]]) {
    git("config", ...args);
    view.checkout.refresh(cx, true);
    await settle();
    assert.equal(get("changes-pull").$disabled, off, "Git takes pull.ff=only before a rebase");
  }
});

test("a merge or a rebase that waits can be aborted in the menu, and only then", async () => {
  const { git, at } = conflicted(), { view, get, settle } = await openPanel(at);
  assert.equal(await stoppedIn(at), "merge");
  get("changes-actions").$on_click({}, cx);
  assert.deepEqual(items(get).map(label), ["Abort merge…", "Fetch all remotes", "Show Git output", "Open Git settings…"]);
  assert.match(text(get("changes-actions-popup")), /Merge in progress · 1 conflict/);
  items(get)[0].$on_click({}, cx);
  await until(() => app.taken, "the sidebar gets it");
  assert.deepEqual([app.taken.op, app.taken.path, app.taken.branch], ["abort", at.root, "main"]);
  git("merge", "--abort");
  git("switch", "-q", "side");
  assert.throws(() => git("rebase", "-q", "main"));
  view.checkout.refresh(cx, true);
  await settle();
  assert.deepEqual([view.checkout.stopped, texts(get("changes-branch-name"))], ["rebase", ["No branch"]]);
  get("changes-actions").$on_click({}, cx);
  assert.equal(label(items(get)[0]), "Abort rebase…");
});

test("the menu of the branch has all Git actions, with why one is off, and Pull is a button", async () => {
  const { root, git, at } = repo(), remote = `${root} remote.git`;
  git("commit", "-qm", "theirs", "--allow-empty");
  git("clone", "-q", "--bare", root, remote);
  git("remote", "add", "origin", remote);
  git("fetch", "-q");
  git("branch", "-qu", "origin/main");
  git("reset", "-q", "--hard", "HEAD~1");
  const { get } = await openPanel(at);
  assert.deepEqual([texts(get("changes-pull")), get("changes-push")], [["Pull ↓1"], undefined]);
  // A click leaves the keyboard in the terminal, and the menu gives it back too.
  get("changes-actions").$on_mouse_down.left({}, cx);
  get("changes-actions").$on_click({}, cx);
  assert.deepEqual(items(get).map(label), ["Commit changes…", "Sync", "Pull", "Push", "Fetch all remotes", "Stash changes", "Pop stash", "Show Git output", "Open Git settings…"]);
  const off = (name) => items(get).find((item) => label(item) === name);
  assert.deepEqual([off("Commit changes…").$tooltip, off("Pull").$aria_disabled ?? false], ["No changes to commit", false]);
  app.runs = [];
  let request;
  off("Pull").$on_click({}, { ...cx, spawn(fn) { request = fn(cx); } });
  await request;
  assert.deepEqual([app.taken.op, app.taken.upstream, app.runs[0]], ["pull", "origin/main", ["pane.focus", { pane: "p1" }]]);
  // From the keyboard, the list has it after the menu.
  assert.equal(app.shared["workbench-changes.git"], null);
  Object.assign(app, { taken: null, runs: [], keyboard: "button" });
  get("changes-pull").$on_click({}, cx);
  await until(() => app.taken, "the sidebar gets it");
  assert.deepEqual([app.taken.op, app.runs, app.keyboard], ["pull", [["workbench-spaces.git"]], "list"]);
});

test("a branch without an upstream can be published, but not without a remote or with no clear one", async () => {
  const { root, git, at } = repo(), { view, get, settle } = await openPanel(at), look = async () => { view.checkout.refresh(cx, true); await settle(); };
  assert.equal(get("changes-push"), undefined, "no remote");
  git("remote", "add", "one", `${root} one.git`);
  await look();
  assert.deepEqual([texts(get("changes-push")), get("changes-push").$tooltip], [["Publish branch"], "Publish main to one as a new branch"]);
  get("changes-push").$on_click({}, cx);
  await until(() => app.taken, "the sidebar gets it");
  assert.deepEqual([app.taken.op, app.taken.branch, app.taken.upstream], ["push", "main", null]);
  // A clone that does not fetch the branch still knows where it goes.
  git("config", "branch.main.remote", "one");
  git("config", "branch.main.merge", "refs/heads/main");
  git("config", "remote.one.fetch", "+refs/heads/other:refs/remotes/one/other");
  await look();
  assert.deepEqual([texts(get("changes-push")), get("changes-push").$disabled], [["Push"], false]);
  git("config", "--remove-section", "branch.main");
  git("remote", "add", "two", `${root} two.git`);
  await look();
  assert.deepEqual([get("changes-push").$disabled, get("changes-push").$on_click], [true, undefined]);
  git("switch", "-q", "--detach");
  await look();
  assert.equal(get("changes-push"), undefined, "no branch");
});

test("new files count from the first look, except what is not text or too large", async () => {
  const { root, write, at } = repo();
  write("two", "one\ntwo");
  write("picture", "a\0b\n");
  write("large", "line\n".repeat(60_000));
  symlinkSync("two", join(root, "link"));
  const { view, get } = await openPanel(at, disk);
  assert.deepEqual(view.checkout.files.map(({ path, add }) => [path, add]), [["large", 0], ["link", 0], ["picture", 0], ["two", 2]]);
  assert.deepEqual(texts(get("panel-header")), ["Git", "4 files", "+2"], "no zeros");
});

test("the counts are of all files, also of those that the list leaves out", async () => {
  const { root, write, git, at } = repo();
  write("a", "changed");
  git("add", "a");
  for (let i = 0; i < 1203; i++) writeFileSync(join(root, `n${String(i).padStart(4, "0")}`), "");
  const { get } = await openPanel(at);
  assert.deepEqual(texts(get("panel-header")), ["Git", "1,204 files"], "no sum of lines, because it would be of the shown ones only");
  assert.deepEqual(texts(get("#changes")), ["Not staged", "1,203"]);
  assert.deepEqual(texts(get("changes-limit")), ["Showing 1,000 of 1,204 files"]);
});

test("a clean checkout shows no counts, and one without a folder no form", async () => {
  const { at } = repo(), { view, get } = await openPanel(at);
  assert.deepEqual([texts(get("panel-header")), texts(get("changes-list"))], [["Git"], ["No uncommitted changes"]]);
  view.checkout.location = () => ({ cwd: null, on: null });
  cx.notify();
  assert.deepEqual([texts(get("changes-list"))[0], get("commit")], ["No folder", undefined]);
});

test("a short preview leaves its room to the list, and a long one takes at most a half", async () => {
  const { write, at } = repo(), names = Array.from({ length: 60 }, (_, i) => `n${i + 10}`);
  for (const name of names) write(name, "one\n");
  const { view, get, settle } = await openPanel(at, disk);
  const heights = () => {
    const [list, preview] = get("changes-split").kids;
    return { list, preview };
  };
  assert.equal(heights().preview.$h, undefined, "nobody knows the room before the first draw");
  get("changes-split").$on_size_change({ width: 300, height: 600 }, cx);
  assert.ok(heights().preview.$h < 80, "two lines");
  assert.ok(heights().list.$max_h > 600, "all rows, if they fit");
  write("n10", "line\n".repeat(200));
  view.checkout.refresh(cx, true);
  await settle();
  assert.equal(heights().preview.$h, 300);
  // With zoom, the window gives larger px than the panel draws.
  app.zoom = 2;
  get("changes-split").$on_size_change({ width: 300, height: 600 }, cx);
  delete app.zoom;
  assert.equal(heights().preview.$h, 150);
});

test("a file that opens in the tab is also the chosen one in the panel", async () => {
  const { write, at } = repo();
  write("a", "changed\n");
  write("dir/b", "changed\n");
  const { view, get, settle } = await openPanel(at);
  assert.equal(view.checkout.preview.open, "changes:a");
  point(view, "changes:dir/b");
  get("change-diff").$on_click({}, cx);
  await settle();
  assert.deepEqual([view.checkout.preview.open, app.shared["workbench-changes.diff"].s1.target.file.path], ["changes:dir/b", "dir/b"]);
  point(view, "changes:dir/b");
  get("change-diff").$on_click({}, cx);
  assert.equal(view.checkout.preview.open, "changes:dir/b", "it does not close again");
});

test("a file without lines says why", async () => {
  const { root, git, write, at } = repo(), exec = at.exec, say = async (path, more = {}) => (await readFile({ root, on: null, exec }, { group: "changes", path, status: "M", fresh: false, ...more }, 100)).note;
  Object.assign(app, disk);
  const fresh = { status: "U", fresh: true };
  write("bin", "a\0b");
  write("empty", "");
  assert.deepEqual([await say("bin", fresh), await say("empty", fresh)], ["Binary file. No preview.", "The file is empty."]);
  for (const [error, note] of [["stream did not contain valid UTF-8", "Binary file. No preview."], ["the file exceeds 4 MB", "This file is too large for a preview."]]) {
    app.read = async () => { throw Error(error); };
    assert.equal(await say("empty", fresh), note);
  }
  git("add", "bin");
  git("commit", "-qm", "bin");
  write("bin", "a\0c");
  chmodSync(join(root, "a"), 0o755);
  assert.deepEqual([await say("bin"), await say("a"), await say("dir/b")], ["Binary file. No preview.", "Only the mode of the file changed.", "This file has no more changes here."]);
});

test("a history that Git cannot read says so and tries again", async () => {
  const { at } = repo();
  let broken = true;
  const exec = (command, args, options) => broken && args.includes("log") ? Promise.resolve({ code: 128, stdout: "", stderr: "fatal: bad object" }) : at.exec(command, args, options);
  const { view, get } = await openPanel({ ...at, exec });
  get("history").kids[0].kids[0].$on_click({}, cx);
  await until(() => view.checkout.history.error, "the failure");
  assert.match(text(get("history-list")), /Cannot read the history .*bad object Try again/);
  broken = false;
  app.keyboard = "button";
  get("history-retry").$on_click({}, cx);
  await until(() => view.checkout.history.commits, "the history");
  assert.deepEqual([view.checkout.history.error, get("history-retry"), app.keyboard], ["", undefined, "list"], "the button is gone, and the list has the keyboard");
});
