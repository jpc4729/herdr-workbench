#!/usr/bin/env node
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { drawsAsHerdr, fakeHerdr, find, focusHandle, text, until } from "../../support/herdr.mjs";

// The card with a fake program: `app.say(live)` writes what the program would, and `app.files` has the answers of the card.
const app = {};
fakeHerdr(app, {
  appHome: () => "/root/herdr-app",
  openOverlay: (spec) => { app.overlays.push(spec); return "o1"; },
  exec: (command, args) => { app.started.push(args.slice(2)); return new Promise((resolve) => { app.end = (live, code = 0) => resolve({ code, stdout: code ? "" : `${JSON.stringify(live)}\n`, stderr: code ? "it broke" : "" }); }); },
  readTextFile: async () => app.live ? JSON.stringify(app.live) : null,
  writeTextFile: async (path) => { app.files.push(path.split("/").at(-1)); },
  run: (name, args) => { app.runs.push(name); if (name === "pane.focus" && app.focuses) app.focused = { pane: args.pane }; },
  keys: () => app.keys, theme: () => ({}),
});
const { default: Voice } = await import("../../../../herdr-app/mods/voice/main.js");
const { listening, press, voice } = await import("../../../../herdr-app/shared/voice.js");
drawsAsHerdr(Voice);

const cx = {
  notify() {}, stop_propagation() {}, spawn(fn) { fn(cx); }, focus_handle: () => focusHandle(app),
  sleep: () => new Promise((resolve) => { setTimeout(resolve, 1); }),
};
const HEARD = { state: "listening", text: "run the tests", level: 0.5, language: "en-US", languages: ["en-US", "es-US"], error: "" };
const cards = [];
/** Open the card as the rail does, and give what the program says first. */
async function open(held = true, live = HEARD) {
  press(held);
  app.props = { ...app.overlays.at(-1).props, overlay: "o1" };
  const card = new Voice();
  card.init(app.props, cx);
  cards.push(card);
  app.live = live;
  if (live) await until(() => card.live.state === live.state);
  return card;
}
const drawn = (card) => card.render(cx);
const key = (card, name, more = {}) => drawn(card).$on_key_down({ key: name, ...more }, cx);
/** The user talked for longer than a tap. */
const talked = (card) => { card.began -= 1000; };
const release = (card) => drawn(card).$on_key_up({ key: "space" }, cx);

beforeEach(async () => {
  for (const card of cards.splice(0)) await card.close();
  Object.assign(voice, { card: null, ended: 0, repeats: false });
  Object.assign(app, {
    started: [], files: [], runs: [], overlays: [], closed: [], notices: [], shared: {}, live: null, active: true, focuses: true, zoom: 1, keyboard: null, keys: [],
    spaces: [{ id: "s", active: true, tabs: [{ id: "t", active: true, name: "api", named: true }] }],
    panes: [{ pane: "p", terminal: "t1", tab: "t", cwd: "/repo", title: "Codex", focused: true, status: "idle" }], focused: { pane: "p", terminal: "t1" },
  });
});

test("a hold shows the words live, and the release pastes them without Enter", async () => {
  const card = await open();
  assert.match(text(drawn(card)), /Listening to api .*run the tests Release to paste/);
  assert.equal(app.keyboard, card.handle, "the release of the key comes to the card");
  talked(card);
  release(card);
  await until(() => app.files.includes("stop"));
  app.live = { ...HEARD, state: "paste", text: "Run the tests." };
  await until(() => app.files.includes("pasted"));
  assert.deepEqual(app.runs, ["pane.focus", "terminal.paste"], "nothing presses Enter");
  app.end({ ...HEARD, state: "done" });
  await until(() => app.closed.length);
  assert.deepEqual([app.closed, app.notices], [["o1"], []]);
});

test("a key that repeats opens one card, and the next press ends a tap", async () => {
  const card = await open();
  for (let i = 0; i < 3; i++) {
    press(true);
    app.send(app.runs.pop().split(".")[1]);
    await cx.sleep();
  }
  assert.deepEqual([app.overlays.length, app.files], [1, []]);
  release(card); // at once: a tap
  assert.match(text(drawn(card)), /Enter to paste/);
  key(card, "space", { is_held: true });
  assert.deepEqual(app.files, []);
  press(true);
  app.send(app.runs.pop().split(".")[1]);
  await until(() => app.files.includes("stop"));
});

test("Enter and a second click also end the recording, and Escape drops it", async () => {
  for (const end of [(card) => key(card, "enter"), () => { press(false); app.send(app.runs.pop().split(".")[1]); }]) {
    const card = await open(false);
    end(card);
    await until(() => app.files.includes("stop"));
    app.files = [];
    await card.close();
  }
  const card = await open(false);
  app.runs = [];
  key(card, "escape");
  assert.deepEqual(app.closed, ["o1"]);
  await card.close();
  assert.deepEqual([app.files.includes("cancel"), app.runs.includes("terminal.paste"), listening()], [true, false, false]);
});

test("the words stay on the clipboard if the terminal cannot take them safely", async () => {
  for (const [change, why] of [
    [() => { app.panes[0].status = "blocked"; }, /waits for your answer/], [() => { app.panes = []; }, /closed/],
    [() => { app.focuses = false; app.focused = { pane: "other" }; }, /did not take the keyboard/],
  ]) {
    Object.assign(app, { live: null, focuses: true, focused: { pane: "p" }, files: [], runs: [], notices: [], panes: [{ pane: "p", terminal: "t1", tab: "t", cwd: "/repo", title: "Codex", focused: true, status: "idle" }] });
    const card = await open();
    change();
    app.live = { ...HEARD, state: "paste" };
    await until(() => app.files.includes("keep"));
    assert.match(app.notices[0].body, why);
    assert.ok(!app.runs.includes("terminal.paste"));
    await card.close();
  }
});

