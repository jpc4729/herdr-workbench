#!/usr/bin/env node
// The sidebar's rows, order, popups and pins.
import assert from "node:assert/strict";
import { test } from "node:test";
import { accountsScript, startable } from "../../support/accounts.mjs";
import { checkouts, listsCheckouts } from "../../support/projects.mjs";
import {
  home, appDir, aspen, main, agent, sidebar, run, app, storage, context, withStandIn,
  panelOf, nodes, getRow, frameContext, setup, images, drawPanel, assertSpacesIcon, aspenPin, withSpaces, drawn,
} from "../../support/hosts/spaces.mjs";

const { StartData } = await import("../../../../herdr-app/mods/spaces/state/start-data.js");
const { moves } = await import("../../../../herdr-app/mods/spaces/model/order.js");
const { sessionsIn, sessionCounts } = await import("../../../../herdr-app/mods/spaces/model/waiting.js");
const { orderedRows } = await import("../../../../herdr-app/mods/spaces/list/state/rows.js");
const { kidRow, placeRow, repoRow, sessionRow } = await import("../../../../herdr-app/mods/spaces/list/view/spaces.js");
const { accountsPopup } = await import("../../../../herdr-app/shared/window/accounts.js");

await test("a long sidebar draws only the rows near the screen, and keeps the tab stop, label and menu of each other one", async () => {
  const list = Array.from({ length: 200 }, (_, n) => agent(`Task ${n}`, main, { active: n === 150 }));
  const [{ group }] = run(list), [place] = group.places, sessions = place.entries.map((e) => e.id);
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  let focused, height = 78, y = 0, visible = true;
  const requests = [], { cx, tick } = frameContext({ notify() {}, stop_propagation() {}, focus_handle: () => handle(Symbol()) });
  const handle = (id) => ({ is_focused: () => id === focused, focus: () => { focused = id; }, release() {} });
  panel.focus.menuFocus = handle("menu");
  panel.scroll = { offset: () => ({ y }), viewport_size: () => ({ height }), scroll_to_item: (i) => requests.push(i) };
  for (const id of [group.id, place.id, ...sessions]) panel.focus.handles.set(id, handle(id));
  globalThis.sidebarWidth = 300;
  const draw = () => drawn(panel, cx);
  const scroller = (tree) => [...nodes(tree)].find((el) => el.scroll === panel.scroll);
  const paint = (tree, id) => images(getRow(tree, id)).length > 0;
  const scrollTo = (row) => { y = row * 22; scroller(draw()).wheel({}, cx); tick(); return draw(); };
  await withStandIn("home", () => home, () => withStandIn("window", () => ({ visible }), () => withSpaces(list, [], () => {
    let tree = draw();
    assert.ok(images(tree).length < 160, "the first frame is bounded before anything is measured");
    assert.deepEqual(requests, [152], "the shown session comes into view");
    assert.deepEqual(panel.focus.listed, [group.id, place.id, ...sessions]);
    tick();
    tree = scrollTo(150);
    assert.deepEqual([0, 70, 150].map((n) => paint(tree, sessions[n])), [false, false, true]);
    assert.ok(images(tree).length < 40);
    assert.equal(getRow(tree, sessions[70]).tabIndex, 0);
    assert.match(getRow(tree, sessions[70]).label, /Task 70/);

    // A button goes away with the keyboard, so its row is what the sidebar goes back to.
    const more = `button-more-${sessions[70]}`;
    scrollTo(70);
    panel.focus.handles.set(more, handle(more));
    focused = more;
    panel.focus.keyMoved({ keystroke: "tab" }, cx);
    draw(); // shows the button
    draw();
    assert.deepEqual([panel.viewport.focusedRow, panel.viewport.lastFocus], [sessions[70], sessions[70]]);
    panel.focus.keyboard = false;

    focused = sessions[70];
    getRow(scrollTo(70), focused).keyDown({ keystroke: "shift-f10" }, cx);
    assert.ok(getRow(draw(), `menu-${sessions[70]}`));
    tree = scrollTo(0);
    assert.ok(paint(tree, sessions[0]) && getRow(tree, `menu-${sessions[70]}`), "scrolling keeps the open menu");
    panel.closeMenu(cx);

    visible = false;
    y = 90 * 22;
    draw();
    tick();
    visible = true;
    draw();
    tick();
    assert.ok(paint(draw(), sessions[89]), "a window that shows again reads the new position with no wheel event");
  })));
});

