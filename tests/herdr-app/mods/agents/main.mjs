#!/usr/bin/env node
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { agentTree, checkoutsOf, rowText } from "../../../../herdr-app/mods/agents/model.js";
import { withoutPlace } from "../../../../herdr-app/shared/sessions/live/place.js";
// Herdr isolates mods. The tests can import them together to compare sidebar behavior.
import * as spaces from "../../../../herdr-app/mods/spaces/model/sidebar.js";
import { onClock } from "../../support/clock.mjs";
import { all, counted, element, fakeHerdr, fakeStorage, find, hear, picture, text as textOf } from "../../support/herdr.mjs";

const home = "/Users/me";
const root = "/Volumes/Test Disk/Private Workbench";
const src = `${root}/projects`;
const appDir = `${root}/herdr-app`;

// Herdr reports an agent's space, its pane's live folder and branch, and the space
// apart. `id` names the space and its one agent; a space is unnamed unless `named`.
function session(id, name, cwd, { branch = "main", named = false, machine = null, folder = cwd } = {}) {
  const space = { id, name, named, machine, folder, branch, tabs: [{ id: `${id}-tab`, name, named: false }] };
  return agentIn({ space }, id, cwd, branch);
}

// A further agent `id` in the space of session `s`, after its others.
function agentIn({ space }, id, cwd, branch = "main") {
  const tab = space.tabs[0].id;
  return {
    space,
    pane: { pane: `${id}-p`, tab, terminal: `${id}-t`, cwd, branch, status: "idle", program: { key: "claude", agent: true } },
    agent: { address: `${id}-t`, pane: `${id}-p`, space: space.id, space_name: space.name, tab, status: "idle", seq: 0, pinned: false, program: { key: "claude" } },
  };
}

const spacesOf = (sessions) => [...new Map(sessions.map(({ space }) => [space.id, space])).values()];
const checkouts = (sessions) => checkoutsOf(sessions.map(({ agent }) => agent), spacesOf(sessions), sessions.map(({ pane }) => pane), home, appDir);
// The groups of the places, with the agents of each one.
const groupsOf = (sessions, at = checkouts(sessions)) => sessions.reduce((groups, { agent }) => {
  const { key, label } = at.get(agent.address), group = groups.find((one) => one.key === key);
  if (group) group.members.push(agent);
  else groups.push({ key, label, members: [agent] });
  return groups;
}, []);
const grouped = (sessions) => groupsOf(sessions).map((g) => [g.label, g.members.map((agent) => agent.space)]);

test("a session goes by its own live folder, not by its space's", () => {
  const aspen = session("s1", "aspen", `${src}/kit/aspen/main`);
  const moved = agentIn(aspen, "s1b", `${src}/kit/aspen/review`, "review");
  assert.deepEqual(grouped([aspen, moved]), [["aspen › main", ["s1"]], ["aspen › review", ["s1"]]]);
});

// Space "web" names its first terminal's folder; its second agent works in aspen,
// which space "aspen" already roots, and space "aspen" has a second agent outside it.
const spread = () => {
  const aspen = session("s1", "aspen", `${home}/code/aspen`);
  const web = session("s2", "web", `${home}/code/web`);
  return [aspen, web, agentIn(web, "s2b", `${home}/code/aspen/api`), agentIn(aspen, "s1b", `${home}/code/forks/aspen/docs`)];
};

test("a later agent in a space goes under a root that a space already has, else its own folder, as in Spaces", () => {
  assert.deepEqual(groupsOf(spread()).map((g) => [g.label, g.members.map((agent) => agent.address)]), [
    ["aspen › main", ["s1-t", "s2b-t"]],
    ["web › main", ["s2-t"]],
    ["docs › main", ["s1b-t"]],
  ]);
});

test("each agent goes under the checkout key where Spaces places its session", () => {
  for (const sessions of [spread(), [session("s1", "main", `${src}/kit/aspen/main`), session("s2", "notes", `${home}/work/notes/drafts`, { named: true }), session("s3", "box", `${src}/kit/aspen/main`, { machine: "box" })]]) {
    const places = {};
    for (const x of spaces.build(spacesOf(sessions), sessions.map(({ pane }) => pane), [], home, appDir).items)
      for (const place of x.group?.places ?? [x.place]) for (const e of place.entries) places[e.terminal] = place.key;
    const checkouts = {};
    for (const g of groupsOf(sessions)) for (const agent of g.members) checkouts[agent.address] = g.key;
    assert.deepEqual(checkouts, places);
  }
});

test("other folders head as their root folder and branch, as in Spaces", () => {
  assert.deepEqual(grouped([
    session("s1", ".dotfiles", `${home}/.dotfiles/dot_config`),
    session("s2", ".dotfiles", `${home}/.dotfiles`),
    session("s3", ".dotfiles", `${home}/.dotfiles`, { branch: "wip" }),
    session("s4", "notes", `${home}/work/notes/drafts`, { named: true, branch: null }),
    session("s5", "~", home, { branch: null }),
  ]), [
    [".dotfiles › main", ["s1", "s2"]],
    [".dotfiles › wip", ["s3"]],
    ["drafts", ["s4"]],
    ["~", ["s5"]],
  ]);
});

test("a remote space, or one with no live folder, keeps a group of its own", () => {
  assert.deepEqual(grouped([
    session("s1", "main", `${src}/kit/aspen/main`, { machine: "box" }),
    session("s2", "main", `${src}/kit/aspen/main`, { machine: "box" }),
    session("s3", "scratch", null, { folder: "" }),
  ]), [["box › aspen/main", ["s1"]], ["box › aspen/main", ["s2"]], ["scratch › main", ["s3"]]]);
});

test("an agent whose space or pane the app no longer lists keeps its space name", () => {
  const { key, label } = checkoutsOf([{ address: "t1", pane: "gone", space: "gone", space_name: "old" }], [], [], home, appDir).get("t1");
  assert.deepEqual([key, label], ["id:gone", "old"]);
});

test("a row names its repo, and the branch too if agents work in several checkouts of it", () => {
  const shorts = (...sessions) => [...checkouts(sessions).values()].map(({ short }) => short);
  const main = session("m", "aspen", `${src}/kit/aspen/main`), fix = session("f", "aspen", `${src}/kit/aspen/fix-x`, { branch: "fix/x" });
  assert.deepEqual(shorts(main, session("m2", "aspen", `${src}/kit/aspen/main`)), ["aspen", "aspen"]);
  assert.deepEqual(shorts(main, fix, dotfiles()), ["aspen › main", "aspen › fix/x", ".dotfiles"]);
  assert.deepEqual(shorts(main, session("o", "aspen", `${src}/other/aspen/main`)), ["kit/aspen", "other/aspen"], "two repos with one name need their owner");
});

