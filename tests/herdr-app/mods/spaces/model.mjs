#!/usr/bin/env node
// How the sidebar groups spaces, checkouts, sessions and workers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { reorder, moves, liveAgents, liveSessionKey, nextWaiting, sessionsIn, waitingIn, placeAt, startContext } from "../../../../herdr-app/mods/spaces/model.js";
import { idleSessions } from "../../../../herdr-app/mods/spaces/idle.js";
import {
  home, src, aspen, main, space, agent, sidebar, run, setup, aspenPin, setupPin,
} from "../../support/spaces-host.mjs";

const { counts } = await import("../../../../herdr-app/shared/live.js");
const { herdLabel } = await import("../../../../herdr-app/mods/spaces/rows.js");

const titles = (items) => items.flatMap(({ group, place }) =>
  (group?.places ?? [place]).map((x) => [group?.label ?? null, x.label, x.entries.map((e) => e.title)]));

test("the popup gets each session in a local folder and each working or blocked agent there", () => {
  const { items } = sidebar([
    agent("Lead", main, { status: "working" }),
    agent("Idle", `${aspen}/feat-x`, { branch: "feat/x", status: "idle" }),
    agent("Far", main, { machine: "box", status: "working" }),
    space("e", [], { name: "empty" }),
  ], [{ address: "K", parent: "Lead-t0", state: "live", name: "worker", status: "error" }]);
  assert.deepEqual(startContext(items), {
    sessions: [
      { path: main, title: "Lead", status: "working", pane: "Lead-p0", space: "Lead" },
      { path: `${aspen}/feat-x`, title: "Idle", status: "idle", pane: "Idle-p0", space: "Idle" },
    ],
    busy: [{ path: main, cwd: main, status: "working", title: "Lead" }, { path: main, cwd: null, status: "blocked", title: "worker" }],
  });
  assert.deepEqual(startContext([]), { sessions: [], busy: [] });
});

test("each tab follows its own checkout and a focused shell leaves its tab's agent selected", () => {
  const items = run([space("sp", [
    [{ cwd: main, agent: true, title: "Review" }],
    [{ cwd: `${aspen}/feat-x`, branch: "feat/x", agent: true, title: "Fix" }, { cwd: main, focused: true }],
  ], { active: true, activeTab: 1 })]);
  assert.deepEqual(titles(items), [["aspen", "main", ["Review"]], ["aspen", "feat-x", ["Fix"]]]);
  const [first, second] = items[0].group.places;
  assert.equal(second.branch, "feat/x");
  assert.equal(second.key, "repo:kit/aspen/feat-x", "the saved list reopens under its stored checkout key");
  assert.deepEqual([first.selected, second.selected], [false, true]);
});

test("sessions share checkouts in first-seen order and space.move uses one-based positions", () => {
  const { items, order } = sidebar([
    agent("A", main),
    agent("B", setup),
    agent("C", `${aspen}/feat-x/sub`, { branch: "feat/x" }),
    agent("D", `${main}/web`),
  ]);
  assert.deepEqual(titles(items), [
    ["aspen", "main", ["A", "D"]],
    ["aspen", "feat-x", ["C"]],
    ["setup", "main", ["B"]],
  ]);
  assert.deepEqual(order, ["A", "D", "C", "B"]);
  assert.deepEqual(moves(["A", "B", "C", "D"], order), [{ id: "D", index: 2 }, { id: "C", index: 3 }]);
});

test("spaces without agents remain reachable through their first terminal or the space itself", () => {
  const items = run([
    space("a", [[{ cwd: main }, { cwd: "/tmp" }]]),
    space("n", [], { folder: `${aspen}/feat-x`, name: "aspen" }),
    space("e", [], { name: "empty" }),
  ]);
  assert.deepEqual(titles(items), [["aspen", "main", ["zsh"]], ["aspen", "feat-x", ["aspen"]], [null, "empty", ["empty"]]]);
  const [shell, bare] = items[0].group.places.map((x) => x.entries[0]);
  assert.deepEqual([shell.pane, bare.pane, bare.space], ["a-p0", null, "n"]);
  assert.equal(items[1].place.path, null, "no folder, so no + on it");
});

