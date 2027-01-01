#!/usr/bin/env node
// The Stickies: one stack for all windows, where no edit is lost and no window writes over another one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { all, drawsNow, find, text } from "../../../../support/herdr.mjs";
import { COLORS, EDGE, active, app, block, click, cx, fields, nextTask, render, settle, storage, values } from "../../support/host.mjs";

const { CLEAR } = await import("../../../../../../herdr-app/shared/ui/look.js");

const cards = (row) => find(row, "sticky-list")?.kids ?? [];
function stickies() {
  app.shared["workbench-notes.stickies"] = true;
  return block("stickies");
}
const latest = async () => values(await render(stickies()));
/** The user hides the stack and shows it again. */
async function reopen(view) {
  for (const shown of [false, true]) {
    app.shared["workbench-notes.stickies"] = shown;
    await render(view);
  }
}
const action = (card, name) => click(card, `${name}-${card.$id.slice("sticky-".length)}`);
async function add(view, text) {
  click(await render(view), "add-sticky");
  const [input] = fields(cards(view.render(cx))[0]);
  assert.equal(app.keyboard, input);
  assert.equal(app.revealed, 0);
  input.type(text, cx);
  await settle();
  return input;
}
/** The first `flush` waits until `finish`. */
function delayFirstFlush() {
  const gate = Promise.withResolvers(), stats = { calls: 0, active: 0, peak: 0, finish: gate.resolve };
  app.flush = async () => {
    stats.peak = Math.max(stats.peak, ++stats.active);
    if (++stats.calls === 1) await gate.promise;
    stats.active--;
  };
  return stats;
}

test("New sticky in the palette shows the stack and gives the keyboard to one new card, also when the stack is open", async () => {
  const rail = block("rail"), view = block("stickies");
  assert.equal((await render(view)).kids.length, 0);
  const ask = async () => { app.send("new-sticky"); await Promise.resolve(); return fields(cards(await render(view))[0])[0]; };
  const first = await ask();
  assert.deepEqual([cards(view.render(cx)).length, app.keyboard], [1, first]);
  first.type("one", cx);
  await settle();
  const second = await ask();
  assert.deepEqual([values(await render(view)), app.keyboard], [["", "one"], second]);
  await render(view);
  assert.equal(cards(view.render(cx)).length, 2, "one request adds one card");
  app.space = "s2";
  assert.equal(cards(await render(view)).length, 2, "a tab change adds nothing");
  // Two windows have a copy each, and only one adds the card, also if no window is in front.
  const other = block("stickies");
  assert.equal(cards(await render(other)).length, 2, "a new copy finds no old request");
  for (app.active of [true, false]) {
    const before = cards(await render(view)).length;
    app.send("new-sticky");
    await Promise.resolve();
    view.render(cx);
    other.render(cx);
    await settle();
    assert.equal(JSON.parse(storage.get("stack")).cards.length, before + 1);
    app.space = `s ${app.active}`;
    assert.equal(cards(await render(view)).length, before + 1);
    await render(other);
  }
  app.shared["workbench-notes.new-sticky"] = Date.now() - 6000;
  assert.equal(cards(await render(view)).length, 4, "an old request does nothing");
  assert.ok(active(rail).includes("toggle-stickies"));
  const waits = [];
  app.sleep = async (ms) => { waits.push(ms); };
  app.send("new-sticky");
  await Promise.resolve();
  for (const [one, front] of [[other, false], [view, true]]) {
    app.active = front;
    one.render(cx);
  }
  await settle();
  assert.deepEqual(waits, [200, 0], "the window in front takes the request, also if another one saw it first");
  app.readError = true;
  app.send("new-sticky");
  await Promise.resolve();
  await render(view);
  app.redraws = 0;
  await render(view);
  assert.equal(app.redraws, 0, "a request that nothing can serve is read once");
});

