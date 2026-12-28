#!/usr/bin/env node
// The sidebar's rows, order, popups and pins.
import assert from "node:assert/strict";
import { pinnedRepos, moves, sessionsIn, sessionCounts, savedSessions, liveSessionKey } from "../../herdr-app/mods/repo-spaces/model.js";
import { orderedRows } from "../../herdr-app/mods/repo-spaces/outline.js";
import { sidebarLayout } from "../../herdr-app/mods/repo-spaces/menus.js";
import {
  home, appDir, src, bin, aspen, main, space, agent, sidebar, run, cases, test, app, storage, RepoSpaces, context, withStandIn, testAsync,
  panelOf, nodes, getRow, frameContext, setup, images, drawPanel, assertSpacesIcon, aspenPin, setupPin,
} from "./support/repo-spaces-host.mjs";

const { StartData } = await import("../../herdr-app/mods/repo-spaces/start-data.js");

await testAsync("a long sidebar keeps all tab stops, labels, menus and saved tracking while only drawing nearby rows", async () => {
  const list = Array.from({ length: 200 }, (_, n) => agent(`Task ${n}`, main, { active: n === 150 }));
  list.push(agent("Another", setup));
  const [{ group }, { group: last }] = run(list);
  const panel = drawPanel();
  panel.agents = [];
  panel.sessions.refresh = () => { panel.sessions.staleAt = Infinity; };
  const place = group.places[0];
  panel.eyes.add(place.key);
  const saved = savedSessions(`x\t0194\tcodex\tcodex-default\t5m\t${main}\tHistory`);
  panel.sessions.saved.set(place.key, { list: saved, at: Date.now(), live: liveSessionKey(place.entries) });
  panel.folded.add(last.key);
  let focused, reads = 0, notifications = 0, height = 78, y = 0, visible = true;
  const requests = [];
  const { cx, tick } = frameContext({
    notify() { notifications++; }, stop_propagation() {},
    focus_handle: () => handle(Symbol()),
  });
  const handle = (id) => ({ is_focused: () => id === focused, focus: () => { focused = id; }, release() {} });
  panel.focus.menuFocus = handle("menu");
  panel.scroll = { offset: () => ({ y }), viewport_size: () => ({ height }), scroll_to_item: (i) => requests.push(i) };
  const sessions = place.entries.map((e) => e.id);
  const keys = [group.id, place.id, ...sessions, `saved-${place.key}-codex-default-0194`, last.id, `summary-${last.id}`];
  for (const id of keys) panel.focus.handles.set(id, handle(id));
  app.zoom = 1.5;
  const draw = () => panel.render(cx);
  const scroller = (tree) => [...nodes(tree)].find((el) => el.scroll === panel.scroll);
  const paint = (tree, id) => images(getRow(tree, id)).length > 0;
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("window", () => ({ visible }), () =>
      withStandIn("layout", () => { reads++; return { children: [{ id: "sidebar", size: { px: 300 } }] }; }, () => {
        let tree = draw();
        assert.ok(images(tree).length < 110, "the first frame bounds row contents before measuring");
        assert.deepEqual(requests, [152]);
        assert.equal(scroller(tree).length, 204);
        assert.deepEqual(panel.focus.listed, keys);
        assert.ok(Number.isFinite(panel.sessions.staleAt));
        assert.equal(getRow(tree, sessions[70]).tabIndex, 0);
        assert.match(getRow(tree, sessions[70]).label, /Task 70/);
        assert.match(getRow(tree, keys.at(-1)).label, /Show waiting/);
        assert.ok(!paint(tree, sessions[70]));
        tree.resize({ width: 450 }, cx);
        y = 150 * 26;
        scroller(tree).resize({ height: 117 }, cx);
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[150]));
        assert.ok(!paint(tree, sessions[0]));
        assert.ok(images(tree).length < 40);
        assert.equal(reads, 1);
        assert.deepEqual(requests, [152]);
        const before = notifications;
        scroller(tree).hovered(true, cx);
        tick();
        assert.equal(notifications, before, "unchanged positions do not repaint");
        scroller(tree).wheel({}, cx);
        y = 70 * 26 + 3;
        tick(16);
        assert.ok(notifications > before, "a wheel jump takes priority over a pending hover check");
        scroller(tree).hovered(false, cx);
        tree = draw();
        assert.ok(paint(tree, sessions[71]));
        assert.ok(!paint(tree, sessions[150]));
        focused = sessions[70];
        tree.keyDown({ keystroke: "tab" }, cx);
        tree = draw();
        getRow(tree, focused).keyDown({ keystroke: "shift-f10" }, cx);
        assert.ok(getRow(draw(), `menu-${sessions[70]}`));
        tree.move({ pressed_button: "left" }, cx);
        y = 0;
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[0]));
        assert.ok(getRow(tree, `menu-${sessions[70]}`), "scrolling preserves the menu anchor");
        panel.closeMenu(cx);
        focused = keys.at(-1);
        tree.keyUp({ keystroke: "shift-tab" }, cx);
        tick();
        tree = draw();
        assert.equal(requests.at(-1), 203, "a folded count shares its parent's direct child index");
        assert.equal(getRow(tree, focused).focusHandle, panel.focus.handles.get(focused));
        panel.pressed = last.id;
        panel.over = group.id;
        tree = draw();
        assert.equal(getRow(tree, group.id).at(-1).height, 2);
        panel.pressed = panel.over = null;
        focused = null;
        tick();
        visible = false;
        const hidden = notifications;
        list[150].s.active = false;
        list[90].s.active = true;
        draw();
        y = 90 * 26;
        tick();
        assert.equal(notifications, hidden);
        visible = true;
        draw();
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[89]), "returning to a visible window reads the new scroll position without a wheel event");
        focused = sessions[180];
        tree.resize({ width: 285 }, cx);
        tree = draw();
        tick();
        tree = draw();
        assert.equal(scroller(tree).length, 201);
        assert.equal(requests.at(-1), 90, "a disappearing tab stop cannot cancel the rail's reveal");
        assert.match(getRow(tree, "space-Task 0").label, /^1\. Task 0/);
        assert.ok(!paint(tree, "space-Task 0"));
        assert.ok(images(tree).length < 40);
        height = 520;
        scroller(tree).resize({ height: 780 }, cx);
        tick();
        assert.ok(paint(draw(), "space-Task 108"));
      })))));
  delete app.zoom;
});

