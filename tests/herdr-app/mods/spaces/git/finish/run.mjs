#!/usr/bin/env node
// The commit flow of the sidebar, from its button to the commit, push or PR.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  GitEngine, answer, app, confirmFinish, duringFirstScan, engineRepos, itemOf, panelOf, space, withSpaces, withStandIn, working,
} from "../../../../support/hosts/spaces.mjs";
import { withGithubRemote, withWt } from "../worktree/support/repo.mjs";

const { placeGroups } = await import("../../../../../../herdr-app/mods/spaces/list/view/menus.js");
const { fetchRepo } = await import("../../../../../../herdr-app/mods/spaces/git/operations.js");
const { finishCommand, openFinish, performFinish } = await import("../../../../../../herdr-app/mods/spaces/git/finish/run.js");
const { actionsCommand, worktreeCommand } = await import("../../../../../../herdr-app/mods/spaces/git/worktree/run.js");

await test("a palette commit during the first scan refreshes the root and selected subfolder", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  const cwd = join(a, "src");
  mkdirSync(cwd);
  write(a, "2");
  git(a, ["add", "f"]);
  const here = space("a", [[{ cwd, branch: "main", focused: true }]], { active: true });
  await duringFirstScan(engine, [a, cwd], () => withSpaces([here], [], async () => {
    finishCommand(engine, "finish-current", cx);
    await cx.settle();
    confirmFinish(engine, cx, "staged");
    await cx.settle();
    assert.equal(app.notes.at(-1).level, "success");
  }));
  assert.deepEqual([a, cwd].map((path) => engine.git.get(path).ahead), [1, 1]);
}));

await test("an evicted Finish answer clears only its own message and cannot commit", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "2");
  git(a, ["add", "f"]);
  await openFinish(engine, { folder: a, branch: "main", git: engine.git.get(a) });
  const command = answer(app.overlays.at(-1));
  for (let i = 0; i < 64; i++) engine.ask("stash", { op: "stash" });
  const other = new GitEngine();
  const payload = { command, action: "staged", message: "private" };
  app.requests["workbench-spaces.finish"] = payload;
  other.gitCommand(command, cx);
  assert.equal(app.requests["workbench-spaces.finish"], payload, "another sidebar leaves the answer for its owner");
  confirmFinish(engine, cx, "staged");
  await cx.settle();
  assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
  assert.deepEqual(app.notes, []);
}));

await test("Git can commit in a repository below the folder of the terminal, but not while an agent works in that folder", () => engineRepos(async ({ dir, a, b, git, engine, cx, write }) => {
  write(a, "2");
  write(b, "3");
  const here = space("p", [[{ cwd: dir, branch: null, focused: true }]], { active: true }), live = [];
  await withSpaces([here], live, async () => {
    const ask = async (request) => {
      app.overlays = [];
      app.notes = [];
      app.requests["workbench-changes.finish"] = { path: a, branch: "main", above: dir, at: Date.now(), ...request };
      finishCommand(engine, "finish", cx);
      await cx.settle();
      return app.overlays[0]?.props;
    };
    for (const stale of [{ branch: "other" }, { above: b }, { above: undefined }, { path: join(dir, "none") }, { at: Date.now() - 60_000 }]) {
      assert.equal(await ask(stale), undefined, JSON.stringify(stale));
      assert.equal(app.notes.length, 1);
    }
    const agent = (cwd) => { live.splice(0, live.length, { address: "t9", state: "live", status: "working", title: "helper", cwd }); };
    for (const cwd of [dir, a, join(a, "src")]) {
      agent(cwd);
      assert.equal(await ask(), undefined, cwd);
      assert.match(app.notes[0].body, /agent works/, cwd);
    }
    // The terminals can name the folder through a link, and Git gives the real path.
    const link = `${dir}-link`;
    await withSpaces([space("l", [[{ cwd: link, branch: null, focused: true }]], { active: true })], live, async () => {
      agent(link);
      assert.equal(await ask({ above: link, cwd: join(link, "a") }), undefined);
      assert.match(app.notes[0].body, /agent works or waits in the folder above it/);
    });
    agent(b);
    const review = await ask();
    assert.deepEqual([review.branch, review.files, app.overlays[0].mod], ["main", 1, "workbench-finish"], "an agent beside it is no reason");

    // One that starts after the review stops the commit too.
    agent(dir);
    confirmFinish(engine, cx, "push");
    await cx.settle();
    assert.match(app.notes.at(-1).body, /an agent works or waits in the folder above it/);
    assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
    live.length = 0;
    await ask();
    confirmFinish(engine, cx, "push");
    await cx.settle();
    assert.match(app.notes.at(-1).title, /Committed and pushed to origin\/main/);
    assert.deepEqual([git(a, ["show", "origin/main:f"]), git(b, ["show", "HEAD:f"]), git(b, ["status", "--porcelain"])], ["2\n", "1\n", " M f\n"]);
  });
}));