test("rapid edits save the latest sticky without a flush or redraw per keystroke", async () => {
  const sizes = [];
  for (const count of [1, 100]) {
    storage.clear();
    const ids = Array.from({ length: count }, (_, i) => "card" + i);
    for (const id of ids) storage.set(`card:${id}`, JSON.stringify({ id, text: "x".repeat(512), color: 0 }));
    storage.set("stack", JSON.stringify({ cards: ids, copied: [] }));
    const list = storage.get("stack"), view = stickies(), [input] = fields(await render(view));
    Object.assign(app, { writes: [], stackReads: 0, redraws: 0 });
    const flush = delayFirstFlush();
    for (let i = 1; i <= 100; i++) input.type(`Revision ${i}`, cx);
    flush.finish();
    await settle();
    assert.deepEqual([flush.calls, flush.peak, app.redraws], [2, 1, 0]);
    assert.ok(app.stackReads <= 100, "typing compares the list and does not parse it");
    assert.deepEqual([...new Set(app.writes.map((write) => write.key))], ["card:card0"]);
    sizes.push(app.writes.reduce((total, write) => total + write.bytes, 0));
    assert.equal(storage.get("stack"), list);
    assert.equal(fields(view.render(cx))[0], input);
    app.flush = null;
    assert.deepEqual(await latest(), ids.map((_, i) => i ? "x".repeat(512) : "Revision 100"));
  }
  assert.equal(sizes[1], sizes[0], "writing one card must not write other cards");
  const input = await add(stickies(), "new");
  app.stackReads = 0;
  for (let i = 0; i < 10; i++) input.type(`Revision ${i}`, cx);
  assert.equal(app.stackReads, 10, "nor parse the list after this window changed it");
});

test("Stickies shows the same cards in every folder, space and tab, also remote and without a terminal", async () => {
  const view = stickies(), input = await add(view, "Everywhere");
  app.exec = () => assert.fail("no Git for Stickies");
  for (const change of [
    () => { app.pane.cwd = "/other"; }, () => { app.pane.branch = "x"; }, () => { app.space = "s2"; }, () => { app.machine = "remote"; },
    () => { app.pane.focused = false; }, () => { app.machine = null; app.pane = { pane: "e", terminal: null, mod: "workbench-editor", tab: "a", focused: true, cwd: null }; },
  ]) {
    change();
    assert.deepEqual(fields(view.render(cx)), [input], "no gap");
    assert.deepEqual(fields(await render(view)), [input]);
    assert.deepEqual(await latest(), ["Everywhere"]);
  }
  // Another window changed the stack: the next tab shows it.
  const other = stickies();
  await add(other, "From another window");
  app.space = "s1";
  assert.deepEqual([values(await render(view)), input.released], [["From another window", "Everywhere"], undefined]);
  fields(other.render(cx))[1].type("Edited there", cx);
  app.space = "s2";
  assert.deepEqual([values(await render(view)), input.released], [["From another window", "Edited there"], true], "the old field is free");
});

test("Stickies floats at a size that fits, and hides in one click", async () => {
  const rail = block("rail"), stack = block("stickies");
  app.viewport.width = 1584;
  app.sidebar.size.px = 268;
  assert.equal(stack.render(cx).kids.length, 0);
  click(rail.render(cx), "toggle-stickies");
  const empty = await render(stack);
  assert.equal(empty.$w + 2, 302, "the host adds a 1 px frame on each side");
  assert.equal(cards(empty).length, 0);
  const text = await add(stack, "Still editing");
  text.focus();
  const shown = stack.render(cx);
  click(rail.render(cx), "toggle-stickies");
  assert.equal(stack.render(cx).kids.length, 0);
  assert.equal(app.keyboard, null);
  text.type("late", cx);
  click(shown, "add-sticky");
  assert.deepEqual(app.shared, { "workbench-notes.stickies": false });
  click(rail.render(cx), "toggle-stickies");
  assert.deepEqual([values(await render(stack)), text.released], [["Still editing"], true]);
  text.type("later", cx);
  assert.deepEqual([values(await render(stack)), await latest()], [["Still editing"], ["Still editing"]], "its field is another one now");
  app.viewport.width = 816;
  app.viewport.height = 478;
  app.sidebar.hidden = true;
  const narrow = stack.render(cx);
  assert.equal(find(narrow, "sticky-list").$overflow_y_scroll, true, "the native scrollbar clips the last card in a capped list");
  assert.equal(find(narrow, "sticky-list").$max_h, 238, "the list must fit below the title and its gap");
  action(cards(await render(stack))[0], "remove");
  await add(stack, "Again");
  assert.equal(find(stack.render(cx), "sticky-list").$max_h, 194, "and above the Undo row");
  app.viewport.width = 300;
  app.zoom = 1.5;
  assert.ok(stack.render(cx).$w <= 300 / 1.5 - EDGE - 26, "the float stays clear of the rail");
  for (const shows of [false, true, false]) {
    app.shared["workbench-notes.stickies"] = shows;
    stack.render(cx);
  }
  await settle();
  assert.equal(stack.render(cx).kids.length, 0, "it went away before it was there");
});

