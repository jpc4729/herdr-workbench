#!/usr/bin/env node
// The sidebar's header, its Sessions view and the search in it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build, sessionCounts, sessionsIn, waitingIn } from "../../../../herdr-app/mods/spaces/model.js";
import { readyRows } from "../../../../herdr-app/shared/live.js";
import {
  home, appDir, src, bin, main, space, agent, sidebar, run, app, storage, RepoSpaces, context, withStandIn, nodes,
  getRow, frameContext, setup, feat, images, drawPanel,
} from "../../support/spaces-host.mjs";

const { emptySessions } = await import("../../../../herdr-app/mods/spaces/rows.js");
const { LiveAccounts } = await import("../../../../herdr-app/mods/spaces/live-accounts.js");

// The profiles of two Claude accounts, one Codex account with two pools of usage, and one of Grok.
const PROFILES = "claude-default\tclaude-default\nclaude-work\tclaude-work\ncodex-default\tcodex-default\n\tSecond pool\ngrok-default\tgrok-default\n";
const terminal = (address, pid, key, more = {}) => ({ address, state: "live", status: "working", program: { agent: true, key }, foreground: { pid }, ...more });

// Runs `fn` with a helper that knows `records`, and gives it the process IDs of each call.
async function withRecords(records, fn) {
  const calls = [], live = new LiveAccounts(), cx = context();
  let redraws = 0;
  cx.notify = () => { redraws++; };
  const exec = async (command, [isolated, helper, mode, ...pids]) => {
    assert.deepEqual([command, isolated, mode], ["python3", "-I", "accounts"]);
    assert.match(helper, /\/bin\/workbench-sources\.py$/);
    calls.push(pids);
    return { code: 0, stdout: JSON.stringify(Object.fromEntries(pids.filter((pid) => records[pid]).map((pid) => [pid, { account: records[pid], role: "main" }]))) };
  };
  await withStandIn("exec", exec, () => fn({ live, calls, cx, redraws: () => redraws, look: async (list, tsv = PROFILES) => {
    live.refresh(list, cx);
    await cx.settle();
    return list.map(live.names(tsv));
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
    assert.deepEqual(await look([list[4]], "grok-1\tgrok-1"), [null]);
    assert.deepEqual(await look([list[0], list[3]], ""), ["claude-work", "claude-default"], "two live accounts are several without a list");
  }));

await test("a live session and a live worker of each tool give the account if that tool has two", () =>
  withRecords(Object.fromEntries(["claude", "codex", "agy", "grok"].flatMap((tool, i) => [[10 + i, `${tool}-work`], [20 + i, `${tool}-default`]])), async ({ look }) => {
    for (const [i, tool] of ["claude", "codex", "agy", "grok"].entries()) {
      const rows = [terminal(tool, 10 + i, tool), terminal(`${tool}-worker`, 20 + i, tool, { parent: tool }), terminal("own", 30 + i, tool)];
      assert.deepEqual(await look(rows, `${tool}-default\t\n${tool}-work\t\n`), [`${tool}-work`, `${tool}-default`, null], tool);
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
    return { code: 0, stdout: JSON.stringify({ [args[3]]: { account: "claude-work" } }) };
  }, async () => {
    const [a, b] = [terminal("a", 1, "claude"), terminal("b", 2, "claude")];
    live.refresh([a], cx);
    await cx.sleep();
    live.refresh([b], cx);
    first.resolve();
    await cx.settle();
    assert.deepEqual(calls, [["1"], ["2"]]);
    assert.deepEqual([a, b].map(live.names(PROFILES)), [null, null], "the terminal that is gone is forgotten");
    live.refresh([{ ...b, status: "idle" }], cx);
    await cx.settle();
    assert.equal(live.names(PROFILES)(b), "claude-work");
  });
});

test("Sessions keeps a live completion across reads but never treats the unread flag as proof of completion", () => {
  const review = agent("Review", main);
  const raw = { address: "Review-t0", state: "live", status: "done" };
  for (const [status, visible, expected] of [
    ["done", "done", "completed"], ["done", "idle", "completed"], ["working", "working", "running"],
    ["blocked", "blocked", "blocked"], ["idle", "done", "idle"], ["idle", "idle", "idle"], [null, "done", "idle"], [null, null, "idle"],
  ]) {
    raw.status = status;
    review.ps[0].status = visible;
    const report = { address: raw.address, status: visible, since: Date.now() - 6 * 60000 };
    const { items, waiting } = build([review.s], review.ps, [raw], home, appDir, [], [], [report]);
    const choices = sessionsIn(items);
    assert.deepEqual(choices.map(({ state, ageText }) => [state, ageText]), [[expected, visible && "6m"]]);
    const { all, ...others } = sessionCounts(choices);
    assert.deepEqual([all, Object.entries(others).filter(([, n]) => n)], [1, expected === "idle" ? [] : [[expected, 1]]], "an idle agent is only in All");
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
    ["worker", "blocked", "setup › main"], ["Kept", "completed", "aspen › feat/x"],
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

// Paint a second frame after the host gives new rows their keyboard handles.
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
  panel.viewFocus = cx.focus_handle();
  panel.filterFocus = cx.focus_handle();
  const draw = (width = globalThis.sidebarWidth, beforeTick) => {
    globalThis.sidebarWidth = width;
    const frame = panel.render(cx);
    // GPUI drops focus as soon as the focused element unmounts.
    if (focused && ![...nodes(frame)].some((el) => el.focusHandle === focused)) focused = null;
    beforeTick?.(frame);
    tick(0);
    return panel.render(cx);
  };
  const key = (row, key) => row.keyDown({ key, keystroke: key }, cx);
  const click = (row) => row.click(null, cx);
  globalThis.sidebarWidth = 320;
  app.runs = [];
  app.overlays = [];
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => terminals, () =>
      check({ panel, cx, draw, tick, key, click })))));
}