test("the seven session states use Lucide, a fixed dot and the same folded state at each level", () => {
  for (const [s, glyph, dot, color] of [
    [agent("Review", main, { status: "blocked" }), "message-square-warning", "blocked", "#F14C4C"],
    [agent("Review", main, { status: "done" }), "circle-check", "done", "#23D18B"],
    [agent("Review", main, { status: "working" }), "activity", "working", "#BD93F9"],
    [agent("Review", main, { status: "idle" }), "moon", "idle", "#A6A7AA"],
    [agent("Review", main), "circle-help", "unreported", "#A6A7AA"],
    [space("Shell", [[{ cwd: main }]]), "square-terminal", "unreported", "#A6A7AA"],
    [space("Space", [], { folder: main }), "panels-top-left", "unreported", "#A6A7AA"],
  ]) {
    const panel = drawPanel();
    const [{ group }] = run([s]);
    const [place] = group.places;
    const session = panel.sessionRow(place.entries[0], place, 2, true, null, {});
    assert.deepEqual(images(session), [glyph, `dot-${dot}`]);
    assert.deepEqual(images(panel.repoRow(group, false, {})), ["chevron-down", "folder", "ellipsis"]);
    panel.folded = new Set([group.key, place.key]);
    for (const row of [session, panel.repoRow(group, false, {}), panel.placeRow(place, 1, group.key, false, {})]) {
      const [icon, point] = [...nodes(row)].filter((x) => typeof x.file === "string" && images(x).some((n) => n === glyph || n === `dot-${dot}`));
      assert.deepEqual([row.height, icon.pxSize, point.pxSize, icon.color], [26, 12, 12, color]);
      for (const x of [icon, point]) assertSpacesIcon(x.file);
      assert.equal(row.tip.includes("Done, unread"), dot === "done");
    }
  }
  const [{ group }] = run([space("Shell", [[{ cwd: main }]]), space("Space", [], { folder: main })]);
  const panel = drawPanel();
  panel.folded.add(group.key);
  assert.ok(images(panel.repoRow(group, false, {})).includes("circle-help"));
  const idle = sidebar([], [], [], [setupPin]).items[0].group;
  assert.ok(!images(panel.repoRow(idle, false, {})).some((name) => name.startsWith("dot-")));
});

