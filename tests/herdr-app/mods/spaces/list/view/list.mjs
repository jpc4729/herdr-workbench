#!/usr/bin/env node
// The sidebar's header, its Sessions view and the search in it.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  home, appDir, src, main, space, agent, sidebar, run, app, storage, Spaces, context, withStandIn, nodes,
  getRow, frameContext, setup, feat, images, drawPanel, layoutTree, setView, drawn,
} from "../../../../support/hosts/spaces.mjs";
import { drawsNow } from "../../../../support/herdr.mjs";

const { build } = await import("../../../../../../herdr-app/mods/spaces/model/sidebar.js");
const { sessionCounts, sessionsIn, waitingIn } = await import("../../../../../../herdr-app/mods/spaces/model/waiting.js");
const { readyRows } = await import("../../../../../../herdr-app/shared/sessions/live/agents.js");
const { accountsPopup } = await import("../../../../../../herdr-app/shared/window/accounts.js");
const { LiveAccounts } = await import("../../../../../../herdr-app/mods/spaces/state/live-accounts.js");

/** The tab of a filter, in a wide sidebar. */
const tab = (tree, key) => getRow(tree, `session-filter-${["all", "blocked", "running", "completed", "idle"].indexOf(key)}`);
/** The list: `lines` has all of it, and `kids` its sessions without the headings. */
function listOf(tree) {
  const { kids: lines, scroll, wheel } = getRow(tree, "sessions-list");
  return { lines, scroll, wheel, kids: lines.filter((el) => /^(result|hit)-/.test(el.id)), headings: lines.filter((el) => /^group-/.test(el.id)).map((el) => el.flat(Infinity)[0]) };
}

const ACCOUNT_IDS = ["claude-default", "claude-work", "codex-default", "grok-default"];
const terminal = (address, pid, key, more = {}) => ({ address, state: "live", status: "working", program: { agent: true, key }, foreground: { pid }, ...more });

// Runs `fn` with a helper that knows `records`, and gives it the process IDs of each call.
async function withRecords(records, fn) {
  const calls = [], live = new LiveAccounts(), cx = context();
  let redraws = 0;
  cx.notify = () => { redraws++; };
  const exec = async (command, [flags, script, action, ...pids]) => {
    assert.deepEqual([command, flags, action], ["/usr/bin/python3", "-ISB", "started"]);
    assert.match(script, /\/mods\/workbench-accounts\/scripts\/accounts\.py$/);
    calls.push(pids);
    return { code: 0, stdout: JSON.stringify(Object.fromEntries(pids.filter((pid) => records[pid]).map((pid) => [pid, { account: records[pid], role: "main" }]))), stderr: "" };
  };
  await withStandIn("exec", exec, () => fn({ live, calls, cx, redraws: () => redraws, look: async (list, accounts = ACCOUNT_IDS) => {
    live.refresh(list, cx);
    await cx.settle();
    return list.map(live.names(accounts));
  } }));
}

await test("a live row gives its account only when the tool has several, and one helper answers for all rows", () =>
  withRecords({ 1: "claude-work", 2: "codex-default", 4: "claude-default", 5: "grok-1" }, async ({ calls, look }) => {
    const list = [
      terminal("a", 1, "claude"), terminal("b", 2, "codex"), terminal("own", 3, "claude"),
      terminal("worker", 4, "claude", { parent: "a" }), terminal("g", 5, "grok"),
      terminal("dev/a", 1, "claude", { machine: "dev" }), terminal("sh", 6, undefined, { program: { shell: true } }),
      terminal("gone", 7, "claude", { state: "exited" }), terminal("old", undefined, "claude"),
    ];
    assert.deepEqual(await look(list), ["claude-work", null, null, "claude-default", "grok-1", null, null, null, null]);
    assert.deepEqual(calls, [["1", "2", "3", "4", "5"]], "another machine, a shell and an ended terminal are not asked");
    await look(list);
    assert.equal(calls.length, 1, "a redraw asks nothing");
    assert.deepEqual(await look([list[4]], ["grok-1"]), [null]);
    assert.deepEqual(await look([list[0], list[3]], []), ["claude-work", "claude-default"], "two live accounts are several without a list");
  }));

await test("a live session and a live worker of each tool give the account if that tool has two", () =>
  withRecords(Object.fromEntries(["claude", "codex", "agy", "grok"].flatMap((tool, i) => [[10 + i, `${tool}-work`], [20 + i, `${tool}-default`]])), async ({ look }) => {
    for (const [i, tool] of ["claude", "codex", "agy", "grok"].entries()) {
      const rows = [terminal(tool, 10 + i, tool), terminal(`${tool}-worker`, 20 + i, tool, { parent: tool }), terminal("own", 30 + i, tool)];
      assert.deepEqual(await look(rows, [`${tool}-default`, `${tool}-work`]), [`${tool}-work`, `${tool}-default`, null], tool);
    }
  }));

await test("a record that comes late and a new process in the same terminal change the account", () => {
  const records = {};
  return withRecords(records, async ({ calls, redraws, look }) => {
    const row = terminal("a", 1, "claude");
    assert.deepEqual(await look([row]), [null]);
    records[1] = "claude-work";
    assert.deepEqual([await look([row]), calls.length, redraws()], [[null], 1, 0]);
    assert.deepEqual(await look([{ ...row, status: "idle" }]), ["claude-work"]);
    assert.equal(redraws(), 1);
    records[2] = "claude-default";
    assert.deepEqual(await look([{ ...row, foreground: { pid: 2 } }]), ["claude-default"]);
    assert.deepEqual(calls, [["1"], ["1"], ["2"]]);
  });
});

await test("a change while the helper runs is asked after it, and a failed helper leaves the row without an account", async () => {
  const live = new LiveAccounts(), cx = context(), calls = [], first = Promise.withResolvers();
  await withStandIn("exec", async (_command, args) => {
    calls.push(args.slice(3));
    if (calls.length === 1) await first.promise;
    if (calls.length === 2) return { code: 1, stdout: "", stderr: "usage" };
    return { code: 0, stdout: JSON.stringify({ [args[3]]: { account: "claude-work" } }), stderr: "" };
  }, async () => {
    const [a, b] = [terminal("a", 1, "claude"), terminal("b", 2, "claude")];
    live.refresh([a], cx);
    await cx.sleep();
    live.refresh([b], cx);
    first.resolve();
    await cx.settle();
    assert.deepEqual(calls, [["1"], ["2"]]);
    assert.deepEqual([a, b].map(live.names(ACCOUNT_IDS)), [null, null], "the terminal that is gone is forgotten");
    live.refresh([{ ...b, status: "idle" }], cx);
    await cx.settle();
    assert.equal(live.names(ACCOUNT_IDS)(b), "claude-work");
  });
});

