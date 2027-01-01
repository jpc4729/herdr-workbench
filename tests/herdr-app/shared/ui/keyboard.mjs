#!/usr/bin/env node
// The ring of the keyboard. Herdr draws a view only when it is asked to, and the fake makes each other change of the picture an error.
import assert from "node:assert/strict";
import { test } from "node:test";
import { drawsNow, element, fakeHerdr, focusHandle, inputState } from "../../support/herdr.mjs";

const app = {}, herdr = fakeHerdr(app);
const { RingWatch, followTyping } = await import("../../../../herdr-app/shared/ui/keyboard.js");
const timers = [], cx = { notify() {}, timer: { after: (_ms, fn) => timers.push(fn) } };
const passes = () => { for (const fn of timers.splice(0)) fn(cx); };

/** A panel that shows whether it has the keyboard, and the spaces. */
class Panel extends herdr.View {
  handle = focusHandle(app);
  ring = new RingWatch();
  on = () => this.handle.is_focused();
  render(cx) {
    if (this.on()) this.ring.watch(this.on, cx);
    return element("panel").border_color(this.on() ? "accent" : "clear").child(String(herdr.call("spaces", []).length));
  }
}

test("a move of the keyboard draws nothing, so a ring that shows looks for it", () => {
  const panel = new Panel(), ring = () => panel.render(cx).$border_color;
  assert.equal(ring(), "clear");
  panel.handle.focus();
  assert.ok(!drawsNow(panel));
  assert.throws(ring, /nothing asked Herdr for a draw/);
  cx.notify();
  assert.equal(ring(), "accent");
  passes();
  assert.ok(!drawsNow(panel), "the ring is right");
  app.keyboard = null;
  passes();
  assert.ok(drawsNow(panel));
  assert.equal(ring(), "clear");
  assert.equal(timers.length, 0, "nothing looks for a ring that is gone");
});

test("a text field says when it gets the keyboard and when it loses it, and its view draws that", () => {
  const input = inputState({}, app), told = [];
  followTyping(input, (typing) => told.push(typing));
  const field = new class extends herdr.View { render() { return element("field").border_color(told.at(-1) ? "accent" : "muted"); } }(), edge = () => field.render(cx).$border_color;
  assert.equal(edge(), "muted");
  input.focus();
  assert.equal(edge(), "accent");
  input.blur();
  assert.equal(edge(), "muted");
  assert.deepEqual(told, [true, false]);
});

test("the live data that a view read and each shared value draw it again", () => {
  const panel = new Panel(), words = () => panel.render(cx).kids;
  assert.deepEqual(words(), ["0"]);
  app.spaces = [{}];
  assert.deepEqual(words(), ["1"]);
  assert.ok(!drawsNow(panel));
  herdr.call("setShared", ["x", 1]);
  assert.ok(drawsNow(panel));
});