// The place (checkoutsOf) of the one agent of `s`.
const placeOf = (s) => checkouts([s]).get(s.agent.address);
const dotfiles = () => session("d1", ".dotfiles", `${home}/.dotfiles`);
const paper = () => session("p1", "feat-paper-designs-match", `${src}/kit/aspen/feat-paper-designs-match`, { branch: "feat/paper-designs-match" });

test("a title drops a final | and the branch or folder of its checkout, as in Spaces", () => {
  assert.equal(withoutPlace("Fix login | .dotfiles", placeOf(dotfiles()).names), "Fix login");
  assert.equal(withoutPlace("Fix login | main", placeOf(dotfiles()).names), "Fix login");
  assert.equal(withoutPlace("Analyze paper design | feat/paper-designs-match", placeOf(paper()).names), "Analyze paper design");
  assert.equal(withoutPlace("x | other", placeOf(paper()).names), "x | other");
  assert.equal(withoutPlace(" | main", placeOf(dotfiles()).names), " | main");
});

const text = (over = {}) => rowText({ label: "Analyze paper design | feat-paper-designs-match", live: "", program: "Claude Code", detail: "Needs you for 36m", place: placeOf(paper()), ...over });

test("a row names its agent without its checkout, and the label has both", () => {
  assert.deepEqual(text(), { title: "Analyze paper design", about: "Analyze paper design | feat-paper-designs-match · Claude Code · aspen › feat/paper-designs-match · Needs you for 36m" });
  assert.equal(text({ live: "Look at it", pinned: true }).about.split(" · ").at(1), "Look at it");
  assert.ok(text({ pinned: true }).about.endsWith(" · Pinned"));
});

test("a title that is only a number shows the program's name", () => {
  assert.equal(text({ label: "1" }).title, "Claude Code");
  assert.equal(text({ label: "1", program: undefined }).title, "1");
});

// The Agents list as the app draws it: the sessions in `app.sessions`, the sort in
// `app.sort` and the last agent order in `app.order`.
const app = {};
const storage = fakeStorage(), { setItem } = localStorage;
fakeHerdr(app, {
  agents: () => app.sessions.map((s) => s.agent).filter(Boolean), panes: () => app.panes ?? app.sessions.map((s) => s.pane), spaces: () => spacesOf(app.sessions),
  shared: (key) => key === "agents.sort" ? app.sort : app.shared[key], home: () => home, appHome: () => appDir,
  layoutOptions: () => app.layoutOptions?.() ?? {}, layout: () => ({ children: [{ id: "sidebar", size: { px: app.width } }] }),
  setAgentOrder: (addresses) => { app.order = addresses; return null; }, exec: async () => app.answer, openOverlay: (spec) => { app.overlay = spec; },
});
beforeEach(() => {
  storage.clear();
  Object.assign(localStorage, { setItem });
  Object.assign(app, { sessions: [], panes: null, terminals: [], machines: [], sort: "grouped", order: null, focused: null, runs: [], shared: {}, props: {}, layoutOptions: null, width: 268, zoom: 3, checking: true, viewport: { width: 600, height: 300 } });
});
const { ChangeTimes } = await import("../../../../herdr-app/mods/agents/state/changes.js");
const { sessionMenu } = await import("../../../../herdr-app/shared/sessions/menu.js");
const { RowFocus } = await import("../../../../herdr-app/shared/ui/lists/focus.js");
const { default: Agents } = await import("../../../../herdr-app/mods/agents/main.js");

const handleStandIn = (focused) => ({ focused, moved: 0, release() {}, is_focused() { return this.focused; }, focus() { this.moved++; } });
const cx = hear({ stop_propagation() {}, spawn() {}, focus_handle: () => handleStandIn(false), timer: { every() {}, after: (ms, fn) => { if (!ms) fn(cx); } } });

/** The list. Herdr checks a mod in a copy that saves nothing, and `live` is one that shows. */
function newView(live = false) {
  app.checking = !live;
  const view = new Agents();
  view.init({}, { ...cx, timer: { every() {}, after() {} } });
  return view;
}
/** The lines of the list, without the space below the last one. */
const rowsOf = (view = newView()) => find(view.render({ ...cx, timer: { after() {} } }), "sheet-agents").kids.slice(0, -1);
/** The words and icons of a row, without its popups. */
const content = (row) => typeof row === "string" ? [row] : picture(row) ? [picture(row).split("/").at(-1).slice(0, -4)] : row.kids.filter((kid) => kid !== row.$content).flatMap(content);
const rowOf = (id, view) => rowsOf(view).find((row) => row.$id === id);
const itemsOf = (address) => sessionMenu(address).flat();

const tight = (view) => { view.render({}); return view.tight; };

test("Agents uses the layout on first paint and after zoom, then the measured sidebar width", () => {
  const view = newView();
  app.width = 249;
  let changes = 0;
  const cx = { notify() { changes++; } }, measure = () => view.render({}).$on_size_change({ width: 900 }, cx);
  assert.ok(tight(view));
  measure();
  const looks = counted("layout");
  assert.equal(tight(view), false);
  measure();
  assert.deepEqual([changes, looks()], [1, 0]);
  app.zoom = 2;
  assert.ok(tight(view));
  assert.equal(looks(), 1);
  app.zoom = 3;
  assert.ok(tight(view), "changing zoom back does not revive a stale width");
});

test("a narrow list gives a title all the room, and the label still says the checkout", () => {
  app.sort = "priority";
  app.sessions = [paper()];
  app.sessions[0].agent.status = "working";
  for (const [width, shows] of [[268, true], [249, false]]) {
    app.width = width;
    const row = rowOf("agent-p1-t");
    assert.equal(content(row).includes("aspen"), shows, `${width} px`);
    assert.ok(row.$accessibility_label.includes("aspen › feat/paper-designs-match"));
  }
});

test("a row says its checkout by priority and under Pinned, but not below the name of the checkout", () => {
  const place = () => content(rowOf("agent-p1-t")).includes("aspen");
  app.sessions = [paper()];
  for (const [sort, pinned, shows] of [["priority", false, true], ["grouped", false, false], ["grouped", true, true]]) {
    app.sort = sort;
    app.sessions[0].agent.status = "working";
    app.sessions[0].agent.pinned = pinned;
    assert.equal(place(), shows, `${sort} ${pinned}`);
  }
});

test("with no agents the list says how one gets here, also while its order can change", () => {
  const view = newView(), words = () => textOf(find(view.render(cx), "agents-empty") ?? element());
  assert.equal(words(), "No agents Agents show up here once they report their status.");
  assert.ok(find(view.render(cx), "session-order"));
  app.sessions = [paper()];
  assert.equal(words(), "");
});