test("each session state has its own icon, and a folded checkout or repo shows the most urgent one with its count", () => {
  const states = [
    ["blocked", "message-square-warning"], ["done", "circle-check"], ["working", "activity"], ["idle", "moon"], [null, "circle-help"],
  ];
  const folders = (list) => {
    const panel = drawPanel(), [{ group }] = run(list), [place] = group.places;
    panel.folds.folded = new Set([group.key, place.key]);
    return { panel, place, rows: [repoRow(panel, group, {}), placeRow(panel, place, 1, group.key, {})] };
  };
  const STATES = new Set(states.map(([, glyph]) => glyph)), shown = (row) => images(row).filter((name) => STATES.has(name));
  for (const [status, glyph] of states) {
    const { panel, place, rows } = folders([agent("Review", main, { status })]);
    for (const row of [sessionRow(panel, place.entries[0], place, 2, true, null, {}), ...rows]) {
      assert.deepEqual(shown(row), [glyph]);
      for (const x of [...nodes(row)].filter((x) => typeof x.file === "string" && x.file.includes("workbench-spaces"))) assertSpacesIcon(x.file);
      assert.equal(row.tip.includes("Done, unread"), status === "done");
    }
  }
  const { rows } = folders([agent("A", main, { status: "blocked" }), agent("B", main, { status: "blocked" }), ...["C", "D", "E"].map((id) => agent(id, main, { status: "working" }))]);
  for (const row of rows) assert.deepEqual([shown(row), row.flat(Infinity).filter((x) => /^\d+$/.test(x))], [["message-square-warning"], ["2"]], "of the ones that need the user");
});

test("a row keeps its full title and counts in its tooltip and label, however narrow the sidebar is", () => {
  const title = "Restore the last filter for each workspace | main";
  const workers = Array.from({ length: 100 }, (_, n) => ({
    address: `k${n}`, parent: n ? `k${n - 1}` : `${title}-t0`, name: "Review", state: "live", status: n === 99 ? "error" : "idle",
  }));
  const [{ group }] = run([agent(title, main, { status: "working" }), ...Array.from({ length: 99 }, (_, i) => agent(`s${i}`, main))], workers);
  const [place] = group.places, [e] = place.entries;
  const panel = drawPanel();
  panel.engine.git.set(main, { branch: "main", upstream: "origin/main", ahead: 3, behind: 2, dirty: true });
  Object.assign(panel.engine, { prOf: () => null, net: new Map(), busy: new Map(), failed: new Map([[main, { op: "fetch", error: "no route" }]]), fetched: new Map(),
    actionsOf: () => assert.fail("an idle checkout does not build menu actions during redraw") });
  panel.folds.folded.add(place.key);
  panel.focus.handles.set(e.id, { is_focused: () => true });
  panel.focus.keyboard = true;
  for (const width of [200, 400]) {
    globalThis.sidebarWidth = width;
    drawn(panel, { timer: { after() {} } });
    const row = placeRow(panel, place, 1, group.key, {});
    assert.ok(images(row).includes("triangle-alert"), "a failed fetch shows");
    assert.ok(row.flat(Infinity).includes("1") && row.tip.includes("100 sessions") && row.label.includes("100 sub-agents"));
    const session = sessionRow(panel, e, place, 2, true, null, {});
    assert.ok(session.tip.includes(title) && session.label.includes("100 sub-agents"));
    assert.ok([...nodes(session)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(session.tip)), "the keyboard shows the full detail too");
    const deep = kidRow(panel, e.kids.at(-1), 2, false, {});
    assert.ok(deep.tip.includes("Error") && deep.tip.includes(main));
    assert.ok([...nodes(deep)].length < 24, "only the last few tree lines fit");
  }
});

test("a single drag sends one move even in a long list with offline neighbours", () => {
  for (const size of [17, 200]) {
    const ids = Array.from({ length: size }, (_, i) => "space-" + i);
    const panel = panelOf();
    app.runs = [];
    panel.host.order.follow(ids, [...ids.slice(1), ids[0]]);
    assert.deepEqual(app.runs, [["space.move", { id: ids[0], index: size }]]);
  }
  const order = ["offline", "A", "B", "C", "D", "other"];
  assert.deepEqual(moves(order, ["offline", "B", "C", "D", "A", "other"]), [{ id: "A", index: 5 }]);
});