const SIZE = "workbench-notes.stickies-size";
/** The user drags a handle by `x` and `y`, and lets go. */
function drag(view, id, x, y, release = true) {
  let stopped = false;
  const at = (dx, dy) => ({ position: { x: 500 + dx, y: 300 + dy }, pressed_button: "left", click_count: 1 });
  find(view.render(cx), id).$on_mouse_down.left(at(0, 0), { ...cx, stop_propagation() { stopped = true; } });
  assert.ok(stopped, "else Herdr moves the block");
  view.render(cx).$on_window_mouse_move(at(x / 2, y / 2), cx);
  view.render(cx).$on_window_mouse_move(at(x, y), cx);
  if (release) view.render(cx).$on_window_mouse_up.left(at(x, y), cx);
}
const outer = (view) => { const el = find(view.render(cx), "stickies"); return [el.$w + 2, el.$h && el.$h + 12]; };

test("a drag of a side or the corner sets the size, for all windows and after a restart", async () => {
  const view = stickies(), other = stickies();
  await add(view, "one");
  await render(other);
  view.render(cx).$on_size_change({ width: 300, height: 88 }, cx); // one card
  drag(view, "resize-width", -100, 50);
  assert.deepEqual(outer(view), [402, undefined], "the height still follows the cards");
  drag(view, "resize-height", -100, 150);
  assert.deepEqual(outer(view), [402, 250], "from the height on screen");
  drag(view, "resize-stickies", -40, 60, false);
  assert.deepEqual([outer(view), outer(other)], [[442, 310], [402, 250]], "one write at the end");
  view.render(cx).$on_window_mouse_move({ position: { x: 0, y: 0 } }, cx);
  const again = stickies();
  await render(again);
  for (const one of [view, other, again]) assert.deepEqual(outer(one), [442, 310], "a release outside the window ends the drag there");
  view.render(cx).$on_window_mouse_move({ position: { x: 0, y: 0 }, pressed_button: "left" }, cx);
  assert.deepEqual(outer(view), [442, 310]);
  // The zoom scales what the pointer reports.
  app.zoom = 2;
  app.viewport = { width: 3440, height: 1800 };
  drag(view, "resize-width", -100, 0);
  assert.equal(outer(view)[0], 492);
});

test("the size stays in what is free, and a small window does not change what is saved", async () => {
  const view = stickies();
  await render(view);
  drag(view, "resize-stickies", -5000, 5000);
  const free = 1720 - 2 * EDGE - 363 - 26;
  assert.deepEqual(outer(view), [free, 690 - 196]);
  const saved = structuredClone(app.shared[SIZE]);
  app.viewport = { width: 1000, height: 478 };
  cx.notify();
  assert.deepEqual(outer(view), [free - 720, 282]);
  assert.deepEqual(app.shared[SIZE], saved);
  drag(view, "resize-stickies", 5000, -5000);
  assert.deepEqual(outer(view), [200, 124]);
  for (app.shared[SIZE] of [{ width: "wide", height: null }, { width: -5, height: 0 }]) assert.deepEqual(outer(view), [302, undefined], "damaged data");
});

test("a stack that hides during a drag keeps its size", async () => {
  const view = stickies();
  await render(view);
  drag(view, "resize-width", -100, 0, false);
  await reopen(view);
  view.render(cx).$on_window_mouse_move({ position: { x: 0, y: 0 }, pressed_button: "left" }, cx);
  assert.deepEqual([outer(view), app.shared[SIZE]], [[302, undefined], undefined]);
});

test("the handles are on the sides away from the edge where the block is", async () => {
  const view = stickies();
  await render(view);
  for (const [edge, align, x, y, width, cursor = "nesw"] of [
    ["right", "start", "left", "bottom", 292], ["left", "end", "right", "top", 312], ["bottom", "start", "right", "top", 312], ["top", "center", "right", "bottom", 322, "nwse"],
  ]) {
    app.placement = { edge, align };
    app.shared[SIZE] = {};
    const row = view.render(cx), corner = find(row, "resize-stickies");
    assert.deepEqual([`$${x}` in find(row, "resize-width"), `$${y}` in find(row, "resize-height"), `$${x}` in corner, `$${y}` in corner, `$cursor_${cursor}_resize` in corner], [true, true, true, true, true], `${edge} ${align}`);
    drag(view, "resize-width", 10, 0);
    assert.equal(outer(view)[0], width, `${edge} ${align}`);
  }
});