test("the button of the order opens its menu, which fits a short zoomed window and works with the keys", () => {
  const view = newView(true), order = find(view.render(cx), "session-order");
  assert.equal(order.$accessibility_label, "Order agents: by checkout");
  order.$on_click({}, cx);
  assert.deepEqual([app.overlay.mod, app.overlay.width, app.overlay.height, app.overlay.props], ["workbench-agents", 184, 82, { orderMenu: true }]);
  app.props = { orderMenu: true, overlay: "o" };
  const popup = newView(true), draw = () => popup.render(cx);
  assert.match(textOf(draw()), /^Order agents By priority By checkout$/);
  assert.deepEqual(all(draw()).filter((one) => one.$role === "menu_item").map((one) => one.$accessibility_label), ["By priority", "By checkout, chosen"]);
  draw().$on_key_down({ key: "enter" }, cx);
  assert.equal(app.shared["agents.sort"], "priority");
});

test("both lists count the same raw reports and kept descendants", () => {
  const path = `${src}/kit/aspen/main`;
  const kept = session("kept", "main", path);
  kept.agent.pinned = true;
  kept.agent.status = kept.pane.status = "done";
  const sessions = [kept, session("lead", "main", path), session("other", "main", path)];
  const panes = sessions.map((s) => s.pane);
  const agents = sessions.map((s) => s.agent);
  const terminals = [
    { address: "kept-t", parent: "one", state: "live", status: "working" },
    { address: "two", parent: "kept-t", state: "live", status: "error" },
    { address: "one", parent: "lead-t", state: "live", status: "done" },
    { address: "unknown", parent: "lead-t", state: "live", status: "unknown" },
    { address: "old", parent: "lead-t", state: "exited", status: "error" },
  ];
  const { items, rows } = spaces.build(spacesOf(sessions), panes, terminals, home, appDir);
  const { count, subagents, status, totals } = items[0].group;
  assert.deepEqual(totals, { blocked: 1, done: 1, working: 0, idle: 3, unreported: 1 });
  const tree = agentTree(agents, panes, terminals);
  assert.deepEqual(tree.summary, { count, subagents, status, totals });
  const root = tree.items.find((e) => e.agent.address === "lead-t");
  assert.deepEqual([root.agent.status, root.state], ["idle", "blocked"]);
  assert.deepEqual(root.kids.map((k) => [k.terminal.address, k.status, k.lines]),
    rows[0].kids.map((k) => [k.terminal, k.status, k.lines]));
});

test("a left or right press on a row leaves the keyboard on the pane it was on, not on the row", () => {
  const focus = new RowFocus();
  const handle = handleStandIn(true);
  focus.handles.set("agent-a1-t", handle);
  const row = element();
  focus.focusable(row, "agent-a1-t", { activate() {} }, {});
  for (const [shown, command] of [[{ pane: "p9", terminal: "t9" }, { pane: "p9" }], [{ pane: null, terminal: "t8" }, { terminal: "t8" }]]) {
    for (const button of ["left", "right"]) {
      app.focused = shown;
      app.runs = [];
      focus.keyboard = true;
      row.$on_mouse_down[button]({}, cx);
      assert.deepEqual(app.runs, [["pane.focus", command]], button);
      assert.equal(focus.keyboard, false, button);
    }
  }
  // The click's own pane.focus already moved the keyboard to a pane.
  handle.focused = false;
  app.runs = [];
  row.$on_mouse_down.left({}, cx);
  assert.deepEqual(app.runs, []);
});

test("a delayed focus update keeps every handle when the list returns to the same rows", () => {
  app.checking = false;
  for (const size of [1, 200]) {
    const focus = new RowFocus();
    const tasks = [];
    let made = 0, released = 0, redraws = 0;
    const ui = {
      timer: { after: (_ms, fn) => tasks.push(fn) },
      focus_handle() { made++; return { ...handleStandIn(false), release() { released++; } }; },
      notify() { redraws++; },
    };
    const render = (prefix) => {
      for (let i = 0; i < size; i++) focus.handle(prefix + i);
      focus.sync(ui);
    };
    render("a");
    tasks.shift()(ui);
    const first = focus.handles.get("a0");
    first.focused = true;
    render("b");
    render("a");
    assert.equal(tasks.length, 1);
    tasks.shift()(ui);
    assert.deepEqual([made, released, redraws], [size, 0, 1]);
    assert.equal(focus.handles.get("a0"), first);
    assert.ok(focus.hasKeyboard());

    render("b");
    render("c");
    tasks.shift()(ui);
    assert.deepEqual([made, released, redraws], [2 * size, size, 2]);
    assert.deepEqual([...focus.handles.keys()], Array.from({ length: size }, (_, i) => "c" + i));
  }
});

test("moving between sidebars or back to a terminal removes stale details without a live data change", () => {
  const path = `${src}/kit/aspen/main`;
  app.sessions = [session("a", "main", path), session("b", "main", path)];
  const list = newView(true);
  list.focus.keyboard = true;
  const first = handleStandIn(true), second = handleStandIn(false);
  const tasks = [];
  let redraws = 0;
  const ui = { notify() { redraws++; }, focus_handle: () => handleStandIn(false), timer: { after(ms, fn) { tasks.push(fn); } } };
  const render = () => find(list.render(ui), "sheet-agents").kids.filter((x) => all(x).some((part) => part.$content)).map((x) => x.$id);
  const wait = () => { for (const task of tasks.splice(0)) task(ui); };
  for (const id of ["agent-a-t", "agent-b-t"]) list.focus.handles.set(id, id === "agent-a-t" ? first : second);
  render();
  wait();
  assert.deepEqual(render(), ["agent-a-t"]);
  wait(); // the … of the row gets its handle
  render();
  redraws = 0;
  wait();
  assert.equal(redraws, 0, "no redraw with unchanged focus");
  list.focus.keyMoved({ keystroke: "tab" }, ui);
  first.focused = false;
  second.focused = true;
  wait();
  assert.ok(redraws);
  assert.deepEqual(render(), ["agent-b-t"]);
  wait();
  render();
  redraws = 0;
  second.focused = false;
  wait();
  assert.equal(redraws, 1);
  assert.deepEqual(render(), []);
  wait();
  render();
  assert.equal(tasks.length, 0);
});

test("a key or a row press that the list sees after its popup opened ends what it saved, so a pane.go after a popup that sent no focus still moves", () => {
  const focus = new RowFocus();
  const row = handleStandIn(false);
  focus.handles.set("agent-a", row);
  const drawn = element();
  focus.focusable(drawn, "agent-a", { activate() {} }, {});
  for (const [seen, name] of [[() => focus.keyMoved({ keystroke: "a" }, cx), "a key"], [() => drawn.$on_mouse_down.left({}, cx), "a press"]]) {
    const before = row.moved;
    focus.overlayOpening();
    seen();
    focus.focusCommand("agent-a");
    assert.equal(row.moved - before, 1, name);
  }
});

