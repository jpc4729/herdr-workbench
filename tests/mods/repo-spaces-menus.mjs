#!/usr/bin/env node
// The row menus and the keyboard in the sidebar.
import assert from "node:assert/strict";
import {
  rowLanes, countTip, placeLabel, menuHeader, repoMenu, remoteMenu, sessionMenu, kidMenu, savedMenu, hitMenu, checkoutMenu, MENU_WIDTH,
  checkoutItems, menuRows, checkoutParts, gitActions, factsPath,
} from "../../herdr-app/mods/repo-spaces/menus.js";
import { idleCommands, idleQuestion, idleSessions } from "../../herdr-app/mods/repo-spaces/idle.js";
import {
  home, bin, main, agent, claudeIn, space, sidebar, run, cases, test, app, storage, withStandIn, testAsync, panelOf, getRow, pressContext, assertSpacesIcon, drawPanel, withSpaces,
} from "./support/repo-spaces-host.mjs";

const { sessionChoices } = await import("../../herdr-app/shared/fork.js");

test("counts read in words in the tooltip and as ↑n ↓m in the menu caption", () => {
  const git = { branch: "main", upstream: "origin/main", gone: false, behind: 3, ahead: 1 };
  assert.equal(countTip(git), "1 commit to push to origin/main, 3 commits to pull, as of the last fetch");
  assert.equal(countTip({ ...git, ahead: 0 }), "3 commits to pull from origin/main, as of the last fetch");
  assert.equal(menuHeader(git, null), "main → origin/main · ↑1 ↓3");
});

const labels = (items) => items.map((item) => item?.[1] ?? "|");

test("each row kind's menu has its items in order", () => {
  assert.equal(MENU_WIDTH, 260);
  assert.deepEqual(labels(repoMenu({ pinned: false })), ["New session in a checkout…", "New worktree…", "Clean up merged…", "|", "Fetch all remotes", "|", "Copy repo path", "|", "Pin repo", "|", "Open git settings…"]);
  assert.deepEqual(labels(repoMenu({ pinned: true }))[8], "Unpin repo");
  assert.deepEqual(labels(remoteMenu({ machine: "studio", path: "/w" })), ["New or saved session…", "Terminal on studio", "|", "Copy path"]);
  const local = sessionChoices("claude", false), remote = sessionChoices("claude", true), shell = sessionChoices(undefined, false);
  const from = ["|", "Fork session…", "New session from a summary…", "Copy session ID"];
  assert.deepEqual(labels(sessionMenu({ kids: 0, herdOpen: true, choices: local })), ["Show", "Rename space…", ...from, "|", "Close space"]);
  assert.deepEqual(labels(sessionMenu({ kids: 0, herdOpen: true, choices: remote })), ["Show", "Rename space…", "|", "Copy session ID", "|", "Close space"]);
  assert.deepEqual(labels(sessionMenu({ kids: 0, herdOpen: true, choices: shell })), ["Show", "Rename space…", "|", "Close space"]);
  assert.deepEqual(labels(sessionMenu({ kids: 2, herdOpen: true, choices: shell })), ["Show", "Rename space…", "Hide sub-agents", "|", "Close space"]);
  assert.deepEqual(labels(sessionMenu({ kids: 2, herdOpen: false, choices: shell }))[2], "Show sub-agents");
  assert.deepEqual(labels(kidMenu({ kept: false, choices: shell })), ["Show", "Peek"]);
  assert.deepEqual(labels(kidMenu({ kept: true, choices: local })), ["Show", "Peek", "Send back to parent", ...from]);
  assert.deepEqual(labels(hitMenu({ choices: local })), ["Read session", ...from]);
  assert.deepEqual(labels(hitMenu({ choices: remote })), ["Read session", "|", "Copy session ID"]);
  assert.deepEqual(labels(savedMenu({ claude: true, choices: local })), ["Resume in a new space", "Continue in another profile…", ...from]);
  assert.deepEqual(labels(savedMenu({ claude: false, choices: local })), ["Resume in a new space", ...from]);
  const git = { conflict: null };
  const primary = { conflict: null, gitDir: "/r/.git", common: "/r/.git" };
  for (const items of [checkoutMenu(null), checkoutMenu(git), checkoutMenu(primary)]) {
    assert.equal(items.some((item) => item?.[1].startsWith("Remove")), false, "a folder outside git or the primary checkout has no Remove worktree…");
  }
  const linked = checkoutMenu({ conflict: null, gitDir: "/r/.git/worktrees/feat-x", common: "/r/.git" });
  assert.deepEqual(linked.slice(-2), [null, ["remove", "Remove worktree…", "mods/workbench-spaces/icons/trash-2.svg"]], "a linked worktree's menu ends with Remove worktree…");
  for (const items of [repoMenu({ pinned: false }), sessionMenu({ kids: 1, herdOpen: true, choices: local }), kidMenu({ kept: true, choices: local }), savedMenu({ claude: true, choices: local }), linked]) {
    for (const [, label, icon] of items.filter(Boolean)) {
      assert.match(icon, /^mods\/.+\.svg$/, `${label} has an icon`);
      if (!icon.startsWith("mods/workspace-chrome/")) assertSpacesIcon(icon);
    }
  }
});

