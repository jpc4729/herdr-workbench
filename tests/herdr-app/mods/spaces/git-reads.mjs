#!/usr/bin/env node
// What the sidebar reads of each checkout from Git and GitHub, and when, in real scratch repos.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { menuRows } from "../../../../herdr-app/mods/spaces/menus.js";
import {
  GitEngine, agent, app, context, duringFirstScan, engineRepos, frameContext, layoutTree, panelOf, refreshSidebar, run, sidebar,
  withStandIn,
} from "../../support/spaces-host.mjs";

const { gitOf } = await import("../../../../herdr-app/mods/spaces/git-io.js");

await test("render only publishes paths, and the next timer reads the latest set unless the panel closed", async () => {
  const engine = new GitEngine(), events = context(), calls = [];
  const { cx, tick } = frameContext(events);
  let starts = 0, redraws = 0;
  events.notify = () => { redraws++; };
  cx.spawn = (fn) => { starts++; return events.spawn(fn); };
  await withStandIn("exec", async (_cmd, args, { cwd }) => {
    if (args.includes("--git-common-dir")) calls.push(cwd);
    return { code: 128, stderr: "not a git repository", stdout: "" };
  }, async () => {
    engine.show(["/closed"], cx);
    engine.show(["/shown"], cx);
    engine.show(["/shown"], cx);
    assert.equal(starts, 0, "even scheduling a spawned read would start commands during render");
    tick(0);
    await events.settle();
    assert.deepEqual(calls, ["/shown"]);
    assert.equal(redraws, 1, "a confirmed non-repository no longer needs a Git menu check");
    engine.show(["/later"], cx);
    engine.close();
    tick(0);
    await events.settle();
    assert.deepEqual(calls, ["/shown"]);
  });
});

await test("the sidebar limits background reads to two, merges pending paths and gives explicit reads priority", async () => {
  const engine = new GitEngine(), cx = context();
  const paths = Array.from({ length: 9 }, (_, i) => "/checkout-" + i);
  let redraws = 0;
  cx.notify = () => { redraws++; };
  const calls = [], slow = Promise.withResolvers(), others = Promise.withResolvers();
  const scan = async (_command, args, { cwd }) => {
    if (args.includes("--git-common-dir")) {
      calls.push(cwd);
      await (cwd === paths[0] ? slow : others).promise;
    }
    return { code: 128, stderr: "not a git repository", stdout: "" };
  };
  await withStandIn("exec", scan, async () => {
    refreshSidebar(engine, paths, cx);
    refreshSidebar(engine, paths, cx);
    await cx.sleep();
    assert.deepEqual(calls, paths.slice(0, 2));
    const shown = paths.slice(0, 8);
    refreshSidebar(engine, shown, cx);
    engine.refreshGit([paths[0], paths[1], paths[7]], cx);
    engine.refreshGit([paths[0], paths[1], paths[7]], cx);
    await cx.sleep();
    assert.deepEqual(calls, [paths[0], paths[1], paths[7]], "an explicit read need not wait for a background slot");
    others.resolve();
    await cx.sleep();
    assert.deepEqual(calls.toSorted(), [...shown, paths[1]].toSorted(), "a free slot runs the trailing read without waiting for the slowest path");
    assert.equal(redraws, 0, "a burst of completions does not redraw each row");
    engine.refreshDue(cx);
    assert.equal(redraws, 1, "the next tick publishes finished rows even while one scan is blocked");
    refreshSidebar(engine, shown.slice(1), cx);
    slow.resolve();
    await cx.settle();
    assert.deepEqual([...engine.git.keys()].sort(), shown.slice(1), "neither an old result nor its trailing request reopens a closed path");
    assert.equal(calls.length, 9);
  });
});

await test("an explicit read that could not start restores fallback polling even for a previous non-repo", async () => {
  const engine = new GitEngine(), cx = context(), now = Date.now;
  let attempts = 0;
  await withStandIn("exec", async (_cmd, args) => {
    if (args.includes("--git-common-dir") && ++attempts === 2) throw new Error("cannot start");
    return { code: 128, stderr: "not a git repository", stdout: "" };
  }, async () => {
    refreshSidebar(engine, ["/folder"], cx);
    await cx.settle();
    assert.equal(engine.git.get("/folder"), null);
    try {
      Date.now = () => now() + 61_000;
      refreshSidebar(engine, ["/folder"], cx);
      await cx.settle();
      assert.equal(attempts, 1);
      engine.refreshGit(["/folder"], cx);
      await cx.settle();
      Date.now = () => now() + 122_000;
      refreshSidebar(engine, ["/folder"], cx);
      await cx.settle();
      assert.equal(attempts, 3);
    } finally {
      Date.now = now;
    }
  });
});