test("agent.next and agent.prev follow the rows as grouped by checkout", () => {
  app.sessions = [
    session("a1", ".dotfiles", `${home}/.dotfiles`),
    session("a2", "aspen", `${src}/kit/aspen/main`),
    session("a3", ".dotfiles", `${home}/.dotfiles`),
  ];
  for (const [sort, order] of [["grouped", ["a1-t", "a3-t", "a2-t"]], ["priority", ["a3-t", "a2-t", "a1-t"]]]) {
    app.sort = sort;
    app.sessions.forEach(({ agent }, i) => { agent.seq = i; });
    rowsOf();
    assert.deepEqual(app.order, order, sort);
  }
});

test("a row's screen reader label says its name, checkout, state and time in it", () => {
  const s = paper();
  s.pane.title = "Analyze paper design | feat-paper-designs-match";
  s.agent.program.name = "Claude Code";
  app.sessions = [s];
  for (const [status, minutes, pinned, detail] of [["blocked", 36, false, "Needs you for 36m"], ["working", 22, true, "Working for 22m · Pinned"]]) {
    Object.assign(s.agent, { status, since: Date.now() - minutes * 60000, pinned });
    const row = rowOf("agent-p1-t");
    assert.equal(row.$accessibility_label.split("\n")[0], `Analyze paper design | feat-paper-designs-match · Claude Code · aspen › feat/paper-designs-match · ${detail}`);
    assert.equal(row.$accessibility_label, row.$tooltip);
  }
});

test("the time of an agent goes on while nothing else changes", () => onClock(app, cx, async (pass) => {
  const one = session("one", "main", `${src}/kit/aspen/main`);
  Object.assign(one.agent, { status: "blocked", since: Date.now() - 5 * 60_000 });
  Object.assign(app, { sessions: [one], checking: false });
  const view = new Agents(), said = () => find(view.render(cx), "agent-one-t").$tooltip;
  view.init({}, cx);
  view.render(cx); // it shares the order of the agents, which draws it once more
  assert.match(said(), /Needs you for 5m/);
  await pass(60_000);
  assert.match(said(), /Needs you for 6m/);
}));

test("Spaces and Agents give a session the same name, and Rename… changes the one that shows", () => {
  const path = `${src}/kit/aspen/main`, live = "Fix login";
  // The name of the pane and of the tab, if a second agent is in the tab, the title and what Rename… runs.
  for (const [pane, tab, two, title, command] of [
    [null, null, false, live, ["tab.rename", { id: "a-tab" }]],
    [null, "My tab", false, "My tab", ["tab.rename", { id: "a-tab" }]],
    ["My pane", "My tab", false, "My pane", ["pane.rename", { pane: "a-p" }]],
    [null, "Claude Code", false, live, ["tab.rename", { id: "a-tab" }]],
    [null, "a-t", false, live, ["tab.rename", { id: "a-tab" }]],
    [null, "My tab", true, live, ["pane.rename", { pane: "a-p" }]],
    ["My pane", "My tab", true, "My pane", ["pane.rename", { pane: "a-p" }]],
  ]) {
    const a = session("a", "aspen", path), all = two ? [a, agentIn(a, "b", path)] : [a], what = JSON.stringify([pane, tab, two]);
    for (const s of all) s.pane.program = s.agent.program = { key: "claude", name: "Claude Code", agent: true };
    Object.assign(a.pane, { title: live, name: pane });
    a.agent.title = live;
    if (tab) Object.assign(a.space.tabs[0], { name: tab, named: true });
    Object.assign(app, { sessions: all, terminals: all.map((s) => ({ address: s.pane.terminal, state: "live" })), runs: [] });
    const row = rowOf("agent-a-t");
    const { rows } = spaces.build(spacesOf(all), all.map((s) => s.pane), [], home, appDir);
    assert.deepEqual([content(row)[1], rows[0].title], [title, title], what);
    for (const tip of [row.$accessibility_label, rows[0].detail]) assert.deepEqual(tip.split(" · ").slice(0, 2), title === live ? [live, "Claude Code"] : [title, live], what);
    // The other agent has no title of its own yet.
    if (two) assert.deepEqual([content(rowOf("agent-b-t"))[1], rows[1].title], ["Claude Code", "Claude Code"]);
    const rename = itemsOf("a-t").find((item) => item.label === "Rename…");
    rename.run();
    const { props } = app.overlay;
    assert.deepEqual([props.title, props.value, [props.command.name, props.command.args]], [`Rename “${title}”`, title, command], what);
  }
});

test("an agent does not take the name of a tab that opened with a file, and Rename… leaves that name alone", () => {
  const a = session("a", "aspen", `${src}/kit/aspen/main`), file = { pane: "file", tab: "a-tab", terminal: null, name: "README.md · /w/README.md" };
  Object.assign(a.space.tabs[0], { name: "README.md", named: true });
  a.pane.title = a.agent.title = "Fix login";
  // The panes in the tab, the title and what Rename… runs.
  for (const [panes, title, command] of [
    [[file, a.pane], "Fix login", ["pane.rename", { pane: "a-p" }]],
    [[a.pane, file], "Fix login", ["pane.rename", { pane: "a-p" }]], // after a swap
    [[{ ...file, name: "diff" }, a.pane], "Fix login", ["pane.rename", { pane: "a-p" }]],
    [[a.pane, { ...file, name: "main.js · /w/main.js" }], "README.md", ["tab.rename", { id: "a-tab" }]], // a file beside a named agent
  ]) {
    Object.assign(app, { sessions: [a], panes, terminals: [{ address: "a-t", state: "live" }], runs: [] });
    const row = rowOf("agent-a-t");
    assert.deepEqual([content(row)[1], spaces.build(spacesOf([a]), panes, [], home, appDir).rows[0].title], [title, title]);
    itemsOf("a-t").find((item) => item.label === "Rename…").run();
    assert.deepEqual([app.overlay.props.command.name, app.overlay.props.command.args], command);
  }
});

test("an agent that a shell started is a sub-agent for its name, though Agents lists it by itself", () => {
  const path = `${src}/kit/aspen/main`, shell = session("sh", "aspen", path), kid = agentIn(shell, "kid", path);
  Object.assign(shell.pane, { status: null, program: { key: "shell", name: "zsh", shell: true } });
  shell.agent = null;
  kid.pane.tab = kid.agent.tab = "kid-tab";
  shell.space.tabs.push({ id: "kid-tab", name: "My tab", named: true });
  Object.assign(app, { sessions: [shell, kid], terminals: [{ address: "sh-t", state: "live" }, { address: "kid-t", parent: "sh-t", state: "live", status: "idle", name: "review" }], runs: [] });
  const titles = () => [content(rowOf("agent-kid-t"))[1],
    spaces.build(spacesOf([shell]), [shell.pane, kid.pane], app.terminals, home, appDir).rows[0].kids[0].title];
  assert.deepEqual(titles(), ["review", "review"]);
  itemsOf("kid-t").find((item) => item.label === "Rename…").run();
  assert.deepEqual([app.overlay.props.command.name, app.overlay.props.command.args], ["pane.rename", { pane: "kid-p" }]);
  kid.pane.name = "My review";
  assert.deepEqual(titles(), ["My review", "My review"]);
});

