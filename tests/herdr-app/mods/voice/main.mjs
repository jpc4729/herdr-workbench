#!/usr/bin/env node
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { all, drawsNow, fakeHerdr, find, focusHandle, realExec, text, until } from "../../support/herdr.mjs";
import { scratch } from "../../support/scratch.mjs";

// The card with a fake program: `app.say(live)` writes what the program would, and `app.files` has the answers of the card.
const app = {};
const herdr = fakeHerdr(app, {
  appHome: () => "/root/herdr-app",
  openOverlay: (spec) => { app.overlays.push(spec); return "o1"; },
  exec: (command, args, options) => { assert.deepEqual([command, args[0]], ["/usr/bin/python3", "-ISB"]); app.started.push(args.slice(2)); app.options = options; return new Promise((resolve) => { app.end = (live, code = 0) => resolve({ code, stdout: code ? "" : `${JSON.stringify(live)}\n`, stderr: code ? "it broke" : "" }); }); },
  readTextFile: async () => app.live ? JSON.stringify(app.live) : null,
  writeTextFile: async (path) => { if (app.full) throw Error("No space left on device"); app.log.push(path.split("/").at(-1)); app.files.push(path.split("/").at(-1)); },
  exists: (path) => app.there ?? existsSync(path),
  run: (name, args) => { app.log.push(name); app.runs.push(name); if (name === "pane.focus" && app.focuses) Object.assign(app, { focused: { pane: args.pane }, keyboard: null }); },
  keys: () => app.keys, theme: () => ({}),
});
const { default: Voice } = await import("../../../../herdr-app/mods/voice/main.js");
const { listening, press, voice } = await import("../../../../herdr-app/shared/window/voice.js");
Date.now = () => app.now; // only `later` lets time go by
const later = (ms) => { app.now += ms; };

const cx = {
  notify() {}, stop_propagation() {}, spawn(fn) { fn(cx); }, focus_handle: () => focusHandle(app),
  sleep: (ms) => { app.log.push(ms); return nextTurn(); },
  read_from_clipboard: () => app.clipboard, write_to_clipboard(value) { app.clipboard = value; },
};
/** The terminal of the card, and another one that waits for an answer. */
const terminals = () => [{ pane: "o", terminal: "t0", tab: "t", cwd: "/other", title: "Grok", status: "blocked" }, { pane: "p", terminal: "t1", tab: "t", cwd: "/repo", title: "Codex", focused: true, status: "idle" }];
const HEARD = { state: "listening", text: "run the tests", level: 0.5, language: "en-US", languages: ["en-US", "es-US"], names: ["English", "Spanish"], error: "" };
const SILENT = { ...HEARD, text: "" };
const cards = [];
/** Open the card as the rail does, with a key that was up before, and give what the program says first. */
async function open(held = true, live = HEARD) {
  const { length } = app.overlays;
  voice.press.last = 0;
  press(held);
  assert.equal(app.overlays.length, length + 1);
  app.props = { ...app.overlays.at(-1).props, overlay: "o1" };
  const card = new Voice();
  card.init(app.props, cx);
  cards.push(card);
  app.live = live;
  if (live) await until(() => card.dictation.live.state === live.state);
  return card;
}
const drawn = (card) => card.render(cx);
const down = (card, name, more = {}) => drawn(card).$on_key_down({ key: name, keystroke: name, ...more }, cx);
const up = (card, name) => drawn(card).$on_key_up({ key: name }, cx);
const key = (card, name) => { down(card, name); up(card, name); };
/** The key is down, for the first time or again, and Herdr runs what this asks for. */
const again = async (held = true) => { press(held); if (app.runs.at(-1)?.startsWith("workbench-voice.")) app.send(app.runs.pop().split(".")[1]); await cx.sleep(); };
/** The program has the words on the clipboard. */
const lend = (text = "Run the tests.") => { app.clipboard = `${text} `; app.live = { ...HEARD, state: "paste", text }; };
/** The user talked for longer than a tap. */
const talked = () => later(400);
const release = (card) => up(card, "space");
/** The card looks at the recording some times. */
const looks = async () => { for (let i = 0; i < 9; i++) await cx.sleep(); };
// Use the same clock as cx.sleep. A real timer can miss all 150 checks of the held key.
const waitForKeyChecks = () => until(() => app.log.filter((step) => step === 20).length > 3, "the card waits for key release", nextTurn);

// A card that is open polls for ever.
afterEach(async () => { for (const card of cards.splice(0)) await card.close(); });
beforeEach(() => {
  Object.assign(voice, { card: null, press: { from: 0, last: 0, gap: 0, used: false }, recording: null });
  Object.assign(app, {
    full: false, there: undefined, now: 1e12, log: [], clipboard: "mine", started: [], files: [], runs: [], overlays: [], closed: [], notices: [], shared: {}, live: null, active: true, focuses: true, zoom: 1, keyboard: null, keys: [],
    spaces: [{ id: "s", active: true, tabs: [{ id: "t", active: true, name: "api", named: true }] }],
    panes: terminals(), focused: { pane: "p", terminal: "t1" },
  });
});

