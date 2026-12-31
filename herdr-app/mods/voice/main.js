// The Voice card: it shows what you say while you say it, and then pastes it into the terminal, without Enter.
// scripts/listen.py does the listening on this Mac. The two talk through the files of a folder: see scripts/listen.swift.
import { exceptionMessage } from "../../shared/errors.js";
import { View } from "gpui-kit";
import { appHome, checking, closeOverlay, exec, focused, nextCommand, notify, panes, props, readTextFile, run, setShared, shared, theme, window, writeTextFile } from "herdr";
import { scriptPath, workbenchRoot } from "../../shared/paths.js";
import { shortcut } from "../../shared/window/shortcut.js";
import { giveKeyboardBack } from "../../shared/ui/keyboard.js";
import { Menu } from "../../shared/ui/layout/menu.js";
import { MOD, isDown, voice } from "../../shared/window/voice.js";
import { drawCard } from "./view/card.js";

/** @import { AsyncContext, Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Recording } from "../../shared/window/voice.js" */
/** @import { Action, Name } from "./view/card.js" */
/** What scripts/listen.swift writes. `names` are those of the `languages`. @typedef {{ state: string, text: string, level: number, language: string, languages: string[], names: string[], error: string, note?: string }} Live */

const LANGUAGE = `${MOD}.language`; // the last choice
const TALK = "workbench-notes.voice"; // what the key does
const HOLD = 400; // a shorter press is a tap: the card then listens until the next one
const POLL = 60, LONGEST = 600_000;
/** @type {Name[]} */
const BUTTONS = ["language", "key", "cancel", "paste", "again", "close", "copy"];

/** @type {Record<string, string>} */
const SAYS = {
  starting: "Starting…", building: "Preparing Voice…", downloading: "macOS downloads this language, once…",
  listening: "Listening", finishing: "Writing your words…", paste: "Writing your words…", done: "Writing your words…",
};