test("the number on an agent counts the sub-agents in the state of its icon", () => {
  app.sessions = [session("lead", "main", `${src}/kit/aspen/main`)];
  app.terminals = ["blocked", "working"].map((status) => ({ address: status, parent: "lead-t", state: "live", status }));
  const fold = find(rowOf("agent-lead-t"), "kids-lead-t");
  assert.ok(content(fold).includes("1") && !content(fold).includes("2"));
  assert.match(fold.$tooltip, /2 sub-agents: 1 needs you, 1 working/);
});

test("each agent in a split tab shows its own title, also beside one that has not reported", () => {
  const path = `${src}/kit/aspen/main`, a = session("a", "aspen", path), fresh = agentIn(a, "b", path);
  Object.assign(fresh.pane, { status: null, title: "Just started" });
  a.pane.title = a.agent.title = "Fix login";
  Object.assign(app, { sessions: [a], panes: [fresh.pane, a.pane], terminals: [{ address: "a-t", state: "live" }] });
  const row = rowOf("agent-a-t");
  assert.equal(content(row)[1], "Fix login");
});

test("a sub-agent with a pane shows the name of its pane, not of its tab", () => {
  keptWorker();
  Object.assign(app.sessions[0].space.tabs[0], { name: "My tab", named: true });
  app.sessions[0].pane.name = "My worker";
  const lead = rowsOf(), row = lead.find((r) => r.$id === "helper-lead-t-worker-t");
  assert.ok(content(row).includes("My worker"));
  itemsOf("worker-t").find((item) => item.label === "Rename…").run();
  assert.deepEqual(app.overlay.props.command, { name: "pane.rename", args: { pane: "worker-p" } });
});

function keptWorker() {
  const path = `${src}/kit/aspen/main`;
  const lead = session("lead", "main", path);
  const worker = agentIn(lead, "worker", path);
  lead.pane.title = lead.agent.title = "Lead";
  worker.pane.title = worker.agent.title = "Worker";
  worker.agent.pinned = true;
  worker.agent.focused = true;
  app.focused = { agent: "worker-t" };
  app.sessions = [worker, lead, session("other", "main", path)];
  app.terminals = [{ address: "worker-t", name: "Worker", parent: "lead-t", state: "live" }];
}

const persistentTimes = (pruned = () => {}) => new ChangeTimes(true, pruned);

test("an older working report cannot replace a later done report that kept the idle priority", () => {
  const active = persistentTimes(), stale = persistentTimes(), { agent } = dotfiles();
  active.track([{ ...agent, status: "idle", since: 100 }], 100);
  active.track([{ ...agent, status: "done", since: 300 }], 300);
  stale.track([{ ...agent, status: "working", since: 200 }], 400);
  assert.deepEqual(stale.times.get(agent.address), { s: "idle", since: 300, at: 100 });
});

test("a returning agent with the same state uses the change time seen by the active window", () => {
  const stale = newView(true), active = newView(true);
  const a = dotfiles(), b = paper();
  const now = Date.now();
  app.sort = "priority";
  app.sessions = [a, b];
  a.agent.status = b.agent.status = "working";
  a.agent.since = now - 400;
  b.agent.since = now - 300;
  stale.times.track([a.agent], now - 400);
  stale.times.track([a.agent, b.agent], now - 300);
  active.times.track([{ ...a.agent, status: "idle", since: now - 150 }, b.agent], now - 150);
  a.agent.since = now - 100;
  active.times.track([a.agent, b.agent], now - 100);
  for (const view of [active, stale]) {
    rowsOf(view);
    assert.deepEqual(app.order, ["d1-t", "p1-t"]);
  }
});

test("a stale window preserves another window's new agent, its first change time and its fold", () => {
  const first = newView(true), stale = newView(true);
  const a = dotfiles(), b = paper();
  a.agent.status = b.agent.status = "working";
  a.agent.seq = 1;
  const now = Date.now();
  a.agent.since = now - 400;
  app.sort = "priority";
  app.sessions = [a];
  app.terminals = [{ address: "one", parent: "d1-t", state: "live", status: "working" }];
  first.times.track([a.agent], now - 300);
  const row = rowOf("agent-d1-t", first);
  find(row, "kids-d1-t").$on_click(null, cx);
  stale.times.track([b.agent], now - 200);
  stale.times.track([{ ...a.agent, status: "idle", since: now - 500 }], now - 100);
  app.sessions = [a, b];
  for (const view of [stale, newView(true)]) {
    const rows = rowsOf(view);
    assert.deepEqual(app.order, ["p1-t", "d1-t"]);
    assert.ok(!rows.some((r) => r.$id?.startsWith("helper-")));
  }
});

test("a transition writes only the changed age and keeps legacy priority, folds and the 30-day boundary", () => {
  const now = Date.now(), cutoff = now - 30 * 86400000;
  const history = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`past-${i}`, { s: "idle", at: now - i }]));
  storage.set("agents.changed", JSON.stringify({ ...history, expired: { s: "working", at: cutoff - 1 },
    boundary: { s: "idle", at: cutoff }, "d1-t": { status: "idle", at: cutoff - 2 }, "p1-t": { s: "idle", at: now - 1 } }));
  storage.set("helpers.folded", JSON.stringify({ expired: true, boundary: false, "d1-t": true }));
  const view = newView(true);
  const a = dotfiles(), b = paper();
  app.sort = "priority";
  app.sessions = [a, b];
  a.agent.seq = 1;
  view.times.track([a.agent, b.agent, { address: "other", status: "working" }], now);
  assert.deepEqual(JSON.parse(storage.get("helpers.folded")), { boundary: false, "d1-t": true });
  rowsOf(view);
  assert.deepEqual(app.order, ["p1-t", "d1-t"]);
  const writes = [];
  localStorage.setItem = (key, value) => { writes.push(value.length); setItem(key, value); };
  a.agent.status = "done";
  view.times.track([a.agent, b.agent], now + 1);
  assert.deepEqual(writes, [], "reading an unread completion does not reset its age");
  a.agent.status = "working";
  view.times.track([a.agent, b.agent], now + 2);
  const bytes = writes.reduce((sum, size) => sum + size, 0);
  assert.ok(bytes > 0 && bytes < 200, `write sizes: ${writes}`);
  assert.deepEqual(JSON.parse(storage.get("helpers.folded")), { "d1-t": true });
});