test("the state of a session is that of its row: Done only until it is read", () => {
  const review = agent("Review", main);
  const raw = { address: "Review-t0", state: "live", status: "done" };
  for (const [status, visible, expected] of [
    ["done", "done", "completed"], ["done", "idle", "idle"], ["working", "working", "running"],
    ["blocked", "blocked", "blocked"], ["idle", "done", "completed"], ["idle", "idle", "idle"], [null, "done", "completed"], [null, null, "idle"],
  ]) {
    raw.status = status;
    review.ps[0].status = visible;
    const report = { address: raw.address, status: visible, since: Date.now() - 6 * 60000 };
    const { items, waiting } = build([review.s], review.ps, [raw], home, appDir, [], [], [report]);
    const choices = sessionsIn(items);
    assert.deepEqual(choices.map(({ state, ageText }) => [state, ageText]), [[expected, visible && "6m"]]);
    const { all, ...others } = sessionCounts(choices);
    assert.deepEqual([all, Object.entries(others).filter(([, n]) => n)], [1, [[expected, 1]]]);
    assert.deepEqual(waiting, visible === "done" || visible === "blocked" ? [[visible, 1]] : []);
  }
});

test("Sessions follows project order and keeps each child's own checkout, reason and activation route once", () => {
  const kept = agent("Kept", feat, { branch: "feat/x", status: "idle", active: true });
  const lead = agent("Lead", main, { status: "working" });
  const other = agent("Other", setup, { status: "blocked" });
  const child = { address: "worker", parent: "Lead-t0", state: "live", status: "blocked", cwd: setup, report: { state: "blocked", kind: "auth" } };
  const grandchild = { address: "Kept-t0", parent: "worker", state: "live", status: "done" };
  const { items, shown } = sidebar([kept, lead, other], [grandchild, child, grandchild], ["repo-kit/setup", "repo-kit/aspen"]);
  const choices = sessionsIn(items);
  assert.deepEqual(choices.map(({ row, state, checkout }) => [row.title, state, checkout]), [
    ["Other", "blocked", "setup › main"], ["Lead", "running", "aspen › main"],
    ["worker", "blocked", "setup › main"], ["Kept", "idle", "aspen › feat/x"],
  ]);
  const [, , worker, result] = choices;
  assert.equal(worker.reason, "Sign-in required");
  assert.equal(worker.row.pane, null);
  assert.equal(worker.key, waitingIn(items[1].group)[0].key);
  assert.equal(result.row, shown);
  assert.equal(result.row.depth, 1);
  assert.match(result.path, /Lead \/ worker$/);
});

test("Sessions keeps the children of a shell beside another agent without listing the shell", () => {
  const mixed = space("Mixed", [[{ cwd: main, agent: true, status: "working" }, { cwd: main }]]);
  const child = { address: "worker", parent: "Mixed-t1", state: "live", status: "blocked" };
  const { items, waiting } = sidebar([mixed], [child]);
  assert.deepEqual(sessionsIn(items).map(({ row, state }) => [row.terminal, state]), [["Mixed-t0", "running"], ["worker", "blocked"]]);
  assert.deepEqual(waiting, [["blocked", 1]]);
  const others = [{ ...child, status: undefined, program: { name: "Vite", agent: false } }, { ...child, address: "worker2", status: undefined, program: { name: "Codex", agent: true } }];
  assert.deepEqual(sessionsIn(run([mixed], others)).map(({ row }) => row.terminal), ["Mixed-t0", "worker2"], "a server that an agent started is no agent");
});

test("Sessions includes owners when only a sub-agent uses the other repository", () => {
  const lead = agent("Lead", main, { status: "working" });
  const child = { address: "worker", parent: "Lead-t0", state: "live", status: "working", cwd: `${src}other/aspen/main` };
  const items = run([lead], [child]);
  assert.deepEqual(sessionsIn(items).map((item) => item.checkout), ["kit/aspen › main", "other/aspen › main"]);
});

test("nested workers inherit their immediate parent's checkout only on the same machine, and a child with its own folder shows that", () => {
  const lead = agent("Lead", main, { status: "working" });
  const remote = { address: "dev/task", parent: "Lead-t0", state: "live", status: "working", machine: "dev", cwd: "/build" };
  const helper = { address: "dev/helper", parent: remote.address, state: "live", status: "working" };
  const local = { address: "local", parent: remote.address, state: "live", status: "working", machine: null };
  const own = { address: "own", parent: remote.address, state: "live", status: "working", machine: null, cwd: setup };
  const choices = sessionsIn(run([lead], [remote, helper, local, own]));
  assert.deepEqual(choices.map((item) => item.checkout), ["aspen › main", "dev › /build", "dev › /build", "Local", "setup › main"]);
  assert.doesNotMatch(choices[3].row.detail, /aspen|dev|build/);
});

test("Sessions excludes shell, closed and offline terminals and keeps ready remote agents", () => {
  const remote = agent("dev/task", "/r", { machine: "dev", status: "working" });
  const shell = space("Shell", [[{ cwd: main, status: "idle" }]]);
  const exited = agent("Closed", main, { status: "working" });
  const list = [shell, exited, remote];
  const terminals = [
    { address: "Shell-t0", state: "live", status: "done", program: { shell: true } },
    { address: "Closed-t0", state: "exited", status: "working" },
    { address: "dev/helper", machine: "dev", parent: "Shell-t0", state: "live", status: "working" },
  ];
  for (const layout of ["loading", "unavailable", "ready"]) {
    const ready = readyRows([{ name: "dev", layout }], list.map((x) => x.s), list.flatMap((x) => x.ps), terminals, []);
    const { items } = build(ready.spaces, ready.panes, ready.terminals, home, appDir);
    assert.deepEqual(sessionsIn(items).map(({ row, checkout }) => [row.terminal, checkout]),
      layout === "ready" ? [["dev/helper", "dev"], ["dev/task-t0", "dev › /r"]] : []);
  }
});

test("an offline machine with an open file hides none of the files on this computer", () => {
  const file = { cwd: null, terminal: null, mod: "workbench-editor", program: null };
  const far = space("far", [[file]], { machine: "dev" }), near = space("near", [[file, { cwd: main, agent: true }]]);
  const { panes } = readyRows([{ name: "dev", layout: "unavailable" }], [far.s, near.s], [...far.ps, ...near.ps], [], []);
  assert.deepEqual(panes, near.ps);
});

