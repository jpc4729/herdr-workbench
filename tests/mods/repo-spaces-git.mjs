#!/usr/bin/env node
// The Git reads and actions of the sidebar, in real scratch repos.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shownPlace } from "../../herdr-app/mods/repo-spaces/model.js";
import { menuRows } from "../../herdr-app/mods/repo-spaces/menus.js";
import {
  main, space, agent, sidebar, run, cases, test, warningIcon, working, app, storage, GitEngine, RepoSpaces, context, withStandIn, testAsync,
  panelOf, getRow, frameContext, refreshSidebar, engineRepos, duringFirstScan, answer, withSpaces, confirmFinish,
} from "./support/repo-spaces-host.mjs";

const { gitOf } = await import("../../herdr-app/mods/repo-spaces/git-io.js");

await testAsync("the focus command takes the keyboard after pane navigation, or after any overlay the sidebar opened while a row had it, not after one opened while it was elsewhere", () => engineRepos(async ({ a, b, git, commit, cx, view }) => {
  let rowHas = false, focusCalls = 0;
  const panel = panelOf();
  panel.focus.listed = ["repo-x"];
  panel.engine.sidebar = () => view;
  panel.focus.handles.set("repo-x", { is_focused: () => rowHas, focus() { focusCalls++; } });
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  git(a, ["fetch", "-q"]);
  view.items = [working(a)];
  panel.focusCommand();
  assert.equal(focusCalls, 1, "pane navigation");
  const overlays = {
    "workbench-start": () => panel.openStart({}),
    "workbench-git": () => panel.engine.openGitFor("settings", a),
    "workbench-confirm": () => panel.engine.request("pull", a, cx),
    "workbench-accounts": () => panel.openAccounts(),
  };
  for (const [mod, open] of Object.entries(overlays)) {
    for (const had of [false, true]) {
      rowHas = had;
      app.overlays = [];
      const before = focusCalls;
      await open();
      await cx.settle();
      assert.deepEqual(app.overlays.map((o) => o.mod), [mod]);
      panel.focusCommand();
      assert.equal(focusCalls - before, had ? 1 : 0, `${mod} opened while ${had ? "a row" : "nothing here"} had the keyboard`);
      panel.focusCommand();
      assert.equal(focusCalls - before, had ? 2 : 1, `then pane navigation, after ${mod}`);
    }
  }
}));