test("helper folds follow the choices, then the layout, and keep another window's click", () => {
  app.sort = "grouped";
  app.sessions = [dotfiles(), paper()];
  app.terminals = [
    { address: "one", parent: "d1-t", state: "live", status: "working" },
    { address: "two", parent: "p1-t", state: "live", status: "working" },
  ];
  const list = newView(true);
  let helpers = "folded";
  app.layoutOptions = () => ({ helpers });
  storage.set("helpers.folded", JSON.stringify({ expired: true }));
  const rows = rowsOf(list);
  assert.equal(storage.get("helpers.folded"), "{}", "tracking prunes expired choices");
  assert.ok(!rows.some((row) => row.$id.startsWith("helper-")));
  storage.set("helpers.folded", JSON.stringify({ "p1-t": true }));
  const lead = rows.find((row) => row.$id === "agent-d1-t");
  find(lead, "kids-d1-t").$on_click(null, cx);
  assert.deepEqual(JSON.parse(storage.get("helpers.folded")), { "p1-t": true, "d1-t": false });
  const shown = () => rowsOf(list).map((row) => row.$id).filter((id) => id.startsWith("helper-"));
  assert.deepEqual(shown(), ["helper-d1-t-one"]);
  storage.delete("helpers.folded");
  helpers = "open";
  assert.deepEqual(shown(), ["helper-d1-t-one", "helper-p1-t-two"]);
});

test("a kept worker before its parent in an unnamed tab does not supply the parent's title", () => {
  keptWorker();
  const parent = rowOf("agent-lead-t");
  assert.deepEqual([content(parent)[1], parent.$tooltip.split(" · ")[0], parent.$accessibility_label.split(" · ")[0]], ["Lead", "Lead", "Lead"]);
});

test("an unavailable worker in the same tab cannot supply the local agent's title", () => {
  keptWorker();
  app.machines = [{ name: "dev", layout: "unavailable" }];
  app.sessions[0].pane.terminal = app.sessions[0].agent.address = "dev/worker-t";
  const row = rowOf("agent-lead-t");
  assert.equal(content(row)[1], "Lead");
});

test("pane.go focuses the kept worker's subrow", async () => {
  keptWorker();
  app.checking = false;
  const view = new Agents(), ui = { notify() {}, spawn(fn) { void fn(ui); }, timer: { every() {}, after(_ms, fn) { fn(ui); } }, focus_handle: () => handleStandIn(false) };
  view.init({}, ui);
  view.render(ui);
  app.send("focus");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...view.focus.handles].filter(([, handle]) => handle.moved).map(([id]) => id), ["helper-lead-t-worker-t"]);
});

test("Agents counts a pinned grandchild once and keeps the parent in the child's priority group until it is read", () => {
  const path = `${src}/kit/aspen/main`;
  const lead = session("lead", "main", path);
  const worker = session("worker", "main", path);
  const other = session("other", "main", path);
  worker.agent.pinned = true;
  other.agent.status = other.pane.status = "working";
  app.sessions = [worker, lead, other];
  app.terminals = [
    { address: "worker-t", parent: "middle", state: "live", status: "error" },
    { address: "middle", parent: "lead-t", state: "live", status: "done" },
    { address: "old", parent: "lead-t", state: "finished", status: "error" },
  ];
  const view = newView();
  const key = `checkout-${checkouts(app.sessions).get("lead-t").key}`;
  for (const [status, priority, glyph, words] of [["blocked", "blocked", "message-square-warning", "1 needs you"], ["done", "done", "circle-check", "1 done"], ["idle", "idle", "activity", "1 working"]]) {
    worker.agent.status = worker.pane.status = status;
    app.sort = "priority";
    const rows = rowsOf(view);
    const section = rows.findIndex((row) => row.$id === `agent-section-status-${priority}`);
    assert.ok(section >= 0, priority);
    if (status !== "idle") assert.equal(rows[section + 1].$id, "agent-lead-t");
    assert.deepEqual(app.order, status === "idle" ? ["other-t", "lead-t", "worker-t"] : ["lead-t", "worker-t", "other-t"]);
    app.sort = "grouped";
    view.foldGroup(key, true, cx);
    const [header] = rowsOf(view);
    assert.deepEqual(content(header), ["chevron-right", "aspen › main", glyph, "1"], "the number is of the state beside it");
    assert.equal(header.$tooltip, `aspen › main, 2 sessions, 2 sub-agents, ${words}\nClick to unfold`);
    view.foldGroup(key, false, cx);
    const expanded = rowsOf(view);
    assert.deepEqual(app.order, ["lead-t", "worker-t", "other-t"]);
    assert.deepEqual(expanded.map((r) => r.$id), [
      `agent-section-${key}`, "agent-lead-t", "helper-lead-t-middle", "helper-lead-t-worker-t", "agent-other-t",
    ]);
  }
});

test("an unreported pane overrides a raw error and still focuses its pane", () => {
  const kept = session("kept", "main", `${src}/kit/aspen/main`);
  kept.agent = null;
  kept.pane.status = null;
  kept.pane.program = { key: "antigravity", name: "Antigravity", icon: "icons/antigravity.svg", agent: true };
  app.sessions = [kept, session("lead", "main", `${src}/kit/aspen/main`)];
  app.terminals = [{ address: "kept-t", parent: "lead-t", state: "live", status: "error" }];
  const row = rowOf("helper-lead-t-kept-t");
  assert.deepEqual(content(row), ["circle-help", "antigravity", "kept-t"]);
  assert.match(row.$accessibility_label, /Unreported/);
  assert.doesNotMatch(row.$accessibility_label, /Error/);
  kept.pane.title = "Review changes";
  const titled = rowOf("helper-lead-t-kept-t");
  assert.ok(content(titled).includes("Review changes"));
  row.$on_click();
  assert.deepEqual(app.runs, [["pane.focus", { terminal: "kept-t" }]]);
});

test("a Workbench child shows its task name and puts its settings in the tooltip; other children keep their names", () => {
  app.sessions = [session("lead", "main", `${src}/kit/aspen/main`)];
  app.terminals = [
    { address: "wb-1a2b", name: "w-1a2b", parent: "lead-t", state: "live", status: "working", labels: {
      herd: "/tmp/run", name: "fix-login", role: "reviewer", tool: "claude", model: "opus", effort: "high", attempt: "3",
    } },
    { address: "wb-short", parent: "lead-t", state: "live", status: "working", labels: { herd: "/tmp/run", name: "docs", tool: "codex" } },
    { address: "plain", name: "plain-name", parent: "lead-t", state: "live", status: "working", labels: { name: "not-workbench", role: "worker" } },
  ];
  const rows = rowsOf();
  const [full, short, plain] = ["wb-1a2b", "wb-short", "plain"].map((child) => rows.find((r) => r.$id === `helper-lead-t-${child}`));
  assert.ok(content(full).includes("fix-login"));
  assert.match(full.$tooltip, /^fix-login · reviewer · claude · opus · high · attempt 3 · /);
  assert.equal(full.$accessibility_label, full.$tooltip);
  assert.match(short.$tooltip, /^docs · codex · /);
  assert.ok(content(plain).includes("plain-name"));
  assert.doesNotMatch(plain.$tooltip, /not-workbench|worker/);
});