await test("an offline machine keeps its place in the order while local drag order reaches Herdr", async () => {
  const list = [agent("First", main), agent("Second", setup), agent("stale", "/r", { machine: "dev" }), agent("Last", "/r", { machine: "box" })];
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  storage.set("workbench-spaces.order", JSON.stringify(["repo-kit/setup", "repo-kit/aspen"]));
  app.runs = [];
  await withStandIn("home", () => home, () => withStandIn("machines", () => [{ name: "dev", layout: "unavailable" }], () =>
    withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
      const tree = drawn(panel, { timer: { after() {} } });
      assert.deepEqual(app.runs, [["space.move", { id: "Second", index: 1 }]]);
      assert.equal(getRow(tree, "session-stale-p0"), undefined);
      assert.ok(getRow(tree, "session-Last-p0"));
    }))));
  storage.delete("workbench-spaces.order");
});

await test("the list uses the reports on ready machines and never infers reasons from prose", async () => {
  const local = agent("Install", main, { status: "blocked" });
  const remote = agent("dev/t", "/r", { machine: "dev", status: "done" });
  const slots = [{ name: null, layout: "ready" }, { name: "dev", layout: "loading" }];
  const raw = { address: "Install-t0", state: "live", report: { state: "blocked", kind: "auth", message: "Rate limit. Retry in 10s" } };
  const jobs = [raw, { address: "dev/helper", parent: raw.address, status: "error", state: "live" }];
  const report = { address: raw.address, since: Date.now() - 47 * 60000, status: "blocked" };
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  const draw = (w) => { globalThis.sidebarWidth = w; return drawn(panel, { timer: { after() {} } }); };
  await withStandIn("machines", () => slots, () => withStandIn("agents", () => [report], () =>
    withStandIn("spaces", () => [local.s, remote.s], () => withStandIn("panes", () => [...local.ps, ...remote.ps], () =>
      withStandIn("terminals", () => jobs, () => {
        for (const [kind, expected] of [["auth", "Sign-in required"], ["permission", "Permission needed"], ["question", "Question"], ["retry", ""]]) {
          raw.report.kind = kind;
          const row = getRow(draw(268), "session-Install-p0");
          assert.ok(row.tip.includes(expected) && row.label.includes("47m"));
          assert.doesNotMatch(row.tip, /Rate limit|Retry/);
        }
        report.since = null;
        for (const layout of ["loading", "unavailable", "ready"]) {
          slots[1].layout = layout;
          const tree = draw(200), waits = layout === "ready" ? "2 need you" : "1 needs you";
          assert.doesNotMatch(getRow(tree, "session-Install-p0").label, /47m|<1m/);
          const machine = getRow(tree, "machine-dev");
          assert.equal(Boolean(machine), layout !== "ready");
          if (machine) assert.match(machine.label, layout === "loading" ? /dev.*Loading/ : /^dev, Offline\. .*Settings/);
          assert.equal(Boolean(getRow(tree, "session-dev/t-p0")), layout === "ready");
          assert.ok(getRow(tree, "waiting").flat(Infinity).join(" ").includes(waits));
          assert.ok(getRow(tree, "waiting").tip.includes(waits));
        }
        local.ps[0].status = "working";
        raw.report.kind = "question";
        const full = draw(300);
        assert.doesNotMatch(getRow(full, "session-Install-p0").label, /Question/);
        assert.deepEqual(images(getRow(full, "waiting")), ["message-square-warning", "circle-check", "arrow-right"]);
      })))));
});

await test("a click on a computer that is offline opens the computers in Settings", () =>
  withStandIn("machines", () => [{ name: null, layout: "ready" }, { name: "dev", layout: "unavailable" }], () => withSpaces([agent("A", main)], [], () => {
    const panel = drawPanel();
    panel.sessions.refresh = () => {};
    app.runs = [];
    const row = getRow(drawn(panel, { timer: { after() {} } }), "machine-dev");
    row.click({}, {});
    panel.focus.handles.set("machine-dev", { is_focused: () => true });
    getRow(drawn(panel, { timer: { after() {} } }), "machine-dev").keyDown({ keystroke: "enter" }, { stop_propagation() {} });
    assert.deepEqual(app.runs, Array(2).fill(["app.settings", { section: "machines" }]));
  })));

