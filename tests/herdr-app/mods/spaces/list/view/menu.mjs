#!/usr/bin/env node
// The row menus and the keyboard in the sidebar.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  home, main, agent, claudeIn, space, sidebar, run, app, storage, withStandIn, panelOf, getRow, pressContext,
  assertSpacesIcon, drawPanel, withSpaces, itemOf, nodes,
} from "../../../../support/hosts/spaces.mjs";

const { countTip, gitActions } = await import("../../../../../../herdr-app/mods/spaces/git/model/actions.js");
const { countParts, menuCaption, placeLabel } = await import("../../../../../../herdr-app/mods/spaces/list/model/checkout.js");
const { closeIdle, idleIn, idleQuestion } = await import("../../../../../../herdr-app/mods/spaces/state/closing.js");
const { hitGroups, placeGroups, remoteGroups, repoGroups, sessionGroups } = await import("../../../../../../herdr-app/mods/spaces/list/view/menu.js");
const { placeRow, repoRow, sessionRow } = await import("../../../../../../herdr-app/mods/spaces/list/view/spaces.js");
const { sessionResult } = await import("../../../../../../herdr-app/mods/spaces/list/view/sessions.js");
const { searchResult } = await import("../../../../../../herdr-app/mods/spaces/list/view/search.js");

const LINKED = { branch: "feat-x", upstream: "origin/feat-x", behind: 0, ahead: 0, conflict: null, gitDir: "/r/.git/worktrees/feat-x", common: "/r/.git" };
const PRIMARY = { ...LINKED, branch: "main", upstream: "origin/main", gitDir: "/r/.git" };
/** What the rows read from the Git engine. */
const engineOf = (git = null, facts = { dirty: false, stash: "" }) => ({
  git: new Map([[main, git]]), failed: new Map(), fetched: new Map(), net: new Map(), busy: new Map(), show() {}, prOf: () => null, fetchedAgo: () => null,
  actionsOf: (_path, now) => gitActions({ git: now, config: { ffOnly: false }, net: null, busy: null, path: main, repo: "kit/aspen", facts, fetchedAgo: null }),
});
const placeIn = (path = main) => run([agent("Fix", path)])[0].group.places[0];
const panelWith = (git, facts) => { const panel = drawPanel(); panel.host.engine = engineOf(git, facts); return panel; };
const labels = (groups) => groups.map((group) => group.map((item) => item.label ?? item.heading));
const rowOf = (panel, e, place, t = {}) => sessionRow(panel, e, place, 0, true, null, t);

test("counts read in words in the tooltip and as ↑n ↓m in the menu caption", () => {
  const git = { branch: "main", upstream: "origin/main", gone: false, behind: 3, ahead: 1 };
  assert.equal(countTip(git), "1 commit to push to origin/main, 3 commits to pull, as of the last fetch");
  assert.equal(countTip({ ...git, ahead: 0 }), "3 commits to pull from origin/main, as of the last fetch");
  assert.equal(menuCaption(git, null), "main → origin/main · ↑1 ↓3");
  assert.deepEqual([countParts(git), countParts({ ...git, gone: true })], [["↑1", "↓3"], []]);
});

test("only a linked worktree has Remove worktree…, and each menu item has an icon", () => {
  const panel = panelWith(PRIMARY), menu = (git) => placeGroups(panel, placeIn(), git, null, "kit/aspen");
  for (const git of [null, PRIMARY]) assert.equal(itemOf(menu(git), "remove"), undefined);
  assert.equal(labels(menu(LINKED)).flat().at(-1), "Remove worktree…");
  const group = run([agent("Fix", main)])[0].group;
  for (const groups of [menu(LINKED), menu(null), repoGroups(panel, group, false), remoteGroups({ path: "/w", machine: "studio" })]) {
    for (const { label, icon } of groups.flat().filter((item) => "run" in item)) {
      assert.match(icon, /^mods\/.+\.svg$/, `${label} has an icon`);
      if (icon.startsWith("mods/workbench-spaces/")) assertSpacesIcon(icon);
    }
  }
});

test("while a merge or rebase is stopped, the menu of its checkout says so and has what helps", () => {
  const panel = panelWith(PRIMARY), opened = [];
  panel.host.openConflict = (path) => opened.push(path);
  for (const [op, title] of [["merge", "Merge in progress · 1 conflict"], ["rebase", "Rebase in progress · 1 conflict"]]) {
    const git = { ...PRIMARY, conflict: { op, files: 1 } }, groups = placeGroups(panel, placeIn(), git, null, "kit/aspen");
    const work = labels(groups).find((group) => group[0] === title);
    assert.deepEqual(work, [title, "Show conflicts", `Abort ${op}…`, "Fetch all remotes", "Open Git settings…"]);
    itemOf(groups, "conflicts").run({});
  }
  assert.deepEqual(opened, [main, main], "it opens the Git panel");
});

