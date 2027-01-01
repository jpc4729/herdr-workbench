#!/usr/bin/env node
// The list of the sessions that wait for the user, and the jump to the next one.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  home, aspen, main, agent, sidebar, run, app, storage, withStandIn, nodes, getRow, setup, feat, drawPanel,
  pressContext, drawn,
} from "../../../../support/hosts/spaces.mjs";

const { nextWaiting } = await import("../../../../../../herdr-app/mods/spaces/model/waiting.js");

test("waiting jumps visit blocked rows first and advance after a worker preview leaves focus unchanged", () => {
  const list = (active) => sidebar([
    agent("Done", main, { status: "done" }),
    agent("Blocked", main, { status: "blocked", active: active === "Blocked" }),
    agent("Lead", setup, { status: "working", active: active === "Lead" }),
  ], [
    { address: "K1", parent: "Lead-t0", state: "live", status: "error" },
    { address: "K2", parent: "Lead-t0", state: "live", status: "error" },
  ]);
  const lead = list("Lead");
  assert.equal(nextWaiting(list()).row.title, "Blocked");
  const first = nextWaiting(lead);
  const second = nextWaiting(lead, first.jump);
  assert.equal(second.row.terminal, "K2");
  assert.equal(nextWaiting(lead, second.jump).row.title, "Blocked");
  assert.equal(nextWaiting(list("Blocked"), first.jump).row.terminal, "K1", "changing focus resets the preview");
});

// Render from mutable Herdr reports so an event can land before or after a redraw.
async function waitingPanel(list, workers, check) {
  const cx = pressContext(), panel = drawPanel();
  const { group } = run(list, workers)[0];
  const id = `summary-${group.id}`;
  const [primary, other] = group.places;
  panel.sessions.refresh = () => {};
  panel.folds.folded = new Set([group.key, ...group.places.map((x) => x.key)]);
  panel.folds.herds.add(primary.entries[0].id);
  storage.clear();
  storage.set("workbench-spaces.folded", JSON.stringify([...panel.folds.folded]));
  app.runs = [];
  let focused = id;
  const handle = (name) => ({ is_focused: () => focused === name, focus: () => { focused = name; } });
  panel.focus.handles.set(id, handle(id));
  panel.focus.menuFocus = handle("menu");
  panel.focus.keyboard = true;
  panel.scroll.scroll_to_item = (at) => { panel.scroll.at = at; };
  globalThis.sidebarWidth = 268;
  const draw = () => drawn(panel, cx);
  const menu = () => getRow(draw(), "waiting-anchor");
  const key = (row, key) => row.keyDown({ key, keystroke: key }, cx);
  const open = () => key(getRow(draw(), id), "enter");
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => workers, () =>
      check({ panel, cx, group, primary, other, id, draw, menu, key, open, focused: () => focused })))));
  storage.clear();
}