// The host gives new rows their keyboard handles after a draw, and asks for the next one.
async function sessionsPanel(list, terminals, check) {
  const panel = drawPanel();
  let focused;
  const { cx, tick } = frameContext({
    ...context(), stop_propagation() {},
    focus_handle: () => {
      const handle = { focus() { focused = handle; }, is_focused: () => focused === handle, release() {} };
      return handle;
    },
  });
  panel.sessions.refresh = () => {};
  panel.scroll.scroll_to_item = (index) => { panel.scroll.at = index; };
  panel.filterFocus = cx.focus_handle();
  const draw = (width = globalThis.sidebarWidth, beforeTick) => {
    globalThis.sidebarWidth = width;
    const frame = drawn(panel, cx);
    // GPUI drops focus as soon as the focused element unmounts.
    if (focused && ![...nodes(frame)].some((el) => el.focusHandle === focused)) focused = null;
    beforeTick?.(frame);
    tick(0);
    return drawsNow(panel) ? drawn(panel, cx) : frame;
  };
  const key = (row, key) => row.keyDown({ key, keystroke: key }, cx);
  /** Tab goes to the row. */
  const tabTo = (row) => { row.focusHandle.focus(); panel.focus.keyMoved({ keystroke: "tab" }, cx); };
  const click = (row) => row.click(null, cx);
  const blur = () => { focused = null; };
  globalThis.sidebarWidth = 460;
  setView("spaces");
  app.runs = [];
  app.overlays = [];
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => terminals, () =>
      check({ panel, cx, draw, tick, key, tabTo, click, blur })))));
}

await test("the account is in the tooltip and label of both views, and as text in Sessions where it has room", async () => {
  const list = [agent("Lead", main, { status: "working" }), agent("Other", main, { status: "working" })];
  const live = [
    terminal("Lead-t0", 1, "claude"), terminal("Other-t0", 2, "claude"),
    terminal("worker", 3, "claude", { parent: "Lead-t0" }),
  ];
  await sessionsPanel(list, live, ({ panel, draw }) => {
    panel.host.accounts.refresh = () => {};
    panel.host.accounts.names = () => (t) => ({ "Lead-t0": "claude-work", worker: "claude-default" })[t?.address] ?? null;
    const rows = () => [...nodes(draw())].filter((el) => /^(session|sub|result)-/.test(el.id) && /Lead|Other|worker|wb-/.test(el.tip ?? ""));
    const has = (el) => [el.tip, el.label].map((text) => /claude-(work|default)/.exec(text)?.[0]);
    const texts = (el) => el.flat(Infinity).filter((x) => /^claude-/.test(x));
    globalThis.sidebarWidth = 268;
    assert.deepEqual(rows().map(has), [["claude-work", "claude-work"], ["claude-default", "claude-default"], [undefined, undefined]]);
    assert.deepEqual(rows().flatMap(texts), [], "Spaces shows no text");
    setView("sessions");
    for (const [width, expected] of [[400, ["claude-work", "claude-default"]], [268, ["claude-work", "claude-default"]], [220, []]]) {
      globalThis.sidebarWidth = width;
      assert.deepEqual(rows().map(has), [["claude-work", "claude-work"], ["claude-default", "claude-default"], [undefined, undefined]]);
      assert.deepEqual(rows().flatMap(texts), expected, `${width} px`);
    }
  });
});

await test("a menu of the Sessions view closes with its row, and a popup from a search result gives the keyboard back to the search", async () => {
  const list = [agent("Work", main, { status: "working" })];
  await sessionsPanel(list, [], ({ panel, cx, draw, tick }) => {
    setView("sessions");
    panel.chosen.filter = "running";
    const row = [...nodes(draw())].find((el) => String(el.id).startsWith("result-"));
    panel.openMenu(row.id, cx);
    assert.ok(getRow(draw(), `menu-${row.id}`));
    list[0].ps[0].status = "done";
    draw();
    assert.equal(panel.menu, null, "it must not come back with the next turn");
    list[0].ps[0].status = "working";
    assert.equal(getRow(draw(), `menu-${row.id}`), undefined);

    let asked = 0;
    panel.host.engine.questions = { copyId: "c1" };
    panel.search.query = { focus: () => asked++, value: () => "old" };
    const step = { step: "fork", folder: "/w", session: { id: "a", title: "Old", profile: "claude-default" } };
    for (const [active, count] of [[true, 1], [false, 1]]) {
      Object.defineProperty(panel.search.results, "active", { configurable: true, value: active });
      panel.filterFocus.focus();
      panel.openStart(step);
      panel.focusCommand();
      assert.equal(asked, count);
    }
    tick(0);
  });
});

const mac = () => ({ platform: "macos", visible: true });

await test("the field above Spaces opens the search popup, and Sessions has its own search", () =>
  sessionsPanel([], [], ({ draw, click }) => {
    for (const width of [320, 200]) {
      const button = getRow(draw(width), "repo-search");
      assert.equal(button.label, "Search sessions or go to a view");
      assert.equal(typeof button.ring, "function");
      click(button);
      assert.deepEqual(app.overlays.splice(0), [{ mod: "workbench-start", kind: "popup", width: 420, height: 440, props: { step: "search" } }]);
    }
    setView("sessions");
    assert.ok(!getRow(draw(), "repo-search") && getRow(draw(), "session-search"));
  }));

await test("the title row names the view, stays clear of the window buttons, and has what the view offers", async () => {
  const win = { ...mac(), titlebar: "none" }, top = new Spaces();
  let options = {};
  app.runs = [];
  await withStandIn("props", () => ({ part: "top" }), () => top.init({}, {}));
  await withStandIn("window", () => win, () => withStandIn("layout", () => ({ ...layoutTree(options), traffic_lights: [12, 14] }), () => {
    const cx = { stop_propagation() {} };
    const row = () => top.render({}), buttons = () => [...nodes(row())].filter((el) => "click" in el).map((el) => el.id);
    const press = (id) => { getRow(row(), id).click(null, cx); return app.runs.splice(0); };
    for (const [view, active, name, ids] of [
      ["spaces", "spaces", "Spaces", ["space-new"]], ["sessions", "spaces", "Sessions", ["space-new"]],
      ["sessions", "files", "Explorer", ["files-reveal", "files-collapse-all", "files-filter"]],
    ]) {
      setView(view);
      options = { active };
      assert.equal(row().flat(Infinity)[0], name);
      assert.deepEqual(buttons(), [...ids, "sheet-sidebar-toggle"]);
      for (const id of buttons()) assert.ok(getRow(row(), id).label && getRow(row(), id).tip, id);
    }
    for (const [id, command] of [["files-reveal", "workbench-files.reveal"], ["files-collapse-all", "workbench-files.collapse-all"], ["files-filter", "workbench-files.filter"]]) {
      assert.deepEqual(press(id).map(([name]) => name), [command]);
    }
    options = {};
    assert.deepEqual(press("space-new").map(([name]) => name), ["workbench-spaces.new"]);
    assert.equal(getRow(row(), "sheet-sidebar-toggle").label, "Hide sidebar");
    assert.deepEqual(press("sheet-sidebar-toggle"), [["layout.hide", { id: "sidebar" }]]);
    // The bar is 44 px wide, and the buttons of the window end 76 px from the edge.
    assert.equal(row().left, 42);
    win.fullscreen = true;
    assert.equal(row().left, 16);
  }));
  top.close();
  setView("spaces");
});