test("a checkout's menu keeps each item that is off and says why, and a folder outside Git has no Git items", () => {
  const panel = panelWith(PRIMARY), groups = placeGroups(panel, placeIn(), PRIMARY, null, "kit/aspen");
  panel.stash.known = { dirty: false, stash: "" };
  const pop = itemOf(placeGroups(panel, placeIn(), PRIMARY, null, "kit/aspen"), "pop");
  assert.deepEqual([pop.off, pop.hint], [pop.about, "no stash"]);
  assert.ok(itemOf(groups, "code") && !itemOf(groups, "pr"));
  assert.deepEqual(placeGroups(panel, placeIn(), null, null, null).flat().map((item) => item.id), ["new", "terminal", "resume", "copy-path", "copy-name"]);
});

test("the menu of a checkout names its PR, which opens on GitHub", async () => {
  const panel = panelWith(PRIMARY), read = [];
  const item = itemOf(placeGroups(panel, placeIn(), PRIMARY, { number: 131 }, null), "pr");
  assert.deepEqual([item.label, item.hint], ["View PR on GitHub", "#131"]);
  app.notes = [];
  // It first checks that the checkout and its PR are still those of the menu, see git/state/checkouts.mjs.
  await withStandIn("exec", async (_command, _args, { cwd }) => { read.push(cwd); throw new Error("no Git here"); }, async () => {
    let done;
    item.run({ spawn: (fn) => { done = fn(); } });
    await done;
  });
  assert.deepEqual([new Set(read), app.notes.map((n) => n.title)], [new Set([main]), ["Cannot check the PR on GitHub"]]);
});

test("a repo stays in the list while “Keep in list” has its check", () => {
  const panel = panelWith(PRIMARY), { group } = run([agent("Fix", main)])[0];
  assert.deepEqual([false, true].map((kept) => itemOf(repoGroups(panel, group, kept), "pin").chosen), [false, true]);
  assert.equal(itemOf(repoGroups(panel, group, false), "cleanup").label, "Clean up merged worktrees…");
});

test("a checkout row shows its counts and a dot for uncommitted changes until the pointer is there, and an alert always", () => {
  const git = { ...PRIMARY, behind: 3, ahead: 1, dirty: true }, place = placeIn(), panel = panelWith(git);
  const parts = () => { const el = placeRow(panel, place, 1, "kit/aspen", {}); return ["git", "git-alert", "changes", "new", "more"].filter((name) => getRow(el, `${name}-${place.id}`)); };
  assert.deepEqual(parts(), ["git", "changes", "more"]);
  panel.hovered = place.id;
  assert.deepEqual(parts(), ["new", "more"], "the + takes the place of the counts");
  panel.engine.failed.set(main, { op: "pull", error: "no route" });
  assert.deepEqual(parts(), ["git-alert", "new", "more"]);
  panel.hovered = null;
  assert.deepEqual(parts(), ["git", "git-alert", "changes", "more"]);
  panel.engine.git.set(main, { ...git, ahead: 0, behind: 0, dirty: null });
  assert.deepEqual(parts(), ["git-alert", "more"], "no dot while the read failed");
  assert.equal(placeLabel("main", "main", git), "main, 1 to push, 3 to pull, uncommitted changes");
});

test("a click on the alert of a stopped merge opens the Git panel, that of a failed action its output", () => {
  const place = placeIn(), panel = panelWith({ ...PRIMARY, conflict: { op: "merge", files: 2 } }), opened = [];
  panel.host.openConflict = (path) => opened.push(["conflict", path]);
  panel.engine.openGitFor = (what, path) => opened.push([what, path]);
  const alert = () => getRow(placeRow(panel, place, 1, "kit/aspen", {}), `git-alert-${place.id}`);
  assert.match(alert().tip, /^Merge stopped: 2 files with conflicts\. Click to open Git\.$/);
  alert().click({}, pressContext());
  panel.engine.git.set(main, PRIMARY);
  panel.engine.fetched.set("/r/.git", { error: "no route" });
  assert.match(alert().tip, /^Fetch failed: no route/);
  alert().click({}, pressContext());
  assert.deepEqual(opened, [["conflict", main], ["output", main]]);
});

/** The menu of the row of a checkout, drawn as the row draws it. */
function openCheckout(panel, place, cx) {
  const draw = () => getRow(placeRow(panel, place, 1, "kit/aspen", {}), `menu-${place.id}`);
  panel.host.engine.git.has(main) || panel.engine.git.set(main, null);
  panel.menu = { id: place.id, path: null };
  panel.rowMenu.on = null;
  return { draw, press: (key) => getRow(draw(), "popup-menu").keyDown({ key }, cx) };
}