test("live workers appear depth first and a blocked worker takes priority in a folded checkout", () => {
  const { items } = sidebar([agent("Lead", main, { status: "working" })], [
    { address: "w1", parent: "Lead-t0", state: "live", name: "auth-tests", status: "working" },
    { address: "w2", parent: "Lead-t0", state: "live", template: "codex-worker", status: "error" },
    { address: "w3", parent: "w1", state: "live", program: { name: "Grok" }, status: "done" },
    { address: "w4", parent: "Lead-t0", state: "live", name: "review", status: "working" },
    { address: "w5", parent: "Lead-t0", state: "finished", name: "gone" },
  ]);
  const [place] = items[0].group.places;
  const { kids } = place.entries[0];
  assert.deepEqual(kids.map((k) => [k.depth, k.title, k.status]), [
    [0, "auth-tests", "working"],
    [1, "Grok", "idle"],
    [0, "codex-worker", "blocked"],
    [0, "review", "working"],
  ]);
  assert.deepEqual(counts(kids), [["blocked", 1], ["working", 2], ["idle", 1]]);
  assert.equal(place.status, "blocked");
});

test("a Workbench child shows its task name and puts its settings in its detail; other children keep their names", () => {
  const { items } = sidebar([agent("Lead", main, { status: "working" })], [
    { address: "wb-1a2b", parent: "Lead-t0", state: "live", name: "w-1a2b", status: "working", labels: {
      herd: "/tmp/run", name: "fix-login", role: "worker", tool: "codex", model: "gpt-5", effort: "high", attempt: "2",
    } },
    { address: "wb-short", parent: "Lead-t0", state: "live", status: "working", labels: { herd: "/tmp/run", name: "docs", role: "reviewer" } },
    { address: "plain", parent: "Lead-t0", state: "live", name: "plain-name", status: "working", labels: { name: "not-workbench", tool: "grok" } },
  ]);
  const [full, short, plain] = items[0].group.places[0].entries[0].kids;
  assert.equal(full.title, "fix-login");
  assert.match(full.detail, /^fix-login · worker · codex · gpt-5 · high · attempt 2 · /);
  assert.match(short.detail, /^docs · reviewer · /);
  assert.equal(plain.title, "plain-name");
  assert.doesNotMatch(plain.detail, /not-workbench|grok/);
});

test("a kept worker follows its parent in space order", () => {
  const { order } = sidebar([
    agent("Lead", main),
    agent("Other", setup),
    agent("Worker", main),
  ], [{ address: "Worker-t0", parent: "Lead-t0", state: "live", status: "working" }]);
  assert.deepEqual(order, ["Lead", "Worker", "Other"]);
});

test("outside src, sessions group by root and branch", () => {
  const dot = `${home}/.dotfiles`;
  const items = run([
    agent("A", dot, { name: ".dotfiles" }),
    agent("B", `${dot}/scripts`, { name: ".dotfiles" }),
    agent("C", dot, { name: ".dotfiles", branch: "feat/x" }),
    agent("D", `${dot}/scripts`, { named: true }),
  ]);
  assert.deepEqual(titles(items), [
    [null, ".dotfiles", ["A", "B"]],
    [null, ".dotfiles", ["C"]],
    [null, "scripts", ["D"]],
  ]);
});

test("a repo opens its primary checkout when available, otherwise its first checkout", () => {
  const items = run([
    agent("A", `${aspen}/feat-x/sub`),
    agent("B", `${aspen}/master/web`),
    agent("C", `${src}kit/setup/feat-y`),
  ]);
  assert.deepEqual(items.map(({ group }) => group.path), [`${aspen}/master`, `${src}kit/setup/feat-y`]);
});

