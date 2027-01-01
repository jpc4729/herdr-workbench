#!/usr/bin/env node
// What the Git panel asks of the sidebar, the menu that both share, and a merge or a rebase that stopped.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  answer, app, engineRepos, layoutTree, panelOf, refreshSidebar, space, withSpaces, withStandIn, working,
} from "../../../../support/hosts/spaces.mjs";

const { panelCommand } = await import("../../../../../../herdr-app/mods/spaces/git/state/panel-request.js");
const { GIT_ACTIONS, gitItems } = await import("../../../../../../herdr-app/shared/git/menu.js");

await test("Push in Git pushes exactly the checkout and branch that it showed, once", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  const head = (cwd, ref) => git(cwd, ["rev-parse", ref]);
  const push = async (request) => {
    app.notes = [];
    app.requests["workbench-changes.git"] = { op: "push", path: a, branch: "main", upstream: "origin/main", at: Date.now(), ...request };
    panelCommand(engine, cx);
    assert.equal(app.requests["workbench-changes.git"], null);
    await cx.settle();
    return app.notes.map(({ title }) => title);
  };
  commit(a, "2");
  const old = head(a, "origin/main");
  // No space shows this checkout, and a request that is old, damaged or for another branch does nothing.
  for (const wrong of [{ at: Date.now() - 60_000 }, { at: undefined }, { path: "relative" }, { path: 1 }, { branch: "" }]) assert.match((await push(wrong))[0], /expired/);
  assert.match((await push({ branch: "other" }))[0], /Cannot push/);
  assert.match((await push({ upstream: "fork/main" }))[0], /Cannot push/, "the row showed another remote");
  assert.match((await push({ path: `${a} gone` }))[0], /Cannot push/);
  assert.equal(head(a, "origin/main"), old);
  assert.equal((await push()).length, 1);
  assert.equal(head(a, "origin/main"), head(a, "HEAD"));
  panelCommand(engine, cx);
  await cx.settle();
  assert.equal(app.notes.length, 1, "a request counts once");
  git(a, ["switch", "-qc", "feat", "--track", "origin/main"]);
  commit(a, "mine");
  await push({ branch: "feat" });
  assert.match(app.notes[0].body, /origin\/main, has a different branch name/);
  assert.equal(git(a, ["ls-remote", "origin", "main"]).split("\t")[0], head(a, "main~0").trim(), "main stays as it was");
  git(a, ["switch", "-q", "main"]);
  // The remote moved: the locks and checks are those of the sidebar.
  git(b, ["pull", "-q"]);
  commit(b, "3");
  git(b, ["push", "-q"]);
  commit(a, "4");
  git(a, ["fetch", "-q"]);
  const now = head(a, "origin/main");
  await push();
  assert.deepEqual([head(a, "origin/main"), app.notes[0].level], [now, "warning"]);
}));

/** Sends an action as the panel does, and gives the titles of the notices. */
const sender = (engine, cx, path) => async (op, request = {}) => {
  app.notes = [];
  app.requests["workbench-changes.git"] = { op, path, branch: "main", upstream: "origin/main", at: Date.now(), ...request };
  panelCommand(engine, cx);
  assert.equal(app.requests["workbench-changes.git"], null, "a request counts once");
  await cx.settle();
  return app.notes.map(({ title, body, level }) => [title, body, level]);
};