const searchHit = (key, extra = {}) => ({
  key, id: key, name: "Test coverage", tool: "codex", profile: "codex-regular", cwd: main,
  time: 1, count: 2, role: "user", at: 17, excerpt: "Add test cases", ...extra,
});

const searchPage = (rows, more = false) => ({
  rows, more, counts: { all: rows.length, running: 0, blocked: 0, completed: 0 },
});

async function searchPanel(query, check, list = []) {
  const calls = [];
  const exec = async (file, args) => {
    assert.equal(file, "/usr/bin/python3");
    const request = JSON.parse(args.at(-1));
    calls.push(request);
    const data = request.op === "refresh" ? {} : await query(request);
    return { code: 0, stdout: JSON.stringify(data) };
  };
  return withStandIn("window", mac, () => withStandIn("exec", exec, () => sessionsPanel(list, [], (panel) => {
    const { draw } = panel;
    assert.equal(getRow(draw(), "session-search"), undefined);
    setView("sessions");
    const field = [...nodes(getRow(draw(), "session-query"))].find((el) => typeof el.state === "object");
    assert.equal(field.label, "Search sessions");
    const input = field.state;
    assert.ok(input);
    return check({ ...panel, input, calls, results: () => listOf(draw()) });
  })));
}

await test("Sessions searches after a paste and restores the live scroll and filter", () => {
  const list = Array.from({ length: 40 }, (_, i) => agent("Live " + i, main, { status: "working" }));
  const live = searchHit("live", { state: "running", terminal: "Live 0-t0", role: "assistant", excerpt: "I added tests" });
  const saved = searchHit("saved");
  const query = ({ state }) => ({ rows: state ? [live] : [saved, live], counts: { all: 2, running: 1, blocked: 0, completed: 0 } });
  return searchPanel(query, async ({ draw, cx, click, key, input, calls, results }) => {
    click(tab(draw(), "running"));
    const liveList = results(), stale = liveList.kids[0];
    liveList.scroll.y = 24 * 48;
    delete liveList.scroll.at;
    input.type("   ", cx);
    await cx.settle();
    assert.deepEqual(calls, []);
    const pasted = 'tool:codex "test cases" ✓';
    input.type(pasted, cx);
    click(stale);
    assert.match(draw().flat(Infinity).join(" "), /Searching/);
    await cx.settle();
    assert.equal(calls[0].q, pasted);
    assert.equal(calls[0].state, "running");
    assert.deepEqual(tab(draw(), "all").flat(Infinity), ["All 2"]);
    assert.match(results().kids[0].label, /Working/);
    assert.equal(results().kids.length, 1);
    assert.match(results().kids[0].label, /Assistant.*I added tests/);
    assert.notEqual(results().scroll, liveList.scroll);
    key(getRow(draw(), "session-filter-list"), "home");
    await cx.settle();
    assert.equal(calls.at(-1).state, undefined);
    assert.equal(results().kids.length, 2);
    const hit = results().kids[0];
    for (const detail of ["You", "Add test cases", "codex-regular", "aspen", "2 matches", "Saved"]) assert.ok(hit.label.includes(detail), detail);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.overlays, []);
    const oldSort = getRow(draw(), "search-sort"), beforeClear = calls.length;
    click(getRow(draw(200), "session-query-clear"));
    click(oldSort);
    await cx.settle();
    assert.equal(calls.length, beforeClear, "a queued sort cannot restart a cleared query");
    assert.equal(input.value(), "");
    assert.equal(tab(draw(460), "running").selected, true);
    assert.equal(results().scroll, liveList.scroll);
    assert.equal(results().scroll.y, 24 * 48);
    assert.equal(results().scroll.at, undefined);
    assert.equal(results().kids.length, 40);
    click(hit);
    assert.deepEqual(app.overlays, []);
  }, list);
});

await test("inline search pages and sorts by identity, then opens the selected transcript without focusing or resuming", () => {
  const hits = Array.from({ length: 36 }, (_, i) => searchHit(String(i), { role: i ? "assistant" : "user", time: i }));
  return searchPanel(({ offset, limit, sort }) => {
    const ordered = sort === "best" ? [hits[0], ...hits.slice(1).reverse()] : hits.slice().reverse();
    return searchPage(ordered.slice(offset, offset + limit), offset + limit < hits.length);
  }, async ({ panel, draw, cx, click, key, input, calls, results }) => {
    input.type("test", cx);
    await cx.settle();
    assert.equal(results().kids.length, 30);
    assert.ok(results().kids[0].highlight);
    assert.equal(results().kids[29].length, 0, "offscreen rows keep a placeholder");
    key(getRow(draw(), "session-search"), "down");
    assert.equal(results().scroll.at, 1);
    assert.ok(results().kids[1].highlight);
    assert.match(getRow(draw(), "search-sort").label, /^Sorted by best match/);
    click(getRow(draw(), "search-sort"));
    await cx.settle();
    assert.equal(calls.at(-1).sort, "recent");
    assert.ok(results().kids[0].highlight);
    click(getRow(draw(), "search-more"));
    await cx.settle();
    assert.equal(calls.at(-1).offset, 30);
    assert.equal(results().kids.length, 36);
    assert.equal(getRow(draw(), "search-more"), undefined);
    panel.openSearch();
    assert.deepEqual(app.overlays.pop().props, { step: "search" });
    assert.equal(input.value(), "test");
    assert.ok(results().kids[0].highlight);
    input.emit("submit", cx);
    const props = app.overlays.pop().props;
    assert.equal(props.step, "search");
    assert.deepEqual(props.hit, { ...hits[35], key: '["","35"]', machine: "", sourceKey: "35", process: undefined });
    panel.focusCommand();
    assert.equal(app.keyboard, input);
    assert.ok(results().kids[0].highlight);
    click(results().kids[1]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "34");
    assert.ok(results().kids[1].highlight);
    assert.deepEqual(app.runs, []);
    key(getRow(draw(), "session-search"), "escape");
    assert.equal(input.value(), "");
    assert.deepEqual(getRow(draw(), "list-empty").flat(Infinity), ["No sessions", "Start a session in a repo or a folder.", "New session…"]);
    input.type("test", cx);
    await cx.settle();
    const scroll = results().scroll;
    delete scroll.at;
    input.type("tests", cx);
    await cx.settle();
    assert.equal(results().scroll.at, 0, "reveal the first match even when a new query returns the same first row");
  });
});