await test("the account is in the tooltip and label of both views, and as text in Sessions where it has room", async () => {
  const list = [agent("Lead", main, { status: "working" }), agent("Other", main, { status: "working" })];
  const live = [
    terminal("Lead-t0", 1, "claude"), terminal("Other-t0", 2, "claude"),
    terminal("worker", 3, "claude", { parent: "Lead-t0" }),
  ];
  await sessionsPanel(list, live, ({ panel, draw }) => {
    panel.accounts.refresh = () => {};
    panel.accounts.names = () => (t) => ({ "Lead-t0": "claude-work", worker: "claude-default" })[t?.address] ?? null;
    const rows = () => [...nodes(draw())].filter((el) => /^(session|sub|result)-/.test(el.id) && /Lead|Other|worker|wb-/.test(el.tip ?? ""));
    const has = (el) => [el.tip, el.label].map((text) => /claude-(work|default)/.exec(text)?.[0]);
    const texts = (el) => el.flat(Infinity).filter((x) => /^claude-/.test(x));
    globalThis.sidebarWidth = 268;
    assert.deepEqual(rows().map(has), [["claude-work", "claude-work"], ["claude-default", "claude-default"], [undefined, undefined]]);
    assert.deepEqual(rows().flatMap(texts), [], "Spaces shows no text");
    panel.sessionsView = true;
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
    panel.sessionsView = true;
    panel.sessionFilter = "running";
    const row = [...nodes(draw())].find((el) => String(el.id).startsWith("result-"));
    panel.openMenu(row.id, cx);
    assert.ok(getRow(draw(), `menu-${row.id}`));
    list[0].ps[0].status = "done";
    draw();
    assert.equal(panel.menu, null, "it must not come back with the next turn");
    list[0].ps[0].status = "working";
    assert.equal(getRow(draw(), `menu-${row.id}`), undefined);

    let asked = 0;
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

await test("Search or run opens one combined popup in either window mode without advertising the palette shortcut", () => {
  const win = { ...mac(), titlebar: "none" };
  return withStandIn("window", () => win, () => sessionsPanel([], [], async ({ draw, click }) => {
    const top = new RepoSpaces();
    // Only the list gets focus handles, timers and command listeners.
    await withStandIn("props", () => ({ part: "top" }), () => top.init({}, {}));
    for (const [platform, fullscreen, inHeader] of [["macos", false, false], ["macos", true, true], ["linux", false, true]]) {
      Object.assign(win, { platform, fullscreen });
      for (const width of [320, 160, 159]) {
        const list = draw(width), header = top.render({});
        assert.equal(Boolean(getRow(list, "repo-search")), !inHeader && width >= 160);
        assert.equal(Boolean(getRow(header, "repo-search")), inHeader && width >= 160);
        if (width < 160) continue;
        const button = getRow(inHeader ? header : list, "repo-search");
        assert.equal(button.label, "Search or run");
        assert.equal(typeof button.ring, "function");
        click(button);
        assert.deepEqual(app.overlays.splice(0), [{ mod: "workbench-start", kind: "popup", width: 420, height: 440, props: { step: "search" } }]);
        assert.deepEqual(app.runs, []);
      }
    }
    top.close();
  }));
});

await test("the header keeps the window buttons clear and folds, restores or hides the sidebar", async () => {
  const win = { ...mac(), titlebar: "none" };
  const top = new RepoSpaces();
  const requests = app.requests;
  app.requests = { layout: "workbench" };
  app.runs = [];
  try {
    await withStandIn("props", () => ({ part: "top" }), () => top.init({}, {}));
    await withStandIn("window", () => win, () => {
      const toggle = (width) => {
        globalThis.sidebarWidth = width;
        return getRow(top.render({}), "sheet-sidebar-toggle");
      };
      const press = (width, label) => {
        const button = toggle(width);
        assert.deepEqual([button.label, button.tip, button.pxSize], [label, label, 26]);
        assert.deepEqual(images(button), ["sidebar"]);
        const cx = { stop_propagation() {} };
        button.click(null, cx);
        return app.runs.splice(0);
      };
      assert.deepEqual(press(365, "Fold sidebar"), [["layout.resize", { id: "sidebar", px: 76 }]]);
      assert.equal(toggle(76), undefined);
      win.titlebar = "system";
      assert.deepEqual(press(76, "Expand sidebar"), [["layout.resize", { id: "sidebar", px: 365 }]]);
      app.sidebarButton = "hide";
      assert.deepEqual(press(199, "Expand sidebar"), [["layout.resize", { id: "sidebar", px: 365 }]]);
      assert.deepEqual(press(200, "Hide sidebar"), [["layout.hide", { id: "sidebar" }], ["layout.show", { id: "sheet-left-margin" }]]);
      win.fullscreen = true;
      assert.equal(toggle(76).label, "Expand sidebar");
    });
    top.close();
  } finally {
    app.requests = requests;
    delete app.sidebarButton;
  }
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
    assert.equal(file, bin + "-search");
    const request = JSON.parse(args[0]);
    calls.push(request);
    const data = request.op === "refresh" ? {} : await query(request);
    return { code: 0, stdout: JSON.stringify(data) };
  };
  return withStandIn("window", mac, () => withStandIn("exec", exec, () => sessionsPanel(list, [], (panel) => {
    const { draw, click } = panel;
    assert.equal(getRow(draw(), "session-search"), undefined);
    click(getRow(draw(), "view-sessions"));
    const input = getRow(draw(), "session-query")?.state;
    assert.ok(input);
    return check({ ...panel, input, calls, results: () => getRow(draw(), "sessions-list") });
  })));
}

await test("Sessions labels its search at both widths, searches after a paste and restores the live scroll and filter", () => {
  const list = Array.from({ length: 40 }, (_, i) => agent("Live " + i, main, { status: "working" }));
  const live = searchHit("live", { state: "running", terminal: "Live 0-t0", role: "assistant", excerpt: "I added tests" });
  const saved = searchHit("saved");
  const query = ({ state }) => ({ rows: state ? [live] : [saved, live], counts: { all: 2, running: 1, blocked: 0, completed: 0 } });
  return searchPanel(query, async ({ draw, cx, click, key, input, calls, results }) => {
    for (const width of [200, 320]) {
      assert.equal(getRow(draw(width), "session-query").label, "Search sessions");
    }
    click(getRow(draw(), "filter-running"));
    const liveList = results(), stale = liveList.kids[0];
    liveList.scroll.y = 24 * 48;
    delete liveList.scroll.at;
    input.edit("   ", cx);
    await cx.settle();
    assert.deepEqual(calls, []);
    const pasted = 'tool:codex "test cases" ✓';
    input.edit(pasted, cx);
    click(stale);
    assert.match(draw().flat(Infinity).join(" "), /Searching/);
    await cx.settle();
    assert.equal(calls[0].q, pasted);
    assert.equal(calls[0].state, "running");
    assert.deepEqual(getRow(draw(), "filter-all").flat(Infinity), ["All", "2"]);
    assert.match(results().kids[0].label, /Working/);
    assert.equal(results().kids.length, 1);
    assert.match(results().kids[0].label, /Assistant.*I added tests/);
    assert.notEqual(results().scroll, liveList.scroll);
    key(getRow(draw(), "session-filters"), "right");
    key(getRow(draw(), "session-filters"), "right");
    await cx.settle();
    assert.equal(calls.at(-1).state, undefined);
    assert.equal(results().kids.length, 2);
    const hit = results().kids[0];
    for (const detail of ["You", "Add test cases", "codex-regular", "aspen", "2 matches", "Saved"]) assert.ok(hit.label.includes(detail), detail);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.overlays, []);
    const oldSort = getRow(draw(), "search-sort"), beforeClear = calls.length;
    click(getRow(draw(200), "clear-search"));
    click(oldSort);
    await cx.settle();
    assert.equal(calls.length, beforeClear, "a queued sort cannot restart a cleared query");
    assert.equal(input.value(), "");
    assert.equal(getRow(draw(320), "filter-running").selected, true);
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
    input.edit("test", cx);
    await cx.settle();
    assert.equal(results().kids.length, 30);
    assert.ok(results().kids[0].highlight);
    assert.equal(results().kids[29].length, 0, "offscreen rows keep a placeholder");
    key(getRow(draw(), "session-search"), "down");
    assert.equal(results().scroll.at, 1);
    assert.ok(results().kids[1].highlight);
    assert.match(getRow(draw(), "search-sort").label, /Best match/);
    click(getRow(draw(), "search-sort"));
    await cx.settle();
    assert.equal(calls.at(-1).sort, "recent");
    assert.ok(results().kids[0].highlight);
    click(getRow(draw(), "search-more"));
    await cx.settle();
    assert.equal(calls.at(-1).offset, 30);
    assert.equal(results().kids.length, 36);
    assert.equal(getRow(draw(), "search-more"), undefined);
    click(getRow(draw(), "repo-search"));
    assert.deepEqual(app.overlays.pop().props, { step: "search" });
    assert.equal(input.value(), "test");
    assert.ok(results().kids[0].highlight);
    input.handlers.submit({}, cx);
    const props = app.overlays.pop().props;
    assert.equal(props.step, "search");
    assert.deepEqual(props.hit, { ...hits[35], key: '["","35"]', machine: "", sourceKey: "35", process: undefined });
    panel.focusCommand();
    assert.equal(input.focused, true);
    assert.ok(results().kids[0].highlight);
    click(results().kids[1]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "34");
    assert.ok(results().kids[1].highlight);
    assert.deepEqual(app.runs, []);
    key(getRow(draw(), "session-search"), "escape");
    assert.equal(input.value(), "");
    assert.ok(getRow(draw(), "sessions-empty"));
    input.edit("test", cx);
    await cx.settle();
    const scroll = results().scroll;
    delete scroll.at;
    input.edit("tests", cx);
    await cx.settle();
    assert.equal(results().scroll.at, 0, "reveal the first match even when a new query returns the same first row");
  });
});

await test("return from Insights restores only the originating sidebar search and requests fresh rows", () => {
  const rows = Array.from({ length: 36 }, (_, i) => searchHit(String(i), {
    time: 50 - i, sessionRevision: "r", turn: "t", anchor: "a", state: "running", terminal: "t" + i,
  }));
  return searchPanel(({ q, offset, limit }) => q === "test" ? searchPage(rows.slice(offset, offset + limit), !offset)
    : searchPage([searchHit("different")]), async ({ panel, draw, cx, click, input, calls, results }) => {
    input.edit(" test ", cx);
    click(getRow(draw(), "filter-running"));
    click(getRow(draw(), "search-sort"));
    await cx.settle();
    click(getRow(draw(), "search-more"));
    await cx.settle();
    const list = results();
    list.scroll.y = 29 * 64;
    click(list.kids[30]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "30");
    panel.search.remember();
    click(getRow(draw(), "repo-search"));
    assert.deepEqual(app.overlays.pop().props, { step: "search" });
    input.edit("other", cx);
    click(getRow(draw(), "filter-all"));
    await cx.settle();
    list.scroll.y = 0;
    click(results().kids[0]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "different");
    click(getRow(draw(), "view-spaces"));
    input.focused = false;
    rows[30].excerpt = "fresh match";
    panel.returnSearch(cx);
    assert.equal(input.value(), " test ");
    assert.equal(input.focused, true);
    assert.doesNotMatch(draw().flat(Infinity).join(" "), /Add test cases/);
    await cx.settle();
    assert.equal(calls.at(-1).offset, 30);
    assert.equal(calls.at(-1).q, "test");
    assert.equal(calls.at(-1).state, "running");
    assert.equal(calls.at(-1).sort, "recent");
    const restored = results();
    assert.equal(restored.kids[30].highlight, true);
    assert.equal(restored.scroll.at, 30, "reveal through row 30 to put row 29 at the top of the 96 px viewport");
    assert.ok(getRow(draw(), "filter-running").selected);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.overlays, []);
  });
});

await test("search reports unavailable and empty history, retries, and ignores stale rows while typing", () => {
  let failed = true;
  return searchPanel(({ q }) => failed ? { error: "History unavailable" } : searchPage(q === "test" ? [searchHit("one")] : []),
    async ({ draw, cx, click, input, results }) => {
      input.edit("test", cx);
      await cx.settle();
      assert.match(draw().flat(Infinity).join(" "), /History unavailable/);
      failed = false;
      click(getRow(draw(), "search-retry"));
      await cx.settle();
      const old = results().kids[0];
      input.edit("missing", cx);
      click(old);
      await cx.settle();
      assert.deepEqual(app.overlays, []);
      assert.match(draw().flat(Infinity).join(" "), /No matches/);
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
    sessionsPanel([lead, kept, other], workers, ({ panel, click, key, draw }) => {
      const before = [...storage];
      panel.folded.add("kit/aspen");
      panel.herds.add("session-Lead-p0");
      const spaces = draw();
      assert.equal(getRow(spaces, "view-spaces").selected, true);
      assert.equal(getRow(spaces, "session-Lead-p0"), undefined);
      click(getRow(spaces, "view-sessions"));
      const tree = draw();
      assert.equal(getRow(tree, "view-sessions").selected, true);
      assert.ok(getRow(tree, "space-accounts") && getRow(tree, "space-new") && getRow(tree, "waiting"));
      assert.match(getRow(tree, "machine-dev").label, /Unavailable/);
      const rows = getRow(tree, "sessions-list").kids;
      assert.deepEqual(rows.map((row) => row.flat(Infinity)), [
        ["Lead", "aspen › main", "Working"], ["Choose", "4m", "aspen › main", "Needs you · Question"],
        ["Kept", "aspen › feat/x", "Done · Read"], ["Other", "setup › main", "Done · Unread"],
      ]);
      assert.equal(rows[0].fillColor, "selected");
      assert.equal(rows[1].tip, rows[1].label);
      for (const text of ["Sub-agent", "Lead", "Choose", "Codex", main, "Needs you · Question", "4m"]) assert.ok(rows[1].label.includes(text), text);
      assert.doesNotMatch(rows[2].label, /Idle/);
      panel.focusCommand();
      assert.ok(rows[0].focusHandle.is_focused());
      rows[1].focusHandle.focus();
      const narrow = getRow(draw(200), "sessions-list").kids[1];
      assert.ok(narrow.flat(Infinity).includes("Question"));
      assert.ok([...nodes(narrow)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(narrow.tip)));
      assert.deepEqual(app.runs, []);
      click(narrow);
      const current = getRow(draw(), "sessions-list").kids;
      current[2].focusHandle.focus();
      key(current[2], "enter");
      click(current[3]);
      assert.deepEqual(app.runs, [
        ["terminal.peek", { terminal: "child" }], ["pane.focus", { pane: "Kept-p0" }], ["pane.focus", { pane: "Other-p0" }],
      ]);
      const rail = draw(199);
      assert.equal(getRow(rail, "view-spaces"), undefined);
      assert.match(getRow(rail, "space-Lead").label, /^1\. Lead/);
      assert.ok(getRow(rail, "waiting").tip.includes("1 unread"));
      assert.equal(getRow(draw(320), "view-sessions").selected, true);
      key(getRow(draw(), "view-switch"), "left");
      assert.equal(getRow(draw(), "view-spaces").selected, true);
      assert.equal(getRow(draw(), "session-Lead-p0"), undefined);
      assert.deepEqual([[...panel.folded], [...panel.herds], [...storage]], [["kit/aspen"], ["session-Lead-p0"], before]);
    })));
});

await test("Sessions and Spaces keep separate scroll positions and last keyboard rows", () => {
  const list = Array.from({ length: 100 }, (_, i) => agent(`Task ${i}`, main, { active: i === 60, status: "working" }));
  return sessionsPanel(list, [], ({ panel, cx, draw, click, key, tick }) => {
    const spaces = draw(), tree = getRow(spaces, "spaces-list").scroll;
    assert.equal(tree.at, 62);
    panel.focusCommand();
    getRow(spaces, "session-Task 21-p0").focusHandle.focus();
    key(spaces, "tab");
    click(getRow(draw(), "view-sessions"));
    const results = getRow(draw(), "sessions-list");
    assert.notEqual(results.scroll, tree);
    assert.equal(results.scroll.at, 60);
    assert.equal(tree.at, 23);
    results.scroll.y = 48 * 30;
    results.wheel({}, cx);
    tick(16);
    const rows = getRow(draw(), "sessions-list").kids;
    assert.equal(rows.length, 100);
    assert.ok(images(rows[30]).length && !images(rows[55]).length);
    assert.ok(rows.every((row) => row.tabIndex === 0 && row.height === 48));
    rows[89].focusHandle.focus();
    key(rows[89], "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Task 89-p0" }]]);
    key(draw(), "tab");
    click(getRow(draw(), "view-spaces"));
    assert.equal(results.scroll.at, 89);
    delete results.scroll.at;
    delete tree.at;
    const back = draw();
    assert.equal(getRow(back, "spaces-list").scroll, tree);
    assert.equal(tree.at, undefined);
    panel.focusCommand();
    assert.ok(getRow(back, "session-Task 21-p0").focusHandle.is_focused());
    key(getRow(draw(), "view-switch"), "right");
    const again = getRow(draw(), "sessions-list");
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
      click(getRow(draw(), "view-sessions"));
      const stale = getRow(draw(), "sessions-list").kids[1];
      stale.focusHandle.focus();
      if (change === "exit") { worker.state = "exited"; list.splice(1, 1); }
      if (change === "resume") kept.ps[0].status = worker.status = "working";
      if (change === "reparent") worker.parent = "Other-t0";
      if (change === "checkout") kept.ps[0].cwd = feat;
      if (change === "pane") kept.ps[0].pane = "different";
      if (change === "terminal") kept.ps[0].terminal = "different";
      click(stale);
      key(stale, "enter");
      assert.deepEqual(app.runs, [], change);
    });
  }
});

