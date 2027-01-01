#!/usr/bin/env node
// The saved sessions and the recently closed ones in the menus.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  main, space, agent, run, warningIcon, app, storage, SessionHistory, context, withStandIn, getRow,
  setup, feat, drawPanel, pressContext, claudeIn, codexIn, closedRec, savedRow, itemOf, nodes, reopened, asksIndex, indexAnswer, uuid,
} from "../../../support/hosts/spaces.mjs";

const {
  liveSessions, trackSessions, isCertain, closedRecord, keptClosed, addClosed, closedIn, closedHit,
} = await import("../../../../../herdr-app/mods/spaces/model/closed.js");
const { placeGroups, repoGroups } = await import("../../../../../herdr-app/mods/spaces/list/view/menu.js");
const { placeRow, repoRow } = await import("../../../../../herdr-app/mods/spaces/list/view/spaces.js");

/** The item with this title in the open menu of a row. */
const itemIn = (tree, id, title) => [...nodes(getRow(tree, `menu-${id}`))].find((el) => typeof el.label === "string" && el.label.startsWith(`${title}, `));

/** What the index has of a closed session. */
const rowOf = (r) => savedRow(r.profile, r.id, r.title, r.folder);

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
  Object.assign(tracked.get("t1"), { id: "s1", profile: "claude-work", idAt: 150 });
  ({ tracked } = trackSessions(tracked, liveSessions(run([claudeIn("Elsewhere", feat, "t1")]))));
  assert.deepEqual([tracked.get("t1").id, tracked.get("t1").profile, tracked.get("t1").idAt], ["s1", "claude-work", 150], "it keeps its session");
  const replacement = trackSessions(tracked, liveSessions(run([codexIn("Audit", feat, "t1")]))).tracked.get("t1");
  assert.deepEqual([replacement.id, replacement.profile, replacement.idAt], [null, null, null], "a different tool in that shell starts with no ID");
  assert.deepEqual(trackSessions(tracked, liveSessions(run([space("Fix", [[{ cwd: feat, terminal: "t1" }]])]))).gone.map((s) => [s.terminal, s.id]), [["t1", "s1"]], "its agent exited, its shell stays");
});

test("a closed session is certain only with an ID and an account that were read after its last change", () => {
  const snap = { id: "s1", tool: "claude", profile: "claude-work", cwd: feat, idAt: 200, activeAt: 100 };
  assert.equal(isCertain(snap), true);
  assert.equal(isCertain({ ...snap, activeAt: null }), true);
  for (const part of [{ id: null }, { profile: null }, { activeAt: 300 }, { idAt: null }]) assert.equal(isCertain({ ...snap, ...part }), false, JSON.stringify(part));
  assert.equal(isCertain({ ...snap, tool: "codex", profile: "codex-default", activeAt: 300 }), true, "the account of a Codex is verified by its process");
  const other = (part) => isCertain(snap, [{ terminal: "t2", tool: "claude", cwd: feat, id: null, ...part }]);
  assert.deepEqual([other({}), other({ cwd: null }), other({ cwd: `${feat}/packages` })], [false, false, false], "an unknown Claude there can be the same session");
  assert.deepEqual([other({ id: "s2" }), other({ tool: "codex" }), other({ cwd: `${feat}-2` })], [true, true, true]);
});

