#!/usr/bin/env node
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, element, fakeHerdr } from "../../support/herdr.mjs";

const mods = new URL("../../../../herdr-app/mods/", import.meta.url);
const app = { paths: 0, scrolled: [], zoom: 1 };
const path = { move_to: () => path, line_to: () => path, build: () => ({ path: ++app.paths }) };
fakeHerdr(app, { PathBuilder: { stroke: () => path }, ScrollHandle: { new: () => ({ scroll_to_item: (at) => { app.scrolled.push(at); }, release() {} }) } });
window.paint_path = (path) => element().path(path);
const { describe, diagram, layoutOf, plan } = await import(new URL("visuals/diagram.js", mods));
const { Pictures } = await import(new URL("visuals/pictures.js", mods));

const ROOMS = { panel: { width: 338, height: 226 }, large: { width: 944, height: 590 }, thumb: { width: 102, height: 64 } };
const NARROW = { width: 508, height: 326 }; // of the large view in a window of 700 px
const DARK = { foreground: "#dark-ink", muted: "#dark-muted", accent: "#dark-accent", raised: "#dark-raised", canvas: "#dark-canvas", input: "#dark-input" };
const STATES = ["new", "changed", "unchanged"];
/** The panel reads the earlier questions while it draws. Here there are none. */
const quiet = { notify() {}, spawn: () => ({ is_done: () => true }) };

const box = (name, state, column, row, more = {}) => ({ name, state, column, row, file: null, fields: [], ...more });
const arrow = (from, to, label = null) => ({ from, to, label });
let made = 0;
/** As sets.js gives it to the tab. */
const visual = (boxes, arrows, more = {}) => ({
  key: `set/${++made}`, set: "set", owner: { session: { tool: "claude", profile: "claude", id: "s" }, checkout: "/repo" }, place: made, when: "after", label: `${made}`, caption: "A caption", at: 1,
  files: boxes.flatMap(({ file }) => file ?? []), kind: boxes.some(({ fields }) => fields.length) ? "table" : "flow", boxes, arrows, age: { edit: null, known: false, edited: false }, ...more,
});
/** The one on the board. */
const webhooks = () => visual([
  box("Send webhook", "changed", 1, 1, { file: "/repo/webhooks/send.ts" }), box("Retry queue", "new", 2, 1), box("Worker", "changed", 3, 1), box("Failed table", "new", 1, 2), box("Customer API", "unchanged", 3, 2),
], [arrow("Send webhook", "Retry queue"), arrow("Retry queue", "Worker"), arrow("Worker", "Customer API", "POST the event"), arrow("Customer API", "Retry queue", "fails: try again"), arrow("Retry queue", "Failed table", "after 5 tries")]);
/** The most that a set can have. */
const long = (i) => `${i}_abstract_webhook_retry_queue_processor_factory`.slice(0, 40);
const FULL = Array.from({ length: 12 }, (_, i) => box(long(i), STATES[i % 3], i % 3 + 1, Math.floor(i / 3) + 1));
const PAIRS = [[0, 1], [1, 2], [2, 5], [5, 4], [4, 3], [3, 6], [6, 7], [7, 8], [8, 11], [11, 10], [10, 9], [0, 8], [9, 2], [4, 7], [1, 0], [6, 2]];
const fullest = () => visual([...FULL], PAIRS.map(([from, to], i) => arrow(long(from), long(to), `${i} when the queue has no room at all`.slice(0, 30))));
const tables = () => visual(FULL.map((one) => ({ ...one, fields: Array.from({ length: 8 }, (_, i) => ({ name: `field ${i}`, state: STATES[i % 3] })) })), [arrow(long(0), long(1))]);