test("a hold shows the words live, and the release pastes them without Enter", async () => {
  const card = await open();
  assert.match(text(drawn(card)), /Listening → api .*run the tests Release or press Enter to paste/);
  assert.equal(app.keyboard, card.handle, "the release of the key comes to the card");
  later(100);
  await again();
  assert.match(text(drawn(card)), /Release to paste/);
  talked();
  up(card, "control");
  assert.equal(card.dictation.ending, false, "another key");
  release(card);
  await until(() => app.files.includes("stop"));
  app.log = [];
  lend();
  await until(() => app.files.includes("pasted"));
  const steps = app.log.slice(app.log.indexOf("terminal.paste"), app.log.indexOf("pasted")).filter((step) => step !== 60);
  assert.ok(steps[1] >= 250, `the terminal reads the clipboard before it changes back: ${steps}`);
  app.live = { ...app.live, level: 0 };
  await looks();
  assert.deepEqual(app.runs, ["pane.focus", "terminal.paste"], "nothing presses Enter");
  app.end({ ...HEARD, state: "done", text: "Run the tests." });
  await until(() => app.closed.length);
  assert.deepEqual([app.closed, app.notices], [["o1"], []]);
});

test("a key that repeats opens one card, and the next press ends a tap", async () => {
  const card = await open();
  for (let i = 0; i < 3; i++) {
    later(100);
    await again();
  }
  assert.deepEqual([app.overlays.length, app.files], [1, []]);
  later(99);
  release(card); // after 399 ms: a tap
  assert.match(text(drawn(card)), /Enter pastes/);
  down(card, "space", { is_held: true });
  assert.deepEqual(app.files, []);
  await again();
  await until(() => app.files.includes("stop"));
});

test("Enter, Space and a click on the icon also end the recording, and Escape drops it", async () => {
  for (const [held, end] of [[false, (card) => key(card, "enter")], [false, (card) => key(card, "space")], [true, () => again(false)]]) {
    const card = await open(held);
    end(card);
    await until(() => app.files.includes("stop"));
    app.files = [];
    await card.close();
  }
  const card = await open(false);
  app.runs = [];
  key(card, "escape");
  await until(() => app.closed.length);
  assert.deepEqual([app.closed, app.runs], [["o1"], ["pane.focus"]], "the terminal gets the keyboard back");
  await card.close();
  assert.deepEqual([app.files.includes("cancel"), app.runs.includes("terminal.paste"), listening()], [true, false, false]);
});

test("the words stay on the clipboard if the terminal cannot take them safely", async () => {
  for (const [change, why] of [
    [() => { app.panes[1].status = "blocked"; }, /waits for your answer/], [() => { app.panes = []; }, /closed/],
    [() => { app.focuses = false; app.focused = { pane: "other" }; }, /did not take the keyboard/],
  ]) {
    Object.assign(app, { live: null, focuses: true, focused: { pane: "p" }, files: [], runs: [], notices: [], panes: terminals() });
    const card = await open();
    change();
    lend();
    await until(() => app.files.includes("keep"));
    assert.match(app.notices[0].body, why);
    assert.match(app.notices[0].body, /^(Paste|The terminal)/, "a long name cannot hide the reason");
    assert.ok(!app.runs.includes("terminal.paste"));
    app.end({ ...HEARD, state: "done" });
    await until(() => app.closed.length);
    assert.equal(app.notices.length, 1);
    app.closed = [];
    await card.close();
  }
});

test("a release before it listens still ends it, and says that Voice is ready now", async () => {
  const card = await open(true, { ...HEARD, state: "building", text: "" });
  assert.match(text(drawn(card)), /Preparing Voice… .*Not listening yet, keep holding/);
  talked();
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
  assert.deepEqual([...new Set(app.files)], ["cancel"]);
  const other = await open();
  app.files = [];
  app.end({ ...HEARD, state: "done", text: "" });
  await until(() => app.closed.length);
  await other.close();
  assert.deepEqual(app.files, [], "it would make the folder again");
});

test("the key that ended a card opens no new one until it is up", async () => {
  const card = await open(false);
  await again();
  await until(() => app.files.includes("stop"));
  for (let i = 0; i < 15; i++) { // the card needs longer than FIRST to close, and the key repeats all the time
    later(100);
    await again();
  }
  await card.close();
  later(100);
  press(true); // it repeats
  assert.equal(app.overlays.length, 1);
  later(400); // the first repeat of a new press takes longer than the next one of an old press
  press(true);
  assert.equal(app.overlays.length, 2);
});

test("a new hold while the last words are written opens the next card", async () => {
  const card = await open();
  talked();
  release(card);
  await again();
  await again();
  await card.close();
  press(true);
  assert.equal(app.overlays.length, 2);
});

test("the release of the key that ended a card lets the next press open one at once", async () => {
  const card = await open(false);
  await again();
  release(card);
  await card.close();
  press(true);
  assert.equal(app.overlays.length, 2);
});