test("the arrow keys resize, and Enter or a double click brings the automatic size back", async () => {
  /** Whether the corner used the key. */
  const view = stickies(), key = (keystroke) => {
    let stopped = false;
    find(view.render(cx), "resize-stickies").$on_key_down({ keystroke }, { ...cx, stop_propagation() { stopped = true; } });
    return stopped;
  };
  const twice = (id) => find(view.render(cx), id).$on_mouse_down.left({ position: { x: 0, y: 0 }, click_count: 2 }, cx);
  await render(view);
  view.render(cx).$on_size_change({ width: 300, height: 288 }, cx);
  assert.deepEqual([key("down"), Object.keys(app.shared[SIZE])], [true, ["height"]], "the width stays automatic");
  assert.deepEqual(["left", "left", "right", "tab"].map(key), [true, true, true, false]);
  assert.deepEqual(outer(view), [322, 320]);
  key("enter");
  assert.deepEqual(outer(view), [302, undefined]);
  const press = { position: { x: 0, y: 0 }, click_count: 1 }, { redraws } = app;
  find(view.render(cx), "resize-width").$on_mouse_down.left(press, cx);
  for (const _ of ["the release", "another one"]) view.render(cx).$on_window_mouse_up.left(press, cx);
  assert.deepEqual([app.shared[SIZE], app.redraws], [{}, redraws], "a click changes nothing");
  drag(view, "resize-stickies", -50, 50);
  twice("resize-height");
  assert.deepEqual(outer(view), [352, undefined]);
  drag(view, "resize-height", 0, 50);
  twice("resize-width");
  assert.deepEqual(outer(view), [302, 350]);
  twice("resize-stickies");
  assert.deepEqual([outer(view), app.shared[SIZE]], [[302, undefined], {}]);
});

test("a card shows more lines in a higher stack", async () => {
  const view = stickies(), rows = [];
  const input = await add(view, "long");
  input.set_auto_grow = (_least, most) => rows.push(most);
  drag(view, "resize-height", 0, 5000);
  view.render(cx);
  await settle();
  assert.ok(rows.at(-1) > 8 && drawsNow(view), "the field is higher in the next draw");
  find(view.render(cx), "resize-stickies").$on_key_down({ keystroke: "enter" }, cx);
  await render(view);
  assert.equal(rows.at(-1), 8);
});

test("the stack has a title with its buttons, and says what to do when it is empty", async () => {
  const view = stickies(), empty = await render(view);
  assert.match(text(empty), /^Stickies No stickies yet Press \+ to write one\./);
  assert.deepEqual(["add-sticky", "hide-stickies"].map((id) => find(empty, id).$accessibility_label), ["New sticky", "Hide Stickies"]);
  const input = await add(view, "");
  assert.match(text(view.render(cx)), /^Stickies Write a sticky…$/);
  input.type("x", cx);
  assert.equal(text(view.render(cx)), "Stickies", "an empty card says what it is for");
  click(view.render(cx), "hide-stickies");
  assert.deepEqual([app.shared["workbench-notes.stickies"], view.render(cx).kids], [false, []]);
});

test("each color has a paper for a dark and for a light window, and the trash button shows where the user is", async () => {
  const view = stickies(), papers = () => cards(view.render(cx)).map((card) => card.$bg), trash = (at) => find(cards(view.render(cx))[at], `remove-${view.block.stack.cards[at].item.id}`).$text_color;
  for (const text of ["d", "c", "b", "a"]) (await add(view, text)).blur();
  fields(view.render(cx))[0].focus();
  const dark = papers();
  app.dark = false;
  assert.equal(new Set([...dark, ...papers()]).size, 8);
  assert.deepEqual([trash(0), trash(1)], [COLORS.foreground, CLEAR], "the card with the keyboard");
  fields(view.render(cx))[0].blur();
  assert.equal(trash(0), CLEAR);
  cards(view.render(cx))[1].$on_hover(true, cx);
  assert.equal(trash(1), COLORS.foreground);
  const [, old, next] = cards(view.render(cx));
  next.$on_hover(true, cx); // Herdr can say this first
  old.$on_hover(false, cx);
  assert.deepEqual([trash(1), trash(2)], [CLEAR, COLORS.foreground]);
  cards(view.render(cx))[2].$on_hover(false, cx);
  assert.equal(trash(2), CLEAR);
  cards(view.render(cx))[1].$on_hover(true, cx);
  await reopen(view); // a hidden card does not say that the pointer left it
  assert.equal(trash(1), CLEAR);
});