test("a shell keeps its terminal icon beside the status of its children", () => {
  const shell = space("Shell", [[{ cwd: main }]]);
  const child = { address: "worker", parent: "Shell-t0", state: "live", status: "working" };
  const [{ group }] = run([shell], [child]);
  const [place] = group.places;
  const panel = drawPanel();
  const session = panel.sessionRow(place.entries[0], place, 2, true, null, {});
  assert.deepEqual(images(session), ["square-terminal", "activity", "chevron-down", "dot-unreported"]);
  const [mixed] = run([shell], [{ ...child, status: null }]);
  panel.folded.add(mixed.group.key);
  assert.ok(images(panel.repoRow(mixed.group, false, {})).includes("circle-help"));
});

test("long titles, deep children, the focused menu and Git controls keep the state slots at every width", () => {
  const title = "Restore the last filter for each workspace | main";
  const workers = Array.from({ length: 100 }, (_, n) => ({
    address: `k${n}`, parent: n ? `k${n - 1}` : `${title}-t0`, name: "Review", state: "live", status: n === 99 ? "error" : "idle",
  }));
  const lead = agent(title, main, { status: "working" });
  lead.ps[0].program.icon = "icons/claude.svg";
  workers.at(-1).program = { name: "Antigravity", icon: "icons/antigravity.svg" };
  const [{ group }] = run([lead, ...Array.from({ length: 99 }, (_, i) => agent(`s${i}`, main))], workers);
  const [place] = group.places;
  const [e] = place.entries;
  const panel = drawPanel();
  panel.engine.git.set(main, { branch: "main", upstream: "origin/main", ahead: 3, behind: 2, dirty: true });
  Object.assign(panel.engine, { prOf: () => null, net: new Map(), busy: new Set(),
    actionsOf: () => assert.fail("an idle checkout does not build menu actions during redraw") });
  panel.alertTip = () => "Fetch failed";
  panel.folded.add(place.key);
  panel.focus.handles.set(e.id, { is_focused: () => true });
  panel.focus.keyboard = true;
  for (const width of [200, 268, 299, 300, 320, 400]) {
    globalThis.sidebarWidth = width;
    panel.render({ timer: { after() {} } });
    panel.hovered = place.id;
    const row = panel.placeRow(place, 1, group.key, sidebarLayout(width).inline, {});
    for (const name of ["git-branch", "message-square-warning", "triangle-alert"]) assert.ok(images(row).includes(name), name);
    assert.deepEqual(images(row).slice(-2), ["dot-blocked", "ellipsis"]);
    assert.equal(images(row).includes("plus"), width >= 300);
    assert.equal(images(row).includes("square-pen"), width < 300);
    assert.equal(row.flat(Infinity).includes("↑3"), width < 300);
    assert.ok(row.flat(Infinity).includes("99+") && row.tip.includes("100 sessions") && row.label.includes("100 sub-agents"));
    const session = panel.sessionRow(e, place, 2, true, null, {});
    assert.deepEqual(images(session), ["activity", "claude", "message-square-warning", "chevron-down", "dot-working", "ellipsis"]);
    assert.ok(session.tip.includes(title) && session.label.includes("100 sub-agents"));
    assert.ok([...nodes(session)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(session.tip)), "the keyboard shows the full detail too");
    assert.ok(!Object.hasOwn(session, "fillColor"), "focus does not select");
    const deep = panel.kidRow(e.kids.at(-1), 2, false, {});
    assert.ok(deep.tip.includes("Error") && deep.tip.includes(main));
    assert.ok([...nodes(deep)].length < 24, "only the last few tree lines fit");
    assert.deepEqual(images(deep), ["message-square-warning", "antigravity", "dot-blocked"]);
  }
});

test("a single drag sends one move even in a long list with offline neighbours", () => {
  for (const size of [17, 200]) {
    const ids = Array.from({ length: size }, (_, i) => "space-" + i);
    const panel = panelOf();
    app.runs = [];
    panel.follow(ids, [...ids.slice(1), ids[0]]);
    assert.deepEqual(app.runs, [["space.move", { id: ids[0], index: size }]]);
  }
  const order = ["offline", "A", "B", "C", "D", "other"];
  assert.deepEqual(moves(order, ["offline", "B", "C", "D", "A", "other"]), [{ id: "A", index: 5 }]);
});