test("a row's menu loads Stash and Pop facts before the first Git read, but not outside Git", () => {
  assert.equal(factsPath({ path: "/w" }, undefined), "/w");
  assert.equal(factsPath({ path: "/w" }, null), null);
});

test("a checkout's menu ends its stash group with Abort while a merge or rebase is stopped", () => {
  const stopped = checkoutMenu({ conflict: { op: "merge", files: 1 } });
  assert.deepEqual(labels(stopped).slice(11, 15), ["Stash changes", "Pop stash", "Abort merge", "|"]);
  assert.equal(stopped[13][0], "abort");
  assert.equal(labels(checkoutMenu({ conflict: { op: "rebase", files: 1 } }))[13], "Abort rebase");
});

test("a checkout's menu keeps each item that is off, with its reason at its right, where the arrows reach it", () => {
  const git = {
    branch: "main", upstream: "origin/main", gone: false, behind: 0, ahead: 0, detached: false, conflict: null, common: "/r/.git", gitDir: "/r/.git",
    pushTarget: { remote: "origin", remoteRef: "refs/heads/main", commit: "c1" },
  };
  const acts = gitActions({ git, config: { ffOnly: false }, net: null, busy: null, path: "/r", repo: "kit/r", facts: { dirty: false, stash: "" }, fetchedAgo: null });
  const rows = menuRows(checkoutItems(git, acts, true));
  assert.deepEqual(rows.map((row) => row && row.key), [
    "new", "terminal", "saved", null, "finish", "code", "fetch", "pull", "push", "sync", null, "stash", "pop", null, "copy-path", "copy-name", null, "output", "settings",
  ]);
  assert.deepEqual(rows.filter(Boolean).map((row) => [row.stop, row.said]), [
    [0, "New session…"], [1, "Terminal here"], [2, "Saved sessions, on"],
    [3, "Commit changes…"], [4, "Open in VS Code"], [5, "Fetch all remotes"], [6, "Pull"], [7, "Push, nothing to push"], [8, "Sync"],
    [9, "Stash changes, clean"], [10, "Pop stash, no stash"],
    [11, "Copy path"], [12, "Copy name"], [13, "Show git output"], [14, "Open git settings…"],
  ]);
  const pop = rows.find((row) => row?.key === "pop");
  assert.deepEqual([pop.action.enabled, pop.action.hint], [false, "no stash"], "an item that is off shows its reason as its meta");
  assert.equal(rows.find((row) => row?.key === "saved").action.hint, "✓");
  const folder = menuRows(checkoutItems(null, null, false));
  assert.deepEqual(folder.map((row) => row && [row.key, row.said, row.action.enabled]), [
    ["new", "New session…", true], ["terminal", "Terminal here", true], ["saved", "Saved sessions", true], null,
    ["copy-path", "Copy path", true], ["copy-name", "Copy name", true],
  ]);
});

