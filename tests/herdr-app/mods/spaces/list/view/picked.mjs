#!/usr/bin/env node
// Checked sessions: the checkbox of a row, and the bar that starts a new session from them, copies their IDs and closes them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hear } from "../../../../support/herdr.mjs";
import {
  main, setup, space, agent, claudeIn, codexIn, run, app, context, withStandIn, withSpaces, drawPanel, panelOf, nodes, getRow, frameContext, images, answer, setView, drawn,
} from "../../../../support/hosts/spaces.mjs";

const { Picked } = await import("../../../../../../herdr-app/mods/spaces/list/state/picked.js");
const { pickedActions, pickedBar } = await import("../../../../../../herdr-app/mods/spaces/list/view/picked.js");
const { sidebar } = await import("../../../../../../herdr-app/mods/spaces/state/sidebar.js");
const id = (n) => `11111111-0000-4000-8000-00000000000${n}`;
const press = hear({ notify() {}, stop_propagation() {} });

/** The checkboxes that a drawn list shows. */
const boxesOf = (tree) => [...nodes(tree)].filter((el) => String(el.id).startsWith("pick-"));

/** A drawn list with `list`, and what the tests do in it. */
function sidebarOf(list) {
  const panel = drawPanel(), { cx } = frameContext({ ...press, focus_handle: () => ({ is_focused: () => false, focus() {}, release() {} }) });
  panel.sessions.refresh = () => {};
  panel.host.accounts = { names: () => () => "", refresh() {} };
  panel.host.order.follow = () => {};
  const draw = () => drawn(panel, cx);
  return { panel, draw };
}

test("a range goes from the last checked row to this one, and a closed session is no longer checked", () => {
  const picked = new Picked();
  picked.drawn = ["a", "b", "c", "d"];
  picked.toggle("c", true);
  assert.deepEqual([...picked.terminals], ["c"], "nothing to start a range from");
  picked.toggle("a", true);
  assert.deepEqual([...picked.terminals], ["c", "b", "a"]);
  picked.toggle("b", true);
  assert.deepEqual([...picked.terminals], ["c"], "a range from a checked row clears too");
  picked.toggle("d", false);
  assert.deepEqual(picked.among([{ terminal: "d" }]), [{ terminal: "d" }]);
  assert.deepEqual([...picked.terminals], ["d"]);
});

await test("the first checked row stays in view when the bar opens below the list", async () => {
  const list = [claudeIn("One", main, "t1"), claudeIn("Two", main, "t2")];
  await withSpaces(list, [], () => {
    globalThis.sidebarWidth = 300;
    const { panel, draw } = sidebarOf(list), [one, two] = run(list)[0].group.places[0].entries, asked = [];
    draw();
    panel.scroll.scroll_to_item = (at) => asked.push(at);
    const check = (row) => { getRow(draw(), row.id).hovered(true, press); getRow(draw(), `pick-${row.id}`).click({ modifiers: {} }, press); draw(); };
    draw();
    assert.deepEqual(asked, []);
    check(two);
    assert.equal(asked.length, 1);
    check(one);
    assert.equal(asked.length, 1, "the bar is open already");
  });
});

await test("the checkbox takes the place of the state on hover, and on all rows while one is checked", async () => {
  const list = [claudeIn("One", main, "t1"), claudeIn("Two", main, "t2"), agent("Far", "/w", { machine: "dev" })];
  await withSpaces(list, [], () => withStandIn("machines", () => [{ name: "dev", layout: "ready" }], () => {
    globalThis.sidebarWidth = 300;
    const { panel, draw } = sidebarOf(list), [one, two] = run(list)[0].group.places[0].entries, boxes = (tree) => boxesOf(tree).map((el) => el.id);
    assert.deepEqual([boxes(draw()), getRow(draw(), "picked")], [[], undefined]);
    getRow(draw(), one.id).hovered(true, press);
    let tree = draw();
    assert.deepEqual(boxes(tree), [`pick-${one.id}`]);
    assert.ok(!images(getRow(tree, one.id)).includes("circle-help") && images(getRow(tree, two.id)).includes("circle-help"));

    let stopped = 0;
    const cx = { ...press, stop_propagation: () => stopped++ };
    app.runs = [];
    getRow(tree, `pick-${one.id}`).presses.left.forEach((press) => press({}, cx));
    getRow(tree, `pick-${one.id}`).click({ modifiers: {} }, cx);
    assert.deepEqual([stopped, app.runs], [2, []], "it neither shows the session nor drags the row");
    getRow(tree, one.id).hovered(false, press);
    tree = draw();
    assert.deepEqual(boxes(tree), [`pick-${one.id}`, `pick-${two.id}`], "but none for a session on another machine");
    assert.match(getRow(tree, `pick-${one.id}`).label, /, selected$/);
    assert.match(getRow(tree, one.id).label, /\nSelected$/);
    assert.match(getRow(tree, "picked").label, /^1 session selected$/);

    getRow(tree, `pick-${two.id}`).click({ modifiers: { shift: true } }, cx);
    assert.match(getRow(draw(), "picked").label, /^2 sessions selected$/);
    getRow(draw(), "picked-clear").click({}, cx);
    assert.deepEqual([boxes(draw()), getRow(draw(), "picked")], [[], undefined]);
  }));
});