test("a row has one mark of its state, and its … comes with the pointer or the keyboard", () => {
  const lead = session("lead", "aspen", `${src}/kit/aspen/main`);
  lead.agent.since = null;
  lead.agent.program.name = "Claude Code";
  lead.agent.program.icon = "icons/claude.svg";
  lead.pane.title = "Investigate settings | main";
  app.sessions = [lead, session("dev/a", "deploy", "/remote", { machine: "dev" })];
  app.machines = [{ name: "dev", layout: "unavailable" }];
  app.terminals = [{ address: "worker", state: "live", parent: "lead-t", status: "blocked", program: { name: "Codex", icon: "icons/codex.svg" }, report: { state: "blocked", kind: "permission", app: "Codex" } }];
  const view = newView();
  view.focus.keyboard = true;
  const keys = handleStandIn(false);
  view.focus.handles.set("agent-lead-t", keys);
  for (const pinned of [false, true]) {
    lead.agent.pinned = pinned;
    const rows = rowsOf(view), [agent, child] = ["agent-lead-t", "helper-lead-t-worker"].map((id) => rows.find((row) => row.$id === id));
    assert.ok(agent.$tooltip.includes("Investigate settings | main") && agent.$accessibility_label.includes("Claude Code") && agent.$tooltip.includes("Idle"));
    assert.doesNotMatch(agent.$tooltip, /<1m| for \d/);
    assert.match(child.$accessibility_label, /Codex.*Permission needed/);
    assert.deepEqual(content(child), ["message-square-warning", "codex", "Codex"]);
    assert.ok(!rows.some((row) => /dev/.test(row.$id)), "only Spaces says that a computer is offline");
    for (const [hover, focused] of [[false, false], [true, false], [false, true]]) {
      agent.$on_hover(hover, cx);
      keys.focused = focused;
      cx.notify();
      assert.deepEqual(content(rowOf(agent.$id, view)), ["moon", "claude", "Investigate settings", ...(pinned ? ["aspen"] : []), "message-square-warning", "1", "chevron-down", ...(hover || focused ? ["ellipsis"] : [])]);
    }
    keys.focused = false;
    cx.notify();
  }
  assert.equal(find(view.render(cx), "agent-total").$tooltip, "1 session");
  app.machines[0].layout = "ready";
  assert.equal(find(view.render(cx), "agent-total").$tooltip, "2 sessions");
});

test("a right-click and … open the menu of an agent and of a sub-agent at its row", () => {
  const lead = session("lead", "aspen", `${src}/kit/aspen/main`);
  lead.pane.title = "Fix login";
  app.sessions = [lead];
  app.terminals = [{ address: "lead-t", state: "live", status: "working" }, { address: "worker", name: "docs", state: "live", parent: "lead-t", status: "idle" }];
  const view = newView(), draw = (id) => rowOf(id, view), menuIn = (id) => find(draw(id), "popup-menu");
  for (const [id, label] of [["agent-lead-t", "Hide sub-agents"], ["helper-lead-t-worker", "Peek"]]) {
    draw(id).$on_mouse_down.right(null, { ...cx, timer: { after() {} } });
    assert.ok(textOf(menuIn(id)).includes(label), id);
    menuIn(id).$on_key_down({ key: "escape" }, cx);
    assert.deepEqual([menuIn(id), find(draw(id), `more-${id}`)], [undefined, undefined]);
    draw(id).$on_hover(true, cx);
    let stopped = false;
    find(draw(id), `more-${id}`).$on_click({}, { ...cx, stop_propagation() { stopped = true; } });
    assert.ok(menuIn(id));
    assert.deepEqual([stopped, app.runs], [true, []], "the click does not reach the row, which would show the agent");
    view.closeMenu(cx);
    draw(id).$on_hover(false, cx);
  }
  const { sessions } = app;
  view.openMenu("helper-lead-t-worker", cx);
  app.terminals.pop();
  view.render(cx);
  assert.deepEqual([view.menu, app.sessions], [null, sessions], "the menu of a sub-agent that ended closes");
});

test("← and →, the menu and the chip hide the sub-agents, unless one needs you", () => {
  app.sessions = [session("lead", "aspen", `${src}/kit/aspen/main`)];
  app.terminals = [{ address: "lead-t", state: "live" }, { address: "worker", state: "live", parent: "lead-t", status: "working" }];
  const view = newView(true), kids = () => rowsOf(view).filter((row) => row.$id.startsWith("helper-")).length;
  view.focus.handles.set("agent-lead-t", handleStandIn(true));
  const press = (keystroke) => rowOf("agent-lead-t", view).$on_key_down({ keystroke }, cx);
  const choose = (label) => { press("shift-f10"); find(rowOf("agent-lead-t", view), "popup-menu"); view.rowMenu.choose(view.rowMenu.groups().flat().find((item) => item.label === label), cx); };
  press("right");
  assert.equal(kids(), 1, "it already shows them");
  press("left");
  assert.equal(kids(), 0);
  choose("Show sub-agents");
  assert.equal(kids(), 1);
  choose("Hide sub-agents");
  app.focused = { agent: "worker" };
  assert.ok(rowOf("agent-lead-t", view).$bg, "it has the mark of the sub-agent that shows");
  app.terminals[1].status = "error";
  const chip = find(rowOf("agent-lead-t", view), "kids-lead-t");
  assert.deepEqual([kids(), chip.$on_click, chip.$tooltip], [1, undefined, "1 sub-agent: 1 needs you"]);
  press("left");
  assert.equal(kids(), 1);
});

test("only the rows near the screen are drawn in full, and the others keep their place, their Tab stop and their keys", () => {
  app.sessions = Array.from({ length: 100 }, (_, i) => session(`s${i}`, "main", `${src}/kit/aspen/main`));
  app.zoom = 1;
  const view = newView(true), full = (rows) => rows.filter((row) => row.kids.length).length;
  const rows = rowsOf(view), last = rows.at(-1);
  assert.equal(rows.length, 101, "each line has its place, for Tab and for the scroll position");
  assert.ok(full(rows) < 20, `${full(rows)} rows in 300 px`);
  assert.deepEqual([last.$tab_index, last.$role, last.$height ?? last.$h, last.$accessibility_label], [0, "button", rows[1].$h, rows[1].$accessibility_label.replaceAll("s0", "s99")]);
  view.focus.handles.set(last.$id, handleStandIn(true));
  cx.notify();
  app.runs = [];
  rowsOf(view).at(-1).$on_key_down({ keystroke: "enter" }, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: "s99-p" }]]);
  view.focus.keyboard = true;
  cx.notify();
  assert.ok(rowsOf(view).at(-1).kids.length, "the row that gets the keyboard comes into view");
});