await testAsync("an offline machine keeps its space number while local drag order reaches Herdr", async () => {
  const list = [agent("First", main), agent("Second", setup), agent("stale", "/r", { machine: "dev" }), agent("Last", "/r", { machine: "box" })];
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  globalThis.sidebarWidth = 199;
  storage.set("workbench-spaces.order", JSON.stringify(["repo-kit/setup", "repo-kit/aspen"]));
  app.runs = [];
  await withStandIn("home", () => home, () => withStandIn("machines", () => [{ name: "dev", layout: "unavailable" }], () =>
    withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
      const tree = panel.render({ timer: { after() {} } });
      assert.deepEqual(app.runs, [["space.move", { id: "Second", index: 1 }]]);
      assert.match(getRow(tree, "space-Second").tip, /^1\. Second/);
      assert.equal(getRow(tree, "space-stale"), undefined);
      assert.match(getRow(tree, "space-Last").tip, /^4\. Last/);
    }))));
  storage.delete("workbench-spaces.order");
});

await testAsync("rail and list use the reports on ready machines and never infer reasons from prose", async () => {
  const local = agent("Install", main, { status: "blocked" });
  const remote = agent("dev/t", "/r", { machine: "dev", status: "done" });
  const slots = [{ name: null, layout: "ready" }, { name: "dev", layout: "loading" }];
  const raw = { address: "Install-t0", state: "live", report: { state: "blocked", kind: "auth", message: "Rate limit. Retry in 10s" } };
  const jobs = [raw, { address: "dev/helper", parent: raw.address, status: "error", state: "live" }];
  const report = { address: raw.address, since: Date.now() - 47 * 60000, status: "blocked" };
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  const draw = (w) => { globalThis.sidebarWidth = w; return panel.render({ timer: { after() {} } }); };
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
          for (const width of [199, 200]) {
            const tree = draw(width);
            const rail = width === 199;
            const row = getRow(tree, rail ? "space-Install" : "session-Install-p0");
            assert.doesNotMatch(row.label, /47m|<1m/);
            if (rail) assert.ok(row.flat(Infinity).includes("1") && images(row).includes("dot-blocked"));
            const machine = getRow(tree, "machine-dev");
            assert.equal(Boolean(machine), layout !== "ready");
            if (machine) assert.match(machine.label, layout === "loading" ? /dev.*Loading/ : /dev.*Unavailable/);
            assert.equal(Boolean(getRow(tree, rail ? "space-dev/t" : "session-dev/t-p0")), layout === "ready");
            assert.ok(getRow(tree, "waiting").tip.includes(layout === "ready" ? "2 blocked" : "1 blocked"));
          }
        }
        local.ps[0].status = "working";
        raw.report.kind = "question";
        const rail = draw(199);
        assert.deepEqual(images(getRow(rail, "space-Install")), ["message-square-warning", "dot-blocked"], "live child overrides working on its space");
        const full = draw(300);
        assert.doesNotMatch(getRow(full, "session-Install-p0").label, /Question/);
        assert.deepEqual(images(getRow(full, "waiting")), ["dot-blocked", "dot-done", "arrow-right"]);
        assert.ok(images(full).includes("layers"));
      })))));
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
    const panel = Object.assign(panelOf(), { agents: [], engine: { git: new Map() }, eyes: new Set([primary.key]) });
    const list = savedSessions(`x\t0194\tcodex\tcodex-default\t5m\t${main}\tHistory`);
    panel.sessions.saved.set(primary.key, { list, at: Date.now(), live: liveSessionKey(primary.entries) });
    for (const [folded, hidden, length] of [[[], [], 11], [[], [lead.id], 8], [[primary.key, other.key], [], 3], [[group.key], [], 1]]) {
      panel.folded = new Set(folded);
      panel.herds = new Set(hidden);
      const { out } = orderedRows(items, panel, null, (x) => panel.sessions.loadSaved(x, context()));
      assert.equal(out.length, length);
      assert.deepEqual([group.count, group.subagents, group.status], [4, 3, winner]);
      assert.deepEqual(group.places.map((p) => [p.count, p.subagents, p.status]), [[2, 3, winner], [2, 0, "working"]]);
      assert.deepEqual(group.totals, { blocked, done, working, idle, unreported: 0 });
      assert.deepEqual(waiting, [["blocked", blocked], ["done", done]].filter(([, n]) => n));
      const choices = sessionsIn(items);
      assert.deepEqual(sessionCounts(choices), { all: 5, blocked, running: working, completed: 1 });
      assert.deepEqual(choices.map(({ row, state }) => [row.title, state]), [
        ["Restore search", "running"], ["Check fixtures", "running"], ["Approve migration", raw === "error" ? "blocked" : "running"],
        ["Check type names", "completed"], ["Add pinned filters", "running"],
      ]);
    }
  }
});