await test("an empty Spaces says how to start, and only once this computer is known", () => {
  const slots = [{ name: null, layout: "loading" }];
  return withStandIn("machines", () => slots, () => withSpaces([], [], () => {
    const panel = drawPanel(), draw = () => getRow(drawn(panel, { timer: { after() {} } }), "list-empty");
    panel.sessions.refresh = () => {};
    app.runs = [];
    assert.equal(draw(), undefined);
    slots[0].layout = "ready";
    assert.deepEqual(draw().flat(Infinity), ["No spaces open", "Start a session in a repo or a folder.", "New session…"]);
    getRow(draw(), "first-session").click({}, {});
    assert.deepEqual(app.runs.map(([name]) => name), ["workbench-spaces.new"]);
  }));
});

await test("the last row comes into view with the space below it", () => {
  const list = [agent("A", main), agent("B", main, { active: true })];
  return withSpaces(list, [], () => {
    const panel = drawPanel();
    panel.sessions.refresh = () => {};
    panel.scroll.scroll_to_item = (at) => { panel.scroll.at = at; };
    const rows = getRow(drawn(panel, { timer: { after() {} } }), "spaces-list").kids;
    assert.equal(rows.at(-2).id, "session-B-p0");
    assert.equal(panel.scroll.at, rows.length - 1);
  });
});

test("four sessions and three sub-agents stay counted at every fold, even with history open", () => {
  const branch = "feat/saved-filters";
  const checkout = `${aspen}/feat-saved-filters`;
  const review = agent("Review settings", main, { status: "done" });
  const sessions = [
    agent("Restore search", main, { status: "working" }), review,
    agent("Fix keyboard focus", checkout, { branch, status: "idle" }),
    agent("Add pinned filters", checkout, { branch, status: "working" }),
  ];
  const request = { address: "migration", parent: "fixtures", state: "live", name: "Approve migration", status: "error" };
  const workers = [
    request,
    { address: "fixtures", parent: "Restore search-t0", state: "live", name: "Check fixtures", status: "working" },
    { address: "types", parent: "Restore search-t0", state: "live", name: "Check type names", status: "done" },
    { address: "old", parent: "fixtures", state: "exited", status: "error" },
  ];
  for (const [raw, read, winner, blocked, done, working, idle] of [
    ["error", "done", "blocked", 1, 1, 3, 2],
    ["working", "done", "done", 0, 1, 4, 2],
    ["working", "idle", "working", 0, 0, 4, 3],
  ]) {
    request.status = raw;
    review.ps[0].status = read;
    const { items, waiting } = sidebar(sessions, workers);
    const { group } = items[0];
    const [primary, other] = group.places;
    const lead = primary.entries[0];
    assert.deepEqual(lead.kids.map((k) => [k.title, k.depth]), [["Check fixtures", 0], ["Approve migration", 1], ["Check type names", 0]]);
    assert.deepEqual([lead.status, lead.kidStatus], ["working", raw === "error" ? "blocked" : "working"]);
    const panel = Object.assign(panelOf(), { agents: [] });
    panel.host.engine = { git: new Map() };
    for (const [folded, hidden, length] of [[[], [], 10], [[], [lead.id], 7], [[primary.key, other.key], [], 3], [[group.key], [], 1]]) {
      panel.folds.folded = new Set(folded);
      panel.folds.herds = new Set(hidden);
      const { out } = orderedRows(items, panel.folds, null);
      assert.equal(out.length, length);
      assert.deepEqual([group.count, group.subagents, group.status], [4, 3, winner]);
      assert.deepEqual(group.places.map((p) => [p.count, p.subagents, p.status]), [[2, 3, winner], [2, 0, "working"]]);
      assert.deepEqual(group.totals, { blocked, done, working, idle, unreported: 0 });
      assert.deepEqual(waiting, [["blocked", blocked], ["done", done]].filter(([, n]) => n));
      const choices = sessionsIn(items);
      assert.deepEqual(sessionCounts(choices), { all: 7, blocked, running: working, completed: done, idle });
      assert.deepEqual(choices.map(({ row, state }) => [row.title, state]), [
        ["Restore search", "running"], ["Check fixtures", "running"], ["Approve migration", raw === "error" ? "blocked" : "running"],
        ["Check type names", "idle"], ["Review settings", done ? "completed" : "idle"], ["Fix keyboard focus", "idle"], ["Add pinned filters", "running"],
      ]);
    }
  }
});

