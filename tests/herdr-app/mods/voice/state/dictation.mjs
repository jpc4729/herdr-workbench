#!/usr/bin/env node
// The recording without its card, which it only tells what happens.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { fakeHerdr } from "../../../support/herdr.mjs";

const app = { shared: {}, started: [], runs: [], answers: [], tasks: [] };
fakeHerdr(app, {
  appHome: () => "/root/herdr-app", panes: () => app.panes ?? [], focused: () => app.panes?.[0], run: (name) => { app.runs.push(name); }, readTextFile: async () => null, writeTextFile: async (path) => { app.answers.push(path.split("/").at(-1)); await app.write?.(); },
  exec: (_command, args) => { app.started.push(args.at(-1)); return new Promise((resolve) => { app.end = (live) => resolve({ code: 0, stdout: JSON.stringify(live), stderr: "" }); }); },
});
const { Dictation } = await import("../../../../../herdr-app/mods/voice/state/dictation.js");

const cx = { notify() {}, spawn(fn) { app.tasks.push(fn(cx)); }, sleep: () => new Promise((resolve) => setImmediate(resolve)) };
const told = [], tell = (name) => () => { told.push(name); };
const started = [];
const start = () => { const one = new Dictation("p", "api", { focus: tell("focus"), leave: tell("leave"), keyUp: async () => true, watch() {} }); one.start(cx); started.push(one); return one; };
// A recording follows its listener until someone drops it.
afterEach(() => { Object.assign(app, { panes: [], write: null }); return Promise.all(started.splice(0).map((one) => one.drop())); });

test("another language starts again only before the first word, and a dropped recording tells nothing", async () => {
  const one = start();
  one.live = { ...one.live, language: "en", languages: ["en", "es"], text: "words" };
  one.speak("es", cx);
  one.live = { ...one.live, text: "" };
  one.speak("en", cx);
  assert.equal(app.started.length, 1);
  one.speak("es", cx);
  await cx.sleep();
  assert.deepEqual(app.started, ["", "es"]);
  await one.drop();
  app.end({ ...one.live, state: "failed", error: "It broke." });
  await cx.sleep();
  assert.deepEqual([one.problem, told, app.answers.includes("cancel")], ["", [], true]);
});

test("a new start forgets that the last one ended", async () => {
  const one = start();
  one.stop(cx);
  assert.equal(one.writing, true);
  one.start(cx);
  assert.equal(one.writing, false);
  await one.drop();
});

test("an end that fails while the words wait for a key pastes nothing", async () => {
  let fail, up;
  Object.assign(app, { panes: [{ pane: "p", terminal: "t" }], write: () => new Promise((_resolve, reject) => { fail = reject; }) });
  const one = start(), { recording } = one;
  one.tell.keyUp = () => new Promise((resolve) => { up = resolve; });
  one.live = { ...one.live, state: "paste", text: "words" };
  one.stop(cx);
  const pasted = one.paste(recording, { ...cx, read_from_clipboard: () => "words " });
  up(true);
  await cx.sleep();
  assert.deepEqual(app.runs, []);
  fail(Error("The disk is full."));
  assert.deepEqual([await pasted, app.runs, one.unstopped], [true, [], true]);
});

test("a key that goes down again while the end waits gets its time too, and a failed end keeps the words on the card", async () => {
  for (const fails of [false, true]) {
    let end, looks = 0;
    Object.assign(app, { runs: [], panes: [{ pane: "p", terminal: "t" }], write: () => new Promise((resolve, reject) => { end = () => fails ? reject(Error("The disk is full.")) : resolve(); }) });
    const one = start(), { recording } = one;
    one.tell.keyUp = async () => fails ? false : ++looks > 0;
    one.live = { ...one.live, state: "paste", text: "words" };
    one.stop(cx);
    const pasted = one.paste(recording, { ...cx, read_from_clipboard: () => "words " });
    await cx.sleep();
    end();
    assert.equal(await pasted, true);
    assert.deepEqual([looks, recording.given, app.runs], fails ? [0, false, []] : [2, true, ["pane.focus", "terminal.paste"]]);
  }
});

test("a paste that comes after the listener ended leaves the keyboard on the card", async () => {
  Object.assign(app, { runs: [], panes: [{ pane: "p", terminal: "t" }] });
  const one = start(), { recording } = one;
  one.live = { ...one.live, state: "paste", text: "words" };
  one.tell.keyUp = async () => { recording.over = true; return true; };
  assert.deepEqual([await one.paste(recording, { ...cx, read_from_clipboard: () => "words " }), app.runs, recording.given], [true, [], false]);
});