test("the text, order and colors survive a restart", async () => {
  const view = stickies(), text = "  \n  Preserve ✓\n";
  const first = await add(view, text), second = await add(view, "Two");
  assert.equal(all(view.render(cx)).find((el) => el.$state === first).$line_height, "20px");
  assert.deepEqual(fields(view.render(cx)), [second, first]);
  const before = cards(view.render(cx)).map((card) => [card.$id, card.$bg]);
  assert.notEqual(before[0][1], before[1][1]);
  const again = cards(await render(stickies()));
  assert.deepEqual(again.flatMap(values), ["Two", text]);
  assert.deepEqual(again.map((card) => [card.$id, card.$bg]), before);
});

test("the trash button deletes at once, and Undo brings back the text, color and place", async () => {
  const view = stickies();
  for (const text of ["d", "c", "b", "a"]) await add(view, text);
  const before = cards(await render(view)).map((card) => [card.$id, card.$bg]);
  assert.equal(find(view.render(cx), "sticky-deleted"), undefined);
  action(cards(view.render(cx))[1], "remove");
  assert.deepEqual(values(view.render(cx)), ["a", "c", "d"], "without a question");
  action(cards(view.render(cx))[1], "remove");
  await settle();
  assert.deepEqual(await latest(), ["a", "d"]);
  const row = view.render(cx);
  assert.equal(text(find(row, "sticky-deleted")), "Sticky deleted Undo");
  assert.equal(find(row, "stickies").kids.at(-1).$id, "sticky-deleted", "under the cards");
  click(row, "undo-sticky");
  assert.deepEqual(values(view.render(cx)), ["a", "c", "d"]);
  click(view.render(cx), "undo-sticky");
  assert.equal(find(view.render(cx), "undo-sticky"), undefined);
  await settle();
  const after = cards(await render(stickies()));
  assert.deepEqual(after.flatMap(values), ["a", "b", "c", "d"]);
  assert.deepEqual(after.map((card) => [card.$id, card.$bg]), before);
  // The last one, before its deletion reached the disk, and after a new card.
  action(cards(view.render(cx))[3], "remove");
  click(view.render(cx), "undo-sticky");
  await settle();
  assert.deepEqual(await latest(), ["a", "b", "c", "d"]);
  const [first] = cards(view.render(cx)), [field] = fields(first);
  for (const _ of ["a click", "a double click"]) action(first, "remove");
  await add(view, "new");
  assert.ok(field.released, "the field of a deleted card is free");
  const undo = view.render(cx);
  for (const _ of ["a click", "a double click"]) click(undo, "undo-sticky");
  assert.equal(find(view.render(cx), "undo-sticky"), undefined);
  assert.deepEqual(await latest(), ["new", "a", "b", "c", "d"]);
  fields(view.render(cx))[1].type("a again", cx);
  await settle();
  assert.deepEqual(await latest(), ["new", "a again", "b", "c", "d"]);
  action(cards(view.render(cx))[0], "remove");
  await reopen(view);
  assert.equal(find(view.render(cx), "undo-sticky"), undefined, "it ends when the stack hides");
});

test("Undo leaves the unsaved text of another card alone", async () => {
  const view = stickies(), input = await add(view, "b");
  await add(view, "a");
  app.writeError = true;
  input.type("b, not saved", cx);
  app.writeError = false;
  action(cards(view.render(cx))[0], "remove");
  click(view.render(cx), "undo-sticky");
  await settle();
  assert.deepEqual(values(view.render(cx)), ["a", "b, not saved"]);
});

test("a deletion that fails after Undo adds no second card", async () => {
  const view = stickies(), disk = Promise.withResolvers();
  await add(view, "a");
  app.flush = () => disk.promise;
  action(cards(view.render(cx))[0], "remove");
  click(view.render(cx), "undo-sticky");
  app.flush = null;
  disk.reject(Error("Flush failed"));
  await settle();
  await reopen(view);
  const row = view.render(cx);
  assert.deepEqual([values(row), /Not saved/.test(text(row))], [["a"], false]);
});

test("Undo that cannot save keeps the card with “Try again”", async () => {
  const view = stickies();
  await add(view, "b");
  await add(view, "a");
  action(cards(await render(view))[1], "remove");
  await settle();
  app.writeError = "stack"; // the card itself still fits
  click(view.render(cx), "undo-sticky");
  assert.equal([...storage.keys()].filter((key) => key.startsWith("card:")).length, 1, "no card without its place in the list");
  const failed = view.render(cx);
  assert.match(text(failed), /Not saved.*Try again/);
  app.writeError = false;
  action(cards(failed).find((card) => text(card)), "retry");
  await settle();
  assert.deepEqual(await latest(), ["a", "b"]);
});

