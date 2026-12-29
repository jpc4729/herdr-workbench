#!/usr/bin/env node
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { agentTree, checkoutGroups, checkoutsOf, rowText } from "../../../../herdr-app/mods/agents/model.js";
import { withoutPlace } from "../../../../herdr-app/shared/place.js";
// Herdr isolates mods. The tests can import them together to compare sidebar behavior.
import * as spaces from "../../../../herdr-app/mods/spaces/model.js";
import { all, element, fakeHerdr, fakeStorage, find, picture } from "../../support/herdr.mjs";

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
const groupsOf = (sessions) => checkoutGroups(sessions.map(({ agent }) => ({ agent, state: "idle" })), checkouts(sessions));

// The groups' labels and their sessions, as the Agents section heads them.
const grouped = (sessions) => groupsOf(sessions).map((g) => [g.label, g.members.map(({ agent }) => agent.space)]);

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
  assert.deepEqual(groupsOf(spread()).map((g) => [g.label, g.members.map(({ agent }) => agent.address)]), [
    ["aspen main", ["s1-t", "s2b-t"]],
    ["web main", ["s2-t"]],
    ["docs main", ["s1b-t"]],
  ]);
});

test("each agent goes under the checkout key where Spaces places its session", () => {
  for (const sessions of [spread(), [session("s1", "main", `${src}/kit/aspen/main`), session("s2", "notes", `${home}/work/notes/drafts`, { named: true }), session("s3", "box", `${src}/kit/aspen/main`, { machine: "box" })]]) {
    const places = {};
    for (const x of spaces.build(spacesOf(sessions), sessions.map(({ pane }) => pane), [], home, appDir).items)
      for (const place of x.group?.places ?? [x.place]) for (const e of place.entries) places[e.terminal] = place.key;
    const checkouts = {};
    for (const g of groupsOf(sessions)) for (const { agent } of g.members) checkouts[agent.address] = g.id.replace(/^checkout-/, "");
    assert.deepEqual(checkouts, places);
  }
});

test("checkout groups distinguish detached worktrees and branch folders from plain folders", () => {
  const groups = groupsOf([
    session("worktree", "main", `${src}/kit/aspen/main`, { branch: null }),
    session("repo", "repo", `${home}/repo`),
    session("folder", "notes", `${home}/notes`, { branch: null }),
  ]);
  assert.deepEqual(groups.map((g) => g.isCheckout), [true, true, false]);
});

test("other folders head as their root folder and branch, as in Spaces", () => {
  assert.deepEqual(grouped([
    session("s1", ".dotfiles", `${home}/.dotfiles/dot_config`),
    session("s2", ".dotfiles", `${home}/.dotfiles`),
    session("s3", ".dotfiles", `${home}/.dotfiles`, { branch: "wip" }),
    session("s4", "notes", `${home}/work/notes/drafts`, { named: true, branch: null }),
    session("s5", "~", home, { branch: null }),
  ]), [
    [".dotfiles main", ["s1", "s2"]],
    [".dotfiles wip", ["s3"]],
    ["drafts", ["s4"]],
    ["~", ["s5"]],
  ]);
});

test("a remote space, or one with no live folder, keeps a group of its own", () => {
  assert.deepEqual(grouped([
    session("s1", "main", `${src}/kit/aspen/main`, { machine: "box" }),
    session("s2", "main", `${src}/kit/aspen/main`, { machine: "box" }),
    session("s3", "scratch", null, { folder: "" }),
  ]), [["main", ["s1"]], ["main", ["s2"]], ["scratch", ["s3"]]]);
});

