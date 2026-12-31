#!/usr/bin/env node
// The saved sessions and the recently closed ones in the menus.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  root, bin, main, space, agent, run, warningIcon, app, storage, SessionHistory, context, withStandIn, getRow,
  setup, feat, drawPanel, pressContext, claudeIn, codexIn, closedRec, itemOf, nodes,
} from "../../../../support/hosts/spaces.mjs";

const { savedSessions, resumeArgs } = await import("../../../../../../herdr-app/mods/spaces/list/model.js");
const {
  liveSessions, trackSessions, closedRow: matchClosed, closedRecord, keptClosed, addClosed, closedIn, closedHit,
} = await import("../../../../../../herdr-app/mods/spaces/list/sessions/closed.js");
const { placeGroups, repoGroups } = await import("../../../../../../herdr-app/mods/spaces/list/view/menus.js");
const { placeRow, repoRow } = await import("../../../../../../herdr-app/mods/spaces/list/view/spaces.js");

/** The item with this title in the open menu of a row. */
const itemIn = (tree, id, title) => [...nodes(getRow(tree, `menu-${id}`))].find((el) => typeof el.label === "string" && el.label.startsWith(`${title}, `));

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

const closedRow = (listing, ...args) => matchClosed(savedSessions(listing), ...args);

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

test("a checkout's and a repo's menu show their recently closed sessions after the starts, and one with a removed folder to read", () => {
  const now = Date.now(), h = 60 * 60_000;
  const list = keptClosed([
    ...Array.from({ length: 6 }, (_, i) => ({ ...closedRec(`f${i}`, now - (i + 2) * h, { path: feat }), title: `Feat ${i}` })),
    { ...closedRec("m", now - 90 * 60_000), title: "Fix login" },
  ], now);
  assert.deepEqual(closedIn(list, { path: feat }).map((r) => r.id), ["f0", "f1", "f2", "f3", "f4"], "the 5 newest of the folder");
  assert.deepEqual(closedIn(list, { repo: "kit/aspen" }).map((r) => r.id), ["m", "f0", "f1", "f2", "f3"], "the 5 newest of the repo");
  assert.deepEqual(closedIn(list, { repo: "kit/setup" }), []);
  const panel = drawPanel(), opened = [], { group } = run([agent("Fix", main)])[0], [place] = group.places;
  const shown = (groups) => groups.map((items) => items.map((item) => item.heading ?? item.label));
  panel.sessions.history = { records: closedIn(list, { path: main }) };
  const groups = placeGroups(panel, place, null, null, group.key);
  assert.deepEqual(shown(groups), [["New session…", "New terminal here", "Resume a session…"], ["Recently closed", "Fix login"], ["Copy path", "Copy name"]]);
  assert.equal(itemOf(groups, "closed:claude-default:m").hint, "1h");
  panel.sessions.history = { records: closedIn(list, { repo: "kit/aspen" }).slice(0, 2) };
  panel.sessions.missing = new Set([feat]);
  panel.openSearch = (hit) => opened.push(hit);
  const [fix, removed] = repoGroups(panel, group, false)[1].slice(1);
  assert.deepEqual([fix.label, fix.hint], ["Fix login", "main · 1h"], "that of a repo names the checkout");
  assert.deepEqual([removed.label, removed.hint, Boolean(removed.off)], ["Feat 0", "folder removed", false]);
  removed.run({});
  const record = list.find((r) => r.id === "f0");
  assert.deepEqual(opened, [closedHit(record)]);
  assert.deepEqual([opened[0].id, opened[0].profile, opened[0].name], ["f0", "claude-default", "Feat 0"]);
  panel.sessions.history = null;
  assert.equal(shown(placeGroups(panel, place, null, null, null)).length, 2, "no group without closed sessions");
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

await test("an open repo or checkout menu shows closed sessions, including changes from other windows", async () => {
  const panel = drawPanel(), cx = { ...context(), ...pressContext() };
  const items = run([agent("Fix", main)]), { group } = items[0], [place] = group.places;
  panel.engine.git.set(main, null);
  const draw = () => {
    panel.sessions.refresh(items, cx);
    return [repoRow(panel, group, {}), placeRow(panel, place, 1, group.key, {})];
  };
  const now = Date.now(), fix = closedRec("fix", now), gone = closedRec("gone", now, { path: feat });
  const folders = [];
  app.runs = [];
  storage.clear();
  try {
    await withStandIn("exec", async (_cmd, args) => {
      folders.push(args.slice(3));
      return { code: 0, stdout: args.includes(feat) ? feat : "", stderr: "" };
    }, async () => {
      const [repo] = draw();
      storage.set("workbench-spaces.closed", JSON.stringify([gone, closedRec("expired", now - 8 * DAY), { ...fix, reopened: { by: "c2", at: now } }]));
      getRow(repo, `more-${group.id}`).click(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat]]);
      const [menu, checkout] = draw();
      assert.match(itemIn(menu, group.id, "gone").tip, /was removed/);
      assert.equal(itemIn(menu, group.id, "fix"), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([gone, fix]));
      for (const handler of checkout.presses.right) handler(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat], [main]]);
      assert.equal(itemIn(draw()[1], place.id, "gone"), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now } }]));
      assert.equal(itemIn(draw()[1], place.id, "fix"), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now - 301_000 } }]));
      const shown = itemIn(draw()[1], place.id, "fix");
      storage.set("workbench-spaces.closed", JSON.stringify([gone]));
      shown.click(null, cx);
      assert.deepEqual(app.runs, [["space.new", { folder: main, machine: "", argv: [bin, "--here", "--session", fix.target, "--account", fix.profile] }]]);
      await cx.settle();
      const [closed] = draw();
      await withStandIn("exec", async () => { throw new Error("spawn zsh ENOENT"); }, async () => {
        getRow(closed, `more-${group.id}`).click(null, cx);
        await cx.settle();
        assert.doesNotMatch(itemIn(draw()[0], group.id, "gone").tip, /was removed/, "a failed check leaves the item as it was");
      });
    });
  } finally {
    storage.clear();
  }
});

await test("a repo menu checks sessions hidden at open and ignores late results for previous folders", async () => {
  const panel = drawPanel(), cx = { ...context(), ...pressContext() };
  const items = run([agent("Fix", main)]), { group } = items[0];
  const draw = (context = cx) => {
    panel.sessions.refresh(items, context);
    return repoRow(panel, group, {});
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
    assert.match(itemIn(draw(), group.id, "gone").tip, /was removed/);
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
    assert.match(itemIn(draw(), group.id, "gone").tip, /was removed/);
  });
  storage.clear();
});

await test("a closed session reopens as a saved session does, from its menu or the palette, unless its folder is gone", async () => {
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
    panel.reopen(record, cx);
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
    assert.deepEqual(app.notes.at(-1), { title: "Cannot reopen “Fix login”: folder removed", body: feat, level: "warning", icon: warningIcon });
    assert.deepEqual([app.runs.length, JSON.parse(storage.get("workbench-spaces.closed"))], [1, [record]], "a removed folder leaves the record offered");
    await withStandIn("exec", async () => { throw new Error("spawn zsh ENOENT"); }, async () => {
      later("c8").reopenLast(cx);
      await cx.settle();
    });
    assert.deepEqual(app.notes.at(-1), { title: "Cannot reopen “Fix login”", body: "spawn zsh ENOENT", level: "error" }, "a folder check that fails says so");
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