await test("one rev-parse finds both git folders in every kind of checkout, also with line breaks in its path", () => engineRepos(async ({ dir, a, git }) => {
  const linked = join(dir, "linked"), odd = join(dir, "odd\n", dir, "odd"), oddLinked = join(dir, "odd\nlinked"), link = join(dir, "link");
  git(a, ["worktree", "add", "-q", "-b", "topic", linked]);
  git(a, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", join(dir, "remote.git"), "sub"]);
  mkdirSync(odd, { recursive: true });
  git(dir, ["clone", "-q", "remote.git", odd]);
  git(odd, ["worktree", "add", "-q", "-b", "topic", oddLinked]);
  symlinkSync(linked, link);
  mkdirSync(join(a, "deep"));
  mkdirSync(join(dir, "outside"));
  const { exec } = globalThis.herdrStandIn;
  let parses = 0;
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("rev-parse")) parses++;
    return exec(cmd, args, opts);
  }, async () => {
    for (const [path, common, gitDir = common] of [
      [a, join(a, ".git")],
      [join(a, "deep"), join(a, ".git")],
      [linked, join(a, ".git"), join(a, ".git/worktrees/linked")],
      [link, join(a, ".git"), join(a, ".git/worktrees/linked")],
      [join(a, "sub"), join(a, ".git/modules/sub")],
      [odd, join(odd, ".git")],
      [oddLinked, join(odd, ".git"), git(oddLinked, ["rev-parse", "--absolute-git-dir"]).replace(/\n$/, "")],
    ]) {
      parses = 0;
      const state = await gitOf(path);
      assert.deepEqual([state?.common, state?.gitDir, parses], [common, gitDir, 1], JSON.stringify(path));
    }
    assert.equal(await gitOf(join(dir, "outside")), null);
  });
  const answer = (result) => withStandIn("exec", async (cmd, args, opts) => args.includes("rev-parse") ? result : exec(cmd, args, opts), () => gitOf(a));
  assert.equal(await answer({ code: 128, stdout: "", stderr: "fatal: detected dubious ownership in repository" }), undefined);
  assert.equal(await answer({ code: 0, stdout: "/one/.git\n/two/.git\n", stderr: "" }), undefined, "never guess folders");
}));

await test("a hidden sidebar or window starts no read, PR lookup or config read, and catches up when it shows again", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn, now = Date.now;
  let time = now(), hidden = false, visible = true, calls = [];
  const tick = async (ms = 1_000) => {
    time += ms;
    calls = [];
    engine.refreshDue(cx);
    await cx.settle();
    return calls.length;
  };
  const ran = (word) => calls.some((args) => args.includes(word));
  git(a, ["remote", "set-url", "origin", "https://github.com/kit/aspen.git"]);
  writeFileSync(join(dir, "prs.json"), "[]");
  Date.now = () => time;
  try {
    await withStandIn("layout", () => layoutTree({ hidden }), () => withStandIn("window", () => ({ active: true, visible }), () => withStandIn("exec", (cmd, args, opts) => {
      calls.push([cmd, ...args]);
      return exec(cmd, args, opts);
    }, async () => {
      await tick(61_000);
      await tick();
      assert.equal(await tick(), 0, "nothing is due");
      app.requests["workbench-git.changed"] = 1;
      hidden = true;
      assert.equal(await tick(), 0);
      hidden = false;
      await tick();
      assert.ok(ran("config") && !ran("status"));
      hidden = true;
      assert.equal(await tick(61_000), 0);
      hidden = false;
      await tick();
      assert.ok(ran("--git-common-dir") && ran("gh"));
      visible = false;
      engine.reads.queue([a], "scan", cx);
      assert.equal(await tick(), 0);
      visible = true;
      await tick();
      assert.ok(ran("--git-common-dir"), "a pending read resumes");
    })));
  } finally {
    Date.now = now;
  }
}));