test("Pop stash says that the newest stash is from another checkout", () => {
  const panel = panelWith(LINKED, { dirty: false, stash: "other" }), place = placeIn(), { draw } = openCheckout(panel, place, pressContext());
  const pop = [...nodes(draw())].find((el) => String(el.label).startsWith("Pop stash"));
  assert.match(pop.label, /another checkout/);
  assert.match(pop.tip, /newest stash/i);
});

test("a zoomed checkout menu fits the window and Up reveals the last action below the caption", () => {
  const panel = panelWith(LINKED), place = placeIn(), { draw, press } = openCheckout(panel, place, pressContext());
  app.viewport = { width: 560, height: 640 };
  app.zoom = 2;
  try {
    const menu = draw(), list = getRow(menu, "menu-items");
    assert.equal(menu.width, 264);
    assert.ok(list.maxHeight < 294, `the list is ${list.maxHeight} px high`);
    press("up");
    assert.equal(panel.rowMenu.scroll.at, list.kids.length - 1);
    assert.equal(list.kids.at(-1).label, "Remove worktree…");
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

test("a PR that arrives while the checkout menu is open does not move the keyboard to another action", () => {
  const panel = panelWith(PRIMARY), place = placeIn(), { press } = openCheckout(panel, place, pressContext()), asked = [];
  panel.engine.request = (op) => asked.push(op);
  while (panel.rowMenu.on !== "stash") press("down");
  panel.engine.prOf = () => ({ number: 131 });
  press("up");
  assert.equal(panel.rowMenu.on, "fetch");
});

test("a focused row's Enter does what a click does, the menu keys open its menu, and Esc gives the keyboard back to the row", () => {
  app.runs = [];
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  let focused = false, focusCalls = 0;
  const handle = { is_focused: () => focused, focus() { focusCalls++; } };
  const panel = panelOf();
  panel.focus.handles.set(e.id, handle);
  const row = rowOf(panel, e, place);
  assert.deepEqual([...panel.focus.drawn], [e.id], "the row asks for its focus handle");
  const cx = { stop_propagation() {}, notify() {} };
  row.keyDown({ keystroke: "enter" }, cx);
  assert.deepEqual(app.runs, [], "a key from the row's \"…\" or menu is theirs");
  focused = true;
  row.keyDown({ keystroke: "enter" }, cx);
  row.keyDown({ keystroke: "enter", is_held: true }, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: e.pane }]], "Enter shows the session once, as a click does");
  for (const keystroke of ["shift-f10", "menu"]) {
    panel.menu = null;
    row.keyDown({ keystroke }, cx);
    assert.equal(panel.menu?.id, e.id, `${keystroke} opens the row's menu`);
  }
  panel.closeMenu(cx);
  assert.equal(focusCalls, 1, "closing the menu gives the keyboard back to the row");
  panel.openMenu(e.id, cx);
  panel.closeMenu(cx, false);
  assert.equal(focusCalls, 1, "a press outside the menu leaves the keyboard where it went");
});

test("a focused row shows its ring after Tab or an arrow moved the keyboard, not after a click", () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const panel = panelOf();
  const t = { accent: "accent" };
  const ringOf = (row) => row.ring({ border_color: (color) => color });
  const cx = { notify() {} };
  let row = rowOf(panel, place.entries[0], place, t);
  assert.equal(ringOf(row), "#00000000", "no ring before a key moved the keyboard");
  panel.focus.keyMoved({ keystroke: "a" }, cx);
  assert.equal(ringOf(rowOf(panel, place.entries[0], place, t)), "#00000000", "typing is no move");
  for (const [keystroke, press] of [["tab", "left"], ["down", "right"]]) {
    panel.focus.keyMoved({ keystroke }, cx);
    row = rowOf(panel, place.entries[0], place, t);
    assert.equal(ringOf(row), "accent", `${keystroke} shows the ring`);
    for (const handler of row.presses[press]) handler(null, { ...cx, stop_propagation() {}, timer: { after() {} } });
    panel.menu = null; // a right press also opened the row's menu
    assert.equal(ringOf(rowOf(panel, place.entries[0], place, t)), "#00000000", `a ${press} press hides it`);
  }
});