const SMALL = 0.01;
const overlap = (a, b) => a.x < b.x + b.width - SMALL && b.x < a.x + a.width - SMALL && a.y < b.y + b.height - SMALL && b.y < a.y + a.height - SMALL;
/** Nothing is on something else. Gives the labels that have no place. */
function check({ arrows, boxes: all }, { width, height, boxes, lines, labels }, name) {
  assert.deepEqual(boxes.map(({ box }) => box.name), all.map(({ name }) => name));
  boxes.forEach((one, i) => {
    assert.ok(one.width > 10 && one.height > 6 && one.x >= 0 && one.y >= 0 && one.x + one.width <= width + SMALL && one.y + one.height <= height + SMALL, `${name}: box ${i} is not inside`);
    assert.ok(!boxes.slice(i + 1).some((other) => overlap(one, other)), `${name}: box ${i} is on another one`);
  });
  const parts = lines.flatMap((points, of) => points.slice(1).map(([x, y], i) => {
    const [fromX, fromY] = points[i], flat = Math.abs(y - fromY) < SMALL;
    assert.ok(flat || Math.abs(x - fromX) < SMALL, `${name}: arrow ${of} is slanted`);
    return { of, flat, x: Math.min(x, fromX), y: Math.min(y, fromY), width: Math.abs(x - fromX) || 0.1, height: Math.abs(y - fromY) || 0.1 };
  }));
  for (const part of parts) {
    assert.ok(!boxes.some((one) => overlap(part, one)), `${name}: arrow ${part.of} runs through a box`);
    assert.ok(!parts.some((other) => other.of > part.of && other.flat === part.flat && overlap(part, other)), `${name}: arrow ${part.of} lies on another one`);
  }
  lines.forEach((points, i) => {
    for (const [end, [x, y]] of [[arrows[i].from, points[0]], [arrows[i].to, points.at(-1)]]) {
      const one = boxes.find(({ box }) => box.name === end), inside = (at, start, size) => at > start && at < start + size, on = (at, start, size) => Math.min(Math.abs(at - start), Math.abs(at - start - size)) < SMALL;
      assert.ok(on(x, one.x, one.width) && inside(y, one.y, one.height) || on(y, one.y, one.height) && inside(x, one.x, one.width), `${name}: arrow ${i} does not meet ${end}`);
    }
  });
  labels.forEach((label, i) => {
    assert.ok(label.width >= Math.min(12, 6 * label.arrow.label.length) && label.x >= 0 && label.x + label.width <= width, `${name}: label ${i} is not inside`);
    assert.ok(![...boxes, ...labels.slice(i + 1)].some((other) => overlap(label, other)), `${name}: label ${i} is on a box or a label`);
  });
  return arrows.filter((one) => one.label && !labels.some(({ arrow }) => arrow === one)).length;
}

const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" | ");
const frame = () => ({ until: Infinity, late: false });
const draw = (one, size) => all(diagram(one, size, ROOMS[size], frame(), DARK));
const tip = (nodes, id) => nodes.find((node) => node.$id === id).$tooltip;

test("12 boxes with long names and 16 arrows with long labels do not overlap, at each size", () => {
  for (const [size, room] of [...Object.entries(ROOMS), ["large", NARROW]]) for (const one of [fullest(), tables()]) {
    const layout = layoutOf(one, size, room), lost = check(one, layout, `${one.kind} ${size} ${room.width}`);
    assert.equal(layout.width, room.width);
    if (size !== "large") assert.equal(layout.height, room.height, "only the large view scrolls");
    if (size === "thumb") assert.deepEqual(layout.labels, []);
    else assert.equal(lost, 0, `each label shows in ${size}`);
  }
});