await test("Enter reads the chosen result, and Command-Enter shows or resumes it", () =>
  searchPanel(() => searchPage([searchHit("one"), searchHit("two")]), async ({ panel, draw, cx, key, input }) => {
    const resumed = [];
    panel.search.results.resume = (_cx, hit) => resumed.push(hit.sourceKey);
    input.type("test", cx);
    await cx.settle();
    key(getRow(draw(), "session-search"), "down");
    getRow(draw(), "session-search").keyDown({ keystroke: "cmd-enter", key: "enter" }, cx);
    getRow(draw(), "session-search").keyDown({ keystroke: "cmd-enter", key: "enter", is_held: true }, cx);
    assert.deepEqual([resumed, app.overlays], [["two"], []]);
    input.emit("submit", cx);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "two");
    panel.openMenu(`hit-${panel.search.chosen.key}`, cx);
    const [first] = getRow(draw(), "menu-items").kids;
    first.click({}, cx);
    assert.deepEqual(resumed, ["two", "two"], "the menu has the same first");
  }));

await test("return from Insights restores only the originating sidebar search and requests fresh rows", () => {
  const rows = Array.from({ length: 36 }, (_, i) => searchHit(String(i), {
    time: 50 - i, sessionRevision: "r", turn: "t", anchor: "a", state: "running", terminal: "t" + i,
  }));
  return searchPanel(({ q, offset, limit }) => q === "test" ? searchPage(rows.slice(offset, offset + limit), !offset)
    : searchPage([searchHit("different")]), async ({ panel, draw, cx, click, input, calls, results }) => {
    input.type(" test ", cx);
    click(tab(draw(), "running"));
    click(getRow(draw(), "search-sort"));
    await cx.settle();
    click(getRow(draw(), "search-more"));
    await cx.settle();
    const list = results();
    list.scroll.y = 29 * 62;
    click(list.kids[30]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "30");
    panel.search.remember();
    panel.openSearch();
    assert.deepEqual(app.overlays.pop().props, { step: "search" });
    input.type("other", cx);
    click(tab(draw(), "all"));
    await cx.settle();
    list.scroll.y = 0;
    click(results().kids[0]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "different");
    setView("spaces");
    input.blur();
    rows[30].excerpt = "fresh match";
    panel.returnSearch(cx);
    assert.equal(input.value(), " test ");
    assert.equal(app.keyboard, input);
    assert.doesNotMatch(draw().flat(Infinity).join(" "), /Add test cases/);
    assert.ok([...nodes(draw())].some((el) => el.height === 29 * 62 + 96), "the list keeps its height for the place to come back to");
    await cx.settle();
    assert.equal(calls.at(-1).offset, 30);
    assert.equal(calls.at(-1).q, "test");
    assert.equal(calls.at(-1).state, "running");
    assert.equal(calls.at(-1).sort, "recent");
    const tree = draw(), restored = listOf(tree);
    assert.equal(restored.kids[30].highlight, true);
    assert.equal(restored.scroll.at, 30, "reveal through row 30 to put row 29 at the top of the 96 px viewport");
    assert.ok(tab(tree, "running").selected);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.overlays, []);
  });
});

await test("search reports unavailable and empty history, retries, and ignores stale rows while typing", () => {
  let failed = true;
  return searchPanel(({ q }) => failed ? { error: "History unavailable" } : searchPage(q === "test" ? [searchHit("one")] : []),
    async ({ draw, cx, click, input, results }) => {
      input.type("test", cx);
      await cx.settle();
      assert.match(draw().flat(Infinity).join(" "), /History unavailable/);
      failed = false;
      app.keyboard = null; // on the button, which goes away
      click(getRow(draw(), "try-again"));
      assert.equal(app.keyboard, input);
      await cx.settle();
      const old = results().kids[0];
      input.type("missing", cx);
      click(old);
      assert.equal(getRow(draw(), "list-empty"), undefined, "it still searches");
      await cx.settle();
      assert.deepEqual(app.overlays, []);
      assert.match(draw().flat(Infinity).join(" "), /Nothing here has “missing”/);
      await withStandIn("machines", () => [{ name: "studio", layout: "unavailable" }], async () => {
        assert.match(draw().flat(Infinity).join(" "), /studio.*offline/i);
      });
    });
});