test("a chip counts the sub-agents in the state of its icon and names the others", () => {
  const chip = (open, ...statuses) => {
    const [place] = run([agent("Lead", main)], statuses.map((status, i) => ({ address: `w${i}`, parent: "Lead-t0", state: "live", status })))[0].group.places;
    const row = getRow(sessionRow(panelOf(), place.entries[0], place, 0, open, null, {}), "kids-session-Lead-p0");
    assert.equal(row.tip, row.label);
    return [images(row)[0], row.flat(Infinity).filter((x) => typeof x === "string"), row.label];
  };
  assert.deepEqual(chip(true, "blocked", "working"), ["message-square-warning", ["1"], "Hide 2 sub-agents: 1 needs you, 1 working"]);
  assert.deepEqual(chip(false, "working", "working", undefined), ["activity", ["2"], "Show 3 sub-agents: 2 working, 1 unreported"]);
});

test("a repo that stays in the list shows one pin, with sessions and without them", () => {
  const panel = drawPanel(), pins = (row) => images(row).filter((name) => name === "pin").length;
  const live = run([agent("A", main)])[0].group, idle = sidebar([], [], [], [aspenPin]).items[0].group;
  panel.focus.keyboard = false;
  assert.equal(pins(repoRow(panel, live, {})), 0);
  assert.doesNotMatch(repoRow(panel, live, {}).label, /Stays in the list/);
  panel.startData.pins = [aspenPin];
  assert.deepEqual([pins(repoRow(panel, live, {})), pins(repoRow(panel, idle, {}))], [1, 1]);
  for (const visible of [true, false]) assert.match(repoRow(panel, live, {}, visible).label, /Stays in the list/);
});

test("a session hides a matching branch suffix but keeps its full title on hover", () => {
  const title = "Review | feature | main";
  const [place] = run([agent(title, main)])[0].group.places;
  const row = sessionRow(panelOf(), place.entries[0], place, 0, false, null, {});
  assert.equal(row.flat(Infinity).at(-1), "Review | feature");
  assert.ok(row.tip.includes(title) && row.tip.includes(main) && row.tip.includes("Claude Code") && row.tip.includes("Unreported"));
});

test("Spaces fits the start picker and dialogs to the zoomed window without stretching smaller dialogs", () => {
  const panel = drawPanel();
  panel.host.engine.questions = { copyId: "c1" };
  app.viewport = { width: 780, height: 620 };
  app.zoom = 2;
  app.overlays = [];
  try {
    panel.openStart({});
    panel.showOverlay(accountsPopup());
    panel.showOverlay({ mod: "workbench-confirm", kind: "dialog", width: 460, height: 210 });
    assert.deepEqual(app.overlays.map(({ mod, width, height }) => [mod, width, height]), [
      ["workbench-start", 374, 294], ["workbench-accounts", 374, 294], ["workbench-confirm", 374, 210],
    ]);
  } finally {
    delete app.viewport;
    delete app.zoom;
    app.overlays = [];
  }
});

await test("after an overlay closes, the keyboard goes to the row only if a row had it when the sidebar opened that overlay", async () => {
  let rowHas = false, focusCalls = 0;
  const panel = panelOf();
  panel.focus.listed = ["repo-x"];
  panel.focus.handles.set("repo-x", { is_focused: () => rowHas, focus() { focusCalls++; } });
  panel.focusCommand();
  assert.equal(focusCalls, 1, "pane navigation");
  const overlays = [() => panel.openStart({}), () => panel.showOverlay(accountsPopup()), () => panel.engine.showOverlay({ mod: "workbench-confirm" })];
  for (const [i, open] of overlays.entries()) {
    for (const had of [false, true]) {
      rowHas = had;
      const before = focusCalls;
      open();
      panel.focusCommand();
      assert.equal(focusCalls - before, had ? 1 : 0, `overlay ${i}, opened while ${had ? "a row" : "nothing here"} had the keyboard`);
      panel.focusCommand();
      assert.equal(focusCalls - before, had ? 2 : 1, `pane navigation after overlay ${i}`);
    }
  }
});