test("a click elsewhere says how to go on, and another app ends a hold", async () => {
  const card = await open();
  await until(() => card.typing);
  app.keyboard = null;
  await until(() => !card.typing);
  assert.match(text(drawn(card)), /Click Paste when you are done/);
  await again(); // the key is still down
  await until(() => card.typing);
  assert.deepEqual([card.down, app.files], [true, []], "the hold goes on");
  app.keyboard = null;
  later(1001); // it is up
  await until(() => !card.down && !card.typing);
  app.keys = [{ section: "layout:workbench", keys: "ctrl-space", action: "workbench-notes.voice" }];
  assert.match(text(drawn(card)), /(⌃|Ctrl.?)Space pastes/i);
  app.keys = [];
  assert.deepEqual(app.files, []);
  app.end({ ...HEARD, state: "failed", error: "It broke." });
  await until(() => card.dictation.problem);
  assert.equal(app.keyboard, null, "an error does not take the keyboard from the terminal");
  await card.close();
  const other = await open();
  app.files = [];
  app.active = false;
  await until(() => app.files.includes("stop"));
  await other.close();
});

test("an error during a hold is still there after the release, with the words so far", async () => {
  const card = await open();
  app.end({ ...SILENT, state: "failed", error: "The microphone went away." });
  await until(() => card.dictation.problem);
  talked();
  release(card);
  assert.deepEqual(app.closed, []);
  assert.match(text(drawn(card)), /^Voice stopped The microphone went away\. run the tests Enter copies your words · Esc drops them/);
  find(drawn(card), "voice-copy").$on_click({}, cx);
  await until(() => app.closed.length);
  assert.equal(app.clipboard, "run the tests");
});

test("no key and no click drops the words of a card with a problem, except Escape and Close", async () => {
  const enter = (card) => key(card, "enter"), click = () => again(false), hold = () => again();
  for (const [end, kept, live] of [[enter, true], [click, true], [hold, true], [(card) => key(card, "escape"), false], [(card) => find(drawn(card), "voice-close").$on_click({}, cx), false], [enter, false, SILENT]]) {
    Object.assign(app, { closed: [], notices: [], clipboard: "mine" });
    const card = await open(false, live);
    app.end({ ...SILENT, state: "failed", error: "It broke." });
    await until(() => card.dictation.problem);
    assert.equal(find(drawn(card), "voice-language"), undefined, "it would drop them too");
    await end(card);
    await until(() => app.closed.length);
    assert.deepEqual([app.closed, app.clipboard, app.notices.length], [["o1"], kept ? "run the tests" : "mine", Number(kept)]);
    await card.close();
  }
});

test("the key that ended the recording does not close the card that then shows a problem", async () => {
  const card = await open(false);
  await again();
  down(card, "enter", { is_held: true });
  app.end({ ...HEARD, state: "failed", error: "It broke." });
  await until(() => card.dictation.problem);
  for (let i = 0; i < 5; i++) {
    later(100);
    await again();
    down(card, "enter", { is_held: true });
  }
  assert.deepEqual(app.closed, []);
  // The terminal took the keyboard: Escape would go to the agent.
  app.keyboard = null;
  await until(() => !card.typing);
  assert.doesNotMatch(text(drawn(card)), /Esc/);
  assert.ok(find(drawn(card), "voice-close"));
});

test("Enter must be up before the terminal gets the keyboard, else it sends the text", async () => {
  const card = await open(false);
  down(card, "enter", { is_held: true }); // from the palette that opened the card
  assert.deepEqual(app.files, []);
  down(card, "enter");
  up(card, "space");
  lend();
  await waitForKeyChecks();
  assert.deepEqual(app.runs, []);
  up(card, "enter");
  await until(() => app.files.includes("pasted"));
  assert.deepEqual(app.runs, ["pane.focus", "terminal.paste"]);
});

test("a key that goes up outside the card does not keep the words from the terminal", async () => {
  const card = await open(false);
  down(card, "enter");
  app.keyboard = null;
  await until(() => !card.typing);
  app.keyboard = card.handle;
  lend();
  await until(() => app.files.includes("pasted"));
});

test("no end of the card gives the terminal a key that is still down", async () => {
  for (const [name, live] of [["escape", null], ["enter", { ...HEARD, state: "done", text: "" }], ["enter", { ...HEARD, state: "failed", error: "It broke." }]]) {
    Object.assign(app, { runs: [], closed: [], log: [], notices: [] });
    const card = await open(false);
    if (live?.state === "failed") {
      app.end(live);
      await until(() => card.dictation.problem);
    }
    down(card, name);
    if (live) app.end(live);
    await waitForKeyChecks();
    if (name === "escape") {
      assert.ok(app.files.includes("cancel"), "the microphone is off already");
      app.end({ ...HEARD, state: "done", text: "" });
      await cx.sleep();
      assert.deepEqual(app.notices, []);
    }
    assert.deepEqual([app.runs, app.closed], [[], []], name);
    up(card, name);
    await until(() => app.closed.length);
    await card.close();
  }
});

test("a key that never comes up leaves the words on the clipboard", async () => {
  const card = await open(false);
  down(card, "enter");
  lend();
  await until(() => app.files.includes("keep"));
  assert.match(app.notices[0].body, /down for too long/);
  assert.deepEqual(app.runs, []);
});

