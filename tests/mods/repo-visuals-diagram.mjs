#!/usr/bin/env node
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { FAKE_INPUT } from "./support/fake-input.mjs";

const mods = new URL("../../herdr-app/mods/", import.meta.url);
const app = globalThis.diagramApp = { paths: 0, painted: [], scrolled: [], zoom: 1 };
const host = `
  const app = globalThis.diagramApp;
  const element = (id) => {
    const node = { $id: id, kids: [] };
    const self = new Proxy(node, {
      get: (_, key) => key in node || /^\\$|^then$/.test(String(key)) ? node[key] : (arg, fn) => {
        if (key === "child") node.kids.push(arg);
        else if (key === "children") node.kids.push(...arg);
        else if (key === "map") return arg(self);
        else if (key === "when") { if (arg) fn(self); }
        else if (key !== "hover" && key !== "focus") node["$" + key] = arg ?? true;
        return self;
      },
    });
    return self;
  };
  export const div = () => element(), h_flex = div, v_flex = div, svg = div, image = (path) => element().image(path), Button = { new: element };
  const path = { move_to: () => path, line_to: () => path, build: () => ({ path: ++app.paths }) };
  export const PathBuilder = { stroke: () => path };
  globalThis.window = { viewport_size: () => ({ width: 1440, height: 900 }), paint_path: (path, color) => { app.painted.push(color); return element().path(path); } };
  ${FAKE_INPUT}
  export const ScrollHandle = { new: () => ({ scroll_to_item: (at) => { app.scrolled.push(at); }, release() {} }) };
  export const settings = () => ({ zoom: app.zoom }), checking = () => false, props = () => ({}), agents = () => [], openOverlay = () => {}, closeOverlay = () => {};
  export const shared = () => null, setShared = () => {}, run = () => {}, hc = () => {}, exec = () => {}, panes = () => [], spaces = () => [], terminals = () => [], machines = () => [], layout = () => null, home = () => "/", appHome = () => "/";
  export const window = () => ({ visible: true }), readTextFile = async () => null, writeTextFile = async () => null, nextCommand = async () => "", focused = () => null, theme = () => ({}), watchFolder = async () => [];
`;
registerHooks({
  resolve: (name, ctx, next) => ["gpui-kit", "gpui-base", "herdr"].includes(name) || name === "fs/promises" && ctx.parentURL?.startsWith(mods.href)
    ? { url: `data:text/javascript,${encodeURIComponent(host)}`, shortCircuit: true } : next(name, ctx),
});
const { describe, diagram, layoutOf, plan } = await import(new URL("repo-visuals/diagram.js", mods));
const { Pictures } = await import(new URL("repo-visuals/pictures.js", mods));

const ROOMS = { panel: { width: 338, height: 226 }, large: { width: 944, height: 590 }, thumb: { width: 102, height: 64 } };
const NARROW = { width: 508, height: 326 }; // of the large view in a window of 700 px
const DARK = { foreground: "#dark-ink", muted: "#dark-muted", accent: "#dark-accent", raised: "#dark-raised", canvas: "#dark-canvas", input: "#dark-input" };
const LIGHT = Object.fromEntries(Object.entries(DARK).map(([name, color]) => [name, color.replace("dark", "light")]));
const STATES = ["new", "changed", "unchanged"];