test("a closed session keeps what its resume needs, and its live title if the saved one has none", () => {
  const snap = { id: "s1", tool: "claude", profile: "claude-work", cwd: feat, title: "Fix login", path: main, repo: "kit/aspen", checkout: "main", terminal: "t1" };
  const kept = { id: "s1", tool: "claude", profile: "claude-work", title: "Fix login", folder: feat, path: main, repo: "kit/aspen", checkout: "main", at: 1000, terminal: "t1" };
  assert.deepEqual(closedRecord(savedRow("claude-work", "s1", ""), snap, 1000), kept);
  assert.equal(closedRecord(savedRow("claude-work", "s1", "Login"), snap, 1000).title, "Login");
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

test("a removed account loses its recently closed sessions, and an account with a similar name keeps them", () => {
  const now = Date.now();
  const list = ["claude-work", "codex-work", "claude-work-2", "claude-default", "codex-default", "agy-1"]
    .map((profile, i) => ({ ...closedRec(`s${i}`, now - i), tool: profile.split("-")[0], profile }));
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
  const now = Date.now(), fix = closedRec(uuid(1), now), gone = closedRec("gone", now, { path: feat });
  const folders = [];
  app.runs = [];
  storage.clear();
  try {
    await withStandIn("exec", async (_cmd, args) => {
      if (asksIndex(args)) return indexAnswer(args, [rowOf(fix)]);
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
      assert.equal(itemIn(menu, group.id, fix.id), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([gone, fix]));
      for (const handler of checkout.presses.right) handler(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat], [main]]);
      assert.equal(itemIn(draw()[1], place.id, "gone"), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now } }]));
      assert.equal(itemIn(draw()[1], place.id, fix.id), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now - 301_000 } }]));
      const shown = itemIn(draw()[1], place.id, fix.id);
      storage.set("workbench-spaces.closed", JSON.stringify([gone]));
      shown.click(null, cx);
      await cx.settle();
      assert.deepEqual(app.runs, [["space.new", { folder: main, machine: "", argv: reopened(fix) }]]);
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
  const record = { ...closedRec(uuid(1), Date.now() - 60_000, { path: feat }), title: "Fix login" };
  const older = { ...closedRec(uuid(2), Date.now() - 120_000, { path: feat }), title: "Older" };
  const exec = async (_cmd, args) => asksIndex(args) ? indexAnswer(args, [record, older].map(rowOf)) : { code: 0, stdout: gone, stderr: "" };
  await withStandIn("exec", exec, async () => {
    const copy = (copyId) => new SessionHistory(copyId);
    // A copy that runs a later palette command, after the last one's claim.
    const later = (copyId) => { storage.delete("workbench-spaces.reopen"); return copy(copyId); };
    const panel = copy("c1"), cx = context();
    panel.reopenLast(cx);
    copy("c0").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [["No recently closed session", "info"]], "one command, which every shown copy gets, says so once");
    const resume = (r) => ["space.new", { folder: feat, machine: "", argv: reopened(r) }];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record]));
    panel.reopen(record, cx);
    panel.reopen(record, cx);
    panel.reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record)], "two fast clicks start one session");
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

/** Reopens the only closed session with these answers of the index, and gives what then runs, shows and stays. */
async function reopenWith(r, answer, more = {}) {
  storage.clear();
  Object.assign(app, { runs: [], notes: [], waits: [] });
  localStorage.setItem("workbench-spaces.closed", JSON.stringify([r]));
  const cx = context(), { sleep } = cx, ops = [], exec = async (_cmd, args) => {
    if (!asksIndex(args)) return { code: 0, stdout: "", stderr: "" };
    const input = JSON.parse(args.at(-1)), said = await answer(input, ops);
    ops.push(input.op);
    return said ? { code: 0, stdout: JSON.stringify(said), stderr: "" } : indexAnswer(args, [rowOf(r)]);
  };
  cx.sleep = (ms) => { if (ms) app.waits.push(ms); return sleep(); };
  const history = new SessionHistory("c1"), kept = () => JSON.parse(storage.get("workbench-spaces.closed"));
  await withStandIn("exec", exec, () => withStandIn("terminals", more.terminals ?? (() => []), async () => {
    history.reopen(r, cx);
    await more.meanwhile?.(cx, kept);
    await cx.settle();
  }));
  return { runs: app.runs, notes: app.notes, ops, kept: kept(), offered: history.availableClosed(Date.now()).length };
}
const terminal = (key, address = "t5") => ({ address, state: "live", program: { key }, cwd: main, foreground: { pid: 50 } });