await test("the tab and palette use only the active local checkout, including a subfolder", () => engineRepos(async ({ a, b, git, engine, cx, write }) => {
  const cwd = join(a, "src");
  mkdirSync(cwd);
  write(a, "2");
  git(a, ["add", "f"]);
  const here = space("a", [[{ cwd, branch: "main", focused: true }]], { active: true });
  await withSpaces([here], [], async () => {
    // Beside a file's tab, whose pane has no folder, the space's terminal counts.
    here.s.tabs[0].active = here.ps[0].focused = false;
    here.s.tabs.push({ id: "file-tab", active: true });
    here.ps.push({ tab: "file-tab", pane: "file-pane", mod: "workbench-editor", terminal: null, cwd: null, focused: true, name: `f · ${a}/f` });
    finishCommand(engine, "finish-current", cx);
    await cx.settle();
    assert.deepEqual(app.overlays.map((o) => [o.mod, o.props.branch]), [["workbench-finish", "main"]]);
    app.overlays = [];
    here.s.tabs.pop();
    here.ps.pop();
    here.s.tabs[0].active = here.ps[0].focused = true;
    const tab = (request) => {
      app.requests["workbench-changes.finish"] = { path: a, branch: "main", at: Date.now(), ...request };
      finishCommand(engine, "finish", cx);
      assert.equal(app.requests["workbench-changes.finish"], null);
    };
    for (const invalid of [{ at: Date.now() - 60_000 }, { path: b }, { branch: "other" }]) {
      tab(invalid);
      await cx.settle();
    }
    here.s.machine = "remote";
    finishCommand(engine, "finish-current", cx);
    await cx.settle();
    here.s.machine = null;
    assert.equal(app.overlays.length, 0);
    tab();
    finishCommand(engine, "finish", cx);
    await cx.settle();
    assert.equal(app.overlays.length, 1);
    const review = app.overlays[0];
    assert.deepEqual([review.mod, review.kind, review.width, review.props.branch, review.props.staged], ["workbench-finish", "dialog", 560, "main", 1]);
    assert.ok(review.props.expires > Date.now() + 9 * 60_000);
    assert.equal(review.props.rule, null, "without a rule of the profile, each Git name works");
    assert.doesNotMatch(JSON.stringify(review), /remote\.git|\.git"|[a-f0-9]{40}/);
    finishCommand(engine, "finish-current", cx);
    await cx.settle();
    assert.equal(app.overlays.length, 2);
    assert.equal(app.overlays[1].mod, "workbench-finish");
    confirmFinish(engine, cx, "push", undefined, review);
    await cx.settle();
    assert.match(app.notes.at(-1).title, /expired/i);
    here.ps[0].cwd = b;
    confirmFinish(engine, cx, "push");
    await cx.settle();
    assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
    assert.equal(git(b, ["show", "HEAD:f"]), "1\n");
  });
}));

await test("the menu commits staged files only once, under the Git locks, without logging the title or remote URL", () => engineRepos(async ({ dir, a, git, write, engine, cx }) => {
  const panel = panelOf();
  panel.host.engine = engine;
  const state = engine.git.get(a);
  const choose = (branch) => itemOf(placeGroups(panel, { path: a, branch, entries: [] }, state, null, null), "finish").run(cx);
  write(a, "2");
  git(a, ["add", "f"]);
  write(a, "3");
  choose("other");
  await cx.settle();
  assert.equal(app.overlays.length, 0);
  choose("main");
  await cx.settle();
  const { props } = app.overlays[0];
  assert.equal(props.partial, true);
  assert.equal(props.target, "origin/main");
  const { exec } = globalThis.herdrStandIn;
  let commits = 0;
  await withStandIn("exec", async (cmd, args, opts) => {
    if (args.includes("commit")) {
      commits++;
      assert.equal(engine.net.get(state.common).op, "finish");
      assert.equal(engine.busy.get(state.gitDir), "finish");
      assert.equal(engine.stashing.has(state.common), true);
      assert.match(engine.actionsOf(a, state, null).finish.tip, /Committing on main/);
    }
    return exec(cmd, args, opts);
  }, async () => {
    const command = confirmFinish(engine, cx, "staged");
    engine.gitCommand(command, cx);
    await cx.settle();
  });
  assert.equal(commits, 1);
  assert.equal(git(a, ["show", "HEAD:f"]), "2\n");
  assert.equal(git(a, ["show", "origin/main:f"]), "1\n");
  assert.deepEqual([engine.net.size, engine.busy.size, engine.stashing.size], [0, 0, 0]);
  assert.equal(app.notes.at(-1).level, "success");
  assert.match(app.notes.at(-1).title, /main/);
  assert.doesNotMatch(readFileSync(join(dir, "herdr-app/git.log"), "utf8"), /private title|remote\.git/);
}));

await test("the idle timer frees abandoned Finish reviews and notifications, and an expired receipt cannot open output", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "2");
  git(a, ["add", "f"]);
  const selected = { folder: a, branch: "main", git: engine.git.get(a) };
  await openFinish(engine, selected);
  confirmFinish(engine, cx, "staged");
  await cx.settle();
  const receipt = app.notes.at(-1).action.name.slice("workbench-spaces.".length);
  write(a, "3");
  await openFinish(engine, selected);
  const review = app.overlays.at(-1);
  const unused = actionsCommand(engine, { branch: "topic" }, a);
  const now = Date.now;
  try {
    Date.now = () => now() + 61_000;
    const count = app.overlays.length;
    engine.gitCommand(receipt, cx);
    assert.equal(app.overlays.length, count);
    engine.questions.expire();
    assert.ok(engine.questions.pending);
    assert.equal(engine.questions.notices.size, 0);
    Date.now = () => review.props.expires;
    engine.questions.expire();
    assert.equal(engine.questions.pending, null);
  } finally {
    Date.now = now;
  }
  worktreeCommand(engine, unused, cx);
  assert.deepEqual(app.starts, []);
  confirmFinish(engine, cx, "push", undefined, review);
  await cx.settle();
  assert.match(app.notes.at(-1).title, /expired/i);
  assert.equal(git(a, ["show", "HEAD:f"]), "2\n");
}));