await test("slow status scans back off without freezing tracking, action checks or explicit refreshes", () => engineRepos(async ({ a, commit, write, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn, now = Date.now;
  let time = now() + 61_000, statuses = 0, configs = 0;
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("status") && ++statuses === 1) time += 5_000;
    if (args.includes("config")) configs++;
    return exec(cmd, args, opts);
  }, async () => {
    Date.now = () => time;
    try {
      write(a, "dirty");
      refreshSidebar(engine, [a], cx);
      await cx.settle();
      assert.equal(engine.git.get(a).dirty, true);
      const deadline = time + 120_000;
      for (const at of [deadline - 65_000, deadline - 5_000]) {
        time = at;
        refreshSidebar(engine, [a], cx);
        await cx.settle();
      }
      refreshSidebar(engine, [a], cx);
      assert.equal(engine.reads.scans.get(a).next, deadline, "the next automatic read must not skip the end of the status backoff");
      commit(a, "pushed later");
      await changeGitFolder(engine, cx, engine.git.get(a).common, ["HEAD", "refs/heads/main"]);
      assert.equal(engine.git.get(a).ahead, 1);
      assert.equal(statuses, 1, "watch reads still track the branch during backoff");
      app.requests[`workbench-git.autofetch:${engine.git.get(a).common}`] = { autofetch: true };
      await engine.fetchRepo(engine.git.get(a).common, a, cx, true);
      await cx.settle();
      assert.equal(statuses, 1, "auto-fetch must respect the same two-minute backoff");
      assert.equal(engine.git.get(a).dirty, true, "keep the last pencil until status answers");
      configs = 0;
      await engine.request("stash", a, cx);
      assert.equal(statuses, 2);
      assert.equal(configs, 1, "the action checks current config even in the same millisecond");
      assert.equal(app.notes.at(-1).body, "No changes to stash");
      engine.refreshGit([a], cx);
      await cx.settle();
      assert.equal(statuses, 3);
      assert.equal(engine.git.get(a).dirty, false);
    } finally {
      Date.now = now;
    }
  });
}));

async function changeGitFolder(engine, cx, common, paths) {
  const batches = paths.map((path) => [`${common}/${path}`]);
  const watch = () => {
    const next = batches.shift();
    const pending = next ? Promise.resolve(next) : Promise.reject(new Error("no watch here"));
    pending.catch(() => {});
    return Object.assign(pending, { cancel() {} });
  };
  await withStandIn("watchFolder", watch, async () => {
    engine.watch(common, cx);
    await cx.settle();
  });
}

await test("the git folder watch ignores fsmonitor cookies and merges a burst of ref changes", () => engineRepos(async ({ a, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn;
  const common = engine.git.get(a).common, reads = [];
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("--git-common-dir")) reads.push(opts.cwd);
    return exec(cmd, args, opts);
  }, async () => {
    await changeGitFolder(engine, cx, common, ["fsmonitor--daemon/cookies/4242-1"]);
    assert.deepEqual(reads, []);
    await changeGitFolder(engine, cx, common, ["HEAD", "refs/heads/main", "index"]);
    assert.deepEqual(reads, [a]);
  });
}));

await test("background fetch requires a current Workbench preference and the same repo", () => engineRepos(async ({ a, b, dir, git, engine, cx }) => {
  const common = engine.git.get(a).common;
  const key = `workbench-git.autofetch:${common}`;
  git(a, ["config", "--local", "herdr.autofetch", "true"]);
  await engine.configOf(a, Infinity);
  engine.autoFetch(cx);
  await cx.settle();
  assert.equal(engine.fetched.has(common), false);
  app.requests[key] = { autofetch: true, minutes: 30 };
  engine.autoFetch(cx);
  delete app.requests[key];
  await cx.settle();
  assert.equal(engine.fetched.has(common), false, "a queued fetch rechecks the preference");
  app.requests[key] = { autofetch: true, minutes: 30 };
  engine.autoFetch(cx);
  await cx.settle();
  const last = engine.fetched.get(common);
  assert.equal(last.error, null);
  last.started -= 20 * 60_000;
  engine.autoFetch(cx);
  await cx.settle();
  assert.equal(engine.fetched.get(common), last);
  last.started -= 20 * 60_000;
  renameSync(a, join(dir, "moved"));
  git(b, ["worktree", "add", "-q", "-b", "replacement", a]);
  engine.autoFetch(cx);
  await cx.settle();
  assert.equal(engine.fetched.get(common), last, "a replacement checkout must not inherit the preference");
  assert.equal(engine.git.get(a).common, join(b, ".git"));
}));