await test("Sessions shows two-line results across folds and opens the exact pane or child preview", async () => {
  const lead = agent("Lead", main, { active: true, status: "working" });
  lead.ps[0].program.icon = "icons/claude.svg";
  const kept = agent("Kept", feat, { branch: "feat/x", status: "idle" });
  const other = agent("Other", setup, { status: "done" });
  other.ps[0].program = { agent: true, name: "Antigravity", icon: "icons/antigravity.svg" };
  const workers = [
    { address: "child", parent: "Lead-t0", state: "live", status: "blocked", name: "Choose", cwd: main,
      program: { name: "Codex", icon: "icons/codex.svg" },
      report: { state: "blocked", kind: "question", app: "Codex" } },
    { address: "Kept-t0", parent: "child", state: "live", status: "done" },
    { address: "Other-t0", state: "live", status: "done" },
  ];
  const reports = [{ address: "child", status: "blocked", since: Date.now() - 4 * 60000 }];
  await withStandIn("agents", () => reports, () => withStandIn("machines", () => [{ name: "dev", layout: "unavailable" }], () =>
    sessionsPanel([lead, kept, other], workers, ({ panel, click, key, tabTo, draw }) => {
      const before = [...storage];
      panel.folds.folded.add("kit/aspen");
      panel.folds.herds.add("session-Lead-p0");
      const spaces = draw();
      assert.equal(getRow(spaces, "session-Lead-p0"), undefined);
      setView("sessions");
      const tree = draw(500);
      assert.ok(getRow(tree, "waiting"));
      assert.equal(getRow(tree, "machine-dev"), undefined, "only Spaces says which computers are offline");
      const { headings, kids: rows } = listOf(tree);
      assert.deepEqual(headings, ["Needs you", "Done", "Working", "Idle"]);
      assert.deepEqual(rows.map((row) => row.flat(Infinity)), [
        ["Choose", "4m", "aspen › main", "Needs you · Question"], ["Other", "setup › main", "Done"],
        ["Lead", "aspen › main", "Working"], ["Kept", "aspen › feat/x", "Idle"],
      ]);
      assert.equal(rows[2].fillColor, "selected");
      assert.equal(rows[0].tip, rows[0].label);
      for (const text of ["Sub-agent", "Lead", "Choose", "Codex", main, "Needs you · Question", "4m"]) assert.ok(rows[0].label.includes(text), text);
      panel.focusCommand();
      assert.ok(rows[2].focusHandle.is_focused());
      tabTo(rows[0]);
      const [narrow] = listOf(draw(200)).kids;
      assert.ok(narrow.flat(Infinity).includes("Question"), "a narrow row says only why it waits");
      assert.ok([...nodes(narrow)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(narrow.tip)));
      assert.deepEqual(app.runs, []);
      click(narrow);
      const current = listOf(draw()).kids;
      current[3].focusHandle.focus();
      key(current[3], "enter");
      click(current[1]);
      assert.deepEqual(app.runs, [
        ["terminal.peek", { terminal: "child" }], ["pane.focus", { pane: "Kept-p0" }], ["pane.focus", { pane: "Other-p0" }],
      ]);
      setView("spaces");
      assert.equal(getRow(draw(460), "session-Lead-p0"), undefined);
      assert.equal(getRow(draw(), "sessions-list"), undefined);
      assert.deepEqual([[...panel.folds.folded], [...panel.folds.herds], [...storage]], [["kit/aspen"], ["session-Lead-p0"], before]);
    })));
});

await test("Sessions has the pinned rows first, folds its groups, and gives agent.next their order", async () => {
  const list = [agent("Work", main, { status: "working", active: true }), agent("Rest", setup, { status: "idle" }), agent("Help", feat, { branch: "feat-x", status: "blocked" }), agent("Kept", main, { status: "idle" })];
  const reports = [{ address: "Kept-t0", status: "idle", pinned: true, since: 1 }];
  storage.delete("workbench-spaces.sessions-folded");
  await withStandIn("agents", () => reports, () => sessionsPanel(list, [], ({ draw, click, key, panel }) => {
    setView("sessions");
    const view = () => { const { headings, kids } = listOf(draw()); return [headings, kids.map((row) => row.flat(Infinity)[0])]; };
    const all = [["Pinned", "Needs you", "Working", "Idle"], ["Kept", "Help", "Work", "Rest"]];
    assert.deepEqual(view(), all);
    assert.deepEqual(app.order, ["Kept-t0", "Help-t0", "Work-t0", "Rest-t0"]);
    const working = () => getRow(draw(), "group-status-working");
    click(working());
    assert.deepEqual(view(), [all[0], ["Kept", "Help", "Rest"]]);
    assert.equal(working().fillColor, "selected", "it hides the session that shows");
    assert.ok(images(working()).includes("activity"), "and says what is in it");
    assert.deepEqual(app.order.length, 4, "the keys still reach it");
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.sessions-folded")), ["group-status-working"]);
    working().focusHandle.focus();
    key(working(), "right");
    assert.deepEqual(view(), all);
    click(tab(draw(), "idle"));
    assert.deepEqual(view(), [[], ["Kept", "Rest"]], "a filter by state needs no headings");
    click(tab(draw(), "all"));

    app.requests["agents.sort"] = "grouped";
    assert.deepEqual(view(), [["Pinned", "aspen › main", "aspen › feat-x", "setup › main"], ["Kept", "Work", "Help", "Rest"]]);
    click(tab(draw(), "idle"));
    assert.deepEqual(view(), [["Pinned", "setup › main"], ["Kept", "Rest"]]);
    assert.equal(getRow(draw(), "session-order").tip, "Order agents: by checkout");
    click(getRow(draw(), "session-order"));
    assert.deepEqual(app.overlays.map(({ mod, props }) => [mod, props]), [["workbench-agents", { orderMenu: true }]]);
    assert.equal(panel.focus.overlayKeys, false);
  }));
  delete app.requests["agents.sort"];
  storage.delete("workbench-spaces.sessions-folded");
});

await test("Next waiting opens the group that hides its target", () => {
  storage.set("workbench-spaces.sessions-folded", JSON.stringify(["group-status-blocked"]));
  return sessionsPanel([agent("Work", main, { status: "working", active: true }), agent("Help", setup, { status: "blocked" })], [], ({ draw, click }) => {
    setView("sessions");
    assert.equal(listOf(draw()).kids.length, 1);
    click(getRow(draw(), "waiting"));
    assert.equal(listOf(draw()).kids.length, 2);
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Help-p0" }]]);
  }).finally(() => storage.delete("workbench-spaces.sessions-folded"));
});

await test("Sessions and Spaces keep separate scroll positions and last keyboard rows", () => {
  const list = Array.from({ length: 100 }, (_, i) => agent(`Task ${i}`, main, { active: i === 60, status: "working" }));
  return sessionsPanel(list, [], ({ panel, cx, draw, click, key, tabTo, tick }) => {
    const spaces = draw(), tree = getRow(spaces, "spaces-list").scroll;
    assert.equal(tree.at, 62);
    panel.focusCommand();
    tabTo(getRow(spaces, "session-Task 21-p0"));
    draw();
    setView("sessions");
    const results = listOf(draw());
    assert.notEqual(results.scroll, tree);
    assert.equal(results.scroll.at, 61, "one line is the heading");
    assert.equal(tree.at, 23);
    results.scroll.y = 44 * 30;
    results.wheel({}, cx);
    tick(16);
    const rows = listOf(draw()).kids;
    assert.equal(rows.length, 100);
    assert.ok(images(rows[30]).length && !images(rows[55]).length);
    assert.ok(rows.every((row) => row.tabIndex === 0 && row.height === 44));
    tabTo(rows[89]);
    key(rows[89], "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Task 89-p0" }]]);
    draw();
    setView("spaces");
    assert.equal(results.scroll.at, 90);
    delete results.scroll.at;
    delete tree.at;
    const back = draw();
    assert.equal(getRow(back, "spaces-list").scroll, tree);
    assert.equal(tree.at, undefined);
    panel.focusCommand();
    assert.ok(getRow(back, "session-Task 21-p0").focusHandle.is_focused());
    setView("sessions");
    const again = listOf(draw());
    assert.equal(again.scroll, results.scroll);
    assert.equal(again.scroll.at, undefined);
    panel.focusCommand();
    assert.ok(again.kids[89].focusHandle.is_focused());
  });
});