/** A checkout whose pull stopped on a conflict in the file f. */
function conflict(git, commit, a, b, rebase) {
  git(a, ["config", "pull.rebase", String(rebase)]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  commit(a, "mine");
  assert.throws(() => git(a, ["pull", "-q"]), "the pull stops on a conflict");
}

await test("each action of the menu of the Git panel runs in the checkout that it shows", () => engineRepos(async ({ a, b, git, write, commit, engine, cx }) => {
  const send = sender(engine, cx, a), text = () => readFileSync(join(a, "f"), "utf8");
  commit(b, "2");
  git(b, ["push", "-q"]);
  assert.deepEqual(await send("fetch"), [["Fetched a", undefined, "success"]]);
  assert.deepEqual([await send("pull"), text()], [[["Pulled 1 commit into a", undefined, "success"]], "2\n"]);
  write(a, "mine");
  assert.deepEqual([await send("stash"), text()], [[["Stashed the changes in a", undefined, "success"]], "2\n"]);
  assert.deepEqual([await send("pop"), text()], [[["Popped the stash into a", undefined, "success"]], "mine\n"]);
  git(a, ["commit", "-qam", "3"]);
  assert.deepEqual(await send("sync"), [["Synced a: pushed 1 commit", undefined, "success"]]);
  assert.equal(git(a, ["rev-parse", "origin/main"]), git(a, ["rev-parse", "HEAD"]));
  for (const tab of ["output", "settings"]) {
    assert.deepEqual(await send(tab), []);
    assert.deepEqual([app.overlays.at(-1).mod, app.overlays.at(-1).props.tab, app.overlays.at(-1).props.path], ["workbench-git", tab, a]);
  }
}));

await test("Push publishes a branch without an upstream as a new one, and never moves one that the remote has", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  const send = sender(engine, cx, a), heads = () => git(a, ["ls-remote", "origin"]), feat = { branch: "feat", upstream: null };
  const push = () => { refreshSidebar(engine, [a], cx); return send("push", feat); };
  git(a, ["tag", "v1"]);
  git(a, ["switch", "-qc", "feat", "--no-track"]);
  commit(a, "2");
  assert.deepEqual(await push(), [["Published feat to origin", undefined, "success"]]);
  assert.equal(git(a, ["rev-parse", "origin/feat", "feat@{upstream}"]), git(a, ["rev-parse", "HEAD", "HEAD"]));
  assert.doesNotMatch(heads(), /v1/, "no tags go out");
  // The branch is out, also if Git does not answer after that.
  git(a, ["branch", "--unset-upstream"]);
  git(a, ["push", "-q", "origin", ":feat"]);
  const { exec } = globalThis.herdrStandIn;
  await withStandIn("exec", (cmd, args, options) => args.some((arg) => arg.startsWith("--set-upstream-to") || arg === "branch.feat.remote") ? Promise.reject(new Error("no answer")) : exec(cmd, args, options), async () => {
    assert.deepEqual(await push(), [["Published feat to origin", "Pushed, but Git could not set the upstream to origin/feat.", "warning"]]);
  });
  // Somebody else has a branch of this name by now, with the same commit or with others.
  for (const text of [null, "3"]) {
    if (text) {
      git(b, ["fetch", "-q"]);
      git(b, ["switch", "-q", "feat"]);
      commit(b, text);
      git(b, ["push", "-q"]);
    }
    const before = heads(), [[title, body, level]] = await push();
    assert.deepEqual([title, level, heads()], ["Cannot push in a", "error", before]);
    assert.match(body, /^origin already has a branch “feat”\. Nothing was pushed/);
    assert.throws(() => git(a, ["rev-parse", "feat@{upstream}"]));
  }
  // Not clear where to, or nowhere.
  git(a, ["remote", "rename", "origin", "fork"]);
  git(a, ["remote", "add", "other", "../nowhere"]);
  assert.match((await push())[0][1], /several remotes/);
  for (const name of ["other", "fork"]) git(a, ["remote", "remove", name]);
  assert.match((await push())[0][1], /has no remote/);
  git(a, ["switch", "-q", "--detach"]);
  assert.match((await send("push", { branch: null, upstream: null }))[0][1], /not on a branch/);
}));

await test("a clone that does not fetch a branch can push it more than once", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  const send = sender(engine, cx, a), feat = { branch: "feat/x.y", upstream: null }, push = () => { refreshSidebar(engine, [a], cx); return send("push", feat); };
  const at = () => git(a, ["ls-remote", "origin", "refs/heads/feat/x.y"]).split("\t")[0];
  git(a, ["config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main"]);
  git(a, ["switch", "-qc", "feat/x.y", "--no-track"]);
  for (const [text, title] of [["2", "Published feat/x.y to origin"], ["3", "Pushed feat/x.y to origin"]]) {
    commit(a, text);
    assert.deepEqual(await push(), [[title, undefined, "success"]]);
    assert.equal(at(), git(a, ["rev-parse", "HEAD"]).trim());
  }
  // The commits of somebody else stay.
  git(b, ["fetch", "-q"]);
  git(b, ["switch", "-q", "feat/x.y"]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  commit(a, "4");
  const theirs = at();
  assert.equal((await push())[0][0], "Cannot push in a");
  assert.equal(at(), theirs);
}));

