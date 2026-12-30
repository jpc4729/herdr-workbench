// The Voice card: it shows what you say while you say it, and then pastes it into the terminal, without Enter.
// workbench-voice.py does the listening on this Mac. The two talk through the files of a folder: see workbench-voice.swift.
import { View, div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, nextCommand, notify, panes, props, readTextFile, run, setShared, shared, theme, window, writeTextFile } from "herdr";
import { giveKeyboardBack } from "../../shared/focus.js";
import { amber, spoken } from "../../shared/look.js";
import { helperPath, workbenchRoot } from "../../shared/paths.js";
import { shortcut } from "../../shared/shortcut.js";
import { MOD, isDown, voice } from "../../shared/voice.js";

/** @import { AsyncContext, Color, Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Recording } from "../../shared/voice.js" */
/** What workbench-voice.swift writes. @typedef {{ state: string, text: string, level: number, language: string, languages: string[], error: string, note?: string }} Live */

const LANGUAGE = `${MOD}.language`; // the last choice
const TALK = "workbench-notes.voice"; // what the key does
const HOLD = 400; // a shorter press is a tap: the card then listens until the next one
const POLL = 60, LONGEST = 600_000;
const BARS = [0.45, 0.75, 1, 0.75, 0.45];

/** @type {Record<string, string>} */
const SAYS = {
  starting: "Starting…", building: "Preparing Voice…", downloading: "macOS downloads this language, once…",
  listening: "Listening", finishing: "Writing your words…", paste: "Writing your words…", done: "Writing your words…",
};