test("a checkout with changes to tracked files shows the pencil after its counts, and says so", () => {
  const git = { branch: "main", upstream: "origin/main", gone: false, behind: 3, ahead: 1, dirty: true };
  assert.deepEqual(checkoutParts(git, false), ["counts", "changes"]);
  assert.deepEqual(checkoutParts(git, true), ["alert", "counts", "changes"]);
  assert.deepEqual(checkoutParts({ ...git, dirty: false }, false), ["counts"]);
  assert.deepEqual(checkoutParts({ ...git, ahead: 0, behind: 0, dirty: null }, false), [], "no pencil while the read failed");
  assert.deepEqual(rowLanes("checkout", { inline: true, parts: ["herd", ...checkoutParts(git, false)] }).status, ["counts", "changes", "herd"]);
  assert.equal(placeLabel("main", "main", git), "main, 1 to push, 3 to pull, uncommitted changes");
});

test("Pop stash says in its label and tip that the newest stash is from elsewhere", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  const git = { branch: "main", upstream: "origin/main", gitDir: "/r/.git/worktrees/x", common: "/r/.git" };
  const acts = gitActions({ git, config: {}, facts: { dirty: false, stash: "other" } });
  const menu = panel.rowMenu("checkout", {
    label: "Checkout", caption: () => "main → origin/main", items: () => checkoutItems(git, acts, false),
  }, {});
  const pop = getRow(menu, "menu-pop-checkout");
  assert.equal(pop.label, "Pop stash, newest stash is from elsewhere");
  assert.match(pop.tip, /newest stash/i);
});