test("idle repos keep pin order, take part in local drags and never count as sessions or open checkouts", () => {
  const pins = [setupPin, aspenPin];
  const idle = sidebar([], [], [], pins);
  assert.deepEqual(idle.items.map(({ group }) => [group.label, group.path, group.places]), [
    ["setup", setup, []], ["aspen", main, []],
  ]);
  assert.deepEqual([idle.order, idle.open, idle.rows, idle.waiting], [[], [], [], []]);
  assert.equal(placeAt(idle.items, main), null);
  const order = reorder(idle.siblings, "repo-kit/aspen", "repo-kit/setup");
  const active = [agent("A", `${aspen}/feat-x`, { active: true, status: "blocked" })];
  const view = sidebar(active, [], order, pins);
  assert.deepEqual(view.items.map(({ group }) => [group.label, group.path, group.count]), [
    ["aspen", `${aspen}/feat-x`, 1], ["setup", setup, 0],
  ]);
  assert.deepEqual(view.open, [`${aspen}/feat-x`]);
  assert.deepEqual(view.order, ["A"]);
  assert.equal(view.shown.title, "A");
  assert.deepEqual(sidebar(active, [], order, []).items, [view.items[0]], "unpinning leaves the live group alone");
  assert.deepEqual(sidebar([], [], order, pins).items, idle.items.toReversed(), "closing the last session restores its pin in drag order");
});

test("a pin only merges with a local repo of the same owner", () => {
  const live = [agent("B", `${src}other/aspen/main`), agent("Remote", main, { machine: "box" })];
  const view = sidebar(live, [], [], [aspenPin]);
  assert.deepEqual(view.items.map(({ group, place }) => (group ?? place).label), ["other/aspen", "kit/aspen", "Remote"]);
  assert.deepEqual(view.open, [`${src}other/aspen/main`]);
  assert.equal(reorder(view.siblings, "repo-kit/aspen", "place-id:Remote"), null);
});

test("a kept descendant counts once, even before its parent, with a missing pane report and duplicate live records", () => {
  const sessions = [agent("Kept", main), agent("A", main), agent("B", main)];
  const kept = { address: "Kept-t0", parent: "child", state: "live", status: "error" };
  const workers = [kept, { address: "child", parent: "A-t0", state: "live" }, kept];
  const { items, rows } = sidebar(sessions, workers, ["session-B-p0", "session-A-p0"], [setupPin]);
  const [{ group }, { group: empty }] = items;
  assert.deepEqual(rows.map((r) => [r.terminal, r.status]), [["B-t0", null], ["A-t0", null], ["child", null], ["Kept-t0", null]]);
  assert.deepEqual([group.count, group.subagents, group.status, group.totals.unreported], [2, 2, null, 4]);
  assert.deepEqual([empty.count, empty.subagents, empty.status, empty.totals.unreported], [0, 0, null, 0]);
  assert.deepEqual(sessionsIn(items).map(({ row, state }) => [row.terminal, state]), ["B-t0", "A-t0", "child", "Kept-t0"].map((t) => [t, "idle"]), "a kept pane with no report overrides its terminal");
});

test("another session that resumes in a pane with a given name loads the saved sessions again", () => {
  const one = agent("A", main);
  one.ps[0].name = "Mine";
  const key = () => liveSessionKey(run([one])[0].group.places[0].entries);
  const before = key();
  one.ps[0].name = "Yours";
  assert.equal(key(), before);
  one.ps[0].title = "Another session";
  assert.notEqual(key(), before);
});

// A row of `herd.py view`, 133 minutes in its state.
const fact = (name, over = {}) => ({
  parent: "Lead-t0", labels: { herd: "/tmp/run", name, role: "worker" }, state: "live", exit_code: null, status: "done",
  status_ms: Date.now() - 133 * 60_000, released: false, needs: null, report: null, owns: [], ...over,
});
const herd = (facts) => {
  const live = Object.entries(facts).filter(([, f]) => f.state === "live");
  const ts = live.map(([address, { parent, labels, status }]) => ({ address, parent, labels, status, state: "live" }));
  return { ts, workers: new Map(Object.entries(facts)) };
};

const kidsIn = ({ items }) => items[0].group.places[0].entries[0].kids;