await test("Git settings reread only affected configs and recover from global, missed or legacy writes", () => engineRepos(async ({ a, b, dir, git, engine, cx }) => {
  const linked = join(dir, "topic");
  git(a, ["worktree", "add", "-q", "-b", "topic", linked]);
  const all = [a, b, linked];
  refreshSidebar(engine, all, cx);
  await cx.settle();
  const { exec } = globalThis.herdrStandIn;
  const calls = [];
  const change = async (stamp, expected) => {
    app.requests["workbench-git.changed"] = stamp;
    engine.followConfigChange(cx);
    await cx.settle();
    assert.deepEqual(calls.splice(0).sort(), expected.map((path) => [path, "config"]).sort());
  };
  await withStandIn("exec", (cmd, args, opts) => {
    calls.push([opts.cwd, args[args.indexOf("git") + 1]]);
    return exec(cmd, args, opts);
  }, async () => {
    git(a, ["config", "--local", "pull.ff", "only"]);
    const local = { scope: "repo", commonDir: engine.git.get(a).common, previous: null, at: 1 };
    await change(local, [a, linked]);
    assert.deepEqual(all.map((path) => engine.configKnown.get(path).ffOnly), [true, false, true]);
    await change({ ...local }, []);
    await change({ scope: "all", commonDir: null, previous: 1, at: 2 }, all);
    await change({ ...local, previous: 3, at: 4 }, all);
    await change(5, all);
    await change({ ...local, previous: 5, at: 6, commonDir: "" }, all);
    engine.refreshGit([a], cx);
    app.requests["workbench-git.changed"] = { ...local, previous: 6, at: 7 };
    engine.followConfigChange(cx);
    await cx.settle();
    assert.deepEqual(calls.filter(([, command]) => command === "status"), [[a, "status"]], "a config update keeps the pending full scan");
    assert.deepEqual(calls.filter(([, command]) => command === "config").sort(), [[a, "config"], [linked, "config"]]);
  });
}));

await test("a palette fetch during the first scan updates the upstream count immediately", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  commit(b, "upstream");
  git(b, ["push", "-q"]);
  Object.assign(view, sidebar([agent("here", a, { active: true })]));
  await duringFirstScan(engine, [a], async () => {
    engine.gitCommand("git-fetch", cx);
    await cx.settle();
    assert.equal(app.notes.at(-1)?.level, "success");
  });
  assert.equal(engine.git.get(a).behind, 1);
}));

await test("Fetch all remotes says when it worked, and an auto-fetch stays quiet", () => engineRepos(async ({ a, engine, cx }) => {
  await engine.request("fetch", a, cx);
  const common = engine.git.get(a).common;
  app.requests[`workbench-git.autofetch:${common}`] = { autofetch: true };
  const previous = engine.fetched.get(common);
  previous.started = 0;
  await engine.fetchRepo(common, a, cx, true);
  assert.notEqual(engine.fetched.get(common), previous);
  await cx.settle();
  assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [["Fetched a", "success"]]);
}));