test("a tap whose release came before the card had the keyboard still ends with the next tap", async () => {
  const card = await open(); // the release is lost
  later(1500);
  await again();
  later(100);
  release(card);
  await until(() => app.files.includes("stop"));
  // A new hold while the last words come opens the next card.
  later(300);
  await again();
  await card.close();
  later(100);
  press(true);
  assert.equal(app.overlays.length, 2);
  voice.card = null;
});

test("Escape while Enter is still down pastes nothing", async () => {
  const card = await open(false);
  down(card, "enter");
  lend();
  await waitForKeyChecks();
  down(card, "escape");
  up(card, "enter");
  up(card, "escape");
  await until(() => app.closed.length);
  assert.ok(!app.runs.includes("terminal.paste") && app.clipboard === "Run the tests. " && !app.files.includes("keep"), "the program gives the clipboard back");
});

test("Cancel while the terminal gets the keyboard pastes nothing", async () => {
  const card = await open(false);
  Object.assign(app, { focuses: false, focused: { pane: "other" } });
  lend();
  await until(() => app.runs.includes("pane.focus"), "the card asks for the terminal", nextTurn);
  find(drawn(card), "voice-cancel").$on_click({}, cx);
  app.focused = { pane: "p" }; // the focus came just after the click
  await until(() => app.closed.length);
  assert.ok(!app.runs.includes("terminal.paste") && !app.notices.length && !app.files.includes("keep"));
});

test("the card stays until each key is up, also after a long hold, and a release that got lost does not keep it", async () => {
  const card = await open(false);
  for (const name of ["enter", "escape"]) down(card, name);
  up(card, "escape");
  await waitForKeyChecks();
  assert.deepEqual(app.closed, [], "Enter would send the text");
  for (let i = 0; i < 400; i++) { // more than twice as long as it waits for a release
    down(card, "enter", { is_held: true });
    await cx.sleep();
  }
  assert.deepEqual(app.closed, [], "it repeats");
  up(card, "enter");
  await until(() => app.closed.length);
  await card.close();
  const other = await open(false);
  app.closed = [];
  down(other, "escape");
  await until(() => app.closed.length);
});

test("Space that ends a recording must be up before the terminal gets the keyboard", async () => {
  const card = await open(false);
  down(card, "space");
  lend();
  await waitForKeyChecks();
  assert.deepEqual(app.runs, []);
  up(card, "space");
  await until(() => app.runs.includes("terminal.paste"));
});

test("only the words as the program put them on the clipboard go in", async () => {
  for (const [clipboard, answer] of [["Run the tests. ", "pasted"], ["Run the tests.\n", "keep"], ["Run the tests.  ", "keep"]]) {
    Object.assign(app, { live: null, files: [], runs: [] });
    voice.recording = null;
    const card = await open(false);
    lend();
    app.clipboard = clipboard;
    await until(() => app.files.length);
    assert.deepEqual([app.files, app.runs.includes("terminal.paste")], [[answer], answer === "pasted"], JSON.stringify(clipboard));
    await card.close();
  }
});

test("a cancel that fails says that Voice still listens and pastes nothing, and the card closes once it has ended", async () => {
  const again = (card) => { app.full = false; key(card, "escape"); }, button = (card) => { app.full = false; find(drawn(card), "voice-close").$on_click({}, cx); };
  for (const [live, ends] of [[SILENT, again], [HEARD, button], [HEARD, () => app.end({ ...HEARD, state: "done" })]]) {
    Object.assign(app, { live: null, closed: [], files: [], notices: [], full: true });
    voice.recording = null;
    const card = await open(false, live);
    key(card, "escape");
    await until(() => card.dictation.problem);
    assert.match(text(drawn(card)), /^Voice still listens The microphone can still be on\. No space left on device/);
    assert.equal(find(drawn(card), "voice-problem").$role, "alert");
    lend();
    await looks();
    assert.deepEqual([app.closed, app.runs.includes("terminal.paste"), app.clipboard], [[], false, "Run the tests. "]);
    ends(card);
    await until(() => app.closed.length);
    assert.deepEqual([app.files.includes("cancel"), app.notices], [!app.full, []]);
    await card.close();
  }
  for (const [there, said] of [[true, []], [false, [["error", "Voice still listens"]]]]) {
    Object.assign(app, { live: null, full: true, there });
    voice.recording = null;
    await (await open(false)).close(); // such as by a reload
    assert.deepEqual(app.notices.map(({ level, title }) => [level, title]), said, there ? "the same answer is there already" : "it fails");
  }
});

test("a new recording starts only once the one before is told to end, because two would listen", async () => {
  const card = await open(false, SILENT);
  app.full = true;
  languages(card)[1].$on_click({}, cx);
  await until(() => card.dictation.problem);
  assert.deepEqual([app.started.length, text(drawn(card)).startsWith("Voice still listens")], [1, true]);
  lend();
  await looks();
  assert.deepEqual(app.runs, [], "nothing of the one before goes in");
  Object.assign(app, { full: false, live: SILENT });
  find(drawn(card), "voice-again").$on_click({}, cx);
  await until(() => app.started.length === 2);
  assert.deepEqual([app.files, app.started[1][2]], [["cancel"], "es-US"]);
  await until(() => /^Listening/.test(text(drawn(card))));
});