test("an agent whose space or pane the app no longer lists keeps its space name", () => {
  const items = [{ agent: { address: "t1", pane: "gone", space: "gone", space_name: "old" }, state: "idle" }];
  assert.deepEqual(checkoutGroups(items, checkoutsOf(items.map(({ agent }) => agent), [], [], home, appDir)).map((g) => [g.id, g.label, g.state]), [["checkout-id:gone", "old", null]]);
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

const text = (over = {}) => rowText({ label: "Analyze paper design | feat-paper-designs-match", programName: "Claude Code", status: "blocked", ageText: "36m", place: placeOf(paper()), grouped: false, ...over });

test("a row names its agent first, with its checkout after it in Priority and Pinned only", () => {
  assert.deepEqual([text().title, text().secondary], ["Analyze paper design", "aspen"]);
  assert.equal(text({ place: placeOf(dotfiles()) }).secondary, ".dotfiles");
  assert.equal(text({ place: placeOf(session("r1", "far", "/w", { machine: "dev" })) }).secondary, "far", "a remote session goes by its space");
  assert.deepEqual([text({ grouped: true }).title, text({ grouped: true }).secondary], ["Analyze paper design", null]);
  assert.equal(text({ status: "working", ageText: "22m" }).tip, "Analyze paper design | feat-paper-designs-match · Claude Code · aspen › feat/paper-designs-match · Working for 22m");
});

test("a narrow list gives a title all the room, and the label still says the checkout", () => {
  app.sort = "priority";
  app.sessions = [paper()];
  app.sessions[0].agent.status = "working";
  const list = new AgentList(null, false);
  const draw = (tight) => Object.assign(list, { tight }).rows({}, false).find((row) => row.$id === "agent-p1-t");
  assert.ok(content(draw(false)).includes("aspen"));
  assert.ok(!content(draw(true)).includes("aspen"));
  assert.ok(draw(true).$accessibility_label.includes("aspen › feat/paper-designs-match"));
});

test("a title that is only a number shows the program's name", () => {
  assert.equal(text({ label: "1" }).title, "Claude Code");
  assert.equal(text({ label: "1", programName: undefined }).title, "1");
});

// The Agents list as the app draws it: the sessions in `app.sessions`, the sort in
// `app.sort` and the last agent order in `app.order`.
const app = {};
const storage = fakeStorage(), { setItem } = localStorage;
fakeHerdr(app, {
  agents: () => app.sessions.map((s) => s.agent).filter(Boolean), panes: () => app.panes ?? app.sessions.map((s) => s.pane), spaces: () => spacesOf(app.sessions),
  shared: (key) => key === "agents.sort" ? app.sort : app.shared[key], home: () => home, appHome: () => appDir,
  layoutOptions: () => app.layoutOptions?.() ?? {}, layout: () => { app.reads++; return { children: [{ id: "sidebar", size: { px: app.width } }] }; },
  setAgentOrder: (addresses) => { app.order = addresses; return null; }, exec: async () => app.answer, openOverlay: (spec) => { app.overlay = spec; },
});
beforeEach(() => {
  storage.clear();
  Object.assign(localStorage, { setItem });
  Object.assign(app, { sessions: [], panes: null, terminals: [], machines: [], sort: "grouped", order: null, focused: null, runs: [], shared: {}, props: {}, layoutOptions: null, width: 268, zoom: 3, reads: 0, checking: true, viewport: { width: 600, height: 300 } });
});
const { AgentList } = await import("../../../../herdr-app/mods/agents/agents.js");
const { agentItems } = await import("../../../../herdr-app/mods/agents/menu.js");
const { RowFocus } = await import("../../../../herdr-app/shared/focus.js");
const { default: RepoAgents } = await import("../../../../herdr-app/mods/agents/main.js");

const expand = (view) => find(view.render({}), "sheet-agents-expand")?.$on_click;

test("Agents uses the layout on first paint and after zoom, then the measured sidebar width", () => {
  const view = new RepoAgents();
  view.init({}, {});
  app.width = 199;
  let changes = 0;
  const cx = { notify() { changes++; } }, measure = () => view.render({}).$on_size_change({ width: 600 }, cx);
  assert.ok(expand(view));
  measure();
  app.reads = 0;
  assert.equal(expand(view), undefined);
  measure();
  assert.deepEqual([changes, app.reads], [1, 0]);
  app.zoom = 2;
  assert.ok(expand(view));
  assert.equal(app.reads, 1);
  app.zoom = 3;
  assert.ok(expand(view), "changing zoom back does not revive a stale width");
});

test("Expand opens every narrow rail even when the remembered width is also narrow", () => {
  for (const [width, remembered, expected] of [[160, 199, 268], [180, 320, 320], [199, 160, 268]]) {
    app.runs = [];
    app.width = width;
    app.shared = { layout: "workbench", '["sidebar.width","workbench"]': remembered };
    const view = new RepoAgents();
    view.init({}, {});
    expand(view)();
    assert.deepEqual(app.runs, [["layout.resize", { id: "sidebar", px: expected }]], String(width));
  }
});

test("Expand always opens a measured rail even when the layout still reports a wide sidebar", () => {
  app.width = 268;
  app.zoom = 1;
  app.shared = { layout: "workbench" };
  const view = new RepoAgents();
  view.init({}, {});
  view.render({}).$on_size_change({ width: 199 }, { notify() {} });
  for (const sidebar_button of ["rail", "hide"]) {
    app.layoutOptions = () => ({ sidebar_button });
    app.runs = [];
    expand(view)();
    assert.deepEqual(app.runs, [["layout.resize", { id: "sidebar", px: 268 }]]);
  }
});

test("the agent sort menu fits a short zoomed window and both choices can scroll", () => {
  const view = new RepoAgents();
  view.init({}, {});
  find(view.agentList({}, false), "sheet-agent-sort").$on_click();
  assert.equal(app.overlay.mod, "workbench-agents");
  assert.deepEqual([app.overlay.width, app.overlay.height], [184, 84]);
  assert.equal(view.sortMenu({}).$overflow_y_scrollbar, true);
});

test("both lists count the same raw reports and kept descendants, including on the rail", () => {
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
  for (const rail of [false, true]) {
    const tree = agentTree(agents, panes, terminals, rail);
    assert.deepEqual(tree.summary, { count, subagents, status, totals });
    const root = tree.items.find((e) => e.agent.address === "lead-t");
    assert.deepEqual([root.agent.status, root.state], ["idle", "blocked"]);
    assert.deepEqual(root.kids.map((k) => [k.terminal.address, k.status, k.lines]),
      rows[0].kids.map((k) => [k.terminal, k.status, k.lines]));
  }
});

const handleStandIn = (focused) => ({ focused, moved: 0, release() {}, is_focused() { return this.focused; }, focus() { this.moved++; } });
const cx = { notify() {}, stop_propagation() {}, timer: { after: (_ms, fn) => fn(cx) } };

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
  const list = new AgentList(null, false);
  list.focus.keyboard = true;
  const first = handleStandIn(true), second = handleStandIn(false);
  const tasks = [];
  let redraws = 0;
  const ui = { notify() { redraws++; }, focus_handle: () => handleStandIn(false), timer: { after(ms, fn) { tasks.push(fn); } } };
  const render = () => {
    const rows = list.rows({}, false);
    list.focus.sync(ui);
    return rows.filter((x) => all(x).some((part) => part.$content)).map((x) => x.$id);
  };
  for (const row of list.rows({}, false)) list.focus.handles.set(row.$id, handleStandIn(false));
  list.focus.handles.set("agent-a-t", first);
  list.focus.handles.set("agent-b-t", second);
  app.checking = false;
  const wait = () => { for (const task of tasks.splice(0)) task(ui); };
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
    new AgentList(null, false).rows({}, false);
    assert.deepEqual(app.order, order, sort);
  }
});