await test("a stale, busy or agent-owned checkout never commits or pushes", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const state = engine.git.get(a);
  const open = () => openFinish(engine, { folder: a, branch: "main", git: state });
  write(a, "2");
  view.items = [working(a)];
  await open();
  assert.equal(app.overlays.length, 0);
  assert.match(JSON.stringify(app.notes.at(-1)), /agent/);
  view.items = [];
  for (const status of ["working", "blocked"]) {
    await withSpaces([], [{ address: "other", state: "live", status, cwd: join(a, "sub") }], open);
    assert.equal(app.overlays.length, 0, "a live terminal without a pane is still working here");
  }
  for (const lock of [engine.net, engine.stashing, engine.busy]) {
    await open();
    lock.set(state.common, "busy");
    assert.equal(engine.actionsOf(a, state, null).finish.enabled, false);
    confirmFinish(engine, cx, "push");
    await cx.settle();
    assert.match(JSON.stringify(app.notes.at(-1)), /busy|another git/i);
    assert.equal(lock.size, 1);
    lock.delete(state.common);
  }
  await open();
  view.items = [working(a)];
  view.items[0].place.entries[0].status = "blocked";
  confirmFinish(engine, cx, "push");
  await cx.settle();
  assert.match(JSON.stringify(app.notes.at(-1)), /agent/);
  view.items = [];
  await open();
  write(a, "3");
  confirmFinish(engine, cx, "push");
  await cx.settle();
  assert.match(JSON.stringify(app.notes.at(-1)), /review/i);
  assert.equal(git(a, ["diff", "--cached", "--name-only"]), "");
  assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
  assert.equal(git(a, ["show", "origin/main:f"]), "1\n");
}));