await test("the Git panel runs nothing for a request that is old, damaged or no longer matches the checkout", () => engineRepos(async ({ a, git, write, commit, engine, cx }) => {
  const send = sender(engine, cx, a), before = () => [git(a, ["rev-parse", "HEAD", "origin/main"]), git(a, ["stash", "list"]), readFileSync(join(a, "f"), "utf8")];
  commit(a, "2");
  write(a, "mine");
  const state = before();
  for (const wrong of [{ at: Date.now() - 60_000 }, { at: undefined }, { path: "relative" }, { branch: "" }, { branch: undefined }, { op: "delete" }, { op: "finish" }]) {
    assert.match((await send("stash", wrong))[0][0], /expired/, JSON.stringify(wrong));
  }
  for (const wrong of [{ branch: "other" }, { branch: null }, { path: `${a} gone` }]) assert.match((await send("stash", wrong))[0][0], /^Cannot stash changes in /);
  for (const op of ["pull", "push", "sync"]) assert.match((await send(op, { upstream: "fork/main" }))[0][0], new RegExp(`^Cannot ${op} in a`), "the row showed another remote");
  assert.deepEqual(before(), state);
  git(a, ["stash", "-q"]);
  git(a, ["switch", "-qc", "feat", "--track", "origin/main"]);
  commit(a, "3");
  const main = git(a, ["ls-remote", "origin", "main"]);
  assert.match((await send("sync", { branch: "feat" }))[0][1], /origin\/main, has a different branch name/);
  assert.equal(git(a, ["ls-remote", "origin", "main"]), main);
}));

await test("an action of the Git panel asks first while an agent works in the folder above the checkout", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  const nested = join(a, "vendor/lib");
  mkdirSync(nested, { recursive: true });
  git(nested, ["init", "-q", "-b", "main"]);
  write(nested, "1");
  git(nested, ["add", "f"]);
  git(nested, ["commit", "-qm", "1"]);
  write(nested, "mine");
  const busy = [{ address: "up", cwd: a, status: "blocked", title: "Fix the parser", state: "live", program: { name: "Codex", agent: true } }];
  await withStandIn("terminals", () => busy, async () => {
    assert.deepEqual(await sender(engine, cx, nested)("stash", { upstream: null, above: a, cwd: nested }), []);
    const { title, lines, detail } = app.overlays.at(-1).props;
    assert.equal(title, "Stash the changes in lib while 1 agent is open there?");
    assert.deepEqual(lines, ["Codex, “Fix the parser”, waits for you"]);
    assert.equal(detail, "Takes the changes to tracked files out of ~/a/vendor/lib.");
    assert.equal(git(nested, ["stash", "list"]), "");
    engine.gitCommand(answer(app.overlays.at(-1)), cx);
    await cx.settle();
    assert.equal(git(nested, ["stash", "list"]).trim().split("\n").length, 1);
  });
}));

await test("a pull into a rebasing branch says that it moves your commits", () => engineRepos(async ({ a, git, engine, cx, view }) => {
  git(a, ["config", "pull.rebase", "true"]);
  view.items = [working(a)];
  await engine.request("sync", a, cx);
  assert.equal(app.overlays[0].props.detail, "Rebases your commits onto new commits from origin/main in ~/a, then pushes.");
}));