await test("the folded count shows its totals, paths and priority order, then Escape returns to the count without a visit", () => waitingPanel([
  agent("Check workspace data", main, { status: "working", active: true }),
  agent("Earlier result", main, { status: "done" }),
  agent("Review saved filters", `${aspen}/feat-saved-filters`, { branch: "feat/saved-filters", status: "done" }),
  agent("Fix filter", `${aspen}/feat-saved-filters`, { branch: "feat/saved-filters", status: "blocked" }),
  agent("Outside", setup, { status: "blocked" }),
], [
  { address: "migration", parent: "Check workspace data-t0", state: "live", name: "Approve migration", status: "blocked", program: { name: "Codex" } },
  { address: "helper", parent: "Check workspace data-t0", state: "live", status: "done" },
], ({ panel, cx, group, primary, id, draw, menu, key, open, focused }) => {
  const before = [...storage], count = getRow(draw(), id);
  assert.deepEqual(panel.focus.listed.slice(0, 2), [group.id, id]);
  const totals = "2 checkouts · 4 sessions · 2 sub-agents";
  assert.ok(count.tip.includes(totals) && count.label.includes("Needs you 2 · Done, unread 2 · Working 1 · Idle 1"));
  assert.ok([...nodes(count)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(count.tip)));
  open();
  const anchor = menu();
  assert.equal(anchor?.focusHandle, panel.focus.menuFocus, "only the sidebar anchor can hold focus in Herdr");
  const popup = getRow(anchor, "waiting-popup").popup;
  assert.equal(Object.hasOwn(popup, "focusHandle") || Object.hasOwn(popup, "keyDown"), false);
  assert.equal(focused(), "menu");
  const rows = getRow(popup, "waiting-list").kids;
  assert.deepEqual(rows.map((row) => row.flat(Infinity)), [
    ["Approve migration", "Needs you", "main / Check workspace data"], ["Fix filter", "Needs you", "feat/saved-filters"],
    ["Earlier result", "Done", "main"], ["Review saved filters", "Done", "feat/saved-filters"],
  ]);
  assert.ok([totals, "1 working", "1 idle", "Esc close"].every((text) => popup.flat(Infinity).includes(text)));
  key(anchor, "up");
  assert.equal(getRow(menu(), "waiting-list").kids.at(-1).highlight, true);
  const scroll = getRow(menu(), "waiting-list").scroll;
  assert.equal(scroll.at, 3);
  const beforeRedraw = menu();
  key(beforeRedraw, "down");
  key(beforeRedraw, "down");
  assert.equal(getRow(menu(), "waiting-list").kids[1].highlight, true);
  key(menu(), "escape");
  assert.equal(focused(), id);
  assert.equal(menu(), undefined);
  assert.deepEqual([app.runs, [...storage], panel.chosen.jump.last, panel.folds.folded.has(group.key)], [[], before, null, true]);
  assert.equal(getRow(draw(), group.id).fillColor, "selected");
  getRow(draw(), group.id).click(null, cx);
  const chip = getRow(draw(), `summary-${primary.id}`);
  const target = getRow(chip, `click-summary-${primary.id}`);
  assert.ok(target, "a press must reach the count before the row releases keyboard focus");
  let stopped = 0;
  const pointer = { ...cx, stop_propagation() { stopped++; } };
  target.presses.left[0](null, pointer);
  target.click(null, pointer);
  assert.equal(stopped, 2);
  assert.ok(panel.folds.folded.has(primary.key));
  assert.deepEqual(getRow(menu(), "waiting-list").kids.map((row) => row.flat(Infinity)[0]), ["Approve migration", "Earlier result"]);
  assert.equal(getRow(menu(), "waiting-list").scroll, scroll);
  assert.equal(scroll.at, 0);
  getRow(menu(), "waiting-list").kids[1].click(null, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: "Earlier result-p0" }]]);
}));

await test("a waiting jump reveals and scrolls to the exact hidden grandchild, then Next waiting advances globally", () => waitingPanel([
  agent("Lead", main, { status: "working", active: true }), agent("Other", feat), agent("Outside", setup, { status: "blocked" }),
], [
  { address: "a", parent: "Lead-t0", state: "live", status: "working", name: "Prepare" },
  { address: "b", parent: "a", state: "live", status: "blocked", name: "Choose" },
  { address: "c", parent: "a", state: "live", status: "blocked", name: "Approve" },
], ({ panel, cx, primary, other, draw, menu, key, open }) => {
  panel.folds.keepShut = "b";
  open();
  assert.ok(getRow(menu(), "waiting-list").flat(Infinity).includes("main / Lead / Prepare"));
  key(menu(), "enter");
  const tree = draw();
  assert.equal(menu(), undefined);
  assert.deepEqual([...panel.folds.folded], [other.key]);
  assert.ok(panel.folds.herds.has(primary.entries[0].id), "the stored session fold is unchanged");
  assert.ok(getRow(tree, "sub-b"));
  assert.equal(panel.scroll.at, 4);
  panel.showNextWaiting(cx);
  draw();
  assert.equal(panel.scroll.at, 5);
  panel.showNextWaiting(cx);
  assert.deepEqual(app.runs, [
    ["terminal.peek", { terminal: "b" }], ["terminal.peek", { terminal: "c" }], ["pane.focus", { pane: "Outside-p0" }],
  ]);
}));

