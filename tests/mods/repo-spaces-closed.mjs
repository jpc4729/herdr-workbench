#!/usr/bin/env node
// The saved sessions and the recently closed ones in the menus.
import assert from "node:assert/strict";
import { savedSessions, resumeArgs } from "../../herdr-app/mods/repo-spaces/model.js";
import { repoMenu, checkoutItems, menuRows, withActions } from "../../herdr-app/mods/repo-spaces/menus.js";
import {
  liveSessions, trackSessions, closedRow as matchClosed, closedRecord, keptClosed, addClosed, closedIn, closedItems, withClosed,
  CLOSED_HEADER,
} from "../../herdr-app/mods/repo-spaces/closed.js";
import {
  home, root, bin, main, space, agent, run, cases, test, warningIcon, app, storage, SessionHistory, context, withStandIn, testAsync, getRow,
  setup, feat, drawPanel, pressContext, claudeIn, codexIn, closedRec,
} from "./support/repo-spaces-host.mjs";

const DAY = 24 * 60 * 60_000;

test("a session closes when its terminal runs its agent in no space, not when it moves to another space", () => {
  const agy = space("Plan", [[{ cwd: main, title: "Plan", agent: true, terminal: "t3", program: { agent: true, key: "antigravity", name: "Antigravity" } }]]);
  const first = liveSessions(run([claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2"), agy, agent("Other", main)]), new Map([["t2", 500]]));
  assert.deepEqual([...first.values()], [
    { terminal: "t1", tool: "claude", title: "Fix", cwd: feat, path: feat, repo: "kit/aspen", checkout: "feat-x", activeAt: null },
    { terminal: "t2", tool: "codex", title: "Audit", cwd: feat, path: feat, repo: "kit/aspen", checkout: "feat-x", activeAt: 500 },
    { terminal: "t3", tool: "agy", title: "Plan", cwd: main, path: main, repo: "kit/aspen", checkout: "main", activeAt: null },
  ], "only local Claude, Codex and agy sessions are followed, each with when its state last changed");
  assert.equal(liveSessions(run([claudeIn("Far", "/w", "t9", { machine: "studio" })])).size, 0, "a remote one is not followed");
  let { tracked } = trackSessions(null, first);
  Object.assign(tracked.get("t1"), { id: "s1", home: `${root}/accounts/claude-default/.claude`, folder: feat, idAt: 150 });
  ({ tracked } = trackSessions(tracked, liveSessions(run([claudeIn("Elsewhere", feat, "t1")]))));
  assert.deepEqual([tracked.get("t1").id, tracked.get("t1").folder, tracked.get("t1").idAt], ["s1", feat, 150], "and its session ID and folder");
  const replacement = trackSessions(tracked, liveSessions(run([codexIn("Audit", feat, "t1")]))).tracked.get("t1");
  assert.deepEqual([replacement.id, replacement.folder, replacement.idAt], [null, null, null], "a different tool in that shell starts with no ID");
  assert.deepEqual(trackSessions(tracked, liveSessions(run([space("Fix", [[{ cwd: feat, terminal: "t1" }]])]))).gone.map((s) => [s.terminal, s.id]), [["t1", "s1"]], "its agent exited, its shell stays");
});

const closedRow = (listing, ...args) => matchClosed(savedSessions(listing, Infinity), ...args);

test("a closed Claude session is kept as the saved session workbench lists in its own Claude home", () => {
  const older = Array.from({ length: 11 }, (_, i) => `r\t${root}/accounts/claude-default/.claude/projects/x/o${i}.jsonl\tclaude\tclaude-default\t1h\t${feat}\tOld ${i}`);
  const others = [`x\ts1\tcodex\tcodex-default\t1m\t${feat}\tA Codex thread`, `r\t${root}/accounts/claude-default/.claude/projects/x/s1.jsonl\tclaude\tclaude-default\t1m\t${feat}\tIn another home`];
  const own = `r\t${root}/accounts/claude-regular/.claude/projects/x/s1.jsonl\tclaude\tclaude-regular\t1m\t${feat}\t`;
  const snap = { id: "s1", tool: "claude", home: `${root}/accounts/claude-regular/.claude`, folder: feat, title: "Fix login", path: feat, repo: "kit/aspen", checkout: "feat-x" };
  assert.equal(closedRow([...older, ...others].join("\n"), snap), null, "not while workbench does not list it, as while it runs");
  assert.equal(closedRow(`r\t${root}/accounts/claude-default/.claude/projects/x/n.jsonl\tclaude\tclaude-default\t0m\t${feat}\tNew`, { ...snap, id: null }), null, "a Claude without its ID is never guessed");
  assert.equal(closedRow([...older, ...others, own.replace("\t1m\t", "\t10m\t")].join("\n"), snap)?.target, `${root}/accounts/claude-regular/.claude/projects/x/s1.jsonl`, "one idle for 10 minutes before it closed");
  const row = closedRow([...older, ...others, own].join("\n"), snap);
  const record = closedRecord(row, snap, 1000);
  assert.deepEqual(record, {
    id: "s1", kind: "r", target: `${root}/accounts/claude-regular/.claude/projects/x/s1.jsonl`, tool: "claude", profile: "claude-regular",
    title: "Fix login", folder: feat, path: feat, repo: "kit/aspen", checkout: "feat-x", at: 1000, terminal: snap.terminal,
  }, "an untitled saved session keeps its live title");
  assert.deepEqual(resumeArgs(record, bin), [bin, "--here", "--session", `${root}/accounts/claude-regular/.claude/projects/x/s1.jsonl`, "--account", "claude-regular"]);
});

test("a closed Codex or agy session requires a verified account and session ID", () => {
  for (const tool of ["codex", "agy"]) {
    const kind = tool === "codex" ? "x" : "a";
    const row = (account, age) => [kind, "same", tool, account, age, feat, "Audit"].join("\t");
    const shared = [row(tool + "-1", "1m"), row(tool + "-2", "2h")];
    const snap = { tool, cwd: feat, path: feat, repo: "kit/aspen", checkout: "feat-x", activeAt: Date.now() - 80_000 };
    assert.equal(closedRow(shared.join("\n"), { ...snap, id: "same" }), null, "age cannot determine which account owns the closed session");
    const verified = { ...snap, id: "same", profile: tool + "-2" };
    assert.equal(closedRow(shared[0], verified), null, "the owner may be busy or missing from a partial session list");
    assert.equal(closedRow(shared[0], { ...verified, profile: null }), null, "one listed account does not prove who owns the session");
    assert.equal(closedRow(shared[0], { ...snap, profile: tool + "-1" }), null, "activity cannot identify a fresh session");
    const match = closedRow(shared.join("\n"), verified);
    assert.equal(match?.profile, tool + "-2");
    const record = closedRecord(match, verified, 1000);
    assert.deepEqual([record.id, record.kind, record.folder, record.title], ["same", kind, feat, "Audit"]);
    assert.deepEqual(resumeArgs(record, bin), [bin, "--here", "--session", "same", "--account", tool + "-2"]);
  }
});

test("recently closed keeps one record per session, 30 per repo, for 7 days", () => {
  const now = 100 * DAY;
  let list = addClosed([], closedRec("a", now - 3000), now);
  list = addClosed(list, closedRec("b", now - 2000), now);
  list = addClosed(list, closedRec("a", now - 1000), now);
  assert.deepEqual(list.map((r) => [r.id, r.at]), [["a", now - 1000], ["b", now - 2000]], "newest first, one per session ID");
  let many = [];
  for (let i = 0; i < 31; i++) many = addClosed(many, closedRec(`s${i}`, now - 40_000 + i * 1000), now);
  many = addClosed(many, closedRec("other", now - 50_000, { repo: "kit/setup", path: setup }), now);
  many = addClosed(many, closedRec("loose", now - 60_000, { repo: null, path: "/w" }), now);
  assert.equal(many.filter((r) => r.repo === "kit/aspen").length, 30);
  assert.equal(many.some((r) => r.id === "s0"), false, "the repo's oldest goes");
  assert.deepEqual(many.filter((r) => r.repo !== "kit/aspen").map((r) => r.id), ["other", "loose"], "other repos and folders keep theirs");
  assert.deepEqual(keptClosed([closedRec("old", now - 7 * DAY), closedRec("new", now - 7 * DAY + 1), { id: "broken" }, null], now).map((r) => r.id), ["new"]);
  assert.deepEqual(keptClosed({ not: "a list" }, now), []);
});

test("a checkout's and a repo's menu show their recently closed sessions after the starts, a removed folder's off", () => {
  const now = 100 * DAY, h = 60 * 60_000;
  const list = keptClosed([
    ...Array.from({ length: 6 }, (_, i) => ({ ...closedRec(`f${i}`, now - (i + 2) * h, { path: feat }), title: `Feat ${i}` })),
    { ...closedRec("m", now - 90 * 60_000), title: "Fix login" },
  ], now);
  assert.deepEqual(closedIn(list, { path: feat }).map((r) => r.id), ["f0", "f1", "f2", "f3", "f4"], "the 5 newest of the folder");
  assert.deepEqual(closedIn(list, { repo: "kit/aspen" }).map((r) => r.id), ["m", "f0", "f1", "f2", "f3"], "the 5 newest of the repo");
  assert.deepEqual(closedIn(list, { repo: "kit/setup" }), []);
  const checkout = menuRows(withClosed(checkoutItems(null, null, false), closedItems(closedIn(list, { path: main }), { now })));
  assert.deepEqual(checkout.map((row) => row && (row.header ?? [row.key, row.said, row.action.hint, row.stop])), [
    ["new", "New session…", "", 0], ["terminal", "Terminal here", "", 1], ["saved", "Saved sessions", "", 2], null,
    CLOSED_HEADER, ["closed:claude-default:m", "Fix login", "1h", 3], null,
    ["copy-path", "Copy path", "", 4], ["copy-name", "Copy name", "", 5],
  ]);
  assert.equal(checkout[5].icon, "mods/workbench-spaces/icons/history.svg");
  const repo = withClosed(withActions(repoMenu({ pinned: false })), closedItems(closedIn(list, { repo: "kit/aspen" }).slice(0, 2), { now, repo: true, missing: new Set([feat]) }));
  assert.deepEqual(repo.slice(0, 8).map((item) => (typeof item === "string" ? item : item?.[1] ?? "|")), ["New session in a checkout…", "New worktree…", "Clean up merged…", "|", "Recently closed", "Fix login", "Feat 0", "|"]);
  const [fix, removed] = menuRows(repo).filter((row) => row?.key?.startsWith("closed:"));
  assert.deepEqual([fix.action.enabled, fix.action.hint], [true, "main · 1h"], "a repo's names the checkout");
  assert.deepEqual([removed.action.enabled, removed.action.hint, removed.said], [false, "folder removed", "Feat 0, folder removed"]);
  const plain = checkoutItems(null, null, false);
  assert.equal(withClosed(plain, []), plain, "no group without closed sessions");
});

test("every saved session names its owner even when accounts share a thread", () => {
  const bin = `${root}/bin/workbench`;
  const [second, primary, claude, agy] = savedSessions([
    "x\t0194\tcodex\t\t1m\t/repo\tMissing account",
    "x\t0194\tcodex\tcodex-1\t1m\t/repo\tReview",
    "x\t0194\tcodex\tcodex-default\t2m\t/repo\tReview",
    "r\t/h/a b.jsonl\tclaude\tclaude-1\t3m\t/repo\tFix login",
    "a\tagent-id\tagy\tagy-default\t4m\t/repo\tFollow up",
  ].join("\n"));
  assert.deepEqual(resumeArgs(second, bin), [bin, "--here", "--session", "0194", "--account", "codex-1"]);
  assert.deepEqual(resumeArgs(primary, bin), [bin, "--here", "--session", "0194", "--account", "codex-default"]);
  assert.equal(claude.title, "Fix login");
  assert.deepEqual(resumeArgs(claude, bin), [bin, "--here", "--session", "/h/a b.jsonl", "--account", "claude-1"]);
  assert.deepEqual(resumeArgs(agy, bin), [bin, "--here", "--session", "agent-id", "--account", "agy-default"]);
});

test("saved rows must identify one session of the displayed provider", () => {
  const saved = savedSessions([
    "a\tbare\tagy\tagy\t1m\t/repo\tNo account",
    "r\tblank\tclaude\tclaude-\t1m\t/repo\tEmpty suffix",
    "r\toutside\tclaude\tclaude-../other\t1m\t/repo\tInvalid home",
    "a\tshared\tagy\tagy-team\t1m\t/repo\tExpected a numbered account",
    "a\tshared\tagy\tagy-4294967296\t1m\t/repo\tInvalid account number",
    "x\tshared\tcodex\tagy-1\t1m\t/repo\tWrong account",
    "a\tshared\tcodex\tcodex-1\t1m\t/repo\tWrong kind",
    "x\tshared\tcodex\tcodex-1\t1m\t/repo\tLatest",
    "x\tshared\tcodex\tcodex-1\t2m\t/repo\tDuplicate",
    "a\tshared\tagy\tagy-1\t3m\t/repo\tOther provider",
  ].join("\n"));
  assert.deepEqual(saved.map((row) => row.title), ["Latest", "Other provider"]);
});

test("the ten newest valid saved sessions keep workbench order, including untitled sessions", () => {
  const lines = Array.from({ length: 11 }, (_, i) => `a\tt${i + 1}\tagy\tagy-default\t${i + 1}m\t/repo\t`);
  const saved = savedSessions(["r\tshort\tclaude", "", ...lines].join("\n"));
  assert.deepEqual(saved[0], { kind: "a", target: "t1", tool: "agy", profile: "agy-default", age: "1m", folder: "/repo", title: "" });
  assert.deepEqual(saved.map((s) => s.target), ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"]);
});

test("a removed account loses its recently closed sessions, and an account with a similar name keeps them", () => {
  const now = Date.now();
  const list = [["r", "claude-work"], ["x", "codex-work"], ["r", "claude-work-2"], ["r", "claude-default"], ["x", "codex-default"], ["a", "agy-1"]]
    .map(([kind, profile], i) => ({ ...closedRec(`s${i}`, now - i), kind, tool: profile.split("-")[0], profile }));
  for (const [account, gone] of [["claude-work", "s0"], ["codex-work", "s1"], ["claude-work-2", "s2"], ["claude-none", null]]) {
    localStorage.setItem("workbench-spaces.closed", JSON.stringify(list));
    new SessionHistory("one").forget(account, context());
    assert.deepEqual(JSON.parse(localStorage.getItem("workbench-spaces.closed")).map((r) => r.id), list.map((r) => r.id).filter((id) => id !== gone), account);
  }
  localStorage.setItem("workbench-spaces.closed", "[]");
});

await testAsync("ten due Saved lists share one batch and each has its own ten newest results", async () => {
  const history = new SessionHistory("one"), cx = context(), calls = [];
  const paths = Array.from({ length: 10 }, (_, i) => `/repo ${i}`);
  const output = paths.slice(1).flatMap((path, i) => Array.from({ length: 12 }, (_, j) =>
    `x\t${i}-${j}\tcodex\tcodex-default\t${j}m\t${path}\tTitle`)).join("\n");
  await withStandIn("home", () => home, () => withStandIn("exec", async (cmd, args) => {
    calls.push([cmd, ...args]);
    return { code: 0, stdout: output };
  }, async () => {
    const states = paths.map((path) => history.loadSaved({ key: path, path, entries: [] }, cx));
    await cx.settle();
    assert.deepEqual(calls, [[bin, "--sessions-batch", ...paths]]);
    assert.deepEqual(states[0].list, []);
    for (const [i, state] of states.slice(1).entries()) {
      assert.deepEqual(state.list.map((r) => r.target), Array.from({ length: 10 }, (_, j) => `${i}-${j}`));
    }
  }));
});

await testAsync("saved lists survive an unavailable layout and forget closed places and their pending loads when local spaces are ready", async () => {
  const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers();
  const open = run([agent("Fix", main)]), other = run([agent("Notes", "/notes")])[0].place;
  const [here] = open[0].group.places;
  await withStandIn("exec", async (_cmd, argv) => {
    if (argv.at(-1) === "/notes") await slow.promise;
    return { code: 0, stdout: "" };
  }, async () => {
    history.loadSaved(here, cx);
    history.loadSaved(other, cx);
    await cx.sleep(0);
    await withStandIn("machines", () => [{ name: null, layout: "loading" }], () => history.refresh([], cx));
    assert.equal(history.saved.size, 2);
    await withStandIn("machines", () => [{ name: null, layout: "ready" }, { name: "remote", layout: "loading" }], () => history.refresh(open, cx));
    slow.resolve();
    await cx.settle();
    assert.deepEqual([...history.saved.keys()], [here.key]);
    history.refresh([], cx);
    assert.equal(history.saved.size, 0);
  });
});

await testAsync("an open repo or checkout menu shows closed sessions, including changes from other windows", async () => {
  const panel = drawPanel(), cx = { ...context(), ...pressContext() };
  const items = run([agent("Fix", main)]), { group } = items[0], [place] = group.places;
  panel.engine.git.set(main, null);
  const draw = () => {
    panel.sessions.refresh(items, cx);
    return [panel.repoRow(group, false, {}), panel.placeRow(place, 1, group.key, false, {})];
  };
  const now = Date.now(), fix = closedRec("fix", now), gone = closedRec("gone", now, { path: feat });
  const { getItem } = localStorage;
  let reads = 0;
  localStorage.getItem = (key) => { if (key === "workbench-spaces.closed") reads++; return getItem(key); };
  const folders = [];
  app.runs = [];
  storage.clear();
  try {
    await withStandIn("exec", async (_cmd, args) => {
      folders.push(args.slice(3));
      return { code: 0, stdout: args.includes(feat) ? feat : "", stderr: "" };
    }, async () => {
      const [repo] = draw();
      assert.equal(reads, 0);
      storage.set("workbench-spaces.closed", JSON.stringify([gone, closedRec("expired", now - 8 * DAY), { ...fix, reopened: { by: "c2", at: now } }]));
      getRow(repo, `more-${group.id}`).click(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat]]);
      reads = 0;
      const [menu, checkout] = draw();
      assert.equal(reads, 1);
      assert.match(getRow(menu, `menu-closed:claude-default:gone-${group.id}`).tip, /was removed/);
      assert.equal(getRow(menu, `menu-closed:claude-default:fix-${group.id}`), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([gone, fix]));
      for (const handler of checkout.presses.right) handler(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat], [main]]);
      assert.equal(getRow(draw()[1], `menu-closed:claude-default:gone-${place.id}`), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now } }]));
      assert.equal(getRow(draw()[1], `menu-closed:claude-default:fix-${place.id}`), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now - 301_000 } }]));
      const shown = getRow(draw()[1], `menu-closed:claude-default:fix-${place.id}`);
      storage.set("workbench-spaces.closed", JSON.stringify([gone]));
      shown.click(null, cx);
      assert.deepEqual(app.runs, [["space.new", { folder: main, machine: "", argv: [bin, "--here", "--session", fix.target, "--account", fix.profile] }]]);
      await cx.settle();
      reads = 0;
      const [closed] = draw();
      assert.equal(reads, 0, "closing the menu stops history reads");
      await withStandIn("exec", async () => { throw new Error("spawn zsh ENOENT"); }, async () => {
        getRow(closed, `more-${group.id}`).click(null, cx);
        await cx.settle();
        assert.ok("click" in getRow(draw()[0], `menu-closed:claude-default:gone-${group.id}`), "a failed check leaves the item on");
      });
      panel.openWaiting(group, cx);
      reads = 0;
      draw();
      assert.equal(reads, 0, "the waiting menu replaces history");
    });
  } finally {
    localStorage.getItem = getItem;
    storage.clear();
  }
});