await test("a press gives the keyboard back to the focused pane once it is over, as an Agents row does, unless the click moved it", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  const { div } = await import("gpui-kit");
  const { RowFocus } = await import("../../../../../../herdr-app/shared/ui/lists/focus.js");
  // What herdr says has the keyboard, and whether the pressed row still has it after the press.
  const cases = [[{ pane: "p1", terminal: "t1" }, true], [{ pane: null, terminal: "t2" }, true], [{ pane: "p1", terminal: "t1" }, false]];
  const pressed = (focused, kept, row) => withStandIn("focused", () => focused, () => {
    app.runs = [];
    const cx = pressContext();
    for (const handler of row(kept).presses.left) handler(null, cx);
    assert.deepEqual(app.runs, [], "nothing moves during the press");
    cx.timers.run();
    return app.runs;
  });
  const spacesRow = (kept) => {
    const panel = panelOf();
    panel.focus.handles.set(e.id, { is_focused: () => kept, focus() {} });
    return rowOf(panel, e, place);
  };
  const agentsRow = (kept) => {
    const focus = new RowFocus();
    focus.handles.set("agent-a1", { is_focused: () => kept, focus() {} });
    return focus.focusable(div(), "agent-a1", { activate() {} }, {});
  };
  const expected = [[["pane.focus", { pane: "p1" }]], [["pane.focus", { terminal: "t2" }]], []];
  for (const [i, [focused, kept]] of cases.entries()) {
    assert.deepEqual(await pressed(focused, kept, spacesRow), expected[i], `Spaces, case ${i}`);
    assert.deepEqual(await pressed(focused, kept, agentsRow), expected[i], `Agents, case ${i}`);
  }
});

await test("a right press that opens a row's menu leaves the keyboard in the menu, though GPUI gave it to the row", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  const panel = panelOf();
  const moves = [];
  panel.focus.menuFocus = { focus() { moves.push("menu"); }, is_focused: () => false };
  panel.focus.handles.set(e.id, { is_focused: () => true, focus() { moves.push("row"); } });
  await withStandIn("focused", () => ({ pane: "p1", terminal: "t1" }), () => {
    app.runs = [];
    const cx = pressContext();
    for (const handler of rowOf(panel, e, place).presses.right) handler(null, cx);
    cx.timers.run();
    assert.equal(panel.menu?.id, e.id);
    assert.deepEqual([app.runs, moves.at(-1)], [[], "menu"]);
  });
});

await test("a menu that a press opened gives the keyboard back to the focused pane when it closes, one opened from a focused row back to the row", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  let rowHas = false, rowFocused = 0;
  const panel = panelOf();
  panel.focus.handles.set(e.id, { is_focused: () => rowHas, focus() { rowFocused++; } });
  const cx = { notify() {} };
  await withStandIn("focused", () => ({ pane: "p1", terminal: "t1" }), () => {
    app.runs = [];
    panel.openMenu(e.id, cx);
    panel.closeMenu(cx);
    assert.deepEqual([app.runs, rowFocused], [[["pane.focus", { pane: "p1" }]], 0], "Esc or a pick hands the keyboard back to the pane");
    app.runs = [];
    rowHas = true;
    panel.openMenu(e.id, cx);
    panel.closeMenu(cx);
    assert.deepEqual([app.runs, rowFocused], [[], 1]);
  });
});

await test("Rename… and Close… leave the keyboard after their questions where an overlay of the sidebar's would", () => {
  const list = [agent("Fix", main)], place = run(list)[0].group.places[0], e = place.entries[0];
  return withSpaces(list, [], () => {
    for (const label of ["Rename…", "Close session…", "Close space…"]) {
      for (const had of [false, true]) {
        const panel = panelOf();
        let focusCalls = 0;
        panel.focus.listed = [e.id];
        panel.focus.handles.set(e.id, { is_focused: () => had, focus() { focusCalls++; } });
        app.overlays = [];
        sessionGroups(panel, e).flat().find((item) => item.label === label).run({ notify() {} });
        assert.equal(app.overlays.length, 1, label);
        panel.focusCommand();
        assert.equal(focusCalls, had ? 1 : 0, `the "focus" after ${label}, opened while ${had ? "a row" : "nothing here"} had the keyboard`);
      }
    }
  });
});