const box = (name, state, column, row, more = {}) => ({ name, state, column, row, file: null, fields: [], ...more });
const arrow = (from, to, label = null) => ({ from, to, label });
let made = 0;
/** As sets.js gives it to the tab. */
const visual = (boxes, arrows, more = {}) => ({
  key: `set/${++made}`, set: "set", owner: { session: { tool: "claude", id: "s" }, checkout: "/repo" }, place: made, when: "after", label: `${made}`, caption: "A caption", at: 1,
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

const all = (node) => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const text = (node) => typeof node === "string" ? node : (node?.kids ?? []).map(text).filter(Boolean).join(" | ");
const frame = () => ({ until: Infinity, late: false });
const draw = (one, size, t = DARK, room = ROOMS[size]) => all(diagram(one, size, room, frame(), t));
const tip = (nodes, id) => nodes.find((node) => node.$id === id).$tooltip;
/** All colors in a drawing. */
const colors = (nodes) => new Set(nodes.flatMap((node) => [node.$bg, node.$border_color, node.$text_color]).filter(Boolean));

const CASES = {
  "12 boxes with long names and 16 arrows with long labels do not overlap, at each size": () => {
    for (const [size, room] of [...Object.entries(ROOMS), ["large", NARROW]]) for (const one of [fullest(), tables()]) {
      const layout = layoutOf(one, size, room), lost = check(one, layout, `${one.kind} ${size} ${room.width}`);
      assert.equal(layout.width, room.width);
      if (size !== "large") assert.equal(layout.height, room.height, "only the large view scrolls");
      if (size === "thumb") assert.deepEqual(layout.labels, []);
      else assert.equal(lost, 0, `each label shows in ${size}`);
    }
  },
  "no diagram has a box or an arrow on another one": () => {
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
  },
  "an arrow takes the way with the fewest turns, and arrows do not cross on the board": () => {
    const turns = (boxes, arrows) => plan({ boxes, arrows }).routes.map((route) => route.length - 1);
    assert.deepEqual(plan(webhooks()).routes.map((route) => route.length - 1), [0, 0, 0, 1, 1]);
    const row = [1, 2, 3].map((column) => box(`${column}`, "new", column, 1));
    assert.deepEqual(turns(row, [arrow("1", "3")]), [2], "around a box between them");
    assert.deepEqual(turns([row[0], row[2]], [arrow("1", "3")]), [0], "with no box between them");
    assert.deepEqual(turns(row, [arrow("1", "2"), arrow("2", "1")]), [0, 0]);
    const { lines } = layoutOf({ boxes: row, arrows: [arrow("1", "2"), arrow("2", "1")] }, "panel", ROOMS.panel);
    assert.notEqual(lines[0][0][1], lines[1][0][1], "there and back are two lines");
  },
  "a small diagram is in the middle, and one box can show its whole name": () => {
    for (const [size, room] of Object.entries(ROOMS)) {
      const { boxes: [one] } = layoutOf(visual([box("A single service with a rather long name", "changed", 2, 3)], []), size, room);
      assert.ok(Math.abs(one.x + one.width / 2 - room.width / 2) < 1 && Math.abs(one.y + one.height / 2 - room.height / 2) < 1, size);
      if (size === "large") assert.ok(one.width > 340);
    }
  },
  "each box says its state in words, and what is cut is in the tooltip": () => {
    const one = webhooks(), panel = draw(one, "panel"), large = draw(one, "large");
    const says = (nodes) => one.boxes.map((_, i) => text(nodes.find((node) => node.$id === `diagram-box-${i}`)));
    assert.deepEqual(says(panel), ["Send webhook | Changed", "Retry queue | New", "Worker | Changed", "Failed table | New", "Customer API | Not changed"]);
    assert.deepEqual(says(large).slice(0, 2), ["Send webhook | webhooks/send.ts | Changed", "Retry queue | Outside this repo | New"]);
    assert.equal(tip(panel, "diagram-box-1"), "Retry queue\nOutside this repo\nNew\nTo Worker\nTo Failed table: after 5 tries");
    assert.deepEqual(panel.filter((node) => /label/.test(node.$id)).map(text).sort(), ["POST the event", "after 5 tries", "fails: try again"]);
    const full = fullest(), names = draw(full, "panel");
    FULL.forEach(({ name }, i) => assert.ok(tip(names, `diagram-box-${i}`).startsWith(`${name}\n`)));
    for (const { label, from, to } of full.arrows) assert.ok(names.some((node) => node.$tooltip === `${label}\n${from} to ${to}`), label);
  },
  "a table shows its fields, or how many there are": () => {
    const one = visual([box("orders", "changed", 1, 1, { fields: [{ name: "id uuid", state: "unchanged" }, { name: "tries int", state: "new" }] })], []);
    for (const size of ["panel", "large"]) assert.match(text(draw(one, size)[0]), /orders \| (Outside this repo \| )?Changed \| id uuid \| tries int \| New$/);
    const small = draw(tables(), "panel");
    assert.equal(text(small.find((node) => node.$id === "diagram-box-0")), `${long(0)} | New, 8 fields`);
    assert.match(tip(small, "diagram-box-0"), /field 0, new\nfield 1, changed\nfield 2, not changed/);
    assert.equal(draw(tables(), "large").filter(({ kids: [line] }) => typeof line === "string" && line.startsWith("field ")).length, 12 * 8, "the large view shows all");
  },
  "a thumbnail has shapes and no text": () => {
    for (const one of [webhooks(), tables()]) {
      const nodes = draw(one, "thumb");
      assert.equal(nodes.filter((node) => node.$border_1).length, one.boxes.length);
      assert.equal(nodes.some((node) => text(node) || node.$tooltip), false);
    }
  },
  "another theme gives other colors, and makes no new lines": () => {
    const one = webhooks();
    for (const size of Object.keys(ROOMS)) {
      app.painted = [];
      const dark = draw(one, size), { paths } = app, light = draw(one, size, LIGHT);
      assert.equal(app.paths, paths, "the lines are made once");
      assert.deepEqual(app.painted, ["#dark-muted", "#light-muted"]);
      assert.ok([...colors(dark)].every((color) => color.startsWith("#dark-")) && [...colors(light)].every((color) => color.startsWith("#light-")));
      draw(one, size, DARK, { ...ROOMS[size], width: ROOMS[size].width + 1 });
      assert.equal(app.paths, paths + 1, "another size makes them again");
    }
  },
  "a screen reader gets the boxes, their state and the arrows": () => {
    assert.equal(describe(webhooks()), "Boxes: Send webhook, changed; Retry queue, new; Worker, changed; Failed table, new; Customer API, not changed. "
      + "Arrows: Send webhook to Retry queue; Retry queue to Worker; Worker to Customer API, POST the event; Customer API to Retry queue, fails: try again; Retry queue to Failed table, after 5 tries.");
    assert.equal(describe(visual([box("orders", "changed", 1, 1, { fields: [{ name: "tries int", state: "new" }] })], [])), "Boxes: orders, changed, with the fields tries int, new.");
  },
  "the frame gives a diagram its size, and the label its text": () => {
    const one = webhooks(), tab = new Pictures(), model = { shown: { work: null, tree: null, target: null }, scope: "session", look: { visuals: [one], notes: [], rest: [] } };
    let redraws = 0;
    const cx = { notify() { redraws++; } }, panel = () => all(tab.panel(model, DARK, false)), find = (nodes, id) => nodes.find((node) => node.$id === id);
    assert.equal(text(find(panel(), "visuals-preview")), "", "its size is not known yet");
    app.zoom = 2;
    for (let i = 0; i < 2; i++) find(panel(), "visuals-view").$on_size_change({ width: 676, height: 452 }, cx);
    app.zoom = 1;
    assert.equal(redraws, 1);
    const preview = find(panel(), "visuals-preview");
    assert.match(text(preview), /Retry queue \| New/);
    assert.ok(preview.$accessibility_label.includes(describe(one)) && preview.$accessibility_label.endsWith("1 of 1. Open large"));
    assert.deepEqual(tab.room, ROOMS.panel);
  },
  "the large view goes through a high diagram with Page Down and Page Up": () => {
    const tab = new Pictures("x"), cx = { notify() {} }, model = { shown: { work: null, tree: null }, scope: "session", look: { visuals: [tables(), webhooks()] } };
    const stage = () => all(tab.large(model, DARK)).find((node) => node.$id === "visuals-stage");
    stage().$on_size_change(ROOMS.large, cx);
    const [drawing, ...pages] = stage().kids;
    assert.equal(pages.length, 2);
    assert.deepEqual([pages[0].$top, pages[0].$h, pages[1].$top + pages[1].$h], [0, 590, drawing.$h]);
    app.scrolled = [];
    for (const key of ["pagedown", "pagedown", "pageup"]) assert.ok(tab.largeKey(key, cx));
    assert.deepEqual(app.scrolled, [2, 2, 1]);
    tab.largeKey("right", cx);
    assert.equal(tab.page, 0);
    assert.equal(stage().kids.length, 2, "this one needs no other page");
  },
  "a frame starts only the layouts that it has time for, and the next frames do the rest": () => {
    const visuals = Array.from({ length: 24 }, fullest), tab = new Pictures(), model = { shown: { work: null, tree: null }, scope: "pr", look: { visuals, notes: [], rest: [] } };
    const { now } = Date;
    let time = 0, frames = 0, late;
    Date.now = () => time += 6; // each look at the clock is a layout later
    try {
      do {
        const nodes = all(tab.panel(model, DARK, false)), drawn = nodes.filter((node) => node.$path).length, before = late?.$id;
        late = nodes.find((node) => /^visuals-late-/.test(node.$id));
        if (late) assert.notEqual(late.$id, before, "a new element, which reports its size again");
        else assert.equal(drawn, 24);
        frames++;
      } while (late);
    } finally { Date.now = now; }
    assert.ok(frames > 4 && frames < 24, `${frames} frames`);
  },
};
let cases = 0;
for (const [name, fn] of Object.entries(CASES)) {
  try { fn(); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  cases++;
}
console.log(`herdr-app Visuals, diagrams: ${cases} cases passed`);