for (const [rebase, op, head] of [[false, "merge", "MERGE_HEAD"], [true, "rebase", "rebase-merge"]]) {
  await test(`a ${op} with a conflict changes the menu to what helps, and Abort puts the files back`, () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
    conflict(git, commit, a, b, rebase);
    await engine.request("fetch", a, cx);
    await cx.settle();
    assert.deepEqual(app.notes.map((note) => note.title), ["Fetched a"], "a fetch does not touch the files");
    const git1 = engine.git.get(a), acts = engine.actionsOf(a, git1, { dirty: true, stash: null });
    assert.deepEqual(git1.conflict, { op, files: 1 });
    const chosen = [], labels = (panel) => gitItems({ conflict: git1.conflict, acts, panel, choose: (id) => chosen.push(id) }).map((group) => group.map((item) => item.heading ?? item.label));
    assert.deepEqual(labels(false), [[`${op === "merge" ? "Merge" : "Rebase"} in progress · 1 conflict`, "Show conflicts", `Abort ${op}…`, "Fetch all remotes"], ["Open Git settings…"]]);
    assert.deepEqual(labels(true), [[`${op === "merge" ? "Merge" : "Rebase"} in progress · 1 conflict`, `Abort ${op}…`, "Fetch all remotes"], ["Show Git output", "Open Git settings…"]]);
    assert.deepEqual([acts.pull.enabled, acts.pull.tip, acts.finish.enabled], [false, `${op === "merge" ? "Merge" : "Rebase"} stopped: 1 file with conflicts`, false]);
    const branch = rebase ? null : "main", send = sender(engine, cx, a);
    assert.deepEqual(await send("abort", { branch, upstream: undefined }), []);
    assert.equal(app.overlays.at(-1).props.title, `Abort the ${op} in a?`);
    assert.equal(existsSync(join(a, ".git", head)), true, "nothing runs before the answer");
    engine.gitCommand(answer(app.overlays.at(-1)), cx);
    await cx.settle();
    assert.deepEqual(app.notes.map((note) => [note.title, note.level]), [[`Aborted the ${op} in a`, "success"]]);
    assert.deepEqual([existsSync(join(a, ".git", head)), readFileSync(join(a, "f"), "utf8"), git(a, ["branch", "--show-current"]).trim()], [false, "mine\n", "main"]);
    assert.match((await send("abort"))[0][0], /^Cannot abort in a$/);
  }));
}

await test("the Git menu keeps one order, and shows why an action is off", () => {
  const acts = { pull: { enabled: false, busy: true, tip: "Pulling from origin/main", hint: "running" }, push: { enabled: false, busy: false, tip: "Nothing to push", hint: "nothing to push" } };
  const [work, settings] = gitItems({ acts, choose() {} });
  assert.deepEqual([work.map((item) => item.id), settings.map((item) => item.id)], [["finish", "sync", "pull", "push", "fetch", "stash", "pop"], ["settings"]]);
  assert.deepEqual([work[2].busy, work[3].off, work[3].hint, work[4].off], [true, "Nothing to push", "nothing to push", undefined]);
});

await test("the palette has the words of the Git menu", () => {
  const { palette } = JSON.parse(readFileSync(new URL("../../../../../../herdr-app/mods/spaces/mod.json", import.meta.url), "utf8"));
  const titles = palette.map(({ title }) => title).filter((title) => title.startsWith("Git: ")).map((title) => title.slice(5));
  const { conflicts, abort, ...always } = GIT_ACTIONS;
  assert.deepEqual(titles.toSorted(), Object.values(always).map(({ label }) => label).toSorted());
});

/** The layout with the Git panel in the right column, closed or open. */
const withPanel = (hidden) => ({ children: [...layoutTree().children, { id: "panel", hidden, children: [{ id: "panel-body", active: "changes", children: [{ id: "changes" }, { id: "checks" }] }] }] });

await test("a click on the conflict of a row opens the Git panel on that checkout", () => engineRepos(async ({ a, b, cx }) => {
  const { host } = panelOf(), waiting = [], opened = [["layout.show", { id: "panel" }]];
  cx.timer = { after: (_ms, fn) => { waiting.push(fn); } };
  const shown = space("a", [[{ cwd: a, branch: "main", focused: true }]], { active: true }), other = space("b", [[{ cwd: b, branch: "main" }]]);
  await withStandIn("layout", () => withPanel(true), () => withSpaces([shown, other], [], () => {
    host.openConflict(a, cx);
    assert.deepEqual([app.runs, waiting.length], [opened, 0], "it shows already");
    host.openConflict(b, cx);
    assert.deepEqual(app.runs.slice(1), [["pane.focus", { pane: other.ps[0].pane }]], "the panel follows the terminal, so that shows first");
    waiting[0]();
    assert.deepEqual(app.runs.slice(2), opened);
  }));
}));

await test("a Git action tells an open Git panel to read again, and no other", () => engineRepos(async ({ a, cx }) => {
  const { host } = panelOf();
  for (const [hidden, told] of [[true, []], [false, [["workbench-changes.refresh", undefined]]]]) {
    app.runs = [];
    await withStandIn("layout", () => withPanel(hidden), () => host.engine.done(a, cx));
    assert.deepEqual(app.runs, told);
  }
}));