test("a zoomed checkout menu fits the window and Up reveals the last action below the caption", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  app.viewport = { width: 560, height: 640 };
  app.zoom = 2;
  try {
    const menu = panel.rowMenu("checkout", {
      label: "Checkout", caption: () => "main", items: () => checkoutItems({ gitDir: "/x", common: "/r" }, null, false),
    }, {});
    const list = getRow(menu, "actions-checkout");
    assert.equal(menu.width, 264);
    assert.equal(list.maxHeight, 292);
    menu.keyDown({ key: "up" }, cx);
    assert.equal(list.scroll.at, list.kids.length - 1);
    assert.equal(list.kids.at(-1).label, "Remove worktree…");
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

test("a PR that arrives while the checkout menu is open does not move the keyboard to another action", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  let selected, pr;
  const menu = () => panel.rowMenu("checkout", {
    label: "Checkout", items: () => checkoutItems({}, null, false, pr), choose: (key) => { selected = key; },
  }, {});
  const initial = menu();
  const fetch = menuRows(checkoutItems({}, null, false)).find((row) => row?.key === "fetch");
  for (let i = 0; i < fetch.stop; i++) initial.keyDown({ key: "down" }, cx);
  assert.equal(getRow(initial, "actions-checkout").scroll.at, 6);
  pr = { number: 131 };
  menu().keyDown({ key: "enter" }, cx);
  assert.equal(selected, "fetch");
});

test("a focused row's Enter does what a click does, the menu keys open its menu, and Esc gives the keyboard back to the row", () => {
  app.runs = [];
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  let focused = false, focusCalls = 0;
  const handle = { is_focused: () => focused, focus() { focusCalls++; } };
  const panel = panelOf();
  panel.focus.handles.set(e.id, handle);
  const row = panel.sessionRow(e, place, 0, true, null, {});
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
  let row = panel.sessionRow(place.entries[0], place, 0, true, null, t);
  assert.equal(ringOf(row), "#00000000", "no ring before a key moved the keyboard");
  panel.focus.keyMoved({ keystroke: "a" }, cx);
  assert.equal(ringOf(panel.sessionRow(place.entries[0], place, 0, true, null, t)), "#00000000", "typing is no move");
  for (const [keystroke, press] of [["tab", "left"], ["down", "right"]]) {
    panel.focus.keyMoved({ keystroke }, cx);
    row = panel.sessionRow(place.entries[0], place, 0, true, null, t);
    assert.equal(ringOf(row), "accent", `${keystroke} shows the ring`);
    for (const handler of row.presses[press]) handler(null, { ...cx, stop_propagation() {}, timer: { after() {} } });
    panel.menu = null; // a right press also opened the row's menu
    assert.equal(ringOf(panel.sessionRow(place.entries[0], place, 0, true, null, t)), "#00000000", `a ${press} press hides it`);
  }
});

await testAsync("a press gives the keyboard back to the focused pane once it is over, as an Agents row does, unless the click moved it", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  const { div } = await import("gpui-kit");
  const { RowFocus } = await import("../../herdr-app/shared/focus.js");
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
    return panel.sessionRow(e, place, 0, true, null, {});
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

await testAsync("a right press that opens a row's menu leaves the keyboard in the menu, though GPUI gave it to the row", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  const panel = panelOf();
  const moves = [];
  panel.focus.menuFocus = { focus() { moves.push("menu"); }, is_focused: () => false };
  panel.focus.handles.set(e.id, { is_focused: () => true, focus() { moves.push("row"); } });
  await withStandIn("focused", () => ({ pane: "p1", terminal: "t1" }), () => {
    app.runs = [];
    const cx = pressContext();
    for (const handler of panel.sessionRow(e, place, 0, true, null, {}).presses.right) handler(null, cx);
    cx.timers.run();
    assert.equal(panel.menu?.id, e.id);
    assert.deepEqual([app.runs, moves.at(-1)], [[], "menu"]);
  });
});

await testAsync("a menu that a press opened gives the keyboard back to the focused pane when it closes, one opened from a focused row back to the row", async () => {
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

test("Rename space… and Close space, whose prompts are Herdr's, leave the keyboard after them where an overlay of the sidebar's would", () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  for (const [item, command] of [["rename", "space.rename"], ["close", "space.close"]]) {
    for (const had of [false, true]) {
      const panel = panelOf();
      let focusCalls = 0, menu = null;
      panel.focus.listed = [e.id];
      panel.focus.handles.set(e.id, { is_focused: () => had, focus() { focusCalls++; } });
      panel.more = (_id, m) => { menu = m; return []; };
      panel.hovered = e.id;
      panel.sessionRow(e, place, 0, true, null, {});
      app.runs = [];
      menu.choose(item, { notify() {} });
      assert.deepEqual(app.runs, [[command, { id: e.space }]]);
      panel.focusCommand();
      assert.equal(focusCalls, had ? 1 : 0, `the "focus" after ${command}'s prompt, opened while ${had ? "a row" : "nothing here"} had the keyboard`);
    }
  }
});

test("← folds and → unfolds a focused row, and a repo, remote, session or saved session row keeps its click", () => {
  app.runs = [];
  storage.clear();
  const { group } = run([agent("Fix", main)])[0];
  const [checkout] = group.places;
  const remote = { id: "remote-w", key: "remote-w", label: "w", path: "/w", machine: "studio", branch: null, entries: [] };
  const panel = panelOf();
  Object.assign(panel, { folded: new Set(), agents: [], engine: { git: new Map() } });
  const cx = { notify() {}, stop_propagation() {} };
  const rows = [["repo", group, () => panel.repoRow(group, false, {})], ["checkout", checkout, () => panel.placeRow(checkout, 1, group.key, false, {})], ["remote", remote, () => panel.placeRow(remote, 0, null, false, {})]];
  for (const [name, x, draw] of rows) {
    panel.focus.handles.set(x.id, { is_focused: () => true, focus() {} });
    for (const [keystroke, folded] of [["left", true], ["left", true], ["right", false], ["right", false]]) {
      draw().keyDown({ keystroke }, cx);
      assert.equal(panel.folded.has(x.key), folded, `${keystroke} on the ${name} row`);
    }
  }
  for (const [name, x, draw] of rows.filter(([name]) => name !== "checkout")) {
    draw().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), true, `a click folds the ${name} row`);
    draw().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), false, `a second click unfolds the ${name} row`);
  }
  assert.equal(rows[2][2]().tip, "studio · w\n/w", "a remote row names its machine and folder, with no copy hint");
  const e = checkout.entries[0];
  panel.sessionRow(e, checkout, 2, true, null, {}).click({ click_count: 1 }, cx);
  const s = { kind: "r", target: "/t/old.jsonl", tool: "claude", profile: "claude-default", age: "2h", folder: main, title: "Old" };
  panel.savedRow("saved-old", s, checkout, 2, {}, { list: [s] }).click({ click_count: 1 }, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: e.pane }], ["space.new", { folder: main, machine: "", argv: [bin, "--here", "--session", "/t/old.jsonl", "--account", "claude-default"] }]]);
});