test("no diagram has a box or an arrow on another one", () => {
  let seed = 7, labels = 0, lost = 0;
  const random = (count) => (seed = seed * 48271 % 2147483647) % count;
  for (let i = 0; i < 400; i++) {
    const cells = Array.from({ length: 12 }, (_, cell) => ({ cell, at: random(1000) })).sort((a, b) => a.at - b.at).slice(0, 1 + random(12));
    const boxes = cells.map(({ cell }, k) => box(`${k}`.padEnd(1 + random(40), "x"), "new", cell % 3 + 1, Math.floor(cell / 3) + 1, { fields: Array(i % 2 ? random(9) : 0).fill({ name: "f", state: "new" }) }));
    const pairs = new Set(Array.from({ length: random(17) }, () => `${random(boxes.length)}/${random(boxes.length)}`).filter((pair) => pair.split("/")[0] !== pair.split("/")[1]));
    const one = visual(boxes, [...pairs].map((pair) => arrow(...pair.split("/").map((k) => boxes[k].name), "x".repeat(random(31)) || null)));
    for (const [size, room] of [...Object.entries(ROOMS), ["large", NARROW]]) {
      const missing = check(one, layoutOf(one, size, room), `diagram ${i}, ${size} ${room.width}`);
      if (size !== "thumb") { labels += one.arrows.filter(({ label }) => label).length; lost += missing; }
    }
  }
  assert.ok(lost < labels * 0.01, `${lost} of ${labels} labels have no place`);
});

test("an arrow takes the way with the fewest turns, and arrows do not cross on the board", () => {
  const turns = (boxes, arrows) => plan({ boxes, arrows }).routes.map((route) => route.length - 1);
  assert.deepEqual(plan(webhooks()).routes.map((route) => route.length - 1), [0, 0, 0, 1, 1]);
  const row = [1, 2, 3].map((column) => box(`${column}`, "new", column, 1));
  assert.deepEqual(turns(row, [arrow("1", "3")]), [2], "around a box between them");
  assert.deepEqual(turns([row[0], row[2]], [arrow("1", "3")]), [0], "with no box between them");
  assert.deepEqual(turns(row, [arrow("1", "2"), arrow("2", "1")]), [0, 0]);
  const { lines } = layoutOf({ boxes: row, arrows: [arrow("1", "2"), arrow("2", "1")] }, "panel", ROOMS.panel);
  assert.notEqual(lines[0][0][1], lines[1][0][1], "there and back are two lines");
});

test("each box says its state in words, and what is cut is in the tooltip", () => {
  const one = webhooks(), panel = draw(one, "panel"), large = draw(one, "large");
  const says = (nodes) => one.boxes.map((_, i) => text(nodes.find((node) => node.$id === `diagram-box-${i}`)));
  assert.deepEqual(says(panel), ["Send webhook | Changed", "Retry queue | New", "Worker | Changed", "Failed table | New", "Customer API | Not changed"]);
  assert.deepEqual(says(large).slice(0, 2), ["Send webhook | webhooks/send.ts | Changed", "Retry queue | Outside this repo | New"]);
  assert.equal(tip(panel, "diagram-box-1"), "Retry queue\nOutside this repo\nNew\nTo Worker\nTo Failed table: after 5 tries");
  assert.deepEqual(panel.filter((node) => /label/.test(node.$id)).map(text).sort(), ["POST the event", "after 5 tries", "fails: try again"]);
  const full = fullest(), names = draw(full, "panel");
  FULL.forEach(({ name }, i) => assert.ok(tip(names, `diagram-box-${i}`).startsWith(`${name}\n`)));
  for (const { label, from, to } of full.arrows) assert.ok(names.some((node) => node.$tooltip === `${label}\n${from} to ${to}`), label);
});

test("a table shows its fields, or how many there are", () => {
  const one = visual([box("orders", "changed", 1, 1, { fields: [{ name: "id uuid", state: "unchanged" }, { name: "tries int", state: "new" }] })], []);
  for (const size of ["panel", "large"]) assert.match(text(draw(one, size)[0]), /orders \| (Outside this repo \| )?Changed \| id uuid \| tries int \| New$/);
  const small = draw(tables(), "panel");
  assert.equal(text(small.find((node) => node.$id === "diagram-box-0")), `${long(0)} | New, 8 fields`);
  assert.match(tip(small, "diagram-box-0"), /field 0, new\nfield 1, changed\nfield 2, not changed/);
  assert.equal(draw(tables(), "large").filter(({ kids: [line] }) => typeof line === "string" && line.startsWith("field ")).length, 12 * 8, "the large view shows all");
});