await test("Space checks the row with the keyboard, and Escape clears all", async () => {
  const list = [claudeIn("One", main, "t1")], [one] = run(list)[0].group.places[0].entries;
  await withSpaces(list, [], () => {
    const { panel, draw } = sidebarOf(list), key = (row, keystroke, more) => row.keyDown({ keystroke, ...more }, press);
    panel.focus.handles.set(one.id, { is_focused: () => true, focus() {}, release() {} });
    key(getRow(draw(), one.id), "space");
    key(getRow(draw(), one.id), "space", { is_held: true });
    assert.deepEqual([...panel.picked.terminals], ["t1"]);
    // The app can send a click when the key is up. That one shows nothing, and a later one does.
    app.runs = [];
    const { cx, tick } = frameContext(press);
    draw().keyUp({ keystroke: "space" }, cx);
    getRow(draw(), one.id).click({}, cx);
    assert.deepEqual(app.runs, []);
    tick();
    getRow(draw(), one.id).click({}, cx);
    assert.deepEqual(app.runs.map(([name]) => name), ["pane.focus"]);
    key(draw(), "escape");
    assert.equal(panel.picked.terminals.size, 0);

    // Escape in the bar also gives the keyboard back to the list.
    let focused = 0;
    panel.focus.handles.set(one.id, { is_focused: () => false, focus: () => focused++, release() {} });
    panel.picked.toggle("t1", false);
    press.notify();
    key(getRow(draw(), "picked"), "escape");
    assert.deepEqual([panel.picked.terminals.size, focused], [0, 1]);
  });
});

await test("Sessions has the same checked sessions, and none for a sub-agent", async () => {
  const list = [claudeIn("One", main, "t1")], live = [{ address: "t1", state: "live", program: { key: "claude", agent: true } }, { address: "w1", parent: "t1", state: "live", status: "working", name: "Worker", program: { key: "claude", agent: true } }];
  list[0].ps[0].status = "idle";
  try {
    setView("sessions");
    await withSpaces(list, live, () => {
      const { panel, draw } = sidebarOf(list);
      panel.picked.toggle("t1", false);
      const boxes = boxesOf(draw());
      assert.equal(boxes.length, 1);
      assert.match(boxes[0].label, /^One, selected$/);
    });
  } finally { setView("spaces"); }
});

/** Runs a button of the bar with these sessions checked. `live`: what the lookup answers. */
/** The terminal of each pane, where the program of the question still runs. */
const running = (list) => list.flatMap((x) => x.ps).map((p) => ({ address: p.terminal, program: p.program, cwd: p.cwd, state: "live", foreground: { pid: 42 } }));

async function choose(button, list, checked, live = []) {
  const panel = panelOf(), cx = context(), copied = [], asked = [], opened = [];
  Object.assign(app, { runs: [], overlays: [], notes: [] });
  panel.startData.pins = [];
  panel.openStart = (props) => opened.push(props);
  for (const terminal of checked) panel.picked.toggle(terminal, false);
  const exec = async (_command, args) => { const q = JSON.parse(args.at(-1)); asked.push(q); return { code: 0, stdout: JSON.stringify({ live: q.live.map((one) => live.find((its) => its.terminal === one.terminal) ?? one) }), stderr: "" }; };
  await withSpaces(list, running(list), () => withStandIn("exec", exec, async () => {
    getRow(pickedBar(checked.length, {}, pickedActions(panel, () => sidebar(list.map((x) => x.s), []).items)), button).click({}, Object.assign(cx, { write_to_clipboard: (text) => copied.push(text) }));
    await cx.settle();
  }));
  return { panel, copied, asked, opened, notes: app.notes };
}