test("a session hides a matching branch suffix but keeps its full title on hover", () => {
  const title = "Review | feature | main";
  const [place] = run([agent(title, main)])[0].group.places;
  const row = panelOf().sessionRow(place.entries[0], place, 0, false, null, {});
  assert.equal(row.flat(Infinity).at(-1), "Review | feature");
  assert.ok(row.tip.includes(title) && row.tip.includes(main) && row.tip.includes("Claude Code") && row.tip.includes("Unreported"));
});

test("Spaces fits the start picker and dialogs to the zoomed window without stretching smaller dialogs", () => {
  const panel = drawPanel();
  app.viewport = { width: 780, height: 620 };
  app.zoom = 2;
  app.overlays = [];
  try {
    panel.openStart({});
    panel.openAccounts();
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

await testAsync("every popup the sidebar opens gets the open folders, the sessions, the busy agents and the engine's copy", async () => {
  app.home = home;
  app.overlays = [];
  const list = [agent("Lead", main, { status: "working" })];
  await withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
    const panel = panelOf();
    panel.engine = { copyId: "c1" };
    panel.openStart({ repo: "kit/aspen", path: main, step: "branch" });
  }));
  assert.deepEqual(app.overlays, [{
    mod: "workbench-start", kind: "popup", width: 420, height: 440,
    props: {
      repo: "kit/aspen", path: main, step: "branch", open: [main],
      sessions: [{ path: main, title: "Lead", status: "working", pane: "Lead-p0", space: "Lead" }],
      busy: [{ path: main, cwd: main, status: "working", title: "Lead" }],
      engine: "c1",
    },
  }]);
});

await testAsync("Start and Spaces use the same pin commands under the private root", async () => {
  const { default: RepoStart } = await import("../../herdr-app/mods/repo-start/main.js");
  const previous = { ...app };
  const repo = { key: "kit/aspen", label: "aspen", path: main, pinned: false };
  const calls = [];
  const exec = async (command, args) => {
    assert.equal(command, bin);
    calls.push(args);
    return { code: 0, stdout: args[0] === "--pin" ? "kit/aspen\n"
      : calls.length === 2 ? `kit/aspen\taspen\t${main}\t1\n` : "" };
  };
  await withStandIn("exec", exec, async () => {
    Object.assign(app, { home, requests: {}, notes: [] });
    const cx = context(), panel = new RepoSpaces();
    panel.startData = new StartData();
    const popup = Object.assign(new RepoStart(), {
      step: "repos", filters: { repos: { focus() {}, value: () => "" } }, pendingPins: new Set(),
      repoOrder: [repo], lists: { repos: [repo] }, rows: [{ repo }], at: 0,
    });
    popup.togglePin(repo, cx);
    await cx.settle();
    assert.equal(popup.rows[0].repo.pinned, true);
    assert.ok(app.requests["workbench-start.pinsChanged"]);
    panel.startData.refreshPins(cx);
    await cx.settle();
    assert.deepEqual(panel.startData.pins, [{ key: repo.key, path: repo.path }]);
    panel.togglePin(repo.key, true, cx);
    await cx.settle();
    assert.deepEqual(app.notes, []);
    assert.deepEqual(panel.startData.pins, []);
    assert.deepEqual(calls, [["--pin", repo.key], ["--list", "pins"], ["--unpin", repo.key], ["--list", "pins"]]);
  });
  Object.assign(app, previous);
});

test("Spaces drops pins that escape the configured projects folder", () => {
  const invalid = [
    `kit/here\there\t${home}/outside\t1`,
    `../bad\tbad\t${src}../bad/main\t1`,
    `kit/bad\tbad\t${src}kit/bad/..\t1`,
    `kit/bad\tbad\t${src}kit/bad/main/sub\t1`,
    `kit/bad\tbad\t${main}\t1`,
    `kit/setup\tsetup\t${setup}\t0`,
    `kit/setup\tsetup\t${setup}\t1\textra`,
  ];
  assert.deepEqual(pinnedRepos(invalid.join("\n"), appDir), []);
});

await testAsync("the sidebar retries its first pin read if the helper was not ready", async () => {
  const { exec } = globalThis.herdrStandIn;
  app.home = home;
  try {
    const data = new StartData(), cx = context();
    cx.sleep = async () => {};
    const replies = [{ code: 1 }, { code: 0, stdout: `kit/aspen\taspen\t${main}\t1\n` }];
    globalThis.herdrStandIn.exec = async () => replies.shift();
    data.refreshPins(cx);
    await cx.settle();
    assert.deepEqual(data.pins, [aspenPin]);
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

console.log(`herdr-app workbench-spaces: ${cases} cases passed`);