test("a draw sets the order again after another list set its own", () => {
  app.sessions = [dotfiles(), paper()];
  const view = newView(true);
  rowsOf(view);
  const { order } = app;
  app.order = ["other"]; // Sessions, while it takes the place of this list
  rowsOf(view);
  assert.deepEqual(app.order, order);
});

test("the list scrolls to the agent that shows when it changes, and to the row that gets the keyboard", () => {
  const path = `${src}/kit/aspen/main`;
  app.sessions = ["a", "b", "c"].map((id) => session(id, "main", path));
  const view = newView(true), draw = (shown) => { app.revealed = null; app.focused = { agent: shown }; for (const { agent } of app.sessions) agent.focused = agent.address === shown; view.render(cx); return app.revealed; };
  assert.deepEqual([draw("b-t"), draw("b-t"), draw("a-t")], [2, null, 1], "the first line is the name of the checkout");
  assert.equal(draw("c-t"), 4, "with the last row comes the space below it");
  view.focus.focusCommand("agent-b-t");
  const handle = view.focus.handles.get("agent-b-t");
  assert.equal(handle.moved, 1);
  handle.focused = true;
  cx.notify();
  assert.deepEqual([draw("c-t"), draw("c-t")], [2, null]);
  handle.focused = false;
  view.focusCommand(cx);
  assert.equal(handle.moved, 2, "after a dialog the same row gets the keyboard");
  draw("a-t");
  view.focusCommand(cx);
  assert.deepEqual([handle.moved, view.focus.handles.get("agent-a-t").moved], [2, 1], "another agent shows since then");
});

test("Tab reaches the … of a row, which stays while it has the keyboard, and its menu gives the keyboard back to the row", async () => {
  const path = `${src}/kit/aspen/main`, shown = session("a", "main", path), other = session("b", "main", path);
  shown.agent.focused = true;
  Object.assign(app, { sessions: [shown, other], checking: false });
  let keys = null, made = 0;
  const ui = { notify() {}, spawn(fn) { void fn(ui); }, timer: { every() {}, after(ms, fn) { if (!ms) fn(ui); } }, stop_propagation() {},
    focus_handle: () => ({ id: made++, release() {}, focus() { keys = this; }, is_focused() { return keys === this; } }) };
  const view = new Agents(), { focus } = (view.init({}, ui), view), more = () => find(view.render(ui), "more-agent-b-t");
  const list = view.render(ui);
  assert.equal(more(), undefined);
  focus.handles.get("agent-b-t").focus();
  list.$on_key_up({ keystroke: "tab" }, ui);
  more();
  assert.equal(more().$track_focus, focus.handles.get("button-more-agent-b-t"));
  more().$track_focus.focus();
  ui.notify(); // as watchDetail of the list does
  view.render(ui);
  more().$on_click({}, ui);
  assert.equal(keys, focus.menuFocus);
  find(view.render(ui), "popup-menu").$on_key_down({ key: "end" }, ui);
  find(view.render(ui), "popup-menu").$on_key_down({ key: "enter" }, ui); // “Close space…” asks first
  assert.match(app.overlay.props.title, /^Close the space of/);
  keys = null; // the dialog has it
  app.send("focus");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(keys, focus.handles.get("agent-b-t"));
});

test("Fork in the menu opens the start popup with the session of the agent", async () => {
  const lead = session("lead", "aspen", `${src}/kit/aspen/main`);
  lead.pane.title = "Fix login";
  Object.assign(app, { sessions: [lead], terminals: [{ address: "lead-t", state: "live", foreground: { pid: 42 } }], machines: [{ name: null, layout: "ready" }] });
  app.answer = { code: 0, stdout: JSON.stringify({ live: [{ id: "s1", profile: "claude-2" }] }) };
  app.viewport = { width: 3000, height: 3000 };
  let task;
  const view = newView();
  view.openMenu("agent-lead-t", cx);
  view.render(cx);
  view.rowMenu.groups().flat().find((item) => item.label === "Fork session…").run({ ...cx, spawn: (body) => { task = body({}); } });
  await task;
  const { mod, kind, props } = app.overlay;
  assert.equal(view.focus.overlayKeys, false, "the popup gives the keyboard back to the terminal, which had it");
  assert.deepEqual([mod, kind, props], ["workbench-start", "popup", { step: "fork", folder: lead.pane.cwd, session: { id: "s1", profile: "claude-2", title: "Fix login" } }]);
});

test("Agents shows a worker's words, and an exited one that nothing counts and no click opens", () => {
  const store = globalThis[Symbol.for("workbench.runs.v1")], before = store.workers;
  const labels = (name) => ({ herd: "/tmp/run", name });
  const old = Date.now() - 133 * 60_000;
  app.sessions = [session("lead", "main", `${src}/kit/aspen/main`)];
  app.terminals = ["busy", "ready"].map((name) => ({ address: name, parent: "lead-t", state: "live", status: name === "busy" ? "working" : "done", labels: labels(name) }));
  store.workers = new Map([
    ["busy", { parent: "lead-t", labels: labels("busy"), state: "live", status: "working", status_ms: old, needs: null }],
    ["ready", { parent: "lead-t", labels: labels("ready"), state: "live", status: "done", status_ms: old, needs: "verify", report: "Done: it works." }],
    ["gone", { parent: "lead-t", labels: labels("crashed"), state: "finished", exit_code: 1, status: null, status_ms: old, needs: null }],
  ]);
  try {
    const view = newView(), rows = rowsOf(view), row = (name) => rows.find((r) => r.$id === `helper-lead-t-${name}`);
    assert.match(row("busy").$tooltip, / · Working for 2h$/);
    assert.match(row("ready").$accessibility_label, / · Report not checked for 2h\nReport: Done: it works\.$/);
    assert.equal(find(row("ready"), "note-helper-lead-t-ready").$tooltip, "Not checked", "an icon leaves the room to the name");
    assert.deepEqual([content(row("gone"))[0], find(row("gone"), "note-helper-lead-t-gone").$tooltip], ["circle-x", "Exited (1)"]);
    assert.deepEqual([row("gone").$tooltip, row("gone").$on_click], ["crashed · Exited (1) 2h ago", undefined]);
    row("gone").$on_hover(true, cx);
    assert.equal(find(rowOf("helper-lead-t-gone", view), "more-helper-lead-t-gone"), undefined, "Herdr cannot show it, so it has no menu");
    assert.match(rows[0].$tooltip, /^aspen › main, 1 session, 2 sub-agents, 1 working/);
    app.width = 320;
    assert.ok(content(rowOf("helper-lead-t-ready", view)).includes("Not checked"));
    assert.equal(find(rows.find((r) => r.$id === "agent-lead-t"), "kids-lead-t").$tooltip, "Hide 2 sub-agents: 1 working, 1 idle, and 1 exited");
  } finally { store.workers = before; }
});