test("two windows add, edit and delete different stickies without overwriting the stack", async () => {
  const a = stickies(), b = stickies();
  await render(b);
  await add(a, "first");
  await add(b, "second");
  const one = stickies(), two = stickies();
  const left = cards(await render(one)), right = cards(await render(two));
  assert.equal(left.length, 2);
  fields(left[0])[0].type("edited B", cx);
  fields(right[1])[0].type("edited A", cx);
  assert.deepEqual(await latest(), ["edited B", "edited A"]);
  action(left[0], "remove");
  action(right[1], "remove");
  assert.deepEqual(await latest(), []);
});

test("a stale edit gets a separate editable copy, even after deletion", async () => {
  const a = stickies(), b = stickies(), c = stickies();
  const input = await add(a, "start");
  const [other] = fields(await render(b)), [stale] = fields(await render(c));
  const original = cards(a.render(cx))[0].name;
  input.type("newer", cx);
  other.type("my draft", cx);
  other.type("continued", cx);
  assert.deepEqual(await latest(), ["continued", "newer"]);
  const last = stickies();
  action(cards(await render(last))[1], "remove");
  stale.type("after deletion", cx);
  const recovered = await render(stickies());
  assert.deepEqual(values(recovered), ["after deletion", "continued"]);
  assert.ok(cards(recovered).every((card) => card.$id !== original));
});

test("a stale trash button cannot delete a newer edit", async () => {
  const a = stickies(), b = stickies();
  const input = await add(a, "old");
  const card = cards(await render(b))[0];
  input.type("updated", cx);
  action(card, "remove");
  assert.deepEqual(values(await render(b)), ["updated"]);
  assert.equal(find(b.render(cx), "undo-sticky"), undefined);
  assert.deepEqual(await latest(), ["updated"]);
  assert.match(app.notices.at(-1).body, /changed/i);
  assert.doesNotMatch(app.notices.at(-1).body, /updated/);
  const [kept] = cards(b.render(cx));
  action(cards(a.render(cx))[0], "remove");
  action(kept, "remove");
  assert.deepEqual([await latest(), [...storage.keys()], app.notices.length], [[], ["stack"], 1], "a sticky that is gone can go here too");
  click(a.render(cx), "undo-sticky");
  fields(a.render(cx))[0].type("newer", cx);
  click(b.render(cx), "undo-sticky");
  assert.deepEqual(await latest(), ["updated", "newer"], "both windows can bring it back, and no text is lost");
});

test("a late change cannot restore a sticky while its deletion flushes", async () => {
  const view = stickies(), input = await add(view, "original");
  app.flush = async () => { throw Error("Flush failed"); };
  action(cards(view.render(cx))[0], "remove");
  input.type("late", cx);
  await settle();
  const failed = view.render(cx);
  assert.deepEqual([values(failed), await latest()], [["original"], []], "the card of a failed deletion has its text");
  app.flush = null;
  action(cards(failed)[0], "retry");
  await settle();
  assert.deepEqual(values(view.render(cx)), []);
});

test("a sticky that could not be deleted keeps what the user types in it, and its trash button tries again", async () => {
  for (const [what, fails] of Object.entries({ "the storage refuses it": { writeError: true }, "the disk refuses it": { flush: async () => { throw Error("Flush failed"); } } })) {
    const refused = async () => {
      storage.clear();
      const view = stickies();
      await add(view, "old");
      Object.assign(app, fails);
      action(cards(view.render(cx))[0], "remove");
      await settle();
      Object.assign(app, { writeError: false, flush: null });
      assert.match(text(view.render(cx)), /Not deleted Try again/, what);
      return view;
    };
    const kept = await refused();
    fields(kept.render(cx))[0].type("my new text", cx);
    assert.equal(find(kept.render(cx), "undo-sticky"), undefined, "Undo would bring back the old text");
    assert.doesNotMatch(text(kept.render(cx)), /Not deleted/, what);
    await settle();
    assert.deepEqual([values(kept.render(cx)), await latest()], [["my new text"], ["my new text"]], what);
    const gone = await refused();
    action(cards(gone.render(cx))[0], "remove");
    await settle();
    assert.deepEqual([values(gone.render(cx)), await latest()], [[], []], what);
    click(gone.render(cx), "undo-sticky");
    assert.deepEqual([values(gone.render(cx)), find(gone.render(cx), "undo-sticky")], [["old"], undefined], what);
    await settle();
  }
});