await test("a closed session of each tool resumes, after the index has read what is new", async () => {
  for (const tool of ["claude", "codex", "agy", "grok"]) {
    const r = { ...closedRec(uuid(3), Date.now() - 1000), tool, profile: `${tool}-default` };
    const missed = (input, ops) => input.op === "validate" && !ops.includes("refresh") ? { error: "Not in the index" } : null;
    const { runs, notes, kept, offered } = await reopenWith(r, missed);
    assert.deepEqual([runs, notes], [[["space.new", { folder: main, machine: "", argv: reopened(r) }]], []], tool);
    assert.deepEqual([kept.length, kept[0].reopened.by, offered], [1, "c1", 0], "the record stays with its mark");
  }
});

await test("a closed session that a check refuses says why, starts nothing and is offered again", async () => {
  const r = { ...closedRec(uuid(4), Date.now() - 1000), tool: "codex", profile: "codex-work", title: "Audit" };
  const refuses = (error) => ({ op }) => op === "validate" ? { error } : null;
  const open = ({ op, live }) => op === "identify" ? { live: live.map((s) => ({ ...s, profile: r.profile, id: r.id })) } : null;
  for (const [name, answer, body, more] of [
    ["open in another program, or deleted by the tool", refuses("It may already be open."), "It may already be open."],
    ["of a removed account", refuses("codex-work was removed."), "codex-work was removed."],
    ["open in a terminal of this app", open, "This session is already open.", { terminals: () => [terminal("codex")] }],
  ]) {
    const { runs, notes, kept, offered } = await reopenWith(r, answer, more);
    assert.deepEqual([runs, notes], [[], [{ title: "Cannot reopen “Audit”", body, level: "error" }]], name);
    assert.deepEqual([kept, offered], [[r], 1], name);
  }
});

await test("while one copy of the window checks a closed session, no other copy offers or starts it", async () => {
  const r = closedRec(uuid(5), Date.now() - 1000), held = Promise.withResolvers();
  const { runs } = await reopenWith(r, async ({ op }) => { if (op === "refresh") await held.promise; }, { async meanwhile(cx) {
    const other = new SessionHistory("c2");
    await cx.sleep();
    assert.deepEqual(other.availableClosed(Date.now()), []);
    other.reopen(r, cx); // a click on a row that the other copy drew before
    held.resolve();
  } });
  assert.equal(runs.length, 1);
});

await test("a closed session whose checks take long says once that it opens soon, and a quick one says nothing", async () => {
  const r = { ...closedRec(uuid(5), Date.now() - 1000), title: "Audit" }, held = Promise.withResolvers();
  const slow = async ({ op }) => { if (op === "refresh") await held.promise; };
  const { runs, notes } = await reopenWith(r, slow, { async meanwhile(cx) {
    for (let i = 0; i < 4; i++) await cx.sleep();
    assert.deepEqual([app.runs.length, app.waits], [0, [1500]]);
    held.resolve();
  } });
  assert.deepEqual([runs.length, notes.map(({ title, level }) => [title, level])], [1, [["“Audit” opens soon", "info"]]]);
  assert.deepEqual((await reopenWith(r, () => null)).notes, []);
});

await test("a session of the same tool that starts during the checks does not stop them", async () => {
  const r = closedRec(uuid(6), Date.now() - 1000), live = [];
  const once = ({ op }) => { if (op === "validate" && !live.length) live.push(terminal("claude")); };
  const { runs, ops } = await reopenWith(r, once, { terminals: () => live });
  assert.deepEqual([runs.length, ops], [1, ["refresh", "validate", "identify", "validate"]]);
  let n = 0;
  const always = ({ op }) => { if (op === "validate") live[0] = terminal("claude", `t${n++}`); };
  const { runs: none, notes, kept } = await reopenWith(r, always, { terminals: () => live });
  assert.deepEqual([none, notes.length, kept], [[], 1, [r]], "it stops in the end");
});