await test("waiting children use their own checkout without borrowing a branch from the parent", () => waitingPanel([
  agent("Lead", main), agent("Kept", feat, { status: "done", branch: null }),
], [
  { address: "worker", parent: "Lead-t0", state: "live", status: "blocked", cwd: feat },
  { address: "Kept-t0", parent: "Lead-t0", state: "live" },
], ({ open, menu }) => {
  open();
  const rows = getRow(menu(), "waiting-list").kids;
  for (const row of rows) {
    assert.doesNotMatch(row.tip, / · main · /);
    assert.match(row.flat(Infinity).at(-1), /feat-x.*Lead/);
  }
  assert.equal(rows[1].flat(Infinity)[0], "Kept");
}));

await test("a preview that exits stops hiding the selected child of another folded session", () => {
  const preview = { address: "preview", parent: "Other-t0", state: "live", status: "blocked" };
  return waitingPanel([agent("Lead", main), agent("Kept", main, { active: true }), agent("Other", main)], [
    { address: "Kept-t0", parent: "Lead-t0", state: "live" }, preview,
  ], ({ open, menu, key, draw }) => {
    open();
    key(menu(), "enter");
    assert.ok(getRow(draw(), "sub-preview"));
    preview.state = "exited";
    assert.ok(getRow(draw(), "sub-Kept-t0"));
  });
});

await test("a stale waiting choice never opens a replacement, even if it moves inside the same repository before Enter", async () => {
  for (const change of ["exit", "read", "reparent", "checkout", "pane", "tab", "terminal"]) {
    const lead = agent("Lead", main, { status: "working", active: true });
    const other = agent("Other", main, { status: "blocked" });
    const kept = agent("Kept", main, { status: "done" });
    const worker = { address: "Kept-t0", parent: "Lead-t0", state: "live", name: "Result" };
    const list = [lead, kept, other];
    await waitingPanel(list, [worker], ({ cx, menu, key, open }) => {
      open();
      key(menu(), "down");
      const stale = menu(), result = getRow(stale, "waiting-list").kids[1];
      assert.equal(result.highlight, true);
      if (change === "exit") { worker.state = "exited"; list.splice(1, 1); }
      if (change === "read") kept.ps[0].status = "idle";
      if (change === "reparent") { worker.parent = "Other-t0"; list.splice(1, 2, other, kept); }
      if (change === "checkout") lead.ps[0].cwd = feat;
      if (change === "pane") kept.ps[0].pane = "different";
      if (change === "tab") {
        kept.s.tabs.push({ id: "new-tab" });
        kept.ps[0].tab = "new-tab";
      }
      if (change === "terminal") kept.ps[0].terminal = "different";
      result.click(null, cx);
      key(stale, "enter");
      assert.deepEqual(app.runs, [], change);
      const fresh = menu();
      assert.ok(!getRow(fresh, "waiting-list").kids.some((row) => row.highlight === true), change);
      key(fresh, "enter");
      assert.deepEqual(app.runs, [], change);
      key(fresh, "down");
      key(menu(), "enter");
      assert.deepEqual(app.runs, [["pane.focus", { pane: "Other-p0" }]], change);
    });
  }
});

await test("the waiting list fits a short zoomed window and scrolls between its header and footer", () =>
  waitingPanel([agent("Lead", main, { status: "blocked" }), agent("Other", main, { status: "done" })], [],
    ({ open, menu, key, panel, cx }) => {
      // Herdr does not draw for a new size of the window alone.
      const resized = (viewport, zoom) => { Object.assign(app, { viewport, zoom }); cx.notify(); return getRow(menu(), "waiting-menu"); };
      app.viewport = { width: 560, height: 400 };
      app.zoom = 2;
      try {
        open();
        const popup = getRow(menu(), "waiting-menu"), list = getRow(popup, "waiting-list");
        assert.equal(popup.width, 264);
        assert.equal(list.maxHeight, 85);
        assert.equal(list.overflow, "overflow_y_scroll");
        assert.equal(getRow(popup, "bar-waiting-list").scrollMode, "always");
        assert.equal(list.scroll, panel.rowMenu.scroll);
        key(menu(), "up");
        assert.equal(getRow(menu(), "waiting-list").scroll.at, 1);
        const compact = resized({ width: 780, height: 345 }, 3);
        assert.ok(getRow(compact, "waiting-list").maxHeight >= 60);
        assert.ok(getRow(compact, "close-waiting"));
        assert.equal(getRow(compact, "waiting-footer"), undefined);
        const tiny = resized({ width: 780, height: 270 }, 3);
        assert.equal(getRow(tiny, "waiting-list").maxHeight, 72);
        assert.equal(getRow(tiny, "waiting-header"), undefined);
        key(menu(), "escape");
        assert.equal(menu(), undefined);
      } finally {
        delete app.viewport;
        delete app.zoom;
      }
    }));