test("an answer that fails says so: the card listens on, or keeps the words that leave the clipboard", async () => {
  const card = await open(false);
  app.full = true;
  key(card, "enter");
  await until(() => app.notices.length);
  assert.deepEqual([app.notices[0].title, app.notices[0].body], ["Voice still listens", "No space left on device"]);
  assert.match(text(drawn(card)), /^Listening/);
  app.full = false;
  key(card, "enter");
  await until(() => app.files.includes("stop"));
  app.full = true;
  app.panes[1].status = "blocked";
  lend();
  await until(() => app.notices.length === 2);
  app.end({ ...HEARD, state: "done", text: "Run the tests." });
  await until(() => card.dictation.problem);
  assert.match(text(drawn(card)), /^Voice stopped .*Your words are only here\. Run the tests\./);
});

test("words after a stop that failed go to no terminal by themselves", async () => {
  const card = await open(false);
  app.full = true;
  key(card, "enter");
  await until(() => app.notices.length);
  app.full = false;
  lend("Run the tests. What is for lunch?"); // such as after five minutes
  await until(() => app.files.includes("pasted"));
  app.end({ ...HEARD, state: "done", text: "Run the tests. What is for lunch?" });
  await until(() => card.dictation.problem);
  assert.match(text(drawn(card)), /^Voice stopped .*nothing was pasted\. Read your words first\. Run the tests\. What is for lunch\?/);
  assert.deepEqual(app.runs, []);
});

test("the question about the key opens after the card has closed", async () => {
  const card = await open(false, { ...HEARD, text: "" });
  find(drawn(card), "voice-key").$on_click({}, cx);
  await until(() => app.runs.includes("workbench-tabs.use-voice-key"));
  assert.deepEqual([app.runs, app.closed], [["pane.focus", "workbench-tabs.use-voice-key"], ["o1"]]);
});

test("a hold that began before the card counts from its start", async () => {
  const first = await open();
  talked();
  release(first);
  await again(); // a new press while the last words come
  later(500);
  await again();
  await first.close();
  later(100);
  press(true);
  app.props = { ...app.overlays.at(-1).props, overlay: "o1" };
  app.files = [];
  const card = new Voice();
  card.init(app.props, cx);
  cards.push(card);
  release(card);
  await until(() => app.files.includes("stop"));
});

test("a button keeps the keyboard while it shows, and then the card has it", async () => {
  for (const [name, stays] of [["cancel", true], ["key", false]]) {
    const card = await open(false, SILENT), { $track_focus: button } = find(drawn(card), `voice-${name}`);
    app.keyboard = button;
    app.live = { ...HEARD, text: "run" };
    await until(() => card.dictation.live.text === "run");
    drawn(card);
    await looks();
    assert.equal(app.keyboard, stays ? button : card.handle, name);
    await card.close();
  }
});

test("the card is drawn again only for something new", async () => {
  const card = await open();
  await looks();
  drawn(card);
  await looks();
  assert.equal(drawsNow(card), false);
  app.keyboard = null;
  await until(() => drawsNow(card));
});

test("bars follow the voice, and a spinner shows all other work", async () => {
  const card = await open(false), moves = () => { const parts = all(drawn(card)); return [parts.some((el) => el.$w === 2), parts.some((el) => el.$spin)]; };
  assert.deepEqual(moves(), [true, false]);
  key(card, "enter");
  assert.deepEqual(moves(), [false, true]);
  app.end({ ...HEARD, state: "failed", error: "It broke." });
  await until(() => card.dictation.problem);
  assert.deepEqual(moves(), [false, false]);
});

test("no limit cuts a recording of five minutes short", async () => {
  await open(false);
  const helper = (kind) => readFileSync(new URL(`../../../../herdr-app/mods/voice/scripts/listen.${kind}`, import.meta.url), "utf8");
  const longest = Number(helper("swift").match(/let longest = ([\d.]+)/)[1]), ends = Number(helper("py").match(/^LONGEST = (\d+)/m)[1]);
  assert.ok(longest === 300 && ends > longest + 60 && app.options.timeout > ends * 1000, "and the helper ends before the app stops it, so that it can delete the text");
});

test("the card says before the end that a terminal that waits gets no text", async () => {
  const card = await open();
  assert.match(text(drawn(card)), /→ api/);
  app.panes[1].status = "blocked";
  assert.match(text(drawn(card)), /→ the clipboard, because api waits for you/);
});

test("a screen reader gets the problem and the words", async () => {
  const card = await open();
  assert.match(drawn(card).$accessibility_label, /^Voice\. Listening\. to api\. Release/);
  assert.equal(find(drawn(card), "voice-words").$accessibility_label, "Your words: run the tests");
  app.end({ ...HEARD, state: "failed", error: "It broke." });
  await until(() => card.dictation.problem);
  assert.match(drawn(card).$accessibility_label, /^Voice\. It broke\./);
});

test("a failure stays on the card until the user closes it", async () => {
  for (const [live, code, why] of [[{ ...HEARD, state: "failed", error: "Allow the microphone." }, 0, /Allow the microphone/], [null, 1, /it broke/]]) {
    const card = await open();
    app.end(live, code);
    await until(() => card.dictation.problem);
    assert.match(text(drawn(card)), why);
    assert.deepEqual(app.closed, []);
    key(card, "escape");
    await until(() => app.closed.length);
    assert.deepEqual(app.closed.splice(0), ["o1"]);
    await card.close();
  }
});