await testAsync("render only publishes paths, and the next timer reads the latest set unless the panel closed", async () => {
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

await testAsync("minute checks keep polling without repainting unchanged Git and PR hints", () => engineRepos(async ({ engine, cx, git, a, dir, write }) => {
  const now = Date.now;
  let time = now(), redraws = 0;
  cx.notify = () => { redraws++; };
  git(a, ["remote", "set-url", "origin", "https://github.com/kit/aspen.git"]);
  const prs = (headRefName) => writeFileSync(join(dir, "prs.json"), JSON.stringify([{ headRefName, number: 42, state: "OPEN", isCrossRepository: false }]));
  const tick = async () => {
    redraws = 0;
    time += 61_000;
    engine.refreshDue(cx);
    await cx.settle();
    return redraws;
  };
  try {
    Date.now = () => time;
    prs("main");
    assert.equal(await tick(), 1, "the checkout gained a GitHub remote");
    assert.equal(await tick(), 1, "the shown branch gained a PR");
    assert.equal(engine.prOf(a).number, 42);
    assert.equal(await tick(), 0, "same counts, settings and PR");
    prs("other");
    assert.equal(await tick(), 1, "the shown branch lost its PR");
    prs("another");
    assert.equal(await tick(), 0, "another branch changed");
    time += 20_000;
    assert.equal(await tick(), 0, "expiring an unrelated PR after sleep leaves the row unchanged");
    write(a, "edit");
    assert.equal(await tick(), 1, "the pencil appeared");
    assert.equal(engine.git.get(a).dirty, true);
    assert.equal(await tick(), 0);
  } finally {
    Date.now = now;
  }
}));

await testAsync("evicting PR hints does not release the three gh slots before their commands finish", async () => {
  const engine = new GitEngine(), cx = context(), calls = [];
  const show = (repos) => {
    engine.git.clear();
    for (const repo of repos) engine.git.set("/" + repo, { prTarget: { repo, head: "main" } });
    engine.refreshDue(cx);
  };
  await withStandIn("exec", async (cmd, args, { cwd }) => {
    const done = Promise.withResolvers();
    calls.push({ cmd, cwd, done });
    return done.promise;
  }, async () => {
    show(["a", "b", "c"]);
    await cx.sleep();
    assert.deepEqual(calls.map(({ cmd, cwd }) => [cmd, cwd]), [["gh", "/a"], ["gh", "/b"], ["gh", "/c"]]);
    show(["d", "e", "f"]);
    await cx.sleep();
    assert.equal(calls.length, 3);
    calls[0].done.resolve({ code: 0, stdout: "[]" });
    await cx.sleep();
    engine.refreshDue(cx);
    await cx.sleep();
    assert.equal(calls.length, 4, "the next tick can use the one released slot");
    assert.equal(engine.prs.has("a"), false, "a late result cannot restore an evicted hint");
    for (const { done } of calls.slice(1)) done.resolve({ code: 0, stdout: "[]" });
    await cx.settle();
  });
});

await testAsync("the sidebar limits background reads to two, merges pending paths and gives explicit reads priority", async () => {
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

await testAsync("an explicit read that could not start restores fallback polling even for a previous non-repo", async () => {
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

await testAsync("hidden windows defer new checkouts, watch bursts and overdue scans until visible", () => engineRepos(async ({ a, b, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn;
  const common = engine.git.get(a).common;
  let visible = false;
  const calls = [];
  await withStandIn("window", () => ({ active: true, visible }), () => withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("--git-common-dir")) calls.push(opts.cwd);
    return exec(cmd, args, opts);
  }, async () => {
    refreshSidebar(engine, [a, b], cx);
    await changeGitFolder(engine, cx, common, ["HEAD", "refs/heads/main"]);
    assert.deepEqual(calls, []);
    visible = true;
    refreshSidebar(engine, [a, b], cx);
    await cx.settle();
    assert.deepEqual(calls.splice(0).sort(), [a, b]);
    const now = Date.now;
    try {
      Date.now = () => now() + 61_000;
      visible = false;
      refreshSidebar(engine, [a, b], cx);
      await cx.settle();
      assert.deepEqual(calls, []);
      visible = true;
      refreshSidebar(engine, [a, b], cx);
      await cx.settle();
      assert.deepEqual(calls.sort(), [a, b]);
    } finally {
      Date.now = now;
    }
  }));
}));

await testAsync("one rev-parse finds both git folders in every kind of checkout, also with line breaks in its path", () => engineRepos(async ({ dir, a, git }) => {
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

await testAsync("the timer converts the layout only when a read, a PR lookup or a config change would start", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn, now = Date.now;
  let time = now(), layouts = 0, hidden = false, visible = true, calls = [];
  const tick = async (ms = 1_000) => {
    time += ms;
    layouts = 0;
    calls = [];
    engine.refreshDue(cx);
    await cx.settle();
    return layouts;
  };
  const ran = (word) => calls.some((args) => args.includes(word));
  git(a, ["remote", "set-url", "origin", "https://github.com/kit/aspen.git"]);
  writeFileSync(join(dir, "prs.json"), "[]");
  Date.now = () => time;
  try {
    await withStandIn("layout", () => { layouts++; return { id: "sidebar", hidden }; }, () => withStandIn("window", () => ({ active: true, visible }), () => withStandIn("exec", (cmd, args, opts) => {
      calls.push([cmd, ...args]);
      return exec(cmd, args, opts);
    }, async () => {
      assert.equal(await tick(61_000), 1, "a read is due");
      assert.ok(ran("--git-common-dir"));
      assert.equal(await tick(), 1, "the read found a GitHub remote");
      assert.ok(ran("gh") && !ran("--git-common-dir"));
      for (let i = 0; i < 5; i++) assert.equal(await tick(), 0, "nothing is due");
      assert.deepEqual(calls, []);

      app.requests["workbench-git.changed"] = 1;
      hidden = true;
      assert.equal(await tick(), 1);
      assert.deepEqual(calls, [], "a hidden sidebar leaves the config change for later");
      hidden = false;
      assert.equal(await tick(), 1);
      assert.ok(ran("config"));
      assert.equal(await tick(), 0);

      hidden = true;
      assert.equal(await tick(61_000), 1);
      assert.deepEqual(calls, [], "a hidden sidebar starts neither reads nor PR lookups");
      hidden = false;
      assert.equal(await tick(), 1);
      assert.ok(ran("--git-common-dir") && ran("gh"));

      visible = false;
      engine.reads.queue([a], "scan", cx);
      assert.equal(await tick(), 0);
      assert.deepEqual(calls, []);
      visible = true;
      assert.equal(await tick(), 1, "a pending read resumes");
      assert.ok(ran("--git-common-dir"));
    })));
  } finally {
    Date.now = now;
  }
}));

await testAsync("a full queue publishes finished reads without converting the layout again", async () => {
  const engine = new GitEngine(), cx = context(), release = Promise.withResolvers();
  let layouts = 0, redraws = 0;
  cx.notify = () => { redraws++; };
  await withStandIn("layout", () => { layouts++; return { id: "sidebar" }; }, () => withStandIn("exec", async (_cmd, _args, { cwd }) => {
    if (cwd !== "/quick") await release.promise;
    return { code: 128, stderr: "not a git repository", stdout: "" };
  }, async () => {
    refreshSidebar(engine, ["/quick", "/slow", "/slower", "/last"], cx);
    for (let i = 0; i < 5; i++) await cx.sleep();
    assert.deepEqual([layouts, redraws, [...engine.git.keys()]], [1, 0, ["/quick"]]);
    engine.refreshDue(cx);
    engine.refreshDue(cx);
    assert.deepEqual([layouts, redraws], [1, 1], "the path that waits for a slot is not due again");
    release.resolve();
    await cx.settle();
    assert.deepEqual([...engine.git.keys()].sort(), ["/last", "/quick", "/slow", "/slower"]);
  }));
});

await testAsync("an auto-fetch refreshes two paths at a time and leaves room for a manual refresh", () => engineRepos(async ({ a, engine, cx }) => {
  const paths = [a, join(a, "one"), join(a, "two"), join(a, "three")];
  for (const path of paths.slice(1)) mkdirSync(path);
  refreshSidebar(engine, paths, cx);
  await cx.settle();
  const { exec } = globalThis.herdrStandIn, calls = [], release = Promise.withResolvers();
  app.requests[`workbench-git.autofetch:${engine.git.get(a).common}`] = { autofetch: true };
  await withStandIn("exec", async (cmd, args, opts) => {
    // Pause scans only, letting the pre-fetch identity check finish first.
    if (args.includes("--absolute-git-dir")) {
      calls.push(opts.cwd);
      await release.promise;
    }
    return exec(cmd, args, opts);
  }, async () => {
    try {
      await engine.fetchRepo(engine.git.get(a).common, a, cx, true);
      await cx.sleep();
      assert.equal(calls.length, 2);
      const manual = paths.find((path) => !calls.includes(path));
      engine.refreshGit([manual], cx);
      await cx.sleep();
      assert.equal(calls.length, 3);
      assert.equal(calls[2], manual);
    } finally {
      release.resolve();
      await cx.settle();
    }
    assert.deepEqual(calls.toSorted(), paths.toSorted());
  });
}));

await testAsync("slow status scans back off without freezing tracking, action checks or explicit refreshes", () => engineRepos(async ({ a, commit, write, engine, cx }) => {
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

await testAsync("background fetch requires a current Workbench preference and the same repo", () => engineRepos(async ({ a, b, dir, git, engine, cx }) => {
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

await testAsync("Git settings reread only affected configs and recover from global, missed or legacy writes", () => engineRepos(async ({ a, b, dir, git, engine, cx }) => {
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

await testAsync("a palette fetch during the first scan updates the upstream count immediately", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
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

await testAsync("a Git action does not reopen a row removed while it ran", () => engineRepos(async ({ a, write, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn;
  write(a, "to stash");
  await withStandIn("exec", (cmd, args, opts) => {
    if (args.includes("stash") && args.includes("push")) refreshSidebar(engine, [], cx);
    return exec(cmd, args, opts);
  }, async () => {
    await engine.request("stash", a, cx);
    await cx.settle();
    assert.equal(engine.git.has(a), false);
    assert.equal(engine.configKnown.has(a), false);
  });
}));

for (const reopen of ["before", "after"]) {
  await testAsync(`a Git failure cannot mark a checkout reopened ${reopen} the response`, () => engineRepos(async ({ a, write, engine, cx }) => {
    const { exec } = globalThis.herdrStandIn;
    write(a, "to stash");
    await withStandIn("exec", (cmd, args, opts) => {
      if (!args.includes("stash") || !args.includes("push")) return exec(cmd, args, opts);
      refreshSidebar(engine, [], cx);
      if (reopen === "before") refreshSidebar(engine, [a], cx);
      return Promise.resolve({ code: 1, stderr: "failed", stdout: "" });
    }, async () => {
      await engine.request("stash", a, cx);
      await cx.settle();
      assert.match(app.notes.at(-1).title, /Stash failed/);
      if (reopen === "after") refreshSidebar(engine, [a], cx);
      await cx.settle();
      assert.equal(engine.failed.has(a), false);
    });
  }));
}

await testAsync("a closing sidebar drops a pending config read and the refs it belongs to", () => engineRepos(async ({ a, engine, cx }) => {
  const { exec } = globalThis.herdrStandIn, before = engine.git.get(a);
  const ready = Promise.withResolvers(), config = Promise.withResolvers();
  assert.equal(engine.configKnown.get(a).ffOnly, false);
  engine.config.delete(a); // The fixture's first scan can share this refresh's timestamp.
  await withStandIn("exec", (cmd, args, opts) => {
    if (!args.includes("config")) return exec(cmd, args, opts);
    ready.resolve();
    return config.promise;
  }, async () => {
    engine.refreshGit([a], cx);
    await ready.promise;
    engine.close();
    config.resolve({ code: 0, stdout: "pull.ff\nonly\0" });
    await cx.settle();
    assert.equal(engine.configKnown.get(a).ffOnly, false);
    assert.ok(!engine.git.has(a) || engine.git.get(a) === before);
  });
}));

await testAsync("a closing sidebar protects a running commit until its timeout and cannot release the next copy's lock", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const panel = Object.assign(panelOf(), { engine });
  const other = new GitEngine(() => view, () => {}, () => {}, () => {});
  const locks = () => [other.net.size, other.busy.size, other.stashing.size];
  const state = engine.git.get(a);
  write(a, "2");
  git(a, ["add", "f"]);
  await engine.openFinish({ folder: a, branch: "main", git: state });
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
    const finishing = engine.performFinish(engine.pending, { action: "staged", message: "test commit" }, cx);
    const timeout = await started.promise;
    const now = Date.now;
    let time = now() + 300_000;
    Date.now = () => time;
    try {
      assert.deepEqual(locks(), [1, 1, 1], "a live sidebar keeps all three locks");
      panel.close(cx);
      assert.equal(panel.menuScroll.released, true);
      assert.equal(panel.sessionScroll.released, true);
      assert.equal(panel.viewFocus.released, true);
      assert.equal(panel.filterFocus.released, true);
      time += timeout - 1;
      assert.deepEqual(locks(), [1, 1, 1], "the commit can outlive its sidebar");
      time += 300_000;
      assert.deepEqual(locks(), [0, 0, 0], "all abandoned locks expire");
      const replacement = other.fetchRepo(state.common, a, cx);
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

await testAsync("a sidebar can fetch again after Herdr cancels another copy during its config read", () => engineRepos(async ({ a, engine, cx, view }) => {
  const panel = panelOf("closing");
  panel.engine = new GitEngine(() => view, () => {}, () => {}, () => {});
  const { common } = engine.git.get(a);
  const { exec } = globalThis.herdrStandIn;
  const now = Date.now;
  let pending = false, fetches = 0;
  await withStandIn("exec", (cmd, args, opts) => {
    if (!pending && args.includes("config")) {
      pending = true;
      return new Promise(() => {});
    }
    if (args.includes("fetch")) fetches++;
    return exec(cmd, args, opts);
  }, async () => {
    void panel.engine.fetchRepo(common, a, cx);
    assert.equal(pending, true);
    panel.close(cx);
    try {
      Date.now = () => now() + 300_000;
      await engine.fetchRepo(common, a, cx);
      await cx.settle();
      assert.equal(fetches, 1, "the cancelled fetch no longer owns the repo");
    } finally {
      Date.now = now;
    }
  });
}));

await testAsync("sidebar copies share Git locks across linked checkouts and release them on failure", () => engineRepos(async ({ a, dir, git, write, engine, cx, view }) => {
  const linked = join(dir, "linked");
  git(a, ["worktree", "add", "-q", "-b", "topic", linked]);
  const other = new GitEngine(() => view, () => {}, () => {}, () => {});
  const { exec } = globalThis.herdrStandIn;
  const writes = [];
  write(a, "local");
  write(linked, "linked");
  await withStandIn("exec", async (cmd, args, opts) => {
    const op = args.find((arg) => ["fetch", "pull", "stash"].includes(arg));
    if (op && !args.includes("list")) {
      writes.push([op, opts.cwd]);
      if (opts.cwd === a && op === "fetch") {
        await other.request("fetch", linked, cx);
        throw new Error("fetch failed");
      }
      if (opts.cwd === a && op === "stash") {
        await other.request("stash", linked, cx);
        await other.request("pull", a, cx);
        throw new Error("stash failed");
      }
    }
    return exec(cmd, args, opts);
  }, async () => {
    for (const op of ["fetch", "stash"]) {
      await engine.request(op, a, cx);
      await cx.settle();
      assert.deepEqual(writes.at(-1), [op, a], "the other copy cannot write while the lock is held");
      await other.request(op, linked, cx);
      await cx.settle();
    }
  });
  assert.deepEqual(writes, [["fetch", a], ["fetch", linked], ["stash", a], ["stash", linked]]);
  assert.deepEqual([engine.net.size, engine.busy.size, engine.stashing.size], [0, 0, 0]);
}));

await testAsync("a dirty linked checkout keeps its open PR on hover and opens that PR in the browser", () => engineRepos(async ({ a, dir, git, write, engine, cx }) => {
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
  const panel = Object.assign(panelOf(), { folded: new Set(), eyes: new Set(), engine });
  const [{ place }] = run([agent("Review", root, { named: true, branch })]);
  const menu = (x) => menuRows(panel.menuItems(x, engine.git.get(x.path)));
  const item = menu(place).find((row) => row?.key === "pr");
  assert.deepEqual([item?.label, item?.action.hint, item?.said], ["View PR on GitHub", "#131", "View PR on GitHub, #131"]);
  assert.equal(menu({ path: a }).some((row) => row?.key === "pr"), false, "a fork's main is not this repo's main");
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

await testAsync("the checkout loses its PR when the remote or branch changes, GitHub fails or the PR closes", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const panel = Object.assign(panelOf(), { eyes: new Set(), engine });
  const file = join(dir, "prs.json"), open = '[{"headRefName":"main","number":9,"state":"OPEN","isCrossRepository":false}]';
  const now = Date.now;
  let elapsed = 0;
  Date.now = () => now() + elapsed;
  const hint = () => panel.menuItems({ path: a }, engine.git.get(a)).find((item) => item?.[0] === "pr")?.[3].hint;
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

await testAsync("the worktree menu copies and opens the root from a nested session even while Git is busy", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const root = join(dir, "review folder ");
  git(a, ["worktree", "add", "-q", "-b", "feat/review", root]);
  const nested = join(root, "scripts");
  mkdirSync(nested);
  const [{ place: { path } }] = run([agent("Review", nested, { named: true, branch: "feat/review" })]);
  assert.equal(path, nested);
  refreshSidebar(engine, [path], cx);
  await cx.settle();
  const state = engine.git.get(path);
  const panel = new RepoSpaces();
  panel.engine = engine;
  panel.engine.net.set(state.common, { op: "fetch", path });
  panel.eyes = new Set([path]);
  const items = panel.menuItems({ path, key: path }, state);
  assert.deepEqual(items.find((item) => item?.[0] === "saved")[3].hint, "✓", "Saved sessions shows whether it is on");
  assert.equal(items.find((item) => item?.[0] === "fetch")[3].busy, true, "a git item takes its gitActions");
  const { exec } = globalThis.herdrStandIn;
  const opened = [];
  const spy = async (command, args, opts) => {
    if (command === "env") return exec(command, args, opts);
    opened.push([command, ...args]);
    return { code: 0 };
  };
  await withStandIn("exec", spy, async () => {
    panel.choosePlace(items.find((item) => item?.[1] === "Open in VS Code")[0], { path }, {}, cx);
    await cx.settle();
    assert.deepEqual(opened, [["/usr/bin/open", "-a", "Visual Studio Code", root]]);
  });
  const copied = [];
  cx.write_to_clipboard = (text) => copied.push(text);
  for (const label of ["Copy path", "Copy name"]) {
    const [id, , , action] = items.find((item) => item?.[1] === label);
    assert.equal(action.enabled, true);
    panel.choosePlace(id, { path, key: path }, {}, cx);
    await cx.settle();
  }
  assert.deepEqual(copied, [root, "review folder "]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [["Copied path", root, "success"], ["Copied name", "review folder ", "success"]]);
  await engine.copyWorktree(dir, false, cx);
  await cx.settle();
  assert.deepEqual(copied, [root, "review folder "], "failed lookup leaves the clipboard unchanged");
  assert.deepEqual([app.notes.at(-1).title, app.notes.at(-1).level], ["Couldn't copy path", "error"]);
  const folder = join(dir, "notes");
  panel.choosePlace("copy-name", { path: folder, key: folder }, {}, cx);
  panel.choosePlace("copy-path", { path: folder, key: folder }, {}, cx);
  await cx.settle();
  assert.deepEqual(copied.slice(2), ["notes", folder], "a folder outside git copies its own path and name");
  panel.engine.net.delete(state.common);
  assert.deepEqual(app.notes.slice(-2).map((n) => n.title), ["Copied name", "Copied path"]);
}));

await testAsync("a click or Enter on a checkout or folder row folds it, and a steady held press copies its path with the toast", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const root = join(dir, "review");
  git(a, ["worktree", "add", "-q", "-b", "feat/review", root]);
  const folder = join(dir, "notes");
  mkdirSync(folder);
  const places = run([
    agent("Primary", a, { named: true }), agent("Review", root, { named: true, branch: "feat/review" }), agent("Notes", folder, { named: true, branch: null }),
  ]).map((item) => item.place);
  assert.deepEqual(places.map((x) => x.path), [a, root, folder]);
  refreshSidebar(engine, [root, folder], cx);
  await cx.settle();
  assert.equal(engine.git.get(folder), null, "the notes folder is outside git");
  storage.clear();
  app.notes = [];
  const panel = panelOf();
  Object.assign(panel, { folded: new Set(), engine });
  const copied = [];
  // The timers of a press, which run when the test says so, unless cancelled.
  const timers = [];
  Object.assign(cx, {
    write_to_clipboard: (text) => copied.push(text), stop_propagation() {},
    timer: { after: (ms, fn) => { const task = { ms, fn, cancel() { task.off = true; } }; timers.push(task); return task; } },
  });
  const elapse = () => timers.splice(0).filter((task) => !task.off).forEach((task) => task.fn(cx));
  const press = (row, at = { x: 10, y: 10 }) => row.presses.left.forEach((handler) => handler({ position: at }, cx));
  for (const x of places) {
    panel.focus.handles.set(x.id, { is_focused: () => true, focus() {} });
    const row = () => panel.placeRow(x, 0, null, false, {});
    assert.equal(row().tip.split("\n").at(-1), "Hold to copy path", "the tooltip says what a held press does");
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), true, "a click folds it");
    row().keyDown({ keystroke: "enter" }, cx);
    assert.equal(panel.folded.has(x.key), false, "Enter unfolds it");
    // A press released before HOLD_MS, also outside the row with the pointer back over it, copies nothing.
    press(row());
    panel.windowMouseUp({ local_position: { x: 300, y: 10 }, bounds: { width: 240, height: 600 } }, cx);
    panel.hovered = x.id;
    elapse();
    // A press that moves more than HOLD_SLOP is no hold either.
    press(row());
    panel.windowMouseMove({ position: { x: 15, y: 10 }, pressed_button: "left" }, cx);
    elapse();
    assert.deepEqual(copied, [], "a short or moving press copies nothing");
    // A steady press copies its path, also with jitter under HOLD_SLOP and
    // while GPUI says the row is not hovered, and the click that ends it does not fold.
    panel.hovered = null;
    press(row());
    panel.windowMouseMove({ position: { x: 12, y: 11 }, pressed_button: "left" }, cx);
    assert.deepEqual(timers.filter((task) => !task.off).map((task) => task.ms).filter((ms) => ms > 0), [500]);
    elapse();
    await cx.settle();
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), false, "the click that ends a hold does not fold it");
    row().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), true, "the next click folds it again");
    row().click({ click_count: 1 }, cx);
    copied.splice(0).forEach((path) => app.notes.push({ copied: path }));
  }
  assert.deepEqual(app.notes.filter((n) => n.copied).map((n) => n.copied), [a, root, folder]);
  assert.deepEqual(app.notes.filter((n) => n.title).map((n) => [n.title, n.body, n.level]), [a, root, folder].map((path) => ["Copied path", path, "success"]));
}));

await testAsync("a git action that is off warns with its menu label and reason", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  await engine.request("pop", a, cx);
  await engine.request("push", a, cx);
  commit(b, "2");
  git(b, ["push", "-q"]);
  git(a, ["fetch", "-q"]);
  commit(a, "3");
  await engine.request("push", a, cx);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [
    ["Can't pop stash in a: no stash", undefined, "warning"],
    ["Can't push in a: nothing to push", undefined, "warning"],
    ["Can't push in a: pull first", "Pull first: origin/main has 1 commit this branch lacks", "warning"],
  ]);
}));

await testAsync("a selected worker uses its own checkout for commands and warnings", () => engineRepos(async ({ a, b, engine }) => {
  const worker = agent("Worker", b, { status: "blocked", active: true });
  const buildView = () => sidebar([worker, agent("Lead", a)], [{ address: "Worker-t0", parent: "Lead-t0", state: "live" }]);
  const { items, shown } = buildView();
  const agents = (path) => engine.agentsIn(items, path, join(path, ".git"));
  assert.deepEqual([shownPlace(items, shown)?.path, (await agents(a)).length, (await agents(b)).length], [b, 0, 1]);
  worker.s.machine = "remote";
  const remote = buildView();
  assert.equal(shownPlace(remote.items, remote.shown), null);
  const background = sidebar([agent("Lead", a)], [
    { address: "bg", parent: "Lead-t0", state: "live", status: "working", cwd: b },
  ]);
  assert.equal((await engine.agentsIn(background.items, b, join(b, ".git"))).length, 1);
}));

await testAsync("a menu never shows another checkout's Stash and Pop facts", () => engineRepos(async ({ a, b, write, engine, cx }) => {
  const panel = panelOf();
  panel.engine = engine;
  write(a, "2");
  panel.openMenu("place-a", cx, a);
  await cx.settle();
  assert.equal(panel.facts.dirty, true);
  panel.closeMenu(cx);
  panel.openMenu("place-b", cx, null);
  assert.equal(panel.facts, null, "a menu opened before its checkout's first read shows no facts");
  panel.openMenu("place-b", cx, b);
  await cx.settle();
  assert.equal(panel.facts.dirty, false);
}));

await testAsync("a Pop click checks the stash shown before the menu facts refreshed", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "mine");
  git(a, ["stash", "push"]);
  const panel = Object.assign(panelOf(), { engine });
  const [{ place }] = run([agent("Review", a, { named: true })]);
  panel.openMenu(place.id, cx, a);
  await cx.settle();
  const pop = getRow(panel.placeRow(place, 1, null, true, {}), `menu-pop-${place.id}`);
  write(a, "theirs");
  git(a, ["stash", "push"]);
  panel.loadFacts(a, cx);
  await cx.settle();
  pop.click({}, { ...cx, stop_propagation() {} });
  await cx.settle();
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").length, 2);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await testAsync("a Push click cannot use a new upstream learned since the menu was drawn", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  const base = git(a, ["rev-parse", "HEAD"]);
  git(a, ["push", "-q", "origin", "main:refs/heads/other"]);
  commit(a, "local");
  engine.refreshGit([a], cx);
  await cx.settle();
  const panel = Object.assign(panelOf(), { engine });
  const [{ place }] = run([agent("Review", a, { named: true })]);
  panel.openMenu(place.id, cx, a);
  await cx.settle();
  const push = getRow(panel.placeRow(place, 1, null, true, {}), `menu-push-${place.id}`);
  assert.match(push.tip, /origin\/main/);
  git(a, ["branch", "--set-upstream-to=origin/other", "main"]);
  engine.refreshGit([a], cx);
  await cx.settle();
  assert.equal(engine.git.get(a).upstream, "origin/other");
  push.click({}, { ...cx, stop_propagation() {} });
  await cx.settle();
  for (const branch of ["main", "other"]) assert.equal(git(join(dir, "remote.git"), ["rev-parse", branch]), base);
  assert.match(app.notes.at(-1).body, /upstream changed/);
}));

await testAsync("Push targets the displayed upstream even with a different pushRemote", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  git(dir, ["clone", "-q", "--bare", "remote.git", "other.git"]);
  git(a, ["remote", "add", "other", join(dir, "other.git")]);
  git(a, ["config", "branch.main.pushRemote", "other"]);
  const base = git(a, ["rev-parse", "HEAD"]);
  commit(a, "local");
  await engine.request("push", a, cx);
  await cx.settle();
  assert.equal(git(join(dir, "other.git"), ["rev-parse", "main"]), base);
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "main"]), git(a, ["rev-parse", "HEAD"]));
}));

await testAsync("Sync leaves matching branches other than the shown one alone", () => engineRepos(async ({ a, dir, git, commit, engine, cx }) => {
  git(a, ["config", "push.default", "matching"]);
  git(a, ["push", "-q", "origin", "main:refs/heads/private"]);
  const base = git(a, ["rev-parse", "HEAD"]);
  commit(a, "private");
  git(a, ["branch", "private"]);
  commit(a, "local");
  await engine.request("sync", a, cx);
  await cx.settle();
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "private"]), base);
  assert.equal(git(join(dir, "remote.git"), ["rev-parse", "main"]), git(a, ["rev-parse", "HEAD"]));
}));