/** The words and icons of a row, without its popup. */
const content = (row) => typeof row === "string" ? [row] : picture(row) ? [picture(row).split("/").at(-1).slice(0, -4)] : row.kids.filter((kid) => kid !== row.$content).flatMap(content);

test("a row's screen reader label says its name, checkout, state and time in it", () => {
  const s = paper();
  s.pane.title = "Analyze paper design | feat-paper-designs-match";
  s.agent.program.name = "Claude Code";
  app.sessions = [s];
  for (const [status, minutes, pinned, detail] of [["blocked", 36, false, "Needs you for 36m"], ["working", 22, true, "Working for 22m · Pinned"]]) {
    Object.assign(s.agent, { status, since: Date.now() - minutes * 60000, pinned });
    const row = new AgentList(null, false).rows({}, false).find((r) => r.$id === "agent-p1-t");
    assert.equal(row.$accessibility_label.split("\n")[0], `Analyze paper design | feat-paper-designs-match · Claude Code · aspen › feat/paper-designs-match · ${detail}`);
    assert.equal(row.$accessibility_label, row.$tooltip);
  }
});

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
    const row = new AgentList(null, false).rows({}, false).find((r) => r.$id === "agent-a-t");
    const { rows } = spaces.build(spacesOf(all), all.map((s) => s.pane), [], home, appDir);
    assert.deepEqual([content(row)[1], rows[0].title], [title, title], what);
    for (const tip of [row.$accessibility_label, rows[0].detail]) assert.deepEqual(tip.split(" · ").slice(0, 2), title === live ? [live, "Claude Code"] : [title, live], what);
    // The other agent has no title of its own yet.
    if (two) assert.deepEqual([content(new AgentList(null, false).rows({}, false).find((r) => r.$id === "agent-b-t"))[1], rows[1].title], ["Claude Code", "Claude Code"]);
    const menu = agentItems("a-t"), rename = menu[0].find((item) => item.label === "Rename…");
    rename.run();
    assert.deepEqual(app.runs, [command], what);
    menu.at(-1)[0].run();
    assert.equal(app.overlay.props.title, `End “${title}”?`);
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
    const row = new AgentList(null, false).rows({}, false).find((r) => r.$id === "agent-a-t");
    assert.deepEqual([content(row)[1], spaces.build(spacesOf([a]), panes, [], home, appDir).rows[0].title], [title, title]);
    agentItems("a-t")[0].find((item) => item.label === "Rename…").run();
    assert.deepEqual(app.runs, [command]);
  }
});