export default class Voice extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { held = false, pane = "", name = "" } = props() ?? {};
    /** The terminal that gets the text, also if the user goes to another one. @type {string} */
    this.pane = pane;
    /** @type {string} */
    this.name = name;
    /** The key is down. */
    this.down = Boolean(held);
    /** The press that opened the card. Its release can come before the card has the keyboard, so the next one can be another press. */
    this.from = voice.press.from;
    this.heard = false; // it listened, so the user could say something
    /** Whether the card has the keyboard. @type {boolean} */
    this.typing = true;
    /** The key that is down in the card. In the terminal, Enter would send the text, and Escape would stop the agent. */
    this.holding = "";
    /** The buttons that can be pressed. @type {Set<string>} */
    this.shown = new Set();
    /** The terminal waits for an answer, so nothing is pasted there. */
    this.blocked = false;
    this.ending = this.leaving = this.closed = false;
    this.problem = "";
    /** The recording that shows. @type {Recording | null} */
    this.recording = null;
    this.count = 0;
    /** @type {Live} */
    this.live = { state: "starting", text: "", level: 0, language: "", languages: [], names: [], error: "" };
    this.handle = cx.focus_handle();
    this.buttons = /** @type {Record<Name, FocusHandle>} */ (Object.fromEntries(BUTTONS.map((name) => [name, cx.focus_handle()])));
    /** The list of languages is open in the card. */
    this.choosing = false;
    this.menu = new Menu(cx.focus_handle(), () => [this.live.languages.map((id) => ({
      id, label: this.languageName(id), chosen: id === this.live.language, run: (cx) => this.speak(id, cx),
    }))], (cx) => this.endChoice(cx));
    if (checking()) return;
    if (voice.card) voice.card.ready = true;
    this.handle.focus(); // the release of the key comes here
    this.start(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "press") this.press(cx);
        else if (command === "finish") this.finish(cx);
      }
    });
  }

  async close() {
    this.closed = true;
    voice.card = null;
    // The key can still be down and repeat, as after 5 minutes. That opens no new card.
    if (this.down && voice.press.from === this.from) voice.press.used = true;
    for (const handle of this.handles()) handle.release();
    await this.answer("cancel"); // else the microphone stays on
  }

  /** Close the card, once no key would go on in the terminal. @param {Context | AsyncContext} cx @param {string} [next] a command to run then */
  leave(cx, next) {
    if (this.closed || this.leaving) return;
    this.leaving = true;
    cx.spawn(async (cx) => {
      await this.answer("cancel");
      await this.keyUp(cx);
      if (this.closed) return;
      giveKeyboardBack();
      closeOverlay(props().overlay);
      if (next) run(next);
    });
  }

  handles() { return [this.handle, this.menu.handle, ...Object.values(this.buttons)]; }

  typingHere() { return this.handles().some((handle) => handle.is_focused()); }

  /** Wait until the key in the card is up, but not for ever. @param {AsyncContext} cx */
  async keyUp(cx) {
    // The card gets no release without the keyboard, or if another app has it.
    for (let tries = 0; this.holding && this.typingHere() && window()?.active !== false; tries++) {
      if (tries === 150) return false;
      await cx.sleep(20);
    }
    return true;
  }

  /** A file of this name tells the program what to do, also before it starts. After its end, it would only leave a folder. @param {string} name */
  async answer(name, recording = this.recording) {
    if (!recording || recording.over) return;
    try { await writeTextFile(`${recording.folder}/${name}`, "", null); }
    catch { /* The same answer is there already. */ }
  }

  /** @param {Context} cx */
  start(cx) {
    const id = `${Date.now().toString(36)}${++this.count}`, cache = `${workbenchRoot(appHome())}/cache/voice`, recording = { folder: `${cache}/${id}`, over: false, given: false, pasting: false };
    // Only one can listen, also after a reload of this mod.
    const { recording: old } = voice;
    if (old) cx.spawn(() => this.answer("cancel", old));
    this.recording = voice.recording = recording;
    this.live = { ...this.live, state: "starting", text: "", level: 0 };
    this.heard = false;
    this.problem = "";
    const mine = () => recording === this.recording && !this.closed;
    cx.spawn(async (cx) => {
      /** @type {Live} */
      let end;
      try {
        const r = await exec("python3", ["-ISB", scriptPath(appHome(), "voice", "listen.py"), cache, id, String(shared(LANGUAGE) ?? "")], { timeout: LONGEST });
        if (r.code !== 0) throw Error(r.stderr.trim().split("\n").at(-1) || "Voice could not start.");
        end = JSON.parse(r.stdout.trim().split("\n").at(-1));
      } catch (e) {
        end = { ...this.live, state: "failed", error: exceptionMessage(e) };
      }
      recording.over = true;
      if (!mine() || this.leaving) return;
      if (end.state === "failed") this.problem = end.error;
      else if (end.text && !recording.given) this.problem = "The clipboard changed before the paste. Your words are only here.";
      if (this.problem) {
        if (recording.pasting) this.handle.focus(); // the terminal got the keyboard for the paste
        if (end.text) this.live.text = end.text;
        return cx.notify();
      }
      if (!this.heard) notify({ title: "Voice is ready now", body: "It did not listen yet. Talk again." });
      else if (!end.text) notify({ level: "warning", title: "Voice heard no words", body: end.note || "Check the microphone, then talk again." });
      else if (end.note) notify({ title: "The recording ended", body: end.note });
      this.leave(cx);
    });
    cx.spawn(async (cx) => {
      let before = "", pasted = false;
      while (mine()) {
        this.watch(cx);
        const text = recording.over ? null : await readTextFile(`${recording.folder}/live.json`).catch(/** @returns {null} */ () => null);
        if (text && text !== before && !recording.over && mine()) {
          before = text;
          this.live = JSON.parse(text);
          if (this.live.state === "listening") this.heard = true;
          if (this.live.state === "paste" && !pasted && !this.leaving) {
            pasted = true;
            await this.answer(await this.paste(recording, cx) ? "pasted" : "keep", recording);
          }
          cx.notify();
        }
        await cx.sleep(POLL);
      }
    });
  }

  /** The release of the key does not come here if the keyboard went away. @param {Context} cx */
  watch(cx) {
    // A button that had the keyboard can go away, as after the first word.
    if (Object.entries(this.buttons).some(([name, handle]) => handle.is_focused() && !this.shown.has(name))) this.handle.focus();
    if (this.choosing && !this.canChoose()) this.endChoice(cx, this.menu.handle.is_focused());
    const typing = this.typingHere();
    if (!typing) this.holding = "";
    if (this.down && !this.problem && window()?.active === false) this.finish(cx);
    // After a click in a terminal, a key that is still down repeats, which brings the keyboard back. One that is up does
    // not, and the card listens on, as after a tap.
    else if (!typing && !isDown()) this.down = false;
    const blocked = panes().find((p) => p.pane === this.pane)?.status === "blocked";
    if (typing !== this.typing || blocked !== this.blocked) cx.notify();
    Object.assign(this, { typing, blocked });
  }

  /** The text is on the clipboard now. Paste it, or say why it stays there. @param {Recording} recording @param {AsyncContext} cx @returns {Promise<boolean>} */
  async paste(recording, cx) {
    // Another program can have copied something, or this came too late. Then the card keeps the words.
    const ours = () => cx.read_from_clipboard()?.trim() === this.live.text.trim();
    /** @param {string} body */
    const kept = (body) => {
      if (!ours()) return false;
      recording.given = true;
      notify({ level: "warning", title: "Your words are on the clipboard", body });
      return false;
    };
    const pane = () => panes().find((p) => p.pane === this.pane);
    if (!pane()) return kept("The terminal has closed. Paste them where you want.");
    if (!await this.keyUp(cx)) return kept("A key was down for too long. Paste them where you want.");
    if (this.leaving) return true; // Escape: nothing is pasted, and the clipboard gets back what it had
    recording.pasting = true;
    run("pane.focus", { pane: this.pane });
    for (let tries = 0; focused()?.pane !== this.pane; tries++) {
      if (tries === 20) return kept(`Paste them yourself. This terminal did not take the keyboard: ${this.name}`);
      await cx.sleep(50);
    }
    // Text can choose an answer there, such as “yes” to a permission.
    if (pane()?.status === "blocked") return kept(`The terminal waits for your answer. Then paste them there: ${this.name}`);
    if (!ours()) return false;
    recording.given = true;
    run("terminal.paste");
    await cx.sleep(250); // the terminal reads the clipboard, which then gets back what it had
    return true;
  }

  // ---- The key -----------------------------------------------------------------

  /** The key repeats while it is down, and only a new press ends a tap. @param {Context} cx */
  press(cx) {
    // While the last words come, a new hold waits: its next repeat opens the next card.
    if (this.ending && !this.problem) return;
    this.handle.focus(); // a click can have taken the keyboard, and with it the release
    if (this.down) return;
    voice.press.used = true;
    this.finish(cx);
  }

  /** @param {Context} cx */
  release(cx) {
    voice.press.last = 0;
    if (!this.down) return;
    this.down = false;
    // An error is there to be read.
    if (Date.now() - this.from >= HOLD && !this.problem) this.finish(cx);
    else cx.notify();
  }

  /** @param {Context} cx */
  finish(cx) {
    if (this.leaving) return;
    if (this.problem) return this.take(cx);
    if (this.ending) return;
    this.ending = true;
    cx.spawn(() => this.answer("stop"));
    cx.notify();
  }

  /** Close a card with a problem. Its words are nowhere else. @param {Context} cx */
  take(cx) {
    if (this.live.text) {
      cx.write_to_clipboard(this.live.text);
      notify({ title: "Your words are on the clipboard", body: "Paste them where you want." });
    }
    this.leave(cx);
  }

  /** After an error without words. @param {Context} cx */
  again(cx) {
    this.ending = this.down = false;
    this.handle.focus();
    this.start(cx);
    cx.notify();
  }

  // ---- The language ------------------------------------------------------------

  /** @param {string} id */
  languageName(id) { return this.live.names?.[this.live.languages.indexOf(id)] || id; }

  /** macOS listens for one language from the start, so after the first word a change would lose words. */
  canChoose() { return !this.live.text && !this.writing && !this.problem; }

  /** @param {Context} cx */
  choose(cx) {
    this.choosing = true;
    this.menu.on = this.live.language;
    this.menu.handle.focus();
    cx.notify();
  }

  /** @param {Context} cx @param {boolean} [keys] whether the card takes the keyboard back. A terminal that the user clicked keeps it. */
  endChoice(cx, keys = true) {
    this.choosing = false;
    if (keys) this.handle.focus();
    cx.notify();
  }

  /** Start again in this language, which stays the choice. @param {string} id @param {Context} cx */
  speak(id, cx) {
    if (id === this.live.language || !this.canChoose()) return;
    setShared(LANGUAGE, id);
    this.start(cx);
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  key(e, cx) {
    if (e.keystroke === "tab" || e.keystroke === "shift-tab") return;
    // It closed the list of languages, and is still down.
    if (e.key === "escape" && e.is_held && this.holding !== "escape") return cx.stop_propagation();
    if (e.key === "escape" || e.key === "enter") this.holding = e.key;
    if (e.key === "escape") this.leave(cx);
    else if (!this.handle.is_focused()) return; // a button takes its own Enter and Space
    else if (!e.is_held && (e.key === "enter" || e.key === "space" && !this.down)) this.finish(cx);
    cx.stop_propagation();
  }

  // ---- The card ----------------------------------------------------------------

  /** The recording ended, and the last words come. */
  get writing() { return this.ending || SAYS[this.live.state] === SAYS.finishing; }

  hint() {
    const { typing } = this, { state, text } = this.live;
    if (this.problem) return !typing ? "" : text ? "Enter copies your words · Esc drops them" : "Esc closes";
    if (this.writing) return typing ? "Esc cancels" : "";
    if (this.choosing) return "Voice starts again in the language that you choose";
    if (state !== "listening") return `Not listening yet${this.down ? ", keep holding" : ""}${typing ? " · Esc cancels" : ""}`;
    const key = shortcut(TALK);
    if (!typing) return key ? `${key} pastes` : "Click Paste when you are done";
    // Before the first repeat, a quick release can have come before the card had the keyboard.
    if (this.down) return `Release ${voice.press.gap ? "" : "or press Enter "}to paste · Esc cancels`;
    return "Enter pastes · Esc cancels";
  }

  /** What can be done now, the main one last. @returns {Action[]} */
  actions() {
    const { text, state } = this.live, key = (/** @type {string} */ name) => this.typing ? ` (${name})` : "";
    if (this.problem) return [
      ...text ? [] : [/** @type {Action} */ ({ name: "again", text: "Talk again", press: (cx) => this.again(cx) })],
      { name: "close", text: text ? "Drop words" : "Close", about: text ? `Closes the card without them${key("Esc")}` : "", press: (cx) => this.leave(cx) },
      ...text ? [/** @type {Action} */ ({ name: "copy", text: "Copy your words", about: `Puts them on the clipboard${key("Enter")}`, main: true, press: (cx) => this.take(cx) })] : [],
    ];
    /** @type {Action} */
    const cancel = { name: "cancel", text: "Cancel", about: `${text ? "Drops your words" : "Closes the card"}${key("Esc")}`, press: (cx) => this.leave(cx) };
    if (this.writing) return [cancel];
    const listens = state === "listening";
    return [
      // It closes the card, so not after the first word.
      ...text || shortcut(TALK) ? [] : [/** @type {Action} */ ({ name: "key", text: "Set a key…", about: "A key to hold while you talk", press: (cx) => this.leave(cx, "workbench-tabs.use-voice-key") })],
      cancel,
      { name: "paste", text: "Paste", about: listens ? `Puts your words into ${this.name || "the terminal"}${key("Enter")}` : "Voice does not listen yet", main: true, off: !listens, press: (cx) => this.finish(cx) },
    ];
  }

  /** @returns {Action | null} */
  language() {
    if (this.live.languages.length < 2 || this.writing || this.problem) return null;
    const off = !this.canChoose();
    return { name: "language", text: this.languageName(this.live.language), about: off ? "You can change the language only before your first word" : "The language that you talk", off, press: (cx) => this.choosing ? this.endChoice(cx) : this.choose(cx) };
  }

  render() {
    const { problem, choosing, ending } = this, { state, text, level } = this.live, language = this.language(), actions = this.actions();
    this.shown = new Set([...language ? [language] : [], ...actions].filter(({ off }) => !off).map(({ name }) => name));
    /** GPUI gives the card the keyboard on a press of any button, and the open list of languages needs it. @param {unknown} _e @param {Context} cx */
    const keep = (_e, cx) => { if (this.choosing) cx.stop_propagation(); };
    return drawCard({
      says: problem ? "Voice stopped" : ending && this.heard ? SAYS.finishing : SAYS[state] ?? SAYS.starting, listens: state === "listening" && !ending && !problem, level,
      to: problem || !this.name ? "" : this.blocked ? `the clipboard, because ${this.name} waits for you` : this.name,
      problem, text, hint: this.hint(), language, menu: choosing ? this.menu : null, actions,
    }, this.buttons, /** @type {Theme} */ (theme())).track_focus(this.handle)
      .on_mouse_down("left", (e, cx) => this.choosing ? keep(e, cx) : this.handle.focus()).on_mouse_down("right", keep).on_mouse_down("middle", keep)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_key_up((e, cx) => {
        if (e.key === this.holding) this.holding = "";
        if (e.key === "space") this.release(cx);
      });
  }
}