test("an edit does not go through the whole stack", async () => {
  const view = stickies();
  await add(view, "a");
  const { stack } = view.block;
  stack.shown = () => assert.fail("it read the order of all cards");
  stack.save(stack.cards[0], "edit", cx, false);
});

test("a failed deletion offers “Try again” and never deletes a newer edit on retry", async () => {
  const a = stickies(), b = stickies(), input = await add(a, "before"), card = cards(await render(b))[0];
  app.writeError = true;
  action(card, "remove");
  const failed = await render(b);
  assert.match(text(failed), /Not deleted.*Try again/);
  assert.equal(find(failed, "undo-sticky"), undefined);
  app.writeError = false;
  input.type("changed", cx);
  action(cards(failed)[0], "retry");
  assert.deepEqual(values(await render(b)), ["changed"]);
});

test("an unchanged “Try again” saves the newest edit but cannot retry a later deletion", async () => {
  const view = stickies(), input = await add(view, "original");
  app.writeError = true;
  input.type("one", cx);
  const first = cards(view.render(cx))[0];
  app.redraws = 0;
  input.type("two", cx);
  assert.equal(app.redraws, 0);
  app.writeError = false;
  action(first, "retry");
  assert.deepEqual(await latest(), ["two"]);
  app.redraws = 0;
  input.type("two again", cx);
  await settle();
  assert.equal(app.redraws, 0, "the next edit draws nothing");
  app.writeError = true;
  input.type("three", cx);
  const failed = cards(view.render(cx))[0];
  action(failed, "remove");
  app.writeError = false;
  action(failed, "retry");
  assert.deepEqual(await latest(), ["two again"]);
});

test("failed saves keep their text while hidden and retry against the latest version", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "before");
  const [newer] = fields(await render(other));
  app.writeError = true;
  input.type("mine", cx);
  await add(view, "another draft");
  app.shared["workbench-notes.stickies"] = false;
  assert.equal(fields(view.render(cx)).length, 0);
  app.writeError = false;
  app.shared["workbench-notes.stickies"] = true;
  newer.type("theirs", cx);
  const restored = await render(view);
  assert.deepEqual(values(restored), ["another draft", "mine"]);
  assert.match(text(restored), /Not saved.*Try again/);
  for (const card of cards(restored)) action(card, "retry");
  assert.doesNotMatch(text(await render(view)), /Not saved/);
  assert.deepEqual(await latest(), ["mine", "another draft", "theirs"]);
});

test("a failed edit stays recoverable after another window deletes the card and the tab changes", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "before");
  const card = cards(await render(other))[0];
  app.writeError = true;
  input.type("mine", cx);
  app.writeError = false;
  action(card, "remove");
  await settle();
  assert.deepEqual([...storage.keys()], ["stack"]);
  app.space = "s2";
  action(cards(await render(view))[0], "retry");
  assert.deepEqual(await latest(), ["mine"]);
});

test("out-of-order flushes cannot clear newer errors and final flush failures are reported", async () => {
  const view = stickies(), input = await add(view, "pending");
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  input.type("older", cx);
  app.flush = async () => { throw Error("Flush failed"); };
  input.type("latest", cx);
  finish();
  await settle();
  assert.match(text(view.render(cx)), /Not saved.*Try again/);
  await assert.rejects(view.close(), /Flush failed/);
  assert.match(app.notices.at(-1).body, /Flush failed/);
  assert.deepEqual(await latest(), ["latest"]);
});

test("“Try again” after a failed flush respects a later deletion of the accepted edit", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "draft");
  app.flush = async () => { throw Error(); }; // also without a reason
  input.type("reviewed", cx);
  await settle();
  assert.match(text(view.render(cx)), /Not saved.*Try again/);
  app.flush = null;
  const row = await render(other);
  assert.deepEqual(values(row), ["reviewed"]);
  action(cards(row)[0], "remove");
  await settle();
  let flushes = 0;
  app.flush = () => { flushes++; };
  action(cards(view.render(cx))[0], "retry");
  assert.doesNotMatch(text(view.render(cx)), /Not saved/, "the click shows at once");
  assert.deepEqual(values(await render(view)), []);
  assert.equal(flushes, 1);
  assert.deepEqual(await latest(), []);
});