test("an agent that a shell started is a sub-agent for its name, though Agents lists it by itself", () => {
  const path = `${src}/kit/aspen/main`, shell = session("sh", "aspen", path), kid = agentIn(shell, "kid", path);
  Object.assign(shell.pane, { status: null, program: { key: "shell", name: "zsh", shell: true } });
  shell.agent = null;
  kid.pane.tab = kid.agent.tab = "kid-tab";
  shell.space.tabs.push({ id: "kid-tab", name: "My tab", named: true });
  Object.assign(app, { sessions: [shell, kid], terminals: [{ address: "sh-t", state: "live" }, { address: "kid-t", parent: "sh-t", state: "live", status: "idle", name: "review" }], runs: [] });
  const titles = () => [content(new AgentList(null, false).rows({}, false).find((r) => r.$id === "agent-kid-t"))[1],
    spaces.build(spacesOf([shell]), [shell.pane, kid.pane], app.terminals, home, appDir).rows[0].kids[0].title];
  assert.deepEqual(titles(), ["review", "review"]);
  agentItems("kid-t")[0].find((item) => item.label === "Rename pane…").run();
  assert.deepEqual(app.runs, [["pane.rename", { pane: "kid-p" }]]);
  kid.pane.name = "My review";
  assert.deepEqual(titles(), ["My review", "My review"]);
});

test("the number on an agent counts the sub-agents in the state of its icon", () => {
  app.sessions = [session("lead", "main", `${src}/kit/aspen/main`)];
  app.terminals = ["blocked", "working"].map((status) => ({ address: status, parent: "lead-t", state: "live", status }));
  const fold = find(new AgentList(null, false).rows({}, false).find((r) => r.$id === "agent-lead-t"), "helper-fold-lead-t");
  assert.ok(content(fold).includes("1") && !content(fold).includes("2"));
  assert.match(fold.$tooltip, /2 sub-agents: 1 needs you, 1 working/);
});

test("each agent in a split tab shows its own title, also beside one that has not reported", () => {
  const path = `${src}/kit/aspen/main`, a = session("a", "aspen", path), fresh = agentIn(a, "b", path);
  Object.assign(fresh.pane, { status: null, title: "Just started" });
  a.pane.title = a.agent.title = "Fix login";
  Object.assign(app, { sessions: [a], panes: [fresh.pane, a.pane], terminals: [{ address: "a-t", state: "live" }] });
  const row = new AgentList(null, false).rows({}, false).find((r) => r.$id === "agent-a-t");
  assert.equal(content(row)[1], "Fix login");
});