/** Open the list, and give its items. */
function languages(card) {
  find(drawn(card), "voice-language").$on_click({}, cx);
  return all(drawn(card)).filter((el) => el.$role === "menu_item");
}

test("another language starts again and is the choice from then on", async () => {
  const card = await open(true, SILENT), endFirst = app.end;
  assert.equal(app.started[0][2], "");
  const [english, spanish] = languages(card);
  assert.deepEqual([english, spanish].map((el) => el.$accessibility_label), ["English, chosen", "Spanish"]);
  english.$on_click({}, cx);
  assert.equal(app.started.length, 1, "the language that it has changes nothing");
  app.live = null; // the new recording has its own folder
  languages(card)[1].$on_click({}, cx);
  await until(() => app.started.length === 2);
  assert.deepEqual([app.files, app.started[1][2], app.shared["workbench-voice.language"]], [["cancel"], "es-US", "es-US"]);
  endFirst({ ...SILENT, state: "done" });
  await cx.sleep();
  assert.deepEqual([app.closed, app.notices], [[], []], "the end of the first recording is nothing to the card");
  app.live = { ...SILENT, state: "downloading" };
  await until(() => card.dictation.live.state === "downloading");
  key(card, "enter");
  app.end({ ...SILENT, state: "done" });
  await until(() => app.notices.length);
  assert.equal(app.notices[0].title, "Voice is ready now");
});

test("no change of the language drops a word", async () => {
  const card = await open(false, SILENT), [, spanish] = languages(card);
  app.live = HEARD;
  await until(() => card.dictation.live.text);
  await until(() => !card.choosing);
  spanish.$on_click({}, cx); // the click came with the first word
  const button = find(drawn(card), "voice-language");
  assert.deepEqual([app.started.length, card.dictation.live.text, button.$disabled, app.keyboard], [1, "run the tests", true, card.handle]);
  assert.match(button.$tooltip, /only before your first word/);
});

test("the keys choose a language, and Escape closes the list and then the card", async () => {
  const card = await open(false, { ...SILENT, language: "es-US" }), menu = (name) => find(drawn(card), "popup-menu").$on_key_down({ key: name, keystroke: name }, cx);
  assert.match(text(drawn(card)), /Say something…/);
  languages(card);
  await looks();
  assert.equal(app.keyboard, card.menu.handle);
  assert.match(text(drawn(card)), /^Listening → api Spanish English Spanish Voice starts again in the language that you choose/);
  menu("enter");
  assert.equal(app.started.length, 1, "the list begins at the language that it has");
  languages(card);
  menu("escape");
  assert.equal(card.choosing, false);
  down(card, "escape", { is_held: true });
  up(card, "escape");
  assert.deepEqual(app.files, []);
  key(card, "escape");
  await until(() => app.closed.length);
});

test("a press on the card leaves the keyboard in the open list of languages", async () => {
  const card = await open(false, SILENT), stopped = [];
  /** @param {"left" | "right" | "middle"} button */
  const press = (button) => drawn(card).$on_mouse_down[button]({}, { ...cx, stop_propagation: () => stopped.push(button) });
  languages(card);
  const { keyboard } = app;
  for (const button of ["left", "right", "middle"]) press(button);
  assert.deepEqual([stopped, app.keyboard === keyboard, card.choosing], [["left", "right", "middle"], true, true]);
  card.endChoice(cx);
  app.keyboard = null;
  press("left");
  assert.deepEqual([stopped.length, app.keyboard === card.handle], [3, true]);
  await card.close();
});

test("the first word closes the list of languages, and a terminal that the user clicked keeps the keyboard", async () => {
  for (const clicked of [true, false]) {
    app.live = null;
    const card = await open(true, SILENT);
    talked();
    release(card);
    card.choose(cx);
    if (clicked) app.keyboard = { is_focused: () => true };
    const { keyboard } = app;
    app.live = HEARD;
    await until(() => card.dictation.live.text && !card.choosing);
    assert.equal(app.keyboard, clicked ? keyboard : card.handle);
    await card.close();
  }
});

test("the language can change while the key is down, and the hold goes on", async () => {
  const card = await open(true, SILENT);
  let stopped = 0;
  const click = (el) => el.$on_mouse_down.right({}, { ...cx, stop_propagation() { stopped++; } }); // with Control down
  click(find(drawn(card), "voice-language"));
  click(all(drawn(card)).filter((el) => el.$role === "menu_item")[1]);
  await until(() => app.started.length === 2);
  assert.deepEqual([stopped, card.down, app.files], [2, true, ["cancel"]]);
  assert.equal(app.keyboard, card.handle, "the release still comes to the card");
});