await test("a dirty linked checkout keeps its open PR on hover and opens that PR in the browser", () => engineRepos(async ({ a, dir, git, write, engine, cx }) => {
  const root = join(dir, "feature"), branch = "feat/review";
  git(a, ["worktree", "add", "-q", "-b", branch, root]);
  git(a, ["remote", "set-url", "origin", "https://github.com/old/aspen.git"]);
  git(a, ["config", "url.git@github.com:kit/.insteadOf", "https://github.com/old/"]);
  write(root, "dirty");
  const pr = { headRefName: branch, number: 131, state: "OPEN", isCrossRepository: false };
  writeFileSync(join(dir, "prs.json"), JSON.stringify([
    pr, { ...pr, number: 130 }, { ...pr, number: 132, state: "CLOSED" },
    { ...pr, number: 133, state: "MERGED" }, { ...pr, number: 134, isCrossRepository: true },
    { ...pr, number: 135, headRefName: "main", isCrossRepository: true },
  ]));
  const args = () => readFileSync(join(dir, "gh-args"), "utf8").trim().split("\n");
  const refresh = async () => {
    engine.refreshGit([a, root], cx);
    await cx.settle();
    refreshSidebar(engine, [a, root], cx);
    await cx.settle();
  };
  await refresh();
  await refresh();
  const panel = Object.assign(panelOf(), { folded: new Set(), eyes: new Set() });
  panel.host.engine = engine;
  const [{ place }] = run([agent("Review", root, { named: true, branch })]);
  const menu = (x) => menuRows(panel.menuItems(x, engine.git.get(x.path)));
  const item = menu(place).find((row) => row?.key === "pr");
  assert.deepEqual([item?.label, item?.action.hint, item?.said], ["View PR on GitHub", "#131", "View PR on GitHub, #131"]);
  assert.equal(menu({ path: a, entries: [] }).some((row) => row?.key === "pr"), false, "a fork's main is not this repo's main");
  for (const hovered of [null, place.id]) {
    panel.hovered = hovered;
    const row = panel.placeRow(place, 1, null, true, {});
    assert.ok(row.flat(Infinity).includes("#131"));
    assert.match(row.label, /PR #131, uncommitted changes/);
    assert.match(row.tip, /PR #131\nHold to copy path$/);
  }
  assert.equal(args().length, 1, "one PR read serves both checkouts and repeated git reads");
  assert.match(args()[0], /^pr list .*--state open .*--repo github\.com\/kit\/aspen/);
  const selected = engine.prOf(root);
  panel.choosePlace(item.key, place, {}, cx, selected);
  await cx.settle();
  assert.equal(args()[1], "pr view 131 --web --repo github.com/kit/aspen");
  git(root, ["switch", "-q", "--detach"]);
  panel.choosePlace(item.key, place, {}, cx, selected);
  await cx.settle();
  assert.match(app.notes.at(-1).title, /checkout or PR changed/, "a stale menu cannot open a PR after a branch change");
  await refresh();
  assert.equal(menu(place).some((row) => row?.key === "pr"), false);
  assert.ok(!panel.placeRow(place, 1, null, true, {}).flat(Infinity).includes("#131"), "a detached HEAD has no PR");
  assert.equal(args().length, 2);
}));

await test("the checkout loses its PR when the remote or branch changes, GitHub fails or the PR closes", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const panel = Object.assign(panelOf(), { eyes: new Set() });
  panel.host.engine = engine;
  const file = join(dir, "prs.json"), open = '[{"headRefName":"main","number":9,"state":"OPEN","isCrossRepository":false}]';
  const now = Date.now;
  let elapsed = 0;
  Date.now = () => now() + elapsed;
  const hint = () => panel.menuItems({ path: a, entries: [] }, engine.git.get(a)).find((item) => item?.[0] === "pr")?.[3].hint;
  const read = async (json, advance = 0) => {
    elapsed += advance;
    if (json === null) rmSync(file, { force: true });
    else writeFileSync(file, json);
    engine.refreshGit([a], cx);
    await cx.settle();
    const before = hint();
    refreshSidebar(engine, [a], cx);
    if (advance) assert.equal(hint(), before, "a periodic refresh keeps the same row and menu until gh answers");
    await cx.settle();
    return hint();
  };
  try {
    assert.equal(await read(open), undefined);
    assert.ok(!existsSync(join(dir, "gh-args")), "a local remote makes no GitHub requests");
    git(a, ["remote", "set-url", "origin", "https://github.com/kit/aspen.git"]);
    assert.equal(await read(open), "#9");
    git(a, ["config", "url.git@github.com:other/.pushInsteadOf", "https://github.com/kit/"]);
    assert.equal(await read(open), undefined, "a PR from the fetch repo is unsafe when Git pushes elsewhere");
    git(a, ["config", "--unset", "url.git@github.com:other/.pushInsteadOf"]);
    git(a, ["switch", "-q", "-c", "other"]);
    assert.equal(await read(open), undefined);
    git(a, ["switch", "-q", "main"]);
    for (const missing of ["[]", "bad json", null]) {
      assert.equal(await read(open, 61_000), "#9");
      assert.equal(await read(missing, 61_000), undefined);
    }
    assert.equal(await read(open, 61_000), "#9");
    git(a, ["remote", "set-url", "origin", "https://github.com/other/aspen.git"]);
    assert.equal(await read("[]"), undefined, "a different repo never inherits the previous repo's result");
    assert.deepEqual(app.notes, [], "background reads are quiet");
  } finally {
    Date.now = now;
  }
}));