await testAsync("Pop keeps a replacement stash from the same branch made after its prompt", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  view.items = [working(a)];
  write(a, "mine");
  git(a, ["stash", "push"]);
  await engine.request("pop", a, cx);
  write(a, "theirs");
  git(a, ["stash", "push"]);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").length, 2);
  assert.match(app.notes[0].body, /newest stash changed/);
}));

await testAsync("a changed upstream cancels the pending pull", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  commit(b, "other");
  git(b, ["push", "-q", "origin", "main:refs/heads/other"]);
  git(a, ["fetch", "-q", "origin"]);
  git(a, ["branch", "--set-upstream-to=origin/other"]);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  assert.match(app.notes[0].body, /changed/);
  assert.equal(app.notes[0].icon, warningIcon, "a warning shows its icon, not the gray working dot");
}));

await testAsync("a pull asks first while an agent works in the checkout, and its confirm runs it", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  const { mod, props: { title, detail, lines, verb, destructive } } = app.overlays[0];
  assert.deepEqual({ mod, title, detail, lines, verb, destructive }, {
    mod: "workbench-confirm",
    title: "Pull into main while 1 agent works there?",
    detail: "Merges new commits from origin/main into ~/a.",
    lines: ["◐ Fix"],
    verb: "Pull anyway",
    destructive: false,
  });
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(readFileSync(join(a, "f"), "utf8"), "2\n");
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.deepEqual(app.notes.filter((n) => n.level !== "success"), [], "the same answer again is ignored, with no toast");
}));