await test("every popup the sidebar opens gets the open folders, the sessions, the busy agents and the engine's copy", async () => {
  app.home = home;
  app.overlays = [];
  const list = [agent("Lead", main, { status: "working" })];
  await withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
    const panel = panelOf();
    panel.host.engine = { questions: { copyId: "c1" } };
    panel.openStart({ repo: "kit/aspen", path: main, step: "branch" });
  }));
  assert.deepEqual(app.overlays, [{
    mod: "workbench-start", kind: "popup", width: 420, height: 440,
    props: {
      repo: "kit/aspen", path: main, step: "branch", open: [main],
      sessions: [{ path: main, title: "Lead", status: "working", pane: "Lead-p0", space: "Lead" }],
      busy: [{ path: main, cwd: main, status: "working", title: "Lead", program: "Claude Code", terminal: "Lead-t0" }],
      engine: "c1",
    },
  }]);
});

await test("Start and Spaces keep a pin in the same file", async () => {
  const { Steps } = await import("../../../../herdr-app/mods/start/state/steps.js");
  const previous = { ...app };
  const repo = { key: "kit/aspen", label: "aspen", path: main, pinned: false };
  let pins = null;
  const exec = async (command, args) => {
    assert.ok(listsCheckouts(command, args), command);
    return checkouts("kit/aspen/main", "kit/setup/main");
  };
  const write = async (_path, text, expected) => {
    assert.equal(expected, pins);
    pins = text;
  };
  await withStandIn("exec", exec, () => withStandIn("readTextFile", async () => pins, () => withStandIn("writeTextFile", write, async () => {
    Object.assign(app, { home, requests: {}, notes: [] });
    const cx = context(), startData = new StartData();
    const popup = new Steps({}, { focus() {} });
    popup.reads.repoOrder = [repo];
    popup.reads.lists.repos = [repo];
    popup.updateChoices();
    popup.marks.togglePin(repo, cx);
    await cx.settle();
    assert.equal(popup.rows[0].repo.pinned, true);
    assert.ok(app.requests["workbench-start.pinsChanged"]);
    startData.refreshPins(cx);
    await cx.settle();
    assert.deepEqual(startData.pins, [{ ...repo, pinned: true }]);
    assert.equal(pins, "kit/aspen\n");
    startData.toggleKept(repo.key, true, cx);
    await cx.settle();
    assert.deepEqual(app.notes, []);
    assert.deepEqual([startData.pins, pins], [[], ""]);
  })));
  Object.assign(app, previous);
});

await test("the sidebar reads the accounts ahead for the popup, and draws again only if there are others", async () => {
  const startData = new StartData(), cx = context(), calls = [];
  let redraws = 0, accounts = [startable("claude-1", 10)];
  cx.notify = () => { redraws++; };
  await withStandIn("exec", async (command, args) => {
    calls.push([command, ...args]);
    return accountsScript(args.slice(2), { accounts });
  }, async () => {
    const read = async () => {
      startData.preloadProfiles(cx);
      startData.preloadProfiles(cx);
      await cx.settle();
      const { freshProfiles } = startData;
      startData.profilesAt -= 30_000;
      return [freshProfiles?.rows.map((row) => row.fiveHour), startData.accountIds, startData.freshProfiles, redraws];
    };
    assert.deepEqual(await read(), [[10], ["claude-1"], null, 1]);
    assert.deepEqual(calls, [["/usr/bin/python3", "-ISB", `${appDir}/mods/workbench-accounts/scripts/accounts.py`, "profiles", appDir]], "one read at a time");
    accounts = [startable("claude-1", 20)];
    assert.deepEqual(await read(), [[20], ["claude-1"], null, 1], "new usage alone changes no row");
    accounts = [startable("claude-1"), startable("claude-2")];
    assert.deepEqual((await read()).slice(1), [["claude-1", "claude-2"], null, 2]);
    accounts = { code: 1, stdout: "", stderr: "workbench: no" };
    assert.deepEqual(await read(), [undefined, [], null, 2]);
  });
});