await test("a replacement process invalidates a Sessions row even without an agent timestamp", () => {
  const work = agent("Work", main, { status: "working" });
  const raw = { address: "Work-t0", state: "live", status: "working", foreground: { pid: 100 } };
  return sessionsPanel([work], [raw], ({ draw, click, key }) => {
    click(getRow(draw(), "view-sessions"));
    const stale = getRow(draw(), "sessions-list").kids[0];
    stale.focusHandle.focus();
    raw.foreground.pid = 101;
    click(stale);
    key(stale, "enter");
    assert.deepEqual(app.runs, []);
    click(getRow(draw(), "sessions-list").kids[0]);
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Work-p0" }]]);
  });
});

await test("a new tool or turn on the same terminal invalidates a running result", async () => {
  const work = agent("Work", main, { status: "working" });
  const report = { address: "Work-t0", status: "working", since: Date.now() - 5000 };
  await withStandIn("agents", () => [report], () => sessionsPanel([work], [], ({ draw, click, key }) => {
    click(getRow(draw(), "view-sessions"));
    const stale = getRow(draw(), "sessions-list").kids[0];
    stale.focusHandle.focus();
    work.ps[0].program = { agent: true, key: "codex", name: "Codex" };
    click(stale);
    key(stale, "enter");
    const current = getRow(draw(), "sessions-list").kids[0];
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
  return sessionsPanel([work, done], [child, { address: "Done-t0", state: "live", status: "done" }], ({ draw, click, key }) => {
    const before = [...storage];
    click(getRow(draw(), "view-sessions"));
    const tree = draw(320);
    assert.deepEqual(getRow(tree, "session-tabs").kids.map((tab) => tab.flat(Infinity)), [
      ["All", "3"], ["Needs you", "1"], ["Working", "1"], ["Done", "1"],
    ]);
    const stale = getRow(tree, "sessions-list").kids[0];
    click(getRow(tree, "filter-blocked"));
    stale.focusHandle.focus();
    click(stale);
    key(stale, "enter");
    assert.deepEqual(app.runs, []);
    assert.deepEqual(getRow(draw(), "sessions-list").kids.map((x) => x.flat(Infinity)[0]), ["Help"]);
    key(getRow(draw(), "session-filters"), "right");
    assert.equal(getRow(draw(), "filter-running").selected, true);
    click(getRow(draw(), "view-spaces"));
    assert.equal(getRow(draw(), "session-filters"), undefined);
    click(getRow(draw(), "view-sessions"));
    assert.equal(getRow(draw(), "filter-running").selected, true);
    assert.deepEqual([...storage], before);
    child.status = "working";
    assert.deepEqual(getRow(draw(), "filter-running").flat(Infinity), ["Working", "2"]);
    click(getRow(draw(), "filter-blocked"));
    const empty = draw();
    assert.equal(getRow(empty, "filter-blocked").selected, true);
    assert.deepEqual(getRow(empty, "sessions-empty").flat(Infinity), ["No sessions need you", "2 working · 1 done", "Show all sessions"]);
    assert.equal(emptySessions("running", { all: 0, blocked: 0, running: 0, completed: 0 }, {}, () => {}).flat(Infinity)[0], "No working sessions");
    click(getRow(empty, "show-all"));
    assert.equal(getRow(draw(), "filter-all").selected, true);
    assert.equal(getRow(draw(), "sessions-list").kids.length, 3);
  });
});

await test("filtering out the active pane preserves the last keyboard row in Sessions", () => {
  const list = ["A", "B", "C"].map((id) => agent(id, main, { active: id === "A", status: "working" }));
  return sessionsPanel(list, [], ({ draw, click, panel }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-running"));
    const rows = getRow(draw(), "sessions-list").kids;
    panel.focusCommand();
    rows[2].focusHandle.focus();
    draw();
    list[0].ps[0].status = "blocked";
    click(getRow(draw(), "view-spaces"));
    click(getRow(draw(), "view-sessions"));
    const remaining = getRow(draw(), "sessions-list").kids;
    panel.focusCommand();
    assert.ok(remaining[1].focusHandle.is_focused(), "return to C");
  });
});

await test("sidebar tabs handle repeated arrows before repaint and leave modified arrows alone", () =>
  sessionsPanel([], [], ({ draw, key, click, cx }) => {
    const views = getRow(draw(), "view-switch");
    views.keyDown({ key: "right", keystroke: "cmd-right" }, cx);
    assert.equal(getRow(draw(), "view-spaces").selected, true, "leave Cmd-Right to the host");
    const current = getRow(draw(), "view-switch");
    key(current, "right");
    key(current, "left");
    assert.equal(getRow(draw(), "view-spaces").selected, true);
    click(getRow(draw(), "view-sessions"));
    const filters = getRow(draw(), "session-filters");
    key(filters, "right");
    key(filters, "right");
    assert.equal(getRow(draw(), "filter-running").selected, true);
  }));

await test("an overlay opened from the pane leaves focus there when the Sessions filter is empty", () =>
  sessionsPanel([agent("Work", main, { status: "working", active: true })], [], ({ panel, draw, click }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-blocked"));
    const filter = getRow(draw(), "session-filters").focusHandle;
    panel.openAccounts();
    panel.focusCommand();
    assert.equal(filter.is_focused(), false, "closing Accounts keeps the pane's keyboard");
    panel.focusCommand();
    assert.equal(filter.is_focused(), true, "pane navigation can still enter an empty list");
  }));

await test("switching between equal-sized filters paints the start after a long scroll", () => {
  const list = Array.from({ length: 80 }, (_, i) => agent(`Task ${i}`, main, { status: i < 40 ? "blocked" : "working" }));
  return sessionsPanel(list, [], ({ draw, click, key, tick, cx }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-blocked"));
    const blocked = getRow(draw(), "sessions-list");
    blocked.scroll.y = 48 * 30;
    blocked.wheel({}, cx);
    tick(16);
    tick(16);
    key(getRow(draw(), "session-filters"), "right");
    const running = getRow(draw(), "sessions-list");
    assert.equal(running.scroll.at, 0);
    running.scroll.y = 0;
    tick(16);
    assert.ok(getRow(draw(), "sessions-list").kids[0].flat(Infinity).includes("Task 40"));
  });
});

await test("the compact session picker cancels with Escape and survives the numbered rail", () => {
  const list = [agent("Work", main, { status: "working" }), agent("Help", setup, { status: "blocked" })];
  return sessionsPanel(list, [], ({ draw, click, key }) => {
    click(getRow(draw(), "view-sessions"));
    const compact = draw(319);
    assert.equal(getRow(compact, "session-tabs"), undefined);
    assert.deepEqual(getRow(compact, "session-picker").flat(Infinity), ["All", "2"]);
    assert.deepEqual(getRow(compact, "waiting").flat(Infinity), ["Next waiting"]);
    click(getRow(compact, "session-picker"));
    const menu = draw(268);
    assert.deepEqual(getRow(menu, "filter-options").kids.map((row) => row.flat(Infinity)), [
      ["All", "2"], ["Needs you", "1"], ["Working", "1"], ["Done", "0"],
    ]);
    key(getRow(menu, "session-picker"), "down");
    assert.equal(getRow(draw(), "filter-blocked").highlight, true);
    const trigger = getRow(draw(), "session-picker");
    key(trigger, "down");
    key(trigger, "down");
    assert.equal(getRow(draw(), "filter-completed").highlight, true, "repeated keys before repaint");
    key(getRow(draw(), "session-picker"), "escape");
    assert.equal(getRow(draw(), "filter-options"), undefined);
    assert.deepEqual(getRow(draw(), "session-picker").flat(Infinity), ["All", "2"]);
    click(getRow(draw(), "session-picker"));
    key(getRow(draw(), "session-picker"), "up");
    key(getRow(draw(), "session-picker"), "enter");
    const small = draw(200);
    assert.equal(getRow(small, "filter-options"), undefined);
    assert.deepEqual(getRow(small, "session-picker").flat(Infinity), ["Done", "0"]);
    assert.deepEqual(getRow(small, "waiting").flat(Infinity), []);
    assert.deepEqual(images(getRow(small, "waiting")), ["arrow-right"]);
    click(getRow(small, "session-picker"));
    click(getRow(draw(), "filter-running"));
    const rail = draw(199);
    assert.equal(getRow(rail, "session-picker"), undefined);
    assert.match(getRow(rail, "space-Help").label, /^2\. Help/);
    assert.equal(getRow(draw(320), "filter-running").selected, true);
    assert.deepEqual(app.runs, []);
  });
});

await test("Next waiting reveals a hidden child in All and shows an unread result with an idle report only there", () => {
  const list = [agent("Work", main, { active: true, status: "working" }), agent("Unread", setup, { status: "done" })];
  const child = { address: "child", parent: "Work-t0", name: "Help", state: "live", status: "blocked" };
  return sessionsPanel(list, [child, { address: "Unread-t0", state: "live", status: "idle" }], ({ draw, click }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-running"));
    click(getRow(draw(268), "waiting"));
    let tree = draw(320);
    assert.equal(getRow(tree, "filter-all").selected, true);
    assert.equal(getRow(tree, "sessions-list").scroll.at, 1);
    assert.deepEqual(app.runs, [["terminal.peek", { terminal: "child" }]]);
    child.status = "working";
    click(getRow(draw(), "filter-completed"));
    click(getRow(draw(), "waiting"));
    tree = draw();
    assert.equal(getRow(tree, "filter-all").selected, true);
    assert.deepEqual(getRow(tree, "filter-completed").flat(Infinity), ["Done", "0"]);
    assert.deepEqual(getRow(tree, "sessions-list").kids.map((row) => row.flat(Infinity).at(-1)), ["Working", "Working", "Unread"]);
    assert.deepEqual(app.runs.at(-1), ["pane.focus", { pane: "Unread-p0" }]);
    child.status = "blocked";
    click(getRow(draw(), "filter-blocked"));
    click(getRow(draw(), "waiting"));
    assert.equal(getRow(draw(), "filter-blocked").selected, true, "a visible target keeps its filter");
  });
});

await test("a resumed result returns focus to its filter without activating the next same-title result", async () => {
  for (const width of [320, 200]) {
    const first = agent("Check", main, { status: "idle" }), second = agent("Other", setup, { status: "done" });
    second.ps[0].title = "Check";
    const raw = { address: "Check-t0", state: "live", status: "done" };
    await sessionsPanel([first, second], [raw, { address: "Other-t0", state: "live", status: "done" }], ({ draw, key, click }) => {
      click(getRow(draw(), "view-sessions"));
      click(getRow(draw(), "filter-completed"));
      const tree = draw(width);
      const old = getRow(tree, "sessions-list").kids[0];
      old.focusHandle.focus();
      key(tree, "tab");
      draw();
      first.ps[0].status = raw.status = "working";
      key(old, "enter");
      const changed = draw();
      const filter = getRow(changed, width === 320 ? "session-filters" : "session-picker");
      assert.ok(filter.focusHandle.is_focused());
      const remaining = getRow(changed, "sessions-list").kids;
      assert.deepEqual(remaining.map((row) => row.flat(Infinity)[1]), ["setup › main"]);
      key(remaining[0], "enter");
      assert.deepEqual(getRow(changed, "session-resumed").flat(Infinity), ["Check resumed.", "aspen › main", "Show working sessions"]);
      click(getRow(changed, "show-running"));
      const running = draw(320);
      assert.equal(getRow(running, "filter-running").selected, true);
      assert.equal(getRow(running, "session-resumed"), undefined);
      assert.deepEqual(getRow(running, "sessions-list").kids.map((row) => row.flat(Infinity)[1]), ["aspen › main"]);
      assert.deepEqual(app.runs, []);
      getRow(running, "sessions-list").kids[0].focusHandle.focus();
      first.ps[0].status = raw.status = "blocked";
      const moved = draw(320, (frame) => getRow(frame, "view-switch").focusHandle.focus());
      assert.ok(getRow(moved, "view-switch").focusHandle.is_focused(), "a later focus change wins");
    });
  }
});