await testAsync("worktree notification actions are bounded, one-shot and expire even between timer ticks", async () => {
  const opened = [], engine = new GitEngine(null, null, (props) => opened.push(props.branch)), cx = context();
  const commands = Array.from({ length: 100 }, (_, i) => engine.actionsCommand({ branch: "topic-" + i }, main));
  engine.worktreeCommand(commands[0], cx);
  engine.worktreeCommand(commands.at(-1), cx);
  engine.worktreeCommand(commands.at(-1), cx);
  const now = Date.now;
  try {
    Date.now = () => now() + 61_000;
    engine.worktreeCommand(commands.at(-2), cx);
  } finally {
    Date.now = now;
  }
  assert.deepEqual(opened, ["topic-99"]);
});

await testAsync("a confirm answered after its window runs nothing and says so", () => engineRepos(async ({ a, b, git, commit, engine, cx, view }) => {
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  const now = Date.now;
  Date.now = () => now() + 61_000;
  try {
    engine.gitCommand(answer(app.overlays[0]), cx);
    await cx.settle();
  } finally {
    Date.now = now;
  }
  assert.equal(readFileSync(join(a, "f"), "utf8"), "1\n");
  assert.deepEqual(app.notes.map((n) => [n.title, n.level, n.icon]), [["Confirmation expired. Nothing ran.", "warning", warningIcon]]);
}));