await test("the IDs of all checked sessions go to the clipboard, one on each line, in the order of the checks", async () => {
  const list = [claudeIn("One", main, "t1"), codexIn("Two", setup, "t2"), claudeIn("New", main, "t3"), space("sh", [[{ cwd: main, terminal: "t4" }]])];
  const live = [{ terminal: "t1", id: id(1), profile: "claude-default" }, { terminal: "t2", id: id(2), profile: "codex-team" }, { terminal: "t3", id: "", profile: "" }];
  const all = await choose("picked-copy", list, ["t2", "t1"], live);
  assert.deepEqual([all.copied, all.asked.length], [[`${id(2)}\n${id(1)}`], 1]);
  assert.deepEqual(all.notes.map((n) => n.title), ["2 session IDs copied"]);
  assert.deepEqual([...all.panel.picked.terminals], ["t2", "t1"], "they stay checked");

  const some = await choose("picked-copy", list, ["t1", "t3", "t4"], live);
  assert.deepEqual([some.copied, some.notes[0].title], [[id(1)], "Left out 2 sessions"]);
  assert.match(some.notes[0].body, /New, zsh$/);
  const none = await choose("picked-copy", list, ["t3"], live);
  assert.deepEqual([none.copied, none.notes.map((n) => [n.title, n.level])], [[], [["Cannot copy the session IDs", "error"]]]);
});

await test("a new session starts from all checked ones, in the folder of the first", async () => {
  const list = [claudeIn("One", main, "t1"), codexIn("Two", setup, "t2")];
  const live = [{ terminal: "t1", id: id(1), profile: "claude-default" }, { terminal: "t2", id: id(2), profile: "codex-team" }];
  const { opened, notes, panel } = await choose("picked-start", list, ["t2", "t1"], live);
  const from = [{ id: id(2), profile: "codex-team", folder: setup }, { id: id(1), profile: "claude-default", folder: main }];
  assert.deepEqual([opened, notes], [[{ step: "combine", folder: setup, session: { title: "2 sessions", profile: "codex-team", from } }], []]);
  assert.equal(panel.picked.terminals.size, 2, "so that Close… can follow");
  assert.deepEqual((await choose("picked-start", list, ["t1"], [])).opened, []);

  list[1].ps[0].cwd = "";
  const lost = await choose("picked-start", list, ["t2", "t1"], live);
  assert.deepEqual([lost.opened[0].folder, lost.opened[0].session.title, lost.notes.map((n) => n.title)], [main, "1 session", ["Left out 1 session"]]);
  assert.match(lost.notes[0].body, /the ID or the folder of: Two$/);
});

await test("Close… names what stops, and work that started after the question stays", async () => {
  const claude = { agent: true, key: "claude", name: "Claude Code" };
  const list = [
    space("a", [[{ cwd: main, terminal: "t1", title: "Busy", status: "working", program: claude }]]),
    space("b", [[{ cwd: main, terminal: "t2", title: "Idle", status: "idle", program: claude }, { cwd: main, terminal: "t9", title: "Stays", status: "idle", program: claude }]]),
    space("c", [[{ cwd: setup, terminal: "t3", title: "Starts", status: "idle", program: claude }]]),
  ];
  const { panel } = await choose("picked-close", list, ["t1", "t2", "t3"]);
  const { props } = app.overlays[0];
  assert.deepEqual([props.title, props.verb, props.destructive, app.runs], ["Close 3 sessions?", "Close 3 sessions", true, []]);
  assert.deepEqual(props.lines, ["Claude Code, “Busy”, is working", "Claude Code, “Idle”, is idle", "Claude Code, “Starts”, is idle"]);
  assert.match(props.detail, /^This stops what runs there\. “Resume a session…” can reopen/);

  list[2].ps[0].status = "working";
  await withSpaces(list, running(list), () => panel.host.command(answer(app.overlays[0]), panel, press));
  assert.deepEqual(app.runs, [["space.close", { id: "a", confirmed: true }], ["pane.close", { pane: list[1].ps[0].pane }]]);
  assert.deepEqual(app.notes.map((n) => n.title), ["Closed 2 of 3 sessions"]);
});