await test("Close space… names the row and all that ends with the space, and gives the tab bar the tabs and only the busy terminals", async () => {
  const lead = { cwd: main, branch: "main", agent: true, title: "Rotate tokens", status: "working" };
  const list = [space("api", [[lead], [{ cwd: main, agent: true, title: "Explain limits", status: "idle" }]])], [place] = run(list)[0].group.places;
  const live = [{ address: "api-t0", state: "live" }, { address: "w1", parent: "api-t0", state: "live", status: "blocked" }, { address: "w2", parent: "api-t0", state: "live", status: "working" }];
  const ask = (list, live, e) => withSpaces(list, live, () => {
    Object.assign(app, { runs: [], overlays: [] });
    sessionGroups(panelOf(), e).flat().find((item) => item.label === "Close space…").run({ notify() {} });
    return app.overlays[0]?.props;
  });
  const props = await ask(list, live, place.entries[0]);
  assert.deepEqual([props.title, props.verb, props.destructive, app.runs], ["Close the space of “Rotate tokens”?", "Close space", true, []]);
  assert.match(props.detail, /^The space “api” closes with its 2 tabs\. This stops what runs there\. “Resume a session…” can reopen/);
  assert.deepEqual(props.lines, ["Claude Code, “Rotate tokens”, is working", "2 sub-agents of Claude Code are busy", "Claude Code, “Explain limits”, is idle"]);
  const [name, arg] = props.command.name.split(/:(.*)/s);
  // closeAnswered in the Tabs mod reads this.
  assert.deepEqual([name, JSON.parse(arg)], ["workbench-tabs.close-now", { ids: ["api-tab0", "api-tab1"], named: ["api-t0:Claude Code", "w1", "w2"], space: "api" }]);

  const shell = [space("sh", [[{ cwd: main, program: { name: "zsh", shell: true } }]])], [there] = run(shell)[0].group.places;
  const quiet = await ask(shell, [], there.entries[0]);
  assert.deepEqual([quiet.title, quiet.detail, quiet.lines], ["Close the space of “zsh”?", "The space “sh” closes with its only tab.", []], "a shell at its prompt still gets the question");

  const empty = [space("e", [], { name: "empty" })], { place: none } = run(empty)[0];
  assert.equal(await ask(empty, [], none.entries[0]), undefined);
  assert.deepEqual(app.runs, [["space.close", { id: "e" }]], "the tab bar closes tabs, so Herdr closes a space without one");
});

test("a hovered or focused row shows its + and its …, and a place on another computer has them too", () => {
  const { group } = run([agent("Fix", main)])[0], panel = panelWith(null), remote = { id: "remote-w", key: "remote-w", label: "w", path: "/w", machine: "studio", branch: null, entries: [] };
  let focused = null;
  for (const [id, draw] of [[group.id, () => repoRow(panel, group, {})], [remote.id, () => placeRow(panel, remote, 0, null, {})]]) {
    panel.focus.handles.set(id, { is_focused: () => focused === id });
    assert.ok(!getRow(draw(), `new-${id}`) && getRow(draw(), `more-${id}`), "at rest");
    panel.hovered = id;
    assert.ok(getRow(draw(), `new-${id}`));
    panel.hovered = null;
    focused = id;
    assert.ok(getRow(draw(), `new-${id}`));
    focused = null;
  }
});

test("the + of a folder on another computer opens its menu, which starts the command of an installed agent there", async () => {
  const agents = [{ key: "codex", name: "Codex", icon: "icons/codex.svg", tint: true, run: ["codex"], installed: true }, { key: "pi", name: "Pi", icon: "icons/pi.svg", tint: true, installed: false }];
  const remote = { id: "remote-w", key: "remote-w", label: "w", path: "/w", machine: "studio", branch: null, entries: [] }, asked = [], opened = [];
  await withStandIn("knownAgents", async (at) => { asked.push(at); return agents; }, async () => {
    const panel = Object.assign(panelWith(null), { hovered: remote.id, openMenu: (id, _cx, menu) => opened.push([id, menu]) }), cx = { notify() {}, stop_propagation() {}, spawn: (fn) => fn(cx) };
    getRow(placeRow(panel, remote, 0, null, {}), "new-remote-w").click(null, cx);
    const [[id, menu]] = opened;
    assert.equal(id, remote.id);
    menu.opened(cx);
    assert.match(labels(menu.groups())[0].at(-1), /^Checking/);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(asked, [{ on: "studio" }]);
    assert.deepEqual(labels(menu.groups()), [["Start an agent", "Codex", "Pi"], ["New terminal on studio"], ["Copy path"]]);
    app.runs = [];
    itemOf(menu.groups(), "codex").run(cx);
    assert.deepEqual(app.runs, [["space.new", { folder: "/w", machine: "studio", argv: ["codex"] }]]);
  });
});

test("a row keeps its buttons while one of them has the keyboard, and an overlay that one opened gives the keyboard back to the row", () => {
  const { group } = run([agent("Fix", main)])[0], [checkout] = group.places, [e] = checkout.entries;
  const panel = panelOf();
  Object.assign(panel, { folded: new Set(), agents: [] });
  panel.host.engine = engineOf();
  let keys = null;
  const handle = (id) => ({ is_focused: () => keys === id, focus() { keys = id; } });
  for (const [id, names, draw] of [
    [checkout.id, ["new", "more"], () => placeRow(panel, checkout, 1, group.key, {})],
    [e.id, ["more"], () => sessionRow(panel, e, checkout, 0, true, null, {})],
  ]) {
    const stops = [id, ...names.map((name) => `button-${name}-${id}`)];
    for (const stop of stops) panel.focus.handles.set(stop, handle(stop));
    for (const stop of stops) {
      keys = stop;
      const row = draw();
      // The panel's own handle, so that the row knows when a button has the keyboard.
      assert.deepEqual(names.map((name) => getRow(row, `${name}-${id}`)?.focusHandle), names.map((name) => panel.focus.handles.get(`button-${name}-${id}`)), stop);
    }
    panel.focus.listed = [id];
    panel.viewport.lastFocus = id;
    panel.focus.overlayOpening();
    keys = "overlay";
    panel.focusCommand();
    assert.equal(keys, id);
  }
});