await testAsync("a repo menu checks sessions hidden at open and ignores late results for previous folders", async () => {
  const panel = drawPanel(), cx = { ...context(), ...pressContext() };
  const items = run([agent("Fix", main)]), { group } = items[0];
  const draw = (context = cx) => {
    panel.sessions.refresh(items, context);
    return panel.repoRow(group, false, {});
  };
  const now = Date.now(), gone = closedRec("gone", now, { path: feat });
  const folders = [], slow = Promise.withResolvers();
  await withStandIn("exec", async (_cmd, args) => {
    folders.push(args.slice(3));
    if (args.includes(main)) await slow.promise;
    return { code: 0, stdout: args.includes(feat) ? feat : "", stderr: "" };
  }, async () => {
    storage.set("workbench-spaces.closed", JSON.stringify([gone]));
    const repo = draw();
    storage.set("workbench-spaces.closed", JSON.stringify([{ ...gone, reopened: { by: "c2", at: now } }]));
    getRow(repo, `more-${group.id}`).click(null, cx);
    storage.set("workbench-spaces.closed", JSON.stringify([gone]));
    draw();
    await cx.settle();
    const row = getRow(draw(), `menu-closed:claude-default:gone-${group.id}`);
    assert.match(row.tip, /was removed/);
    assert.equal("click" in row, false);
    await cx.settle();
    assert.deepEqual(folders, [[feat]]);

    const old = context();
    storage.set("workbench-spaces.closed", JSON.stringify([closedRec("fix", now)]));
    draw(old);
    storage.set("workbench-spaces.closed", JSON.stringify([gone]));
    draw();
    await cx.settle();
    slow.resolve();
    await old.settle();
    assert.deepEqual(folders, [[feat], [main], [feat]]);
    assert.match(getRow(draw(), `menu-closed:claude-default:gone-${group.id}`).tip, /was removed/);
  });
  storage.clear();
});