await test("the direct push reports a local commit even when publication fails", () => engineRepos(async ({ a, dir, git, write, engine, cx }) => {
  write(a, "2");
  writeFileSync(join(dir, "remote.git/hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await openFinish(engine, { folder: a, branch: "main", git: engine.git.get(a) });
  confirmFinish(engine, cx, "push");
  await cx.settle();
  assert.equal(git(a, ["show", "HEAD:f"]), "2\n");
  assert.equal(git(a, ["show", "origin/main:f"]), "1\n");
  assert.equal(app.notes.at(-1).level, "error");
  assert.match(app.notes.at(-1).body, /commit is in/);
  assert.deepEqual([engine.net.size, engine.busy.size, engine.stashing.size], [0, 0, 0]);
}));

await test("a commit that a hook stops keeps its message for the next dialog, until it is committed", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  const hook = (text) => writeFileSync(join(a, ".git/hooks/pre-commit"), text, { mode: 0o755 });
  const open = async (given, asked) => {
    await openFinish(engine, { folder: a, branch: "main", git: engine.git.get(a), given, asked });
    return app.overlays.at(-1).props.draft;
  };
  const kept = () => app.requests["workbench-spaces.messages"];
  write(a, "2");
  git(a, ["add", "f"]);
  hook("#!/bin/sh\necho running lint\necho lint: f:1 is wrong, see https://user:secret@example.com/rule\nexit 1\n");
  assert.deepEqual(await open("fix: mine", 7), { message: "fix: mine" });
  confirmFinish(engine, cx, "staged");
  await cx.settle();
  const progress = app.notes.filter(({ level }) => level === "info");
  assert.ok(progress.length && progress.every(({ timeout }) => timeout >= 120_000), "a notice stays as long as the work can take");
  assert.deepEqual([app.notes.at(-1).title, app.notes.at(-1).body], ["Nothing was committed on main", "running lint\nlint: f:1 is wrong, see [remote]"]);
  assert.doesNotMatch(readFileSync(join(app.home, "herdr-app/git.log"), "utf8"), /lint|private title/);
  assert.equal(app.requests["workbench-changes.committed"], undefined);
  // The dialog had a better text than the panel, but what the user writes in the panel later is newer.
  assert.equal((await open("fix: mine")).message, "fix(test): private title");
  assert.equal((await open()).message, "fix(test): private title");
  assert.equal((await open("fix: other")).message, "fix: other");
  hook("#!/bin/sh\n");
  await open("fix: mine", 8);
  confirmFinish(engine, cx, "staged");
  await cx.settle();
  assert.deepEqual([app.notes.at(-1).level, kept(), app.requests["workbench-changes.committed"]], ["success", {}, 8]);
  assert.equal((await open()).message, "");
  // The user commits in a terminal after a failure.
  write(a, "3");
  git(a, ["add", "f"]);
  hook("#!/bin/sh\nexit 1\n");
  await open("fix: three");
  confirmFinish(engine, cx, "staged");
  await cx.settle();
  assert.ok(kept()[a]);
  git(a, ["commit", "-qnm", "three"]);
  write(a, "4");
  assert.equal((await open()).message, "", "the kept message is for changes that have a commit now");
}));