test("← folds and → unfolds a focused row, and a repo, remote or session row keeps its click", () => {
  app.runs = [];
  storage.clear();
  const { group } = run([agent("Fix", main)])[0];
  const [checkout] = group.places;
  const remote = { id: "remote-w", key: "remote-w", label: "w", path: "/w", machine: "studio", branch: null, entries: [] };
  const panel = panelOf();
  Object.assign(panel, { folded: new Set(), agents: [] });
  panel.host.engine = engineOf();
  const cx = { notify() {}, stop_propagation() {} };
  const rows = [["repo", group, () => repoRow(panel, group, {})], ["checkout", checkout, () => placeRow(panel, checkout, 1, group.key, {})], ["remote", remote, () => placeRow(panel, remote, 0, null, {})]];
  for (const [name, x, draw] of rows) {
    panel.focus.handles.set(x.id, { is_focused: () => true, focus() {} });
    for (const [keystroke, folded] of [["left", true], ["left", true], ["right", false], ["right", false]]) {
      draw().keyDown({ keystroke }, cx);
      assert.equal(panel.folds.folded.has(x.key), folded, `${keystroke} on the ${name} row`);
    }
  }
  for (const [name, x, draw] of rows.filter(([name]) => name !== "checkout")) {
    draw().click({ click_count: 1 }, cx);
    assert.equal(panel.folds.folded.has(x.key), true, `a click folds the ${name} row`);
    draw().click({ click_count: 1 }, cx);
    assert.equal(panel.folds.folded.has(x.key), false, `a second click unfolds the ${name} row`);
  }
  assert.equal(rows[2][2]().tip, "studio · w\n/w", "a remote row names its machine and folder, with no copy hint");
  const e = checkout.entries[0];
  sessionRow(panel, e, checkout, 2, true, null, {}).click({ click_count: 1 }, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: e.pane }]]);
});

await test("a live session or sub-agent starts a new one from its menu, and gives its ID", async () => {
  const id = "11111111-0000-4000-8000-000000000001", list = [claudeIn("Fix", main, "t1")];
  const e = run(list)[0].group.places[0].entries[0], panel = panelOf(), started = [];
  panel.openStart = (props) => started.push(props);
  const answer = { code: 0, stdout: JSON.stringify({ live: [{ id, profile: "claude-2" }] }), stderr: "" };
  const live = [["t1", "Fix"], ["t2", "Worker", "t1"]].map(([address, title, parent]) => ({ address, title, parent, state: "live", program: e.program, cwd: main, foreground: { pid: 42 } }));
  await withSpaces(list, live, () => withStandIn("exec", async () => answer, async () => {
    for (const [x, title] of [[e, "Fix"], [{ ...e, terminal: "t2", pane: null, kids: undefined }, "Worker"]]) {
      const items = sessionGroups(panel, x).flat();
      for (const [label, step] of [["Fork session…", "fork"], ["New session from a summary…", "summary"]]) {
        await chosen(items, label);
        assert.deepEqual(started.pop(), { step, folder: main, session: { id, profile: "claude-2", title } });
      }
      assert.deepEqual(await chosen(items, "Copy session ID"), [id], title);
    }
  }));
});

test("the menu and the arrow keys of a session hide its sub-agents, and a space without a session only itself", () => {
  const list = [agent("Fix", main)], live = [{ address: "Fix-t0", state: "live" }, { address: "w", parent: "Fix-t0", state: "live" }], toggled = [];
  return withSpaces(list, live, () => {
    const [{ group }] = run(list, live), place = group.places[0], e = place.entries[0], panel = panelWith(null);
    panel.folds.toggleHerd = (x, open) => toggled.push([x.id, open]);
    panel.menu = { id: e.id };
    for (const open of [true, false]) {
      const menu = getRow(sessionRow(panel, e, place, 0, open, null, {}), `menu-${e.id}`), item = [...nodes(menu)].find((el) => /^(Hide|Show) sub-agents$/.test(el.label));
      assert.equal(item.label, open ? "Hide sub-agents" : "Show sub-agents");
      item.click({}, pressContext());
      panel.menu = { id: e.id };
    }
    assert.deepEqual(toggled, [[e.id, true], [e.id, false]]);
    toggled.length = 0;
    panel.menu = null;
    panel.focus.handles.set(e.id, { is_focused: () => true, focus() {} });
    for (const [open, keystroke] of [[true, "right"], [true, "left"], [false, "left"], [false, "right"]]) sessionRow(panel, e, place, 0, open, null, {}).keyDown({ keystroke }, pressContext());
    assert.deepEqual(toggled, [[e.id, true], [e.id, false]], "← hides them and → shows them, as in Agents");
    const empty = run([space("e", [], { name: "empty" })])[0].place.entries[0];
    assert.deepEqual(labels(sessionGroups(panel, empty)), [["Show", "Rename space…"], ["Close space…"]]);
  });
});