await test("a live menu keeps the same highlighted terminal across reordering and focuses the kept pane", () => {
  const lead = agent("Lead", main, { status: "working" });
  const others = Array.from({ length: 4 }, (_, i) => agent("Other" + i, main));
  return waitingPanel([lead, agent("Kept", main, { status: "done" }), ...others], [
    { address: "Kept-t0", parent: "Lead-t0", state: "live", name: "Result" },
  ], ({ menu, key, open }) => {
    open();
    lead.ps[0].status = "blocked";
    assert.equal(getRow(menu(), "waiting-list").kids[1].highlight, true);
    for (const other of others) other.ps[0].status = "blocked";
    assert.equal(getRow(menu(), "waiting-list").kids[5].highlight, true);
    assert.equal(getRow(menu(), "waiting-list").scroll.at, 5);
    key(menu(), "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Kept-p0" }]]);
  });
});

await test("the only waiting row can be the current session and an empty list is safe", () => {
  const current = agent("Current", main, { status: "blocked", active: true });
  return waitingPanel([current], [], ({ cx, menu, key, open, panel }) => {
    panel.showNextWaiting(cx);
    assert.deepEqual(app.runs, []);
    open();
    assert.equal(getRow(menu(), "waiting-list").kids.length, 1);
    current.ps[0].status = "idle";
    for (const k of ["down", "up", "enter"]) key(menu(), k);
    assert.ok(getRow(menu(), "waiting-list").flat(Infinity).includes("Nothing waits here"));
    key(menu(), "escape");
    open();
    current.ps[0].status = "blocked";
    key(menu(), "enter");
    assert.deepEqual(app.runs, [], "new work needs a fresh choice");
    key(menu(), "down");
    key(menu(), "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Current-p0" }]]);
  });
});

await test("a click, Enter or the menu key on an exited worker does nothing, and its row says that it exited", () => {
  const store = globalThis[Symbol.for("workbench.runs.v1")], before = store.workers;
  store.workers = new Map([["gone", {
    parent: "Lead-t0", labels: { herd: "/tmp/run", name: "crashed" }, state: "finished", exit_code: 1, status: null, status_ms: null,
  }]]);
  return waitingPanel([agent("Lead", main, { status: "working", active: true })], [], ({ cx, draw, key, panel }) => {
    panel.folds.folded.clear();
    panel.folds.herds.clear();
    globalThis.sidebarWidth = 340;
    const row = getRow(draw(), "sub-gone");
    assert.ok(row.flat(Infinity).includes("Exited (1)"));
    assert.equal(row.label, "crashed · Exited (1)");
    assert.deepEqual([Object.hasOwn(row, "click"), row.presses.right.length], [false, 1], "only the press that gives the keyboard back");
    panel.focus.handles.set("sub-gone", { is_focused: () => true, focus() {} });
    panel.focus.keyMoved({ keystroke: "tab" }, cx);
    for (const name of ["enter", "shift-f10"]) key(getRow(draw(), "sub-gone"), name);
    assert.deepEqual([app.runs, panel.menu], [[], null]);
    globalThis.sidebarWidth = 268;
    const narrow = draw();
    assert.ok(!getRow(narrow, "sub-gone").flat(Infinity).includes("Exited (1)"), "a narrow row keeps the name");
    assert.equal(getRow(narrow, "note-sub-gone").tip, "Exited (1)", "an icon says it");
  }).finally(() => { store.workers = before; });
});