await test("“Review again” reads the same checkout again and keeps the answers, once and only at once", () => engineRepos(async ({ a, b, git, write, engine, cx }) => {
  write(a, "2");
  await openFinish(engine, { folder: a, branch: "main", git: engine.git.get(a) });
  const { again } = app.overlays.at(-1).props, draft = { message: "fix: waits", action: "push", branch: "" };
  const review = async (request) => {
    app.overlays = [];
    app.notes = [];
    app.requests["workbench-finish.again"] = { ...again, at: Date.now(), draft, ...request };
    finishCommand(engine, "finish", cx);
    await cx.settle();
    return app.overlays[0]?.props;
  };
  // No terminal shows this checkout, as after the menu of its row.
  write(b, "3");
  git(a, ["add", "f"]);
  const next = await review();
  assert.deepEqual([next.path, next.staged, next.draft], ["~/a", 1, draft]);
  assert.ok(next.expires > Date.now());
  assert.equal(git(a, ["show", "HEAD:f"]), "1\n", "nothing is confirmed by it");
  finishCommand(engine, "finish", cx);
  await cx.settle();
  assert.equal(app.overlays.length, 1);
  assert.equal(await review({ at: Date.now() - 60_000 }), undefined);
  assert.match(app.notes[0].title, /expired/);
  // A review that cannot start does not lose the message.
  git(a, ["switch", "-qc", "other"]);
  assert.equal(await review(), undefined);
  assert.equal(app.notes[0].title, "Cannot commit changes");
  assert.equal(app.requests["workbench-spaces.messages"][a].message, "fix: waits");
}));

await test("a closing sidebar protects a running commit until its timeout and cannot release the next copy's lock", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const panel = panelOf();
  panel.host.engine = engine;
  const other = new GitEngine(() => view, () => {}, () => {}, () => {});
  const locks = () => [other.net.size, other.busy.size, other.stashing.size];
  const state = engine.git.get(a);
  write(a, "2");
  git(a, ["add", "f"]);
  await openFinish(engine, { folder: a, branch: "main", git: state });
  const { exec } = globalThis.herdrStandIn;
  const started = Promise.withResolvers(), commit = Promise.withResolvers(), fetch = Promise.withResolvers();
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("commit")) {
      started.resolve(opts.timeout);
      return commit.promise;
    }
    if (args.includes("fetch")) return fetch.promise;
    return exec(cmd, args, opts);
  }, async () => {
    const finishing = performFinish(engine, engine.questions.pending, { action: "staged", message: "test commit" }, cx);
    const timeout = await started.promise;
    const now = Date.now;
    let time = now() + 300_000;
    Date.now = () => time;
    try {
      assert.deepEqual(locks(), [1, 1, 1], "a live sidebar keeps all three locks");
      panel.close(cx);
      assert.equal(panel.rowMenu.scroll.released, true);
      assert.equal(panel.sessionScroll.released, true);
      assert.equal(panel.filterFocus.released, true);
      time += timeout - 1;
      assert.deepEqual(locks(), [1, 1, 1], "the commit can outlive its sidebar");
      time += 300_000;
      assert.deepEqual(locks(), [0, 0, 0], "all abandoned locks expire");
      const replacement = fetchRepo(other, state.common, a, cx);
      commit.resolve({ code: 1, stdout: "", stderr: "timeout" });
      await finishing;
      await cx.settle();
      assert.equal(other.net.get(state.common)?.op, "fetch", "late cleanup leaves the new owner alone");
      fetch.resolve({ code: 0, stdout: "", stderr: "" });
      await replacement;
      await cx.settle();
    } finally {
      Date.now = now;
    }
  });
}));

await withWt("a successful move reports the worktree, PR and backup and invalidates its PR cache", async ({ dir, a, write, git, engine, cx, logged }) => {
  write(a, "moved");
  const repo = "kit/aspen";
  engine.prs.set(repo, {});
  writeFileSync(join(dir, "prs.json"), "https://github.com/kit/aspen/pull/123\n");
  await withGithubRemote(dir, async () => {
    await openFinish(engine, { folder: a, branch: "main", git: engine.git.get(a) });
    confirmFinish(engine, cx, "pr", "feat/add-search");
    await cx.settle();
  });
  assert.equal(app.notes.at(-1).level, "success", JSON.stringify(app.notes));
  assert.match(app.notes.at(-1).title, /#123/);
  assert.match(app.notes.at(-1).body, /stash|backup/i);
  assert.equal(engine.prs.has(repo), false);
  assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
  assert.doesNotMatch(JSON.stringify(logged()), /private title|git@github/);
  const calls = () => readFileSync(join(dir, "gh-args"), "utf8");
  assert.doesNotMatch(calls(), /pr view/);
  engine.gitCommand(app.notes.at(-1).action.name.slice("workbench-spaces.".length), cx);
  await cx.settle();
  assert.match(calls(), /pr view 123 --web --repo github.com\/kit\/aspen/);
});