await test("a stale Sessions click or Enter cannot open a moved, replaced or resumed result", async () => {
  for (const change of ["exit", "resume", "reparent", "checkout", "pane", "terminal"]) {
    const lead = agent("Lead", main, { status: "working" });
    const kept = agent("Kept", main, { status: "done" });
    kept.ps[0].title = "Lead";
    const worker = { address: "Kept-t0", parent: "Lead-t0", state: "live", status: "done" };
    const list = [lead, kept, agent("Other", main, { status: "working" })];
    await sessionsPanel(list, [worker], ({ draw, key, click }) => {
      setView("sessions");
      const stale = listOf(draw()).kids[0];
      assert.match(stale.label, /Done/);
      stale.focusHandle.focus();
      if (change === "exit") { worker.state = "exited"; list.splice(1, 1); }
      if (change === "resume") kept.ps[0].status = worker.status = "working";
      if (change === "reparent") worker.parent = "Other-t0";
      if (change === "checkout") kept.ps[0].cwd = feat;
      if (change === "pane") kept.ps[0].pane = "different";
      if (change === "terminal") kept.ps[0].terminal = "different";
      click(stale);
      key(stale, "enter");
      assert.deepEqual(app.runs.filter(([name]) => name !== "space.move"), [], change); // a draw can move a space
    });
  }
});

await test("a replacement process invalidates a Sessions row even without an agent timestamp", () => {
  const work = agent("Work", main, { status: "working" });
  const raw = { address: "Work-t0", state: "live", status: "working", foreground: { pid: 100 } };
  return sessionsPanel([work], [raw], ({ draw, click, key }) => {
    setView("sessions");
    const stale = listOf(draw()).kids[0];
    stale.focusHandle.focus();
    raw.foreground.pid = 101;
    click(stale);
    key(stale, "enter");
    assert.deepEqual(app.runs, []);
    click(listOf(draw()).kids[0]);
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Work-p0" }]]);
  });
});

await test("a new tool or turn on the same terminal invalidates a running result", async () => {
  const work = agent("Work", main, { status: "working" });
  const report = { address: "Work-t0", status: "working", since: Date.now() - 5000 };
  await withStandIn("agents", () => [report], () => sessionsPanel([work], [], ({ draw, click, key }) => {
    setView("sessions");
    const stale = listOf(draw()).kids[0];
    stale.focusHandle.focus();
    work.ps[0].program = { agent: true, key: "codex", name: "Codex" };
    click(stale);
    key(stale, "enter");
    const current = listOf(draw()).kids[0];
    current.focusHandle.focus();
    report.since += 1000;
    click(current);
    key(current, "enter");
    assert.deepEqual(app.runs, []);
  }));
});

await test("Sessions filters show live counts, keep their choice and reject results hidden before activation", () => {
  const work = agent("Work", main, { status: "working", active: true });
  const done = agent("Done", feat, { status: "idle" });
  const child = { address: "child", name: "Help", parent: "Work-t0", state: "live", status: "blocked" };
  return sessionsPanel([work, done], [child, { address: "Done-t0", state: "live", status: "done" }], ({ draw, click, key, blur }) => {
    const before = [...storage];
    setView("sessions");
    const tree = draw(460);
    assert.deepEqual(getRow(tree, "session-filter").kids.map((tab) => tab.flat(Infinity)), [
      ["All 3"], ["Needs you 1"], ["Working 1"], ["Done 0"], ["Idle 1"],
    ]);
    const stale = listOf(tree).kids[1];
    click(tab(tree, "blocked"));
    stale.focusHandle.focus();
    click(stale);
    key(stale, "enter");
    assert.deepEqual(app.runs, []);
    assert.deepEqual(listOf(draw()).kids.map((x) => x.flat(Infinity)[0]), ["Help"]);
    key(getRow(draw(), "session-filter-list"), "right");
    assert.equal(tab(draw(), "running").selected, true);
    setView("spaces");
    assert.equal(getRow(draw(), "session-filter-list"), undefined);
    setView("sessions");
    assert.equal(tab(draw(), "running").selected, true);
    assert.deepEqual([...storage], before);
    child.status = "working";
    assert.deepEqual(tab(draw(), "running").flat(Infinity), ["Working 2"]);
    click(tab(draw(), "blocked"));
    const empty = draw();
    assert.equal(tab(empty, "blocked").selected, true);
    assert.deepEqual(getRow(empty, "list-empty").flat(Infinity), ["No sessions need you", "2 working · 1 idle", "Show all sessions"]);
    blur(); // the button has the keyboard, and goes away
    click(getRow(empty, "show-all"));
    assert.ok(getRow(draw(), "session-filter-list").focusHandle.is_focused());
    assert.equal(tab(draw(), "all").selected, true);
    assert.equal(listOf(draw()).kids.length, 3);
  });
});

await test("filtering out the active pane preserves the last keyboard row in Sessions", () => {
  const list = ["A", "B", "C"].map((id) => agent(id, main, { active: id === "A", status: "working" }));
  return sessionsPanel(list, [], ({ draw, click, tabTo, panel }) => {
    setView("sessions");
    click(tab(draw(), "running"));
    const rows = listOf(draw()).kids;
    panel.focusCommand();
    tabTo(rows[2]);
    draw();
    list[0].ps[0].status = "blocked";
    setView("spaces");
    draw();
    setView("sessions");
    const remaining = listOf(draw()).kids;
    panel.focusCommand();
    assert.ok(remaining[1].focusHandle.is_focused(), "return to C");
  });
});

await test("the arrows go over the filters, also twice before the next draw, and modified arrows stay with the window", () =>
  sessionsPanel([], [], ({ draw, key, cx }) => {
    setView("sessions");
    const filters = getRow(draw(), "session-filter-list");
    filters.keyDown({ key: "right", keystroke: "cmd-right" }, cx);
    assert.equal(tab(draw(), "all").selected, true);
    key(filters, "right");
    key(filters, "right");
    assert.equal(tab(draw(), "running").selected, true);
  }));

await test("an overlay opened from the pane leaves focus there when the Sessions filter is empty", () =>
  sessionsPanel([agent("Work", main, { status: "working", active: true })], [], ({ panel, draw, click, blur }) => {
    setView("sessions");
    click(tab(draw(), "blocked"));
    blur();
    const filter = getRow(draw(), "session-filter-list").focusHandle;
    panel.showOverlay(accountsPopup());
    panel.focusCommand();
    assert.equal(filter.is_focused(), false, "closing Accounts keeps the pane's keyboard");
    panel.focusCommand();
    assert.equal(filter.is_focused(), true, "pane navigation can still enter an empty list");
  }));