test("“Try again” stays if the stack cannot be read after the save", async () => {
  const view = stickies(), input = await add(view, "draft");
  app.flush = async () => { throw Error("Flush failed"); };
  input.type("reviewed", cx);
  await settle();
  app.flush = null;
  const again = () => find(view.render(cx), `retry-${view.block.stack.cards[0].item.id}`);
  for (const [fails, reason] of [[true, /Flush failed/], [false, /Cannot read notes/]]) {
    assert.match(again().$tooltip, reason);
    app.readError = fails;
    again().$on_click({}, cx);
    await settle();
  }
  assert.equal(again(), undefined);
  assert.deepEqual(await latest(), ["reviewed"]);
});

test("closing while a flush is pending respects a later deletion of that edit", async () => {
  const view = stickies(), input = await add(view, "draft");
  let finish;
  app.flush = () => new Promise((resolve) => { finish = resolve; });
  input.type("reviewed", cx);
  const pending = nextTask();
  app.flush = null;
  const other = stickies(), row = await render(other);
  action(cards(row)[0], "remove");
  await settle();
  let flushes = 0;
  app.flush = () => { flushes++; };
  const closing = view.close();
  assert.equal(flushes, 0);
  finish();
  await Promise.all([pending, closing]);
  assert.equal(flushes, 1);
  assert.deepEqual(await latest(), []);
});

test("closing retries failed edits, rejects late changes and never writes over another window", async () => {
  const view = stickies(), other = stickies(), input = await add(view, "original"), [newer] = fields(await render(other));
  app.writeError = true;
  input.type("draft", cx);
  app.writeError = false;
  newer.type("theirs", cx);
  const closing = view.close();
  input.type("late", cx);
  await closing;
  assert.deepEqual(await latest(), ["draft", "theirs"]);
  app.flush = async () => { throw Error("Disk full"); };
  await other.close();
  assert.deepEqual(app.notices, [], "nothing to save");
});

test("closing saves the other cards even after one write fails, and shows no text", async () => {
  const view = stickies();
  const first = await add(view, "one"), blocked = [...storage.keys()].find((key) => key.startsWith("card:"));
  const second = await add(view, "two");
  app.writeError = true;
  first.type("Secret one", cx);
  second.type("Secret two", cx);
  app.writeError = blocked;
  await assert.rejects(view.close(), /^Error: Disk full$/);
  assert.equal(app.notices.at(-1).body, "Disk full");
  assert.deepEqual(await latest(), ["Secret two", "one"]);
});

test("a damaged or unreadable stack cannot be overwritten, not even by a pending edit, and no error shows its text", async () => {
  const view = stickies(), input = await add(view, "original");
  const cardKey = [...storage.keys()].find((key) => key.startsWith("card:"));
  const good = { stack: storage.get("stack"), [cardKey]: storage.get(cardKey) };
  const id = cardKey.slice("card:".length);
  for (const [key, bad] of [["stack", "SECRET{"], ["stack", "[]"], ["stack", JSON.stringify({ cards: [id, id], copied: [] })], ["stack", '{"cards":[]}'],
    [cardKey, "SECRET"], [cardKey, '{"id":"different","text":"SECRET","color":0}'], [cardKey, JSON.stringify({ id, text: "SECRET", color: 9 })]]) {
    storage.set(key, bad);
    const failed = await render(stickies());
    assert.equal(find(failed, "add-sticky"), undefined);
    assert.equal(fields(failed).length, 0);
    assert.match(text(failed), /Cannot open Stickies.*Try again/);
    input.type("draft", cx);
    await settle();
    assert.equal(storage.get(key), bad);
    assert.doesNotMatch(JSON.stringify([text(failed), text(view.render(cx)), app.notices]), /SECRET/);
    storage.set(key, good[key]);
  }
  await view.close();
  app.readError = true;
  const reloaded = stickies();
  click(await render(reloaded), "hide-stickies");
  assert.deepEqual(reloaded.render(cx).kids, [], "the error goes away with the stack");
  app.shared["workbench-notes.stickies"] = true;
  const failed = await render(reloaded);
  app.readError = false;
  click(failed, "retry-load");
  assert.deepEqual(values(await render(reloaded)), ["draft"]);
  await add(reloaded, "two");
  storage.delete([...storage.keys()].find((key) => storage.get(key).includes('"draft"')));
  assert.deepEqual(await latest(), ["two"], "a card that is gone hides no other one");
});