/** The name of a language in its short form, such as "EN". @param {string} id */
const short = (id) => id.split("-")[0].toUpperCase();
/** A quiet button of the card. While Control is down, macOS makes a click a right click. @param {string} id @param {FocusHandle} handle @param {string} said @param {Record<string, Color>} t @param {(cx: Context) => void} press */
const button = (id, handle, said, t, press) => Button.new(id).track_focus(handle).flex_none().h(18).px(5).rounded(5).text_size(11).cursor_pointer().text_color(t.foreground)
  .border_1().border_color("#00000000").focus((s) => s.border_color(t.accent)).hover((s) => s.bg(t.hover)).accessibility_label(said)
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_mouse_down("right", (_e, cx) => {
    cx.stop_propagation(); // else the button takes the keyboard after this
    press(cx);
  }).on_click((_e, cx) => press(cx));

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
    /** The buttons that show. @type {Set<string>} */
    this.shown = new Set();
    /** The terminal waits for an answer, so nothing is pasted there. */
    this.blocked = false;
    this.ending = this.leaving = this.closed = false;
    this.problem = "";
    /** The recording that shows. @type {Recording | null} */
    this.recording = null;
    this.count = 0;
    /** @type {Live} */
    this.live = { state: "starting", text: "", level: 0, language: "", languages: [], error: "" };
    this.handle = cx.focus_handle();
    this.buttons = { language: cx.focus_handle(), key: cx.focus_handle(), copy: cx.focus_handle(), close: cx.focus_handle() };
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
    for (const handle of [this.handle, ...Object.values(this.buttons)]) handle.release();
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

  typingHere() { return [this.handle, ...Object.values(this.buttons)].some((handle) => handle.is_focused()); }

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
    const id = `${Date.now().toString(36)}${++this.count}`, recording = { folder: `${workbenchRoot(appHome())}/cache/voice/${id}`, over: false, given: false, pasting: false };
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
        const r = await exec("python3", ["-I", helperPath(appHome(), "voice"), "listen", id, String(shared(LANGUAGE) ?? "")], { timeout: LONGEST });
        if (r.code !== 0) throw Error(r.stderr.trim().split("\n").at(-1) || "Voice could not start.");
        end = JSON.parse(r.stdout.trim().split("\n").at(-1));
      } catch (e) {
        end = { ...this.live, state: "failed", error: e instanceof Error ? e.message : String(e) };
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

  /** Start again in the next language of the user. @param {Context} cx */
  switch(cx) {
    const { language, languages } = this.live;
    if (this.ending || languages.length < 2) return;
    setShared(LANGUAGE, languages[(languages.indexOf(language) + 1) % languages.length]);
    this.start(cx);
    this.holding = ""; // the button can keep the release of Enter
    this.handle.focus();
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  key(e, cx) {
    if (e.keystroke === "tab" || e.keystroke === "shift-tab") return;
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
    if (this.problem) return !this.typing ? "" : this.live.text ? "Enter copies your words · Esc drops them" : "Esc closes";
    if (this.writing) return this.typing ? "Esc cancels" : "";
    const key = shortcut(TALK);
    if (!this.typing) return key ? `${key} to paste` : "Click this card, then press Enter to paste";
    if (this.live.state !== "listening") return `Not listening yet${this.down ? ", keep holding" : ""} · Esc cancels`;
    // Before the first repeat, a quick release can have come before the card had the keyboard.
    if (this.down) return `Release ${voice.press.gap ? "" : "or press Enter "}to paste · Esc cancels`;
    return "Enter to paste · Esc cancels";
  }

  render() {
    const t = /** @type {Record<string, Color>} */ (theme()), { state, text, level, language, languages } = this.live;
    this.shown = new Set();
    /** @param {"language" | "key" | "copy" | "close"} name @param {string} said @param {(cx: Context) => void} press */
    const show = (name, said, press) => {
      this.shown.add(name);
      return button(`voice-${name}`, this.buttons[name], said, t, press);
    };
    const on = state === "listening" && !this.ending && !this.problem, hint = this.hint();
    const to = this.blocked ? `to the clipboard, the terminal waits for you · ${this.name}` : this.name ? `to ${this.name}` : "";
    const says = this.problem ? "Voice stopped" : this.ending && this.heard ? SAYS.finishing : SAYS[state] ?? SAYS.starting;
    return v_flex().id("voice").role("group").accessibility_label(spoken("Voice", this.problem || says, to, hint)).track_focus(this.handle).size_full().px(14).py(10).gap(6)
      .rounded(12).bg(t.raised).border_1().border_color(on ? t.accent : t.border).shadow_lg().text_color(t.foreground).text_size(12)
      .on_mouse_down("left", () => this.handle.focus())
      .on_key_down((e, cx) => this.key(e, cx))
      .on_key_up((e, cx) => {
        if (e.key === this.holding) this.holding = "";
        if (e.key === "space") this.release(cx);
      })
      .child(h_flex().h(20).flex_none().gap(8).items_center()
        .child(svg("mods/workbench-voice/mic.svg").size(14).flex_none().text_color(on ? t.accent : t.muted))
        .child(h_flex().h(14).gap(2).items_center().flex_none()
          .children(BARS.map((part) => div().w(2).rounded(1).h(Math.round(2 + 12 * part * (on ? level : 0))).bg(on ? t.accent : t.dim))))
        .child(div().min_w(0).truncate().font_medium().role("status").child(says))
        .child(div().flex_1().min_w(0).truncate().child(to))
        .when(languages.length > 1 && !this.writing && !this.problem, (el) => el.child(show("language", `Language ${language}. Drop these words and start again in your next language`, (cx) => this.switch(cx))
          .bg(t.hover).tooltip("Drop these words and start again in your next language").child(short(language)))))
      // The card has room for four lines of words, or for two and a problem of two lines.
      .when(Boolean(this.problem), (el) => el.child(div().id("voice-problem").role("alert").flex_none().h(32).overflow_hidden().line_height("16px").text_color(amber(t)).child(this.problem)))
      // The newest words stay in view: the text grows from the lower edge.
      .child(v_flex().id("voice-words").role("group").accessibility_label(text ? `Your words: ${text}` : "No words yet").flex_1().min_h(0).justify_end().overflow_hidden().text_size(13).line_height("19px")
        .when(!text, (el) => el.italic()).child(div().w_full().flex_none().child(text || (on ? "Say something…" : ""))))
      .child(h_flex().h(18).flex_none().items_center().text_size(11).child(div().flex_1().min_w(0).truncate().child(hint))
        .when(Boolean(this.problem && text), (el) => el.child(show("copy", "Copy your words", (cx) => this.take(cx)).child("Copy your words")))
        .when(Boolean(this.problem), (el) => el.child(show("close", text ? "Close and drop your words" : "Close", (cx) => this.leave(cx)).child("Close")))
        // It closes the card, so not after the first word.
        .when(!this.problem && !this.writing && !text && !shortcut(TALK), (el) => el.child(show("key", "Set a key to hold while you talk", (cx) => {
          this.leave(cx, "workbench-tabs.use-voice-key");
        }).child("Set a key to hold…"))));
  }
}