await test("switching between equal-sized filters paints the start after a long scroll", () => {
  const list = Array.from({ length: 80 }, (_, i) => agent(`Task ${i}`, main, { status: i < 40 ? "blocked" : "working" }));
  return sessionsPanel(list, [], ({ draw, click, key, tick, cx }) => {
    setView("sessions");
    click(tab(draw(), "blocked"));
    const blocked = listOf(draw());
    blocked.scroll.y = 48 * 30;
    blocked.wheel({}, cx);
    tick(16);
    tick(16);
    key(getRow(draw(), "session-filter-list"), "right");
    const running = listOf(draw());
    assert.equal(running.scroll.at, 0);
    running.scroll.y = 0;
    tick(16);
    assert.ok(listOf(draw()).kids[0].flat(Infinity).includes("Task 40"));
  });
});

await test("a narrow sidebar has the filters in a menu, which Escape cancels, and a wide one keeps the choice", () => {
  const list = [agent("Work", main, { status: "working" }), agent("Help", setup, { status: "blocked" })];
  return sessionsPanel(list, [], ({ draw, click, key }) => {
    setView("sessions");
    const compact = draw(439), picker = (width) => getRow(draw(width), "session-picker"), menu = () => getRow(draw(), "menu-session-picker"), items = () => getRow(menu(), "menu-items").kids;
    const press = (name) => key(getRow(menu(), "popup-menu"), name), marked = () => items().find((el) => el.highlight === true).label;
    assert.equal(getRow(compact, "session-filter"), undefined);
    assert.deepEqual(picker().flat(Infinity).filter((x) => typeof x === "string"), ["All 2"]);
    assert.match(getRow(compact, "waiting").label, /^Go to next waiting \(1 needs you\)$/);
    click(picker(268));
    assert.deepEqual(items().map((el) => el.label), ["All, chosen, 2", "Needs you, 1", "Working, 1", "Done, 0", "Idle, 0"]);
    press("down");
    assert.equal(marked(), "Needs you, 1");
    press("escape");
    assert.equal(menu(), undefined);
    assert.ok(picker().focusHandle.is_focused());
    click(picker());
    press("tab");
    assert.equal(menu(), undefined, "no menu stays open without the keyboard");
    key(picker(), "down");
    press("up");
    press("enter");
    assert.deepEqual([menu(), picker(200).flat(Infinity).find((x) => typeof x === "string")], [undefined, "Idle 0"]);
    click(picker());
    assert.equal(marked(), "Idle, chosen, 0", "it opens on the choice");
    click(items()[2]);
    assert.equal(tab(draw(460), "running").selected, true);
    assert.deepEqual(app.runs, []);
  });
});

await test("Next waiting reveals a hidden child in All, and a target that its filter shows keeps the filter", () => {
  const list = [agent("Work", main, { active: true, status: "working" }), agent("Unread", setup, { status: "done" })];
  const child = { address: "child", parent: "Work-t0", name: "Help", state: "live", status: "blocked" };
  return sessionsPanel(list, [child, { address: "Unread-t0", state: "live", status: "idle" }], ({ draw, click }) => {
    setView("sessions");
    click(tab(draw(), "running"));
    click(getRow(draw(), "waiting"));
    let tree = draw();
    assert.equal(tab(tree, "all").selected, true);
    assert.equal(listOf(tree).scroll.at, 1, "below its heading");
    assert.deepEqual(app.runs, [["terminal.peek", { terminal: "child" }]]);
    child.status = "working";
    click(tab(draw(), "completed"));
    click(getRow(draw(), "waiting"));
    assert.equal(tab(draw(), "completed").selected, true);
    click(tab(draw(), "all"));
    tree = draw();
    assert.deepEqual(tab(tree, "completed").flat(Infinity), ["Done 1"]);
    assert.deepEqual(listOf(tree).kids.map((row) => row.flat(Infinity).at(-1)), ["Done", "Working", "Working"]);
    assert.deepEqual(app.runs.at(-1), ["pane.focus", { pane: "Unread-p0" }]);
    child.status = "blocked";
    click(tab(draw(), "blocked"));
    click(getRow(draw(), "waiting"));
    assert.equal(tab(draw(), "blocked").selected, true, "a visible target keeps its filter");
  });
});

await test("a resumed result returns focus to its filter without activating the next same-title result", async () => {
  for (const width of [460, 200]) {
    const first = agent("Check", main, { status: "done" }), second = agent("Other", setup, { status: "done" });
    second.ps[0].title = "Check";
    const raw = { address: "Check-t0", state: "live", status: "done" }, other = { ...raw, address: "Other-t0" };
    await sessionsPanel([first, second], [raw, other], ({ draw, key, click, blur }) => {
      setView("sessions");
      click(tab(draw(), "completed"));
      const tree = draw(width);
      const old = listOf(tree).kids[0];
      old.focusHandle.focus();
      key(tree, "tab");
      draw();
      first.ps[0].status = raw.status = "working";
      key(old, "enter");
      const changed = draw();
      const filter = getRow(changed, width === 460 ? "session-filter-list" : "session-picker");
      assert.ok(filter.focusHandle.is_focused());
      const remaining = listOf(changed).kids;
      assert.deepEqual(remaining.map((row) => row.flat(Infinity)[1]), ["setup › main"]);
      key(remaining[0], "enter");
      assert.deepEqual(getRow(changed, "session-resumed").flat(Infinity), ["Resumed: Check", "aspen › main", "Show working sessions"]);
      blur(); // the button has the keyboard, and goes away
      click(getRow(changed, "show-running"));
      const running = draw(460);
      assert.ok(getRow(running, "session-filter-list").focusHandle.is_focused());
      assert.equal(tab(running, "running").selected, true);
      assert.equal(getRow(running, "session-resumed"), undefined);
      assert.deepEqual(listOf(running).kids.map((row) => row.flat(Infinity)[1]), ["aspen › main"]);
      assert.deepEqual(app.runs, []);
      second.ps[0].status = other.status = "working";
      const top = (frame) => listOf(frame).kids[0].focusHandle;
      top(draw()).focus();
      first.ps[0].status = raw.status = "blocked";
      assert.ok(top(draw(460, (frame) => top(frame).focus())).is_focused(), "a later focus change wins");
    });
  }
});