await test("a session that a search found opens or resumes first, can be read, and gives its ID", async () => {
  const id = "11111111-0000-4000-8000-000000000001", panel = panelOf(), started = [], shown = [];
  panel.openStart = (props) => started.push(props);
  panel.search.showHit = (hit) => shown.push(["show", hit.key]);
  panel.search.readHit = (hit) => shown.push(["read", hit.key]);
  const hit = { key: "k", tool: "grok", profile: "grok-default", id, cwd: "/w", machine: "", name: "Old", state: "", terminal: "" };
  const items = (more = {}) => hitGroups(panel, { ...hit, ...more }).flat(), names = (more) => items(more).map((item) => item.label);
  const local = ["Resume in a new space", "Read session", "Fork session…", "New session from a summary…", "Copy session ID"];
  assert.deepEqual(names(), local);
  for (const [label, step] of [["Fork session…", "fork"], ["New session from a summary…", "summary"]]) {
    await chosen(items(), label);
    assert.deepEqual(started.pop(), { step, folder: "/w", session: { id, title: "Old", profile: "grok-default" } });
  }
  for (const label of local.slice(0, 2)) await chosen(items(), label);
  assert.deepEqual(shown, [["show", "k"], ["read", "k"]]);
  assert.deepEqual(names({ machine: "studio" }), [...local.slice(0, 2), "Copy session ID"]);
  assert.deepEqual(await chosen(items({ machine: "studio" }), "Copy session ID"), [id]);
  assert.deepEqual(names({ cwd: "" }), [...local.slice(0, 2), "Copy session ID"], "no folder to start in");
  assert.deepEqual(names({ profile: "" }), local.slice(0, 2), "nothing says which session it is");
  const gone = items({ gone: true });
  assert.deepEqual([gone[0].off, gone[1].off], ["folder removed", undefined], "it cannot resume, but its messages are there");
  // An open one has the menu of its row, and can also be read.
  const list = [claudeIn("Fix", main, "t1")];
  await withSpaces(list, [{ address: "t1", state: "live", program: { key: "claude" }, cwd: main }], () => {
    const open = names({ terminal: "t1", tool: "claude" });
    assert.deepEqual(open.slice(0, 3), ["Show", "Read session", "Rename…"]);
    assert.ok(open.includes("Close session…"));
  });
});

await test("a row of Sessions and a search result show their … for the pointer, and their menu for a right-click and its keys", () => {
  const list = [claudeIn("Fix", main, "t1")], live = [{ address: "t1", state: "live" }, { address: "t2", parent: "t1", state: "live", title: "Worker" }];
  return withSpaces(list, live, () => {
    const [place] = run(list, live)[0].group.places, panel = panelWith(null), entry = place.entries[0];
    let hasKeys = false;
    panel.focus.handles.set("result-1", { is_focused: () => hasKeys, focus() {} });
    for (const [x, label] of [[entry, "Close space…"], [entry.kids[0], "Peek"]]) {
      const item = { key: x.terminal, row: x, place, state: "running", checkout: "main", tool: "Claude", ageText: "2m", reason: null };
      const draw = (visible = true) => sessionResult(panel, { id: "result-1", item }, false, {}, visible);
      assert.equal(getRow(draw(), "more-result-1"), undefined);
      panel.hovered = "result-1";
      assert.ok(getRow(draw(), "more-result-1"));
      panel.hovered = null;
      for (const visible of [true, false]) {
        hasKeys = true;
        draw(visible).keyDown({ keystroke: "shift-f10" }, pressContext());
        hasKeys = false;
        assert.equal(panel.menu.id, "result-1");
        assert.ok([...nodes(getRow(draw(), "menu-result-1"))].some((el) => el.label === label));
        panel.closeMenu(pressContext(), false);
      }
    }

    // The keys of the search field open the menu of the chosen result.
    const hit = { key: "k", tool: "grok", profile: "grok-default", id: "1", cwd: "/w", machine: "", name: "Old", state: "", terminal: "", role: "name", count: 0 };
    const result = () => searchResult(panel, { id: "hit-k", hit }, {}, true);
    assert.equal(getRow(result(), "more-hit-k"), undefined);
    const cx = pressContext();
    for (const handler of result().presses.right) handler(null, cx);
    assert.equal(panel.menu.id, "hit-k");
    assert.ok(getRow(result(), "more-hit-k") && getRow(result(), "menu-hit-k"), "the menu is in the row");
    panel.closeMenu(cx, false);
    panel.search.results.selected = "k";
    panel.search.results.rows = [hit];
    panel.search.focused = true;
    let asked = 0;
    panel.search.query = { focus: () => asked++, value: () => "old" };
    panel.search.key({ keystroke: "shift-f10" }, cx);
    assert.equal(panel.menu.id, "hit-k");
    panel.closeMenu(cx);
    assert.equal(asked, 1, "Esc gives the keyboard back to the search field");
  });
});