test("a worker says what its report needs, how long it is in its state, and what it owns", () => {
  const { ts, workers } = herd({
    a: fact("verify", { needs: "verify", report: "Done: it works.", owns: ["/r/a", "/r/b", "/r/c", "/r/d"] }),
    b: fact("answer", { needs: "answer" }), c: fact("job", { needs: "job" }), d: fact("mute", { needs: "report" }),
    e: fact("mine", { released: true }), f: fact("busy", { status: "working", needs: "verify" }), g: fact("plain"),
  });
  const view = sidebar([agent("Lead", main, { status: "working" })], ts, [], [], workers), kids = kidsIn(view);
  const words = [
    ["Not checked", "Report not checked for 2h"], ["Needs answer", "Needs an answer for 2h"], ["Waits for job", "Waits for its own job for 2h"],
    ["No report", "No report for 2h"], ["Yours", "Idle for 2h · Yours"], [null, "Working for 2h"], [null, "Idle for 2h"],
  ];
  words.forEach(([short, full], i) => {
    assert.equal(kids[i].short, short);
    assert.ok(kids[i].detail.split("\n")[0].endsWith(` · ${full}`), kids[i].detail);
  });
  assert.deepEqual(kids[0].detail.split("\n").slice(1), ["Report: Done: it works.", "Owns: /r/a, /r/b, /r/c and 1 more"]);
  assert.deepEqual([waitingIn(view.items[0].group), view.waiting], [[], []], "a report waits for the coordinator, not for the user");
});

test("a fact from before the worker's last change says nothing", () => {
  const { ts, workers } = herd({ a: fact("verify", { needs: "verify", report: "Done: it works." }) });
  ts[0].status = "working";
  const [kid] = kidsIn(sidebar([agent("Lead", main)], ts, [], [], workers));
  assert.equal(kid.short, null);
  assert.match(kid.detail, / · Working$/);
});

test("an exited worker has a row under a visible parent, and no total, list or check counts it", () => {
  const exit = { state: "finished", status: null, exit_code: 1 };
  const { ts, workers } = herd({
    a: fact("busy", { status: "working" }), b: fact("crashed", { ...exit, labels: { herd: "/tmp/run", name: "crashed", role: "worker", cwd: "/r/site" } }), c: fact("killed", { ...exit, exit_code: null, needs: "verify" }),
    d: fact("lost", { ...exit, parent: "gone" }),
  });
  const lead = [agent("Lead", main, { status: "idle" })];
  const view = sidebar(lead, ts, [], [], workers), kids = kidsIn(view), [{ group }] = view.items;
  assert.deepEqual(kids.map((k) => [k.title, k.short, k.exited, k.lines]), [
    ["busy", null, false, ["├"]], ["crashed", "Exited (1)", true, ["├"]], ["killed", "Exited", true, ["└"]],
  ]);
  assert.equal(kids[1].detail, "crashed · worker · Exited (1) 2h ago\nFolder: /r/site");
  assert.deepEqual([kids[1].place, kids[1].cwd], [undefined, undefined], "the folder of a worker that is gone moves nothing");
  assert.equal(kids[2].detail, "killed · worker · Exited 2h ago · Report not checked");
  const without = sidebar(lead, ts);
  assert.deepEqual([group.subagents, group.totals, view.rows.length], [1, without.items[0].group.totals, without.rows.length]);
  assert.deepEqual(counts(kids), [["working", 1]]);
  assert.equal(herdLabel(kids, true), "Hide 1 sub-agent: 1 working, and 2 exited");
  assert.equal(herdLabel(kids.slice(1), false), "Show 2 exited");
  assert.deepEqual([sessionsIn(view.items).length, waitingIn(group), nextWaiting(view).row], [2, [], null]);
  assert.equal(liveAgents(group.places[0]).length, 1);
  const alone = sidebar(lead, [], [], [], new Map([["b", workers.get("b")]]));
  assert.equal(idleSessions(alone.items[0].group.places[0], new Set()).length, 1, "it does not keep its idle parent open");
});