await testAsync("Abort merge always asks first with a destructive named verb, and its confirm aborts", () => engineRepos(async ({ a, b, git, commit, engine, cx }) => {
  git(a, ["config", "pull.rebase", "false"]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  commit(a, "mine");
  assert.throws(() => git(a, ["pull", "-q"]), "the pull stops on a conflict");
  await engine.request("abort", a, cx);
  const { mod, props: { title, detail, lines, verb, destructive } } = app.overlays[0];
  assert.deepEqual({ mod, title, detail, lines, verb, destructive }, {
    mod: "workbench-confirm",
    title: "Abort the merge in a?",
    detail: "Puts ~/a back as it was before the merge and drops the conflict fixes made so far.",
    lines: [],
    verb: "Abort merge",
    destructive: true,
  });
  assert.equal(existsSync(join(a, ".git/MERGE_HEAD")), true, "nothing runs before the answer");
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(existsSync(join(a, ".git/MERGE_HEAD")), false);
  assert.equal(readFileSync(join(a, "f"), "utf8"), "mine\n");
}));

await testAsync("a git action and the sync's check read no git status, which only the sidebar's read runs", () => engineRepos(async ({ a, commit, engine, cx }) => {
  const statuses = [];
  const { exec } = globalThis.herdrStandIn;
  const spy = (command, args, opts) => {
    if (args.includes("status")) statuses.push(args);
    return exec(command, args, opts);
  };
  await withStandIn("exec", spy, async () => {
    const refreshGit = engine.refreshGit;
    engine.refreshGit = () => {};
    commit(a, "2");
    await engine.request("sync", a, cx);
    await cx.settle();
    assert.deepEqual(statuses, [], "pull, the check before the push and the push wait for no status");
    engine.refreshGit = refreshGit;
    engine.refreshGit([a], cx);
    await cx.settle();
    assert.equal(statuses.length, 1, "the sidebar's read finds the changes dot");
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

await testAsync("the git folder watch ignores fsmonitor cookies and merges a burst of ref changes", () => engineRepos(async ({ a, engine, cx }) => {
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

await testAsync("Copy repo path copies the main worktree, never a linked one", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const linked = join(dir, "feat");
  git(a, ["worktree", "add", "-q", "-b", "feat", linked]);
  const panel = new RepoSpaces();
  panel.engine = engine;
  const copied = [];
  cx.write_to_clipboard = (text) => copied.push(text);
  panel.chooseRepo("copy-path", { key: "kit/a", label: "a", path: linked }, {}, false, cx);
  await cx.settle();
  assert.deepEqual(copied, [a]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level]), [["Copied repo path", a, "success"]]);
}));

await testAsync("Fetch all remotes says when it worked, and an auto-fetch stays quiet", () => engineRepos(async ({ a, engine, cx }) => {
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

await testAsync("an answer to a confirm that a newer one replaced runs nothing and says so", () => engineRepos(async ({ a, b, git, commit, write, engine, cx, view }) => {
  commit(b, "2");
  git(b, ["push", "-q"]);
  view.items = [working(a)];
  await engine.request("pull", a, cx);
  write(a, "mine");
  await engine.request("stash", a, cx);
  engine.gitCommand(answer(app.overlays[0]), cx);
  await cx.settle();
  assert.equal(readFileSync(join(a, "f"), "utf8"), "mine\n", "neither the pull nor the stash ran");
  assert.deepEqual(app.notes.map((n) => [n.title, n.level, n.icon]), [["Confirmation expired. Nothing ran.", "warning", warningIcon]]);
  engine.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.equal(git(a, ["stash", "list"]).trim().split("\n").filter(Boolean).length, 1, "the newer confirm still runs");
}));

await testAsync("another sidebar copy stays quiet on an answer to a confirm it did not open", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const other = new GitEngine(() => view, () => {}, () => {}, (spec) => app.overlays.push(spec));
  view.items = [working(a)];
  write(a, "theirs");
  await other.request("stash", a, cx);
  write(a, "mine");
  await engine.request("stash", a, cx);
  other.gitCommand(answer(app.overlays[1]), cx);
  await cx.settle();
  assert.deepEqual(app.notes, [], "the copy with its own open confirm says nothing");
  assert.equal(git(a, ["stash", "list"]).trim(), "", "and runs nothing");
}));

await testAsync("a palette commit during the first scan refreshes the root and selected subfolder", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  const cwd = join(a, "src");
  mkdirSync(cwd);
  write(a, "2");
  git(a, ["add", "f"]);
  const here = space("a", [[{ cwd, branch: "main", focused: true }]], { active: true });
  await duringFirstScan(engine, [a, cwd], () => withSpaces([here], [], async () => {
    engine.finishCommand("finish-current", cx);
    await cx.settle();
    confirmFinish(engine, cx, "staged");
    await cx.settle();
    assert.equal(app.notes.at(-1).level, "success");
  }));
  assert.deepEqual([a, cwd].map((path) => engine.git.get(path).ahead), [1, 1]);
}));

await testAsync("an evicted Finish answer clears only its own message and cannot commit", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "2");
  git(a, ["add", "f"]);
  await engine.openFinish({ folder: a, branch: "main", git: engine.git.get(a) });
  const command = answer(app.overlays.at(-1));
  for (let i = 0; i < 64; i++) engine.confirmation("stash");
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

await testAsync("the tab and palette use only the active local checkout, including a subfolder", () => engineRepos(async ({ a, b, git, engine, cx, write }) => {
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
    engine.finishCommand("finish-current", cx);
    await cx.settle();
    assert.deepEqual(app.overlays.map((o) => [o.mod, o.props.branch]), [["workbench-finish", "main"]]);
    app.overlays = [];
    here.s.tabs.pop();
    here.ps.pop();
    here.s.tabs[0].active = here.ps[0].focused = true;
    const tab = (request) => {
      app.requests["workbench-notes.finish"] = { path: a, branch: "main", at: Date.now(), ...request };
      engine.finishCommand("finish", cx);
      assert.equal(app.requests["workbench-notes.finish"], null);
    };
    for (const invalid of [{ at: Date.now() - 60_000 }, { path: b }, { branch: "other" }]) {
      tab(invalid);
      await cx.settle();
    }
    here.s.machine = "remote";
    engine.finishCommand("finish-current", cx);
    await cx.settle();
    here.s.machine = null;
    assert.equal(app.overlays.length, 0);
    tab();
    engine.finishCommand("finish", cx);
    await cx.settle();
    assert.equal(app.overlays.length, 1);
    const review = app.overlays[0];
    assert.deepEqual([review.mod, review.kind, review.width, review.props.branch, review.props.staged], ["workbench-finish", "dialog", 560, "main", 1]);
    assert.ok(review.props.expires > Date.now() + 9 * 60_000);
    assert.doesNotMatch(JSON.stringify(review), /remote\.git|\.git"|[a-f0-9]{40}/);
    engine.finishCommand("finish-current", cx);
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

await testAsync("the menu commits staged files only once, under the Git locks, without logging the title or remote URL", () => engineRepos(async ({ dir, a, git, write, engine, cx }) => {
  const panel = Object.assign(panelOf(), { engine });
  const state = engine.git.get(a);
  const choose = (branch) => panel.choosePlace("finish", { path: a, branch }, {}, cx, null, state);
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

await testAsync("the idle timer frees abandoned Finish reviews and notifications, and an expired receipt cannot open output", () => engineRepos(async ({ a, git, write, engine, cx }) => {
  write(a, "2");
  git(a, ["add", "f"]);
  const selected = { folder: a, branch: "main", git: engine.git.get(a) };
  await engine.openFinish(selected);
  confirmFinish(engine, cx, "staged");
  await cx.settle();
  const receipt = app.notes.at(-1).action.name.slice("workbench-spaces.".length);
  write(a, "3");
  await engine.openFinish(selected);
  const review = app.overlays.at(-1);
  const unused = engine.actionsCommand({ branch: "topic" }, a);
  const now = Date.now;
  try {
    Date.now = () => now() + 61_000;
    const count = app.overlays.length;
    engine.gitCommand(receipt, cx);
    assert.equal(app.overlays.length, count);
    engine.expireCommands();
    assert.ok(engine.pending);
    assert.equal(engine.notifications.size, 0);
    Date.now = () => review.props.expires;
    engine.expireCommands();
    assert.equal(engine.pending, null);
  } finally {
    Date.now = now;
  }
  engine.worktreeCommand(unused, cx);
  assert.deepEqual(app.starts, []);
  confirmFinish(engine, cx, "push", undefined, review);
  await cx.settle();
  assert.match(app.notes.at(-1).title, /expired/i);
  assert.equal(git(a, ["show", "HEAD:f"]), "2\n");
}));

await testAsync("a stale, busy or agent-owned checkout never commits or pushes", () => engineRepos(async ({ a, git, write, engine, cx, view }) => {
  const state = engine.git.get(a);
  const open = () => engine.openFinish({ folder: a, branch: "main", git: state });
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

await testAsync("the direct push reports a local commit even when publication fails", () => engineRepos(async ({ a, dir, git, write, engine, cx }) => {
  write(a, "2");
  writeFileSync(join(dir, "remote.git/hooks/pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  await engine.openFinish({ folder: a, branch: "main", git: engine.git.get(a) });
  confirmFinish(engine, cx, "push");
  await cx.settle();
  assert.equal(git(a, ["show", "HEAD:f"]), "2\n");
  assert.equal(git(a, ["show", "origin/main:f"]), "1\n");
  assert.equal(app.notes.at(-1).level, "error");
  assert.match(app.notes.at(-1).body, /commit is in/);
  assert.deepEqual([engine.net.size, engine.busy.size, engine.stashing.size], [0, 0, 0]);
}));

await testAsync("Clean up merged… opens the popup at the cleanup of the shown checkout's repo, or of a repo row, and warns outside git", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const linked = join(dir, "feat-x");
  git(a, ["worktree", "add", "-q", "-b", "feat/x", linked]);
  mkdirSync(join(linked, "web"));
  await engine.openCleanup(join(linked, "web"));
  await engine.openCleanup(dir);
  engine.worktreeCommand("worktree-cleanup", cx);
  await cx.settle();
  assert.deepEqual(app.starts, [{ step: "cleanup", repo: null, path: a }]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [
    [`Can't clean up merged in ${dir.split("/").pop()}: this folder is not in a git repo`, "warning"],
    ["No checkout shown", "info"],
  ]);
  const panel = panelOf();
  const starts = [];
  panel.openStart = (props) => starts.push(props);
  panel.chooseRepo("cleanup", { key: "kit/aspen", path: main }, {}, false, cx);
  assert.deepEqual(starts, [{ step: "cleanup", repo: "kit/aspen", path: main }]);
}));

await testAsync("Remove worktree… opens the popup at a linked worktree's actions and warns on the primary or a folder outside git", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const linked = join(dir, "feat-x");
  git(a, ["worktree", "add", "-q", "-b", "feat/x", linked]);
  mkdirSync(join(linked, "web"));
  await engine.openActions(join(linked, "web"));
  await engine.openActions(a);
  await engine.openActions(dir);
  await cx.settle();
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: linked }]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [
    ["Can't remove a: it is the primary checkout", "warning"],
    [`Can't remove ${dir.split("/").pop()}: this folder is not in a git repo`, "warning"],
  ]);
}));

test("Open git settings… opens the Git dialog at 560 × 600", () => {
  app.overlays = [];
  new GitEngine(() => ({ items: [], shown: null }), () => {}, () => {}, (spec) => app.overlays.push(spec)).openGitFor("settings", "/nowhere");
  assert.deepEqual(app.overlays.map(({ mod, width, height }) => [mod, width, height]), [["workbench-git", 560, 600]]);
});

console.log(`herdr-app workbench-spaces-git: ${cases} cases passed`);