test("a release before it listens still ends it, and says that Voice is ready now", async () => {
  const card = await open(true, { ...HEARD, state: "building", text: "" });
  assert.match(text(drawn(card)), /Preparing Voice for the first time/);
  talked(card);
  release(card);
  await until(() => app.files.includes("stop"));
  app.end({ ...HEARD, state: "done", text: "" });
  await until(() => app.closed.length);
  assert.equal(app.notices[0].title, "Voice is ready now");
});

test("Escape before the program answers still turns the microphone off, and nothing is written after the end", async () => {
  const card = await open(true, null);
  key(card, "escape");
  await card.close();
  assert.deepEqual(app.files, ["cancel"]);
  const other = await open();
  app.files = [];
  app.end({ ...HEARD, state: "done", text: "" });
  await until(() => app.closed.length === 2);
  await other.close();
  assert.deepEqual(app.files, [], "it would make the folder again");
});

test("the key that ended a card opens no new one until it is up", async () => {
  const card = await open(false);
  press(true);
  app.send(app.runs.pop().split(".")[1]);
  await until(() => app.files.includes("stop"));
  await card.close();
  press(true); // it repeats
  press(true);
  assert.equal(app.overlays.length, 1);
  voice.ended -= 400; // the first repeat of a new press takes longer than the next one of an old press
  press(true);
  assert.equal(app.overlays.length, 2);
});

test("a new hold while the last words are written opens the next card", async () => {
  const card = await open();
  talked(card);
  release(card);
  const again = async () => { press(true); if (app.runs.at(-1) === "workbench-voice.press") { app.send("press"); app.runs = []; await cx.sleep(); } };
  await again();
  await again();
  await card.close();
  await again();
  assert.equal(app.overlays.length, 2);
});

test("a click elsewhere says how to go on, and another app ends a hold", async () => {
  const card = await open();
  await until(() => card.typing);
  app.keyboard = null;
  await until(() => !card.typing);
  press(true); // the key is still down
  app.send(app.runs.pop().split(".")[1]);
  await until(() => card.typing);
  assert.deepEqual([card.down, app.files], [true, []], "the hold goes on");
  app.keyboard = null;
  card.pressed -= 2000; // it is up
  await until(() => !card.down && !card.typing);
  assert.match(text(drawn(card)), /Click this card, then press Enter/);
  assert.deepEqual(app.files, []);
  await card.close();
  const other = await open();
  app.files = [];
  app.active = false;
  await until(() => app.files.includes("stop"));
  await other.close();
});

test("an error during a hold is still there after the release, with the words so far", async () => {
  const card = await open();
  app.end({ ...HEARD, state: "failed", error: "The microphone went away." });
  await until(() => card.problem);
  talked(card);
  release(card);
  assert.deepEqual(app.closed, []);
  assert.match(text(drawn(card)), /The microphone went away\. run the tests/);
  let copied;
  find(drawn(card), "voice-copy").$on_click({}, { ...cx, write_to_clipboard(value) { copied = value; } });
  assert.deepEqual([copied, app.closed], ["run the tests", ["o1"]]);
});

test("a failure stays on the card until the user closes it", async () => {
  for (const [live, code, why] of [[{ ...HEARD, state: "failed", error: "Allow the microphone." }, 0, /Allow the microphone/], [null, 1, /it broke/]]) {
    const card = await open();
    app.end(live, code);
    await until(() => card.problem);
    assert.match(text(drawn(card)), why);
    assert.deepEqual(app.closed, []);
    key(card, "escape");
    assert.deepEqual(app.closed.splice(0), ["o1"]);
    await card.close();
  }
});

test("another language starts again and is the choice from then on", async () => {
  const card = await open();
  assert.equal(app.started[0][2], "");
  find(drawn(card), "voice-language").$on_click({}, cx);
  assert.deepEqual([app.started.length, app.started[1][2], app.shared["workbench-voice.language"]], [2, "es-US", "es-US"]);
  await until(() => app.files.includes("cancel"));
});

test("the language button works while the key is down, and the hold goes on", async () => {
  const card = await open();
  let stopped = false;
  find(drawn(card), "voice-language").$on_mouse_down.right({}, { ...cx, stop_propagation() { stopped = true; } });
  assert.deepEqual([stopped, card.down, app.started.length], [true, true, 2]);
  await until(() => app.files.includes("cancel"));
  assert.ok(!app.files.includes("stop"));
});

test("the card stays in the window and offers the key only while there is none", async () => {
  Object.assign(app, { zoom: 2, viewport: { width: 1000, height: 700 } });
  const card = await open();
  const { kind, width, height, at } = app.overlays[0];
  assert.equal(kind, "window", "a click beside it does not close it");
  assert.ok(at.x >= 0 && at.x + width * 2 <= 1000 && at.y >= 0 && at.y + height * 2 <= 700, JSON.stringify(app.overlays[0]));
  assert.ok(find(drawn(card), "voice-key"));
  app.keys = [{ section: "layout:workbench", keys: "ctrl-space", action: "workbench-notes.voice" }];
  assert.equal(find(drawn(card), "voice-key"), undefined);
});

test("without a terminal nothing listens, and a card that never came does not block the next", () => {
  app.panes = [];
  app.focused = null;
  press(true);
  assert.deepEqual([app.overlays.length, app.notices.length, listening()], [0, 1, false]);
  voice.card = { id: "lost", at: Date.now() - 60_000, ready: false };
  app.panes = [{ pane: "p", terminal: "t1", tab: "t", cwd: "/repo", title: "Codex", focused: true }];
  press(true);
  assert.deepEqual([app.overlays.length, app.closed], [1, ["lost"]]);
  voice.card = null;
});