await testAsync("a live, sub-agent or saved session starts a new one from its menu, and a live one gives its ID", async () => {
  const id = "11111111-0000-4000-8000-000000000001";
  const [place] = run([claudeIn("Fix", main, "t1")])[0].group.places;
  const e = place.entries[0], panel = panelOf();
  const kid = { ...e, terminal: "t2", title: "Worker", pane: null, lines: [] };
  const s = { kind: "r", target: `/t/${id}.jsonl`, tool: "claude", profile: "claude-default", age: "2h", folder: main, title: "Old" };
  panel.agents = [];
  panel.leafRow = (_id, _x, { menu }) => ({ menu });
  panel.more = (_id, menu) => { panel.savedActions = menu; return []; };
  panel.openStart = (props) => panel.started.push(props);
  panel.hovered = "saved-old"; // shows its "…"
  panel.savedRow("saved-old", s, place, 2, {}, { list: [s] });
  const live = panel.sessionRow(e, place, 0, true, null, {}).menu;
  const menus = [[live, "claude-2", "Fix"], [panel.savedActions, "claude-default", "Old"]];
  const { menu: worker } = withoutHover(panel, () => panel.kidRow(kid, 0, false, {}, true));
  menus.push([worker, "claude-2", "Worker"]);
  const answer = { code: 0, stdout: JSON.stringify({ live: [{ id, profile: "claude-2" }] }), stderr: "" };
  const terminals = ["t1", "t2"].map((address) => ({ address, program: e.program, cwd: main, foreground: { pid: 42 } }));
  await withStandIn("terminals", () => terminals, () => withStandIn("exec", async () => answer, async () => {
    for (const [menu, profile, title] of menus) {
      assert.ok(["fork", "summary", "copy-id"].every((key) => menu.items().some((item) => item?.[0] === key)), title);
      for (const step of ["fork", "summary"]) {
        panel.started = [];
        await chosen(menu, step);
        assert.deepEqual(panel.started, [{ step, folder: main, session: { id, profile, title } }]);
      }
      assert.deepEqual(await chosen(menu, "copy-id"), [id], title);
    }
  }));
});