/** Choose an item and wait for its task. Gives what it copied. */
async function chosen(items, label) {
  const copied = [], tasks = [];
  const cx = { notify() {}, write_to_clipboard: (text) => copied.push(text), spawn: (body) => { tasks.push(body(cx)); } };
  items.find((item) => item.label === label).run(cx);
  await Promise.all(tasks);
  return copied;
}

await test("pane navigation gives the keyboard to the shown session's row, else the first row, with its ring", async () => {
  app.home = home;
  const handles = new Map();
  const handle = (id) => ({ focus() { handles.set(id, (handles.get(id) ?? 0) + 1); } });
  const focusWith = (list) => withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
    const ids = sidebar(list).items[0].group.places[0].entries.map((e) => e.id);
    const panel = panelOf();
    panel.focus.listed = ["repo-x", ...ids];
    for (const id of panel.focus.listed) panel.focus.handles.set(id, handle(id));
    panel.focusCommand();
    assert.equal(panel.focus.keyboard, true);
    return ids;
  }));
  const [, shown] = await focusWith([agent("A", main), agent("B", main, { active: true })]);
  assert.deepEqual([...handles], [[shown, 1]]);
  handles.clear();
  await focusWith([agent("A", main), agent("B", main)]);
  assert.deepEqual([...handles], [["repo-x", 1]], "with no session shown, the first row");
});

/** The answer "yes" to idleQuestion. */
const closeAfter = ({ command }, panel) => closeIdle(command.name.slice("workbench-spaces.close-idle:".length), panel.startData.pins);

await test("Close idle sessions names and closes only the idle ones, and a space that has nothing else closes whole", async () => {
  const list = [
    agent("Idle", main, { status: "idle" }), agent("Done", main, { status: "done" }), agent("Works", main, { status: "working" }), agent("Pinned", main, { status: "idle" }),
    space("Mixed", [[{ cwd: main, branch: "main", status: "idle", title: "Mixed", agent: true }], [{ cwd: main, branch: "main" }]]),
  ];
  const panel = drawPanel(), [place] = run(list)[0].group.places;
  Object.assign(app, { runs: [], notes: [], requests: { "workbench-tabs.pinned": { [list[3].ps[0].tab]: true } } });
  await withSpaces(list, [], () => {
    const idle = idleIn(place), question = idleQuestion(place, idle).props;
    assert.deepEqual(idle.map((e) => e.title).sort(), ["Done", "Idle", "Mixed"]);
    assert.equal(question.title, "Close 3 idle sessions in main?");
    assert.match(question.detail, /^“Resume a session…” can reopen Claude Code, Codex and Antigravity\./);
    closeAfter(question, panel);
    assert.deepEqual(idleIn({ ...place, machine: "vps" }), []);
  });
  assert.deepEqual(app.runs, [["space.close", { id: "Idle", confirmed: true }], ["space.close", { id: "Done", confirmed: true }], ["pane.close", { pane: "Mixed-p0" }]]);
  assert.deepEqual(app.notes, []);
});

await test("a session that starts to work, or gets a pin, between the question and the answer stays open", async () => {
  const list = [agent("Idle", main, { status: "idle" }), agent("Woke", main, { status: "idle" }), agent("Pinned", main, { status: "idle" }), agent("Rests", main, { status: "idle" }), agent("Leads", main, { status: "idle" })];
  const below = (id, parent, status) => ({ address: id, parent: `${parent}-t0`, state: "live", status, program: { key: "claude", agent: true } });
  const panel = drawPanel(), [place] = run(list)[0].group.places;
  app.requests = {};
  const question = idleQuestion(place, idleIn(place)).props;
  Object.assign(app, { runs: [], notes: [], requests: { "workbench-tabs.pinned": { [list[2].ps[0].tab]: true } } });
  list[1].ps[0].status = "working";
  list.push(agent("Later", main, { status: "idle" })); // the question did not name it
  // A sub-agent that works keeps its session, and an idle one does not.
  await withSpaces(list, [below("h1", "Rests", "idle"), below("h2", "Leads", "working")], () => closeAfter(question, panel));
  assert.deepEqual(app.runs, [["space.close", { id: "Idle", confirmed: true }], ["space.close", { id: "Rests", confirmed: true }]]);
  assert.equal(app.notes[0].title, "Closed 2 of 5 sessions");
  app.requests = {};
});