test("the buttons do what the keys do, and Paste waits until the card listens", async () => {
  const card = await open(false, { ...SILENT, state: "starting" }), button = (name) => find(drawn(card), `voice-${name}`);
  assert.deepEqual([button("paste").$disabled, button("cancel").$disabled], [true, false]);
  button("paste").$on_mouse_down.right({}, cx); // a click with Control down
  assert.equal(card.dictation.ending, false);
  app.live = HEARD;
  await until(() => card.dictation.live.text);
  assert.deepEqual([button("paste").$tooltip, button("cancel").$tooltip], ["Puts your words into api (Enter)", "Drops your words (Esc)"]);
  button("paste").$on_click({}, cx);
  await until(() => app.files.includes("stop"));
  assert.equal(button("paste"), undefined);
  assert.match(text(drawn(card)), /^Writing your words… → api run the tests Esc cancels/);
  button("cancel").$on_click({}, cx);
  await until(() => app.closed.length);
  assert.ok(!app.runs.includes("terminal.paste"));
});

test("after an error the user can talk again, if that drops no words", async () => {
  const card = await open(), fail = async (end) => { app.end({ ...end, state: "failed", error: "It broke." }); await until(() => card.dictation.problem); };
  key(card, "enter"); // the recording ended, and then it failed
  await fail(SILENT);
  card.dictation.live.text = "";
  app.live = null;
  find(drawn(card), "voice-again").$on_click({}, cx);
  assert.match(text(drawn(card)), /^Starting… → api .*Not listening yet · Esc cancels/, "no key is down");
  await cx.sleep();
  assert.deepEqual([app.started.length, card.dictation.problem, card.dictation.ending], [2, "", false]);
  app.live = HEARD;
  await until(() => card.dictation.live.text);
  await fail(HEARD);
  assert.deepEqual([find(drawn(card), "voice-again"), text(find(drawn(card), "voice-close"))], [undefined, "Drop words"]);
});

test("the card stays in the window and offers the key only while there is none", async () => {
  Object.assign(app, { zoom: 2, viewport: { width: 1000, height: 700 } });
  const card = await open(true, { ...SILENT, languages: ["en-US"] });
  assert.equal(find(drawn(card), "voice-language"), undefined, "there is one language");
  const { kind, width, at } = app.overlays[0], height = 156; // with four lines of words
  assert.equal(kind, "window", "a click beside it does not close it");
  assert.ok(at.x >= 0 && at.x + width * 2 <= 1000 && at.y >= 0 && at.y + height * 2 <= 700, JSON.stringify(app.overlays[0]));
  assert.ok(find(drawn(card), "voice-key"));
  app.keys = [{ section: "layout:workbench", keys: "ctrl-space", action: "workbench-notes.voice" }];
  assert.equal(find(drawn(card), "voice-key"), undefined);
  app.keys = [];
  card.dictation.live.text = "run";
  assert.equal(find(drawn(card), "voice-key"), undefined, "it closes the card, and with it the words");
});

test("without a terminal nothing listens, and a card that never came does not block the next", () => {
  app.panes = [];
  app.focused = null;
  press(true);
  later(100);
  press(true); // it repeats
  assert.deepEqual([app.overlays.length, app.notices.length, listening()], [0, 1, false]);
  voice.press.last = 0;
  voice.card = { id: "lost", at: Date.now() - 60_000, ready: false };
  app.panes = [{ pane: "p", terminal: "t1", tab: "t", cwd: "/repo", title: "Codex", focused: true }];
  press(true);
  assert.deepEqual([app.overlays.length, app.closed], [1, ["lost"]]);
  press(true);
  later(2900);
  press(true);
  assert.equal(app.overlays.length, 1, "the key repeats while the card loads");
  voice.card = null;
});

test("the keyboard reaches each button, which then takes its own Enter and Space", async () => {
  const card = await open(false, { ...HEARD, text: "" });
  let passed = true;
  const press = (name) => { passed = true; drawn(card).$on_key_down({ key: name.replace("shift-", ""), keystroke: name }, { ...cx, stop_propagation() { passed = false; } }); return passed; };
  assert.deepEqual([press("tab"), press("shift-tab"), press("a")], [true, true, false]);
  for (const id of ["voice-language", "voice-key"]) {
    const button = find(drawn(card), id);
    assert.ok(button.$accessibility_label && button.$focus, id);
    app.keyboard = button.$track_focus;
    assert.deepEqual([press("enter"), press("space")], [true, true]);
    await cx.sleep();
    assert.ok(card.typing, "the card still has the keyboard");
  }
  assert.deepEqual([app.files, app.closed], [[], []]);
  key(card, "escape");
  await until(() => app.closed.length);
});

test("the end says what happened if no words came, or if it came by itself", async () => {
  for (const [end, title, body] of [
    [{ text: "" }, "Voice heard no words", /Check the microphone/], [{ text: "", note: "The microphone changed." }, "Voice heard no words", /microphone changed/],
    [{ text: "Run the tests.", note: "A recording ends after 5 minutes." }, "The recording ended", /5 minutes/],
  ]) {
    Object.assign(app, { files: [], closed: [], notices: [] });
    const card = await open(false);
    if (end.text) {
      lend();
      await until(() => app.files.includes("pasted"));
    }
    app.end({ ...HEARD, ...end, state: "done" });
    await until(() => app.closed.length);
    assert.equal(app.notices.length, 1);
    assert.equal(app.notices[0].title, title);
    assert.match(app.notices[0].body, body);
    await card.close();
  }
});