await testAsync("a session in the Sessions view or in the search results has the same menu", async () => {
  const id = "11111111-0000-4000-8000-000000000001";
  const [place] = run([claudeIn("Fix", main, "t1")])[0].group.places;
  const panel = panelOf(), started = [];
  panel.openStart = (props) => started.push(props);
  const keys = (menu) => menu.items().filter((item) => item && item.key !== null).map((item) => item[0]);
  const from = ["fork", "summary", "copy-id"];
  assert.deepEqual(keys(panel.entryMenu(place.entries[0], place, null)), ["show", "rename", ...from, "close"]);
  assert.deepEqual(keys(panel.entryMenu(place.entries[0], { ...place, machine: "studio" }, null)), ["show", "rename", "copy-id", "close"]);
  assert.deepEqual(keys(panel.workerMenu({ terminal: "studio/t2", title: "W", pane: null, program: { key: "claude" } })), ["show", "peek", "copy-id"]);

  // The index knows the ID and the account of a saved session, so nothing asks for them.
  const hit = { key: "k", tool: "grok", profile: "grok-default", id, cwd: "/w", machine: "", name: "Old", state: "", terminal: "" };
  for (const step of ["fork", "summary"]) {
    await chosen(panel.hitActions(hit), step);
    assert.deepEqual(started.pop(), { step, folder: "/w", session: { id, title: "Old", profile: "grok-default" } });
  }
  assert.deepEqual(await chosen(panel.hitActions({ ...hit, machine: "studio" }), "copy-id"), [id]);
  assert.deepEqual(keys(panel.hitActions({ ...hit, machine: "studio" })), ["read", "copy-id"]);
  assert.deepEqual(keys(panel.hitActions({ ...hit, cwd: "" })), ["read", "copy-id"], "no folder to start in");
  assert.deepEqual(keys(panel.hitActions({ ...hit, profile: "" })), ["read"], "nothing says which session it is");
  // A terminal that the index cannot join to a session says so itself.
  const live = panel.hitActions({ ...hit, tool: "claude", profile: "", id: "", terminal: "t1" });
  const answer = { code: 0, stdout: JSON.stringify({ live: [{ id, profile: "claude-2" }] }), stderr: "" };
  const terminal = { address: "t1", program: { key: "claude" }, cwd: main, foreground: { pid: 42 } };
  await withStandIn("terminals", () => [terminal], () => withStandIn("exec", async () => answer, () => chosen(live, "fork")));
  assert.deepEqual(started.pop(), { step: "fork", folder: main, session: { id, profile: "claude-2", title: "Old" } });

  // A live row, and its sub-agent, show their menu when the pointer is on them, and for the menu key.
  let hasKeys = false;
  panel.focus.handles.set("result-1", { is_focused: () => hasKeys, focus() {} });
  const [entry] = place.entries, kid = { ...entry, id: undefined, kids: undefined, terminal: "t2", title: "Worker", pane: null };
  delete kid.kidStatus;
  for (const [x, label] of [[entry, "Close space"], [kid, "Peek"]]) {
    const item = { key: x.terminal, row: x, place, state: "running", checkout: "main", tool: "Claude", ageText: "2m", reason: null };
    const draw = (visible = true) => panel.drawRow({ kind: "result", id: "result-1", item }, visible, null, true, {});
    assert.equal(getRow(draw(), "more-result-1"), undefined);
    panel.hovered = "result-1";
    assert.ok(getRow(draw(), "more-result-1"));
    panel.hovered = null;
    for (const visible of [true, false]) {
      hasKeys = true;
      draw(visible).keyDown({ keystroke: "shift-f10" }, pressContext());
      hasKeys = false;
      assert.equal(panel.menu.id, "result-1");
      assert.match(JSON.stringify(getRow(draw(), "menu-result-1"), (_k, v) => (typeof v === "function" ? undefined : v)), new RegExp(label));
      panel.closeMenu(pressContext(), false);
    }
  }

  // A right-click opens the menu, whose "…" takes the place of the state. The keys of the search field do too.
  const row = () => panel.drawRow({ kind: "hit", id: "hit-k", hit }, true, null, true, {});
  assert.equal(getRow(row(), "more-hit-k"), undefined);
  const cx = pressContext();
  for (const handler of row().presses.right) handler(null, cx);
  assert.equal(panel.menu.id, "hit-k");
  assert.ok(getRow(row(), "more-hit-k") && getRow(row(), "menu-hit-k"), "the menu is in the row");
  panel.closeMenu(cx, false);
  panel.results.selected = "k";
  panel.queryFocused = true;
  let asked = 0;
  panel.query = { focus: () => asked++, value: () => "old" };
  panel.searchKey({ keystroke: "shift-f10" }, cx);
  assert.equal(panel.menu.id, "hit-k");
  panel.closeMenu(cx);
  assert.equal(asked, 1, "Esc gives the keyboard back to the search field");
});