test("a thumbnail has shapes and no text", () => {
  for (const one of [webhooks(), tables()]) {
    const nodes = draw(one, "thumb");
    assert.equal(nodes.filter((node) => node.$border_1).length, one.boxes.length);
    assert.equal(nodes.some((node) => text(node) || node.$tooltip), false);
  }
});

test("a screen reader gets the boxes, their state and the arrows", () => {
  assert.equal(describe(webhooks()), "Boxes: Send webhook, changed; Retry queue, new; Worker, changed; Failed table, new; Customer API, not changed. "
    + "Arrows: Send webhook to Retry queue; Retry queue to Worker; Worker to Customer API, POST the event; Customer API to Retry queue, fails: try again; Retry queue to Failed table, after 5 tries.");
  assert.equal(describe(visual([box("orders", "changed", 1, 1, { fields: [{ name: "tries int", state: "new" }] })], [])), "Boxes: orders, changed, with the fields tries int, new.");
});

test("the frame gives a diagram its size, and the label its text", () => {
  const one = webhooks(), tab = new Pictures(), model = { shown: { work: null, tree: null, target: null }, scope: "session", look: { visuals: [one], notes: [], rest: [] } };
  let redraws = 0;
  const cx = { notify() { redraws++; } }, panel = () => all(tab.panel(model, DARK, false, quiet)), find = (nodes, id) => nodes.find((node) => node.$id === id);
  assert.equal(text(find(panel(), "visuals-preview")), "", "its size is not known yet");
  app.zoom = 2;
  for (let i = 0; i < 2; i++) find(panel(), "visuals-view").$on_size_change({ width: 676, height: 452 }, cx);
  app.zoom = 1;
  assert.equal(redraws, 1);
  const preview = find(panel(), "visuals-preview");
  assert.match(text(preview), /Retry queue \| New/);
  assert.ok(preview.$accessibility_label.includes(describe(one)) && preview.$accessibility_label.endsWith("1 of 1. Open large"));
  assert.deepEqual(tab.room, ROOMS.panel);
});

test("the large view goes through a high diagram with Page Down and Page Up", () => {
  const tab = new Pictures("x"), cx = { notify() {} }, model = { shown: { work: null, tree: null }, scope: "session", look: { visuals: [tables(), webhooks()] } };
  const stage = () => all(tab.large(model, DARK, quiet)).find((node) => node.$id === "visuals-stage");
  stage().$on_size_change(ROOMS.large, cx);
  const [drawing, ...screens] = stage().kids;
  assert.equal(screens.length, 2);
  assert.deepEqual([screens[0].$top, screens[0].$h, screens[1].$top + screens[1].$h], [0, 590, drawing.$h]);
  app.scrolled = [];
  for (const key of ["pagedown", "pagedown", "pageup"]) assert.ok(tab.largeKey(key, cx));
  assert.deepEqual(app.scrolled, [2, 2, 1]);
  tab.largeKey("right", cx);
  assert.equal(tab.screen, 0);
  assert.equal(stage().kids.length, 2, "this one needs no other screen");
});

test("a frame starts only the layouts that it has time for, and the next frames do the rest", () => {
  const visuals = Array.from({ length: 24 }, fullest), tab = new Pictures(), model = { shown: { work: null, tree: null }, scope: "pr", look: { visuals, notes: [], rest: [] } };
  const { now } = Date;
  let time = 0, frames = 0, late;
  Date.now = () => time += 6; // each look at the clock is a layout later
  try {
    do {
      const nodes = all(tab.panel(model, DARK, false, quiet)), drawn = nodes.filter((node) => node.$path).length, before = late?.$id;
      late = nodes.find((node) => /^visuals-late-/.test(node.$id));
      if (late) assert.notEqual(late.$id, before, "a new element, which reports its size again");
      else assert.equal(drawn, 24);
      frames++;
    } while (late);
  } finally { Date.now = now; }
  assert.ok(frames > 4 && frames < 24, `${frames} frames`);
});