test("another copy during the paste keeps the words in the card", async () => {
  const card = await open(false);
  lend();
  app.clipboard = "a password";
  await until(() => app.files.includes("keep"));
  app.end({ ...HEARD, state: "done", text: "Run all the tests." });
  await until(() => card.dictation.problem);
  assert.equal(app.keyboard, card.handle, "Escape comes to the card, not to the agent");
  assert.ok(!app.runs.includes("terminal.paste"));
  assert.match(text(drawn(card)), /The clipboard changed.* Run all the tests\./);
  assert.deepEqual([app.clipboard, app.closed, find(drawn(card), "voice-problem").$role], ["a password", [], "alert"]);
  find(drawn(card), "voice-copy").$on_click({}, cx);
  assert.equal(app.clipboard, "Run all the tests.");
});

test("a slow key repeat is still the same press, and a click is always a new one", async () => {
  const card = await open(false);
  await again(); // it ends the recording
  await card.close();
  for (const gap of [900, 450, 450]) {
    later(gap);
    press(true);
  }
  assert.equal(app.overlays.length, 1);
  press(false);
  assert.equal(app.overlays.length, 2);
  voice.card = null;
});

test("another copy keeps the words in the card also if the terminal cannot take them", async () => {
  const card = await open(false);
  app.panes[1].status = "blocked";
  lend();
  app.clipboard = "a password";
  await until(() => app.files.includes("keep"));
  app.end({ ...HEARD, state: "done", text: "Run the tests." });
  await until(() => card.dictation.problem);
  assert.deepEqual([app.notices, app.closed], [[], []]);
});

test("a key that is still down when the card ends by itself opens no new one", async () => {
  const card = await open();
  for (let i = 0; i < 3; i++) {
    later(100);
    await again();
  }
  await card.close();
  later(100);
  press(true);
  assert.equal(app.overlays.length, 1);
  later(400);
  press(true);
  assert.equal(app.overlays.length, 2);
});

test("a new recording ends one that a reload of the mod left", async () => {
  voice.recording = { folder: "/root/cache/voice/old", over: false, given: false };
  await open(false);
  await until(() => app.files.includes("cancel"));
  assert.notEqual(voice.recording.folder, "/root/cache/voice/old");
});

test("the card and the real listen.py understand each other", async () => {
  const root = join(scratch, "a root"), repo = fileURLToPath(new URL("../../../../herdr-app/mods/voice/scripts/", import.meta.url));
  const scripts = join(root, "herdr-app/mods/workbench-voice/scripts");
  for (const folder of [scripts, join(root, "path")]) mkdirSync(folder, { recursive: true });
  for (const kind of ["py", "swift"]) copyFileSync(join(repo, `listen.${kind}`), join(scripts, `listen.${kind}`));
  // A "compiler" whose program speaks as listen.swift does.
  writeFileSync(join(root, "path/swiftc"), `#!/bin/sh
while test "$1" != -o; do shift; done
cat > "$2" <<'PROGRAM'
#!/bin/sh
say() { printf '{"state":"%s","text":"%s","level":0,"language":"en-US","languages":["en-US"],"error":"","note":""}' "$1" "$2" > "$folder/part"; mv "$folder/part" "$folder/live.json"; }
folder=$1
say listening "run the"
left=500 # if the test stops, this ends too
wait() { until test -e "$folder/$1" || test $((left -= 1)) -lt 0; do sleep 0.02; done; }
wait stop
say paste "Run the tests."
wait pasted
say done "Run the tests."
PROGRAM
chmod +x "$2"
`);
  chmodSync(join(root, "path/swiftc"), 0o700);
  const start = realExec({ env: { ...process.env, PATH: `${join(root, "path")}:${process.env.PATH}` } }), before = { ...herdr };
  // As on macOS 27, also where the tests run on Linux.
  const mac = "import platform, runpy, sys; platform.mac_ver = lambda: ('27.0', ('', '', ''), ''); sys.argv = sys.argv[1:]; runpy.run_path(sys.argv[0], run_name='__main__')";
  Object.assign(herdr, {
    appHome: () => join(root, "herdr-app"),
    exec: (command, [isolated, ...args], options) => start(command, [isolated, "-c", mac, ...args], options),
    readTextFile: async (path) => existsSync(path) ? readFileSync(path, "utf8") : null,
    writeTextFile: async (path) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, "", { flag: "wx" }); },
  });
  try {
    const card = await open(false, null);
    await until(() => card.dictation.live.state === "listening");
    assert.match(text(drawn(card)), /run the/);
    app.clipboard = "Run the tests. ";
    key(card, "enter");
    drawn(card).$on_key_up({ key: "enter" }, cx);
    await until(() => app.closed.length || card.dictation.problem);
    assert.deepEqual([card.dictation.problem, app.runs.slice(0, 2), app.notices], ["", ["pane.focus", "terminal.paste"], []]);
    assert.deepEqual(readdirSync(join(root, "cache/voice")).filter((name) => !name.startsWith("program-")), [], "the text is gone");
  } finally {
    Object.assign(herdr, before);
  }
});