/** Choose an item and wait for its task. Gives what it copied. */
async function chosen(menu, key) {
  const copied = [], tasks = [];
  const cx = { notify() {}, write_to_clipboard: (text) => copied.push(text), spawn: (body) => { tasks.push(body(cx)); } };
  menu.choose(key, cx);
  await Promise.all(tasks);
  return copied;
}

/** The row that `draw` makes, when its last calls style it. */
function withoutHover(panel, draw) {
  const { leafRow } = panel;
  panel.leafRow = (...args) => {
    const row = { ...leafRow(...args), on_hover: () => row, when: () => row };
    return row;
  };
  try { return draw(); } finally { panel.leafRow = leafRow; }
}

await testAsync("pane navigation gives the keyboard to the shown session's row, else the first row, with its ring", async () => {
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

test("Close idle sessions names and closes only the idle ones, and a space that has nothing else closes whole", () => {
  const list = [
    agent("Idle", main, { status: "idle" }), agent("Done", main, { status: "done" }), agent("Works", main, { status: "working" }), agent("Pinned", main, { status: "idle" }),
    space("Mixed", [[{ cwd: main, branch: "main", status: "idle", title: "Mixed", agent: true }], [{ cwd: main, branch: "main" }]]),
  ];
  const [place] = run(list)[0].group.places;
  const idle = idleSessions(place, new Set(["Pinned-t0"]));
  assert.deepEqual(idle.map((e) => e.title).sort(), ["Done", "Idle", "Mixed"]);
  const question = idleQuestion(place, idle);
  assert.equal(question.title, "Close 3 idle sessions in main?");
  assert.match(question.detail, /^“Saved sessions” can resume Claude Code, Codex and Antigravity\./);
  assert.deepEqual(JSON.parse(question.command.name.slice("workbench-spaces.close-idle:".length)), { path: main, terminals: idle.map((e) => e.terminal) });
  const commands = idleCommands(idle, list.map((x) => x.s), list.flatMap((x) => x.ps));
  assert.deepEqual(commands, [["space.close", { id: "Idle", confirmed: true }], ["space.close", { id: "Done", confirmed: true }], ["pane.close", { pane: "Mixed-p0" }]]);
  assert.deepEqual(idleSessions({ ...place, machine: "vps" }, new Set()), []);
});

await testAsync("a session that starts to work, or gets a pin, between the question and the answer stays open", async () => {
  const list = [agent("Idle", main, { status: "idle" }), agent("Woke", main, { status: "idle" }), agent("Pinned", main, { status: "idle" })];
  const panel = drawPanel(), [place] = run(list)[0].group.places, { command } = idleQuestion(place, idleSessions(place, new Set()));
  Object.assign(app, { runs: [], notes: [], requests: { "workbench-tabs.pinned": { [list[2].ps[0].tab]: true } } });
  list[1].ps[0].status = "working";
  list.push(agent("Later", main, { status: "idle" })); // the question did not name it
  await withSpaces(list, [], () => panel.closeIdle(command.name.slice("workbench-spaces.close-idle:".length)));
  assert.deepEqual(app.runs, [["space.close", { id: "Idle", confirmed: true }]]);
  assert.equal(app.notes[0].title, "Closed 1 of 3 sessions");
  app.requests = {};
});

console.log(`herdr-app workbench-spaces-menus: ${cases} cases passed`);