await testAsync("a closed session reopens as a saved session does, from its menu item or the palette, unless its folder is gone", async () => {
  storage.clear();
  app.runs = [];
  app.notes = [];
  let gone = "";
  const exec = async () => ({ code: 0, stdout: gone, stderr: "" });
  await withStandIn("exec", exec, async () => {
    const copy = (copyId) => new SessionHistory(copyId);
    // A copy that runs a later palette command, after the last one's claim.
    const later = (copyId) => { storage.delete("workbench-spaces.reopen"); return copy(copyId); };
    const panel = copy("c1"), cx = context();
    panel.reopenLast(cx);
    copy("c0").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [["No recently closed session", "info"]], "one command, which every shown copy gets, says so once");
    const record = { ...closedRec("s1", Date.now() - 60_000, { path: feat }), title: "Fix login" };
    const older = { ...closedRec("s0", Date.now() - 120_000, { path: feat }), title: "Older" };
    const resume = (r) => ["space.new", { folder: feat, machine: "", argv: [bin, "--here", "--session", r.target, "--account", r.profile] }];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record]));
    assert.equal(panel.chooseClosed("copy-path", [record], cx), false, "another item is the menu's own");
    assert.equal(panel.chooseClosed("closed:claude-default:s1", [record], cx), true);
    assert.deepEqual(app.runs, [resume(record)]);
    panel.reopenLast(cx);
    await cx.settle();
    assert.deepEqual([app.runs.length, app.notes.length], [1, 2], "a resumed one does not reopen twice");
    app.runs = [];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record, older]));
    const one = later("c2");
    one.reopenLast(cx);
    one.reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record), resume(older)], "two runs in one copy resume the newest once, then the next");
    app.runs = [];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record, older]));
    const [first, second] = [later("c3"), copy("c4")];
    first.reopenLast(cx);
    second.reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record)], "the one command, which every shown copy gets, resumes once");
    app.runs = [];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([{ ...record, reopened: { by: "c3", at: Date.now() - 301_000 } }]));
    later("c7").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record)], "a resume that never went live within 5 minutes is offered again");
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record]));
    gone = `${feat}\n`;
    later("c5").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.notes.at(-1), { title: "Can't reopen “Fix login”: folder removed", body: feat, level: "warning", icon: warningIcon });
    assert.deepEqual([app.runs.length, JSON.parse(storage.get("workbench-spaces.closed"))], [1, [record]], "a removed folder leaves the record offered");
    await withStandIn("exec", async () => { throw new Error("spawn zsh ENOENT"); }, async () => {
      later("c8").reopenLast(cx);
      await cx.settle();
    });
    assert.deepEqual(app.notes.at(-1), { title: "Couldn't reopen “Fix login”", body: "spawn zsh ENOENT", level: "error" }, "a folder check that fails says so");
    // The session of one closed tab: not a newer one, and not one that had the same terminal ID long ago.
    gone = "";
    app.runs = [];
    const time = Date.now(), mine = { ...record, terminal: "t9", at: time + 100 }, ask = JSON.stringify({ terminal: "t9", time });
    const set = (...list) => localStorage.setItem("workbench-spaces.closed", JSON.stringify(list));
    set({ ...older, terminal: "t9" }, { ...older, id: "s7", terminal: "t8", at: time + 200 });
    later("c9").reopenTerminal(ask, cx);
    await cx.settle();
    assert.deepEqual([app.runs, app.notes.at(-1).title], [[], "This session cannot reopen from here"]);
    const slow = later("c10");
    slow.closing.set("t9", time);
    slow.reopenTerminal(ask, cx);
    for (let i = 0; i < 12; i++) await cx.sleep();
    assert.deepEqual(app.runs, [], "its record is not there yet");
    set(mine);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(mine)]);
  });
});

console.log(`herdr-app workbench-spaces-closed: ${cases} cases passed`);