test("a sub-agent with a pane shows the name of its pane, not of its tab", () => {
  keptWorker();
  Object.assign(app.sessions[0].space.tabs[0], { name: "My tab", named: true });
  app.sessions[0].pane.name = "My worker";
  const lead = new AgentList(null, false).rows({}, false), row = lead.find((r) => r.$id === "helper-lead-t-worker-t");
  assert.ok(content(row).includes("My worker"));
  const rename = agentItems("worker-t")[0].find((item) => item.label === "Rename pane…");
  app.runs = [];
  rename.run();
  assert.deepEqual(app.runs, [["pane.rename", { pane: "worker-p" }]]);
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

const persistentList = () => new AgentList({ timer: { every() {} } }, true);

test("an older working report cannot replace a later done report that kept the idle priority", () => {
  const active = persistentList(), stale = persistentList(), { agent } = dotfiles();
  active.track([{ ...agent, status: "idle", since: 100 }], 100);
  active.track([{ ...agent, status: "done", since: 300 }], 300);
  stale.track([{ ...agent, status: "working", since: 200 }], 400);
  assert.deepEqual(stale.changed.get(agent.address), { s: "idle", since: 300, at: 100 });
});

test("a returning agent with the same state uses the change time seen by the active window", () => {
  const stale = persistentList(), active = persistentList();
  const a = dotfiles(), b = paper();
  const now = Date.now();
  app.sort = "priority";
  app.sessions = [a, b];
  a.agent.status = b.agent.status = "working";
  a.agent.since = now - 400;
  b.agent.since = now - 300;
  stale.track([a.agent], now - 400);
  stale.track([a.agent, b.agent], now - 300);
  active.track([{ ...a.agent, status: "idle", since: now - 150 }, b.agent], now - 150);
  a.agent.since = now - 100;
  active.track([a.agent, b.agent], now - 100);
  for (const view of [active, stale]) {
    view.rows({}, false);
    assert.deepEqual(app.order, ["d1-t", "p1-t"]);
  }
});

test("a stale window preserves another window's new agent, its first change time and its fold", () => {
  const first = persistentList(), stale = persistentList();
  const a = dotfiles(), b = paper();
  a.agent.status = b.agent.status = "working";
  a.agent.seq = 1;
  const now = Date.now();
  a.agent.since = now - 400;
  app.sort = "priority";
  app.sessions = [a];
  app.terminals = [{ address: "one", parent: "d1-t", state: "live", status: "working" }];
  first.track([a.agent], now - 300);
  const row = first.rows({}, false).find((r) => r.$id === "agent-d1-t");
  find(row, "helper-fold-d1-t").$on_click(null, cx);
  stale.track([b.agent], now - 200);
  stale.track([{ ...a.agent, status: "idle", since: now - 500 }], now - 100);
  app.sessions = [a, b];
  for (const view of [stale, persistentList()]) {
    const rows = view.rows({}, false);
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
  const view = persistentList();
  const a = dotfiles(), b = paper();
  app.sort = "priority";
  app.sessions = [a, b];
  a.agent.seq = 1;
  view.track([a.agent, b.agent, { address: "other", status: "working" }], now);
  assert.deepEqual(JSON.parse(storage.get("helpers.folded")), { boundary: false, "d1-t": true });
  view.rows({}, false);
  assert.deepEqual(app.order, ["p1-t", "d1-t"]);
  const writes = [];
  localStorage.setItem = (key, value) => { writes.push(value.length); setItem(key, value); };
  a.agent.status = "done";
  view.track([a.agent, b.agent], now + 1);
  assert.deepEqual(writes, [], "reading an unread completion does not reset its age");
  a.agent.status = "working";
  view.track([a.agent, b.agent], now + 2);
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
  const list = persistentList();
  let helpers = "folded";
  app.layoutOptions = () => ({ helpers });
  storage.set("helpers.folded", JSON.stringify({ expired: true }));
  const rows = list.rows({}, false);
  assert.equal(storage.get("helpers.folded"), "{}", "tracking prunes expired choices");
  assert.ok(!rows.some((row) => row.$id.startsWith("helper-")));
  storage.set("helpers.folded", JSON.stringify({ "p1-t": true }));
  const lead = rows.find((row) => row.$id === "agent-d1-t");
  find(lead, "helper-fold-d1-t").$on_click(null, cx);
  assert.deepEqual(JSON.parse(storage.get("helpers.folded")), { "p1-t": true, "d1-t": false });
  const shown = () => list.rows({}, false).map((row) => row.$id).filter((id) => id.startsWith("helper-"));
  assert.deepEqual(shown(), ["helper-d1-t-one"]);
  storage.delete("helpers.folded");
  helpers = "open";
  assert.deepEqual(shown(), ["helper-d1-t-one", "helper-p1-t-two"]);
});

test("a kept worker before its parent in an unnamed tab does not supply the parent's title", () => {
  keptWorker();
  const parent = new AgentList(null, false).rows({}, false).find((row) => row.$id === "agent-lead-t");
  assert.deepEqual([content(parent)[1], parent.$tooltip.split(" · ")[0], parent.$accessibility_label.split(" · ")[0]], ["Lead", "Lead", "Lead"]);
});

test("an unavailable worker in the same tab cannot supply the local agent's title", () => {
  keptWorker();
  app.machines = [{ name: "dev", layout: "unavailable" }];
  app.sessions[0].pane.terminal = app.sessions[0].agent.address = "dev/worker-t";
  const row = new AgentList(null, false).rows({}, false).find((r) => r.$id === "agent-lead-t");
  assert.equal(content(row)[1], "Lead");
});

test("pane.go focuses the kept worker's subrow in the list and its own row on the rail", async () => {
  for (const [width, row] of [[268, "helper-lead-t-worker-t"], [44, "agent-worker-t"]]) {
    keptWorker();
    Object.assign(app, { width, checking: false });
    const view = new RepoAgents(), ui = { notify() {}, spawn(fn) { void fn(ui); }, timer: { every() {}, after(_ms, fn) { fn(ui); } }, focus_handle: () => handleStandIn(false) };
    view.init({}, ui);
    view.render(ui);
    app.send("focus");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([...view.agents.focus.handles].filter(([, handle]) => handle.moved).map(([id]) => id), [row]);
  }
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
  const view = new AgentList(null, false);
  const key = `checkout-${checkouts(app.sessions).get("lead-t").key}`;
  for (const [status, priority, glyph, dot] of [["blocked", "blocked", "message-square-warning", "blocked"], ["done", "done", "circle-check", "done"], ["idle", "idle", "activity", "working"]]) {
    worker.agent.status = worker.pane.status = status;
    app.sort = "priority";
    const rows = view.rows({}, false);
    const section = rows.findIndex((row) => row.$id === `agent-section-status-${priority}`);
    assert.ok(section >= 0, priority);
    if (status !== "idle") assert.equal(rows[section + 1].$id, "agent-lead-t");
    assert.deepEqual(app.order, status === "idle" ? ["other-t", "lead-t", "worker-t"] : ["lead-t", "worker-t", "other-t"]);
    app.sort = "grouped";
    view.folded.add(key);
    const [header] = view.rows({}, false);
    assert.deepEqual(content(header), ["chevron-right", "git-branch", "aspen › main", glyph, "2", `dot-${dot}`]);
    view.folded.delete(key);
    const expanded = view.rows({}, false);
    assert.deepEqual(app.order, ["lead-t", "worker-t", "other-t"]);
    assert.deepEqual(expanded.map((r) => r.$id), [
      `agent-section-${key}`, "agent-lead-t", "helper-lead-t-middle", "helper-lead-t-worker-t", "agent-other-t",
    ]);
    expanded[3].$on_hover(true, { notify() {} });
    assert.ok(view.rows({}, false)[3].kids.some((part) => part.$id === "pin-worker-t"), "the nested row keeps Unpin");
    view.rows({}, true);
    assert.deepEqual(app.order, ["worker-t", "lead-t", "other-t"], "the rail has one row per agent pane");
  }
});

test("an unreported pane overrides a raw error and still focuses its pane", () => {
  const kept = session("kept", "main", `${src}/kit/aspen/main`);
  kept.agent = null;
  kept.pane.status = null;
  kept.pane.program = { key: "antigravity", name: "Antigravity", icon: "icons/antigravity.svg", agent: true };
  app.sessions = [kept, session("lead", "main", `${src}/kit/aspen/main`)];
  app.terminals = [{ address: "kept-t", parent: "lead-t", state: "live", status: "error" }];
  const row = new AgentList(null, false).rows({}, false).find((r) => r.$id === "helper-lead-t-kept-t");
  assert.deepEqual(content(row), ["circle-help", "antigravity", "kept-t", "dot-unreported"]);
  assert.match(row.$accessibility_label, /Unreported/);
  assert.doesNotMatch(row.$accessibility_label, /Error/);
  kept.pane.title = "Review changes";
  const titled = new AgentList(null, false).rows({}, false).find((r) => r.$id === "helper-lead-t-kept-t");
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
  const rows = new AgentList(null, false).rows({}, false);
  const [full, short, plain] = ["wb-1a2b", "wb-short", "plain"].map((child) => rows.find((r) => r.$id === `helper-lead-t-${child}`));
  assert.ok(content(full).includes("fix-login"));
  assert.match(full.$tooltip, /^fix-login · reviewer · claude · opus · high · attempt 3 · /);
  assert.equal(full.$accessibility_label, full.$tooltip);
  assert.match(short.$tooltip, /^docs · codex · /);
  assert.ok(content(plain).includes("plain-name"));
  assert.doesNotMatch(plain.$tooltip, /not-workbench|worker/);
});

test("a parent keeps its own dot beside its child chip, until the pointer or the keyboard brings its … there", () => {
  const lead = session("lead", "aspen", `${src}/kit/aspen/main`);
  lead.agent.since = null;
  lead.agent.program.name = "Claude Code";
  lead.agent.program.icon = "icons/claude.svg";
  lead.pane.title = "Investigate settings | main";
  app.sessions = [lead, session("dev/a", "deploy", "/remote", { machine: "dev" })];
  app.machines = [{ name: "dev", layout: "unavailable" }];
  app.terminals = [{ address: "worker", state: "live", parent: "lead-t", status: "blocked", program: { name: "Codex", icon: "icons/codex.svg" }, report: { state: "blocked", kind: "permission", app: "Codex" } }];
  const view = new AgentList(null, false);
  view.focus.keyboard = true;
  const keys = handleStandIn(false);
  view.focus.handles.set("agent-lead-t", keys);
  for (const pinned of [false, true]) {
    lead.agent.pinned = pinned;
    const rows = view.rows({}, false);
    const agent = rows.find((row) => row.$id === "agent-lead-t");
    const child = rows.find((row) => row.$id === "helper-lead-t-worker");
    assert.ok(agent.$tooltip.includes("Investigate settings | main") && agent.$accessibility_label.includes("Claude Code") && agent.$tooltip.includes("Idle"));
    assert.doesNotMatch(agent.$tooltip, /<1m| for \d/);
    assert.match(child.$accessibility_label, /Codex.*Permission needed/);
    assert.deepEqual(content(child), ["message-square-warning", "codex", "Codex", "dot-blocked"]);
    assert.equal(view.summary.count, 1);
    assert.match(rows.find((row) => row.$id === "machine-dev").$accessibility_label, /dev.*Unavailable/);
    for (const [hover, focused, end] of [[false, false, "dot-idle"], [true, false, "ellipsis"], [false, true, "ellipsis"]]) {
      agent.$on_hover(hover, cx);
      keys.focused = focused;
      const parts = content(view.rows({}, false).find((r) => r.$id === agent.$id));
      assert.deepEqual(parts.slice(0, 3), ["moon", "claude", "Investigate settings"]);
      for (const name of ["message-square-warning", "1", end]) assert.ok(parts.includes(name), name);
      assert.equal(parts.includes("dot-idle"), end === "dot-idle");
    }
    keys.focused = false;
  }
  const [rail] = view.rows({}, true);
  assert.deepEqual(content(rail), ["message-square-warning", "claude", "dot-blocked"]);
  app.machines[0].layout = "ready";
  view.rows({}, false);
  assert.equal(view.summary.count, 2);
});

test("a right-click and … open the menu of an agent, whose End asks first", () => {
  const lead = session("lead", "aspen", `${src}/kit/aspen/main`);
  lead.pane.title = "Fix login";
  lead.pane.status = "working";
  app.sessions = [lead];
  app.terminals = [{ address: "lead-t", state: "live", status: "working" }, { address: "worker", name: "docs", state: "live", parent: "lead-t", status: "idle" }];
  const list = new AgentList(null, false), draw = (id) => list.rows({}, false).find((row) => row.$id === id);
  for (const [id, address] of [["agent-lead-t", "lead-t"], ["helper-lead-t-worker", "worker"]]) {
    draw(id).$on_mouse_down.right(null, { timer: { after() {} } });
    assert.deepEqual([app.overlay.mod, app.overlay.props], ["workbench-agents", { agentMenu: address }]);
    assert.equal(find(draw(id), `more-${address}`), undefined);
    draw(id).$on_hover(true, cx);
    app.overlay = null;
    let stopped = false;
    find(draw(id), `more-${address}`).$on_click({}, { stop_propagation() { stopped = true; } });
    assert.deepEqual([app.overlay.props, stopped, app.runs], [{ agentMenu: address }, true, []], "the click does not reach the row, which would show the agent");
  }
  const labels = (address) => agentItems(address).map((group) => group.map((item) => item.label));
  const from = ["Fork session…", "New session from a summary…", "Copy session ID"];
  assert.deepEqual(labels("lead-t"), [["Show", "Rename…", "Pin to the top"], ["Split right", "Split down"], from, ["End agent…"]]);
  assert.deepEqual(labels("worker"), [["Peek", "Open in a tab"], ["End agent…"]]);
  assert.deepEqual(labels("gone"), []);
  app.terminals.push({ address: "studio/t1", name: "far", state: "live", program: { key: "claude" } });
  assert.deepEqual(labels("studio/t1")[1], ["Copy session ID"], "the popup and the accounts are on this computer");
  app.runs = [];
  agentItems("lead-t").at(-1)[0].run();
  assert.deepEqual(app.runs, [], "nothing ends before the answer");
  const { title, lines, command } = app.overlay.props;
  assert.deepEqual([title, lines.length, command], ["End “Fix login”?", 1, { name: "terminal.kill", args: { terminal: "lead-t" } }]);
});

test("Tab reaches the … of a row, which stays while it has the keyboard, and its menu gives the keyboard back to the row", async () => {
  const path = `${src}/kit/aspen/main`, shown = session("a", "main", path), other = session("b", "main", path);
  shown.agent.focused = true;
  Object.assign(app, { sessions: [shown, other], checking: false });
  let keys = null, made = 0;
  const ui = { notify() {}, spawn(fn) { void fn(ui); }, timer: { every() {}, after(_ms, fn) { fn(ui); } }, stop_propagation() {},
    focus_handle: () => ({ id: made++, focus() { keys = this; }, is_focused() { return keys === this; } }) };
  const view = new RepoAgents(), { focus } = (view.init({}, ui), view.agents), more = () => find(view.render(ui), "more-b-t");
  view.render(ui);
  assert.equal(more(), undefined);
  focus.handles.get("agent-b-t").focus();
  more();
  assert.equal(more().$track_focus, focus.handles.get("button-more-agent-b-t"));
  more().$track_focus.focus();
  view.render(ui);
  more().$on_click({}, ui);
  assert.deepEqual(app.overlay.props, { agentMenu: "b-t" });
  keys = null; // the popup has it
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
  // The menu is a popup of its own copy of the mod.
  app.props = { agentMenu: "lead-t" };
  const view = new RepoAgents();
  view.init({}, { focus_handle: () => ({ focus() {} }), timer: { after() {} }, spawn: (body) => { task = body({}); } });
  view.menu.groups()[2][0].run();
  await task;
  const { mod, kind, props } = app.overlay;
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
    const list = new AgentList(null, false), rows = list.rows({}, false), row = (name) => rows.find((r) => r.$id === `helper-lead-t-${name}`);
    assert.match(row("busy").$tooltip, / · Working for 2h$/);
    assert.match(row("ready").$accessibility_label, / · Report not checked for 2h\nReport: Done: it works\.$/);
    assert.ok(content(row("ready")).includes("Not checked"));
    assert.ok(content(row("gone")).includes("Exited (1)"));
    assert.deepEqual([row("gone").$tooltip, row("gone").$on_click], ["crashed · Exited (1) 2h ago", undefined]);
    assert.equal(row("gone").$on_hover, undefined, "no menu, so no …");
    assert.equal(list.summary.subagents, 2);
    assert.equal(find(rows.find((r) => r.$id === "agent-lead-t"), "helper-fold-lead-t").$tooltip, "Hide 2 sub-agents: 1 working, 1 idle, and 1 exited");
  } finally { store.workers = before; }
});
