// The Voice card: it shows what you say while you say it, and then pastes it into the terminal, without Enter.
// workbench-voice.py does the listening on this Mac. The two talk through the files of a folder: see workbench-voice.swift.
import { View, div, svg } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, nextCommand, notify, panes, props, readTextFile, run, setShared, shared, theme, window, writeTextFile } from "herdr";
import { giveKeyboardBack } from "../../shared/focus.js";
import { helperPath, workbenchRoot } from "../../shared/paths.js";
import { shortcut } from "../../shared/shortcut.js";
import { FIRST, MOD, voice } from "../../shared/voice.js";

/** @import { Color, Context, KeyEvent } from "gpui-kit" */
/** What workbench-voice.swift writes. @typedef {{ state: string, text: string, level: number, language: string, languages: string[], error: string }} Live */

const LANGUAGE = `${MOD}.language`; // the last choice
const HOLD = 400; // a shorter press is a tap: the card then listens until the next one
const POLL = 60, LONGEST = 600_000;
const BARS = [0.45, 0.75, 1, 0.75, 0.45];

/** @type {Record<string, string>} */
const SAYS = {
  starting: "Starting…", building: "Preparing Voice for the first time…", downloading: "macOS downloads this language, once…",
  listening: "Listening", finishing: "Writing your words…", paste: "Writing your words…", done: "Writing your words…",
};

/** The name of a language in its short form, such as "EN". @param {string} id */
const short = (id) => id.split("-")[0].toUpperCase();
/** @param {unknown} error */
const message = (error) => error instanceof Error ? error.message : String(error);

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
    this.began = this.pressed = Date.now(); // `pressed`: the last time that the key went down or repeated
    this.heard = false; // it listened, so the user could say something
    /** Whether the card has the keyboard. @type {boolean} */
    this.typing = false;
    this.ending = this.closed = false;
    this.problem = "";
    /** The recording that shows. @type {{ folder: string, over: boolean } | null} */
    this.recording = null;
    this.count = 0;
    /** @type {Live} */
    this.live = { state: "starting", text: "", level: 0, language: "", languages: [], error: "" };
    this.handle = cx.focus_handle();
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
    this.handle.release();
    await this.answer("cancel"); // else the microphone stays on
  }

  leave() {
    if (this.closed) return;
    giveKeyboardBack();
    closeOverlay(props().overlay);
  }

  /** A file of this name tells the program what to do, also before it starts. After its end, it would only leave a folder. @param {string} name */
  async answer(name, recording = this.recording) {
    if (!recording || recording.over) return;
    try { await writeTextFile(`${recording.folder}/${name}`, "", null); }
    catch { /* The same answer is there already. */ }
  }

  /** @param {Context} cx */
  start(cx) {
    const id = `${Date.now().toString(36)}${++this.count}`, recording = { folder: `${workbenchRoot(appHome())}/cache/voice/${id}`, over: false };
    this.recording = recording;
    this.live = { ...this.live, state: "starting", text: "", level: 0 };
    const mine = () => recording === this.recording && !this.closed;
    cx.spawn(async (cx) => {
      /** @type {Live} */
      let end;
      try {
        const r = await exec("python3", ["-I", helperPath(appHome(), "voice"), "listen", id, String(shared(LANGUAGE) ?? "")], { timeout: LONGEST });
        if (r.code !== 0) throw Error(r.stderr.trim().split("\n").at(-1) || "Voice could not start.");
        end = JSON.parse(r.stdout.trim().split("\n").at(-1));
      } catch (e) {
        end = { ...this.live, state: "failed", error: message(e) };
      }
      recording.over = true;
      if (!mine()) return;
      if (end.state === "failed") {
        this.problem = end.error;
        return cx.notify();
      }
      if (this.ending && !this.heard) notify({ title: "Voice is ready now", body: "It did not listen yet. Hold the key again and talk." });
      this.leave();
    });
    cx.spawn(async (cx) => {
      let before = "", pasted = false;
      while (!recording.over && mine()) {
        this.watch(cx);
        const text = await readTextFile(`${recording.folder}/live.json`).catch(/** @returns {null} */ () => null);
        if (text && text !== before && mine()) {
          before = text;
          this.live = JSON.parse(text);
          if (this.live.state === "listening") this.heard = true;
          if (this.live.state === "paste" && !pasted) {
            pasted = true;
            await this.answer(await this.paste(cx) ? "pasted" : "keep", recording);
          }
          cx.notify();
        }
        await cx.sleep(POLL);
      }
    });
  }

  /** The release of the key does not come here if the keyboard went away. @param {Context} cx */
  watch(cx) {
    const typing = this.handle.is_focused();
    if (this.down && window()?.active === false) this.finish(cx);
    // After a click in a terminal, a key that is still down repeats, which brings the keyboard back. One that is up does
    // not, and the card listens on, as after a tap.
    else if (!typing && Date.now() - this.pressed > FIRST) this.down = false;
    if (typing !== this.typing) cx.notify();
    this.typing = typing;
  }

  /** The text is on the clipboard now. Paste it, or say why it stays there. @param {Context} cx @returns {Promise<boolean>} */
  async paste(cx) {
    /** @param {string} body */
    const kept = (body) => {
      notify({ level: "warning", title: "Your words are on the clipboard", body });
      return false;
    };
    const pane = () => panes().find((p) => p.pane === this.pane);
    if (!pane()) return kept("The terminal has closed. Paste them where you want.");
    run("pane.focus", { pane: this.pane });
    for (let tries = 0; focused()?.pane !== this.pane; tries++) {
      if (tries === 20) return kept(`“${this.name}” did not take the keyboard. Paste them there.`);
      await cx.sleep(50);
    }
    // Text can choose an answer there, such as “yes” to a permission.
    if (pane()?.status === "blocked") return kept(`“${this.name}” waits for your answer. Look at it, then paste them.`);
    run("terminal.paste");
    await cx.sleep(250); // the terminal reads the clipboard, which then gets back what it had
    return true;
  }

  // ---- The key -----------------------------------------------------------------

  /** The key repeats while it is down, and only a new press ends a tap. @param {Context} cx */
  press(cx) {
    this.handle.focus(); // a click can have taken the keyboard, and with it the release
    this.pressed = Date.now();
    if (this.down) return;
    if (!this.ending) Object.assign(voice, { ended: Date.now(), repeats: false });
    this.finish(cx);
  }

  /** @param {Context} cx */
  release(cx) {
    voice.ended = 0;
    if (!this.down) return;
    this.down = false;
    // An error is there to be read.
    if (Date.now() - this.began >= HOLD && !this.problem) this.finish(cx);
    else cx.notify();
  }

  /** @param {Context} cx */
  finish(cx) {
    if (this.problem) return this.leave();
    if (this.ending) return;
    this.ending = true;
    cx.spawn(() => this.answer("stop"));
    cx.notify();
  }

  /** Start again in the next language of the user. @param {Context} cx */
  switch(cx) {
    const { language, languages } = this.live, { recording } = this;
    if (this.ending || languages.length < 2) return;
    setShared(LANGUAGE, languages[(languages.indexOf(language) + 1) % languages.length]);
    cx.spawn(() => this.answer("cancel", recording));
    this.problem = "";
    this.start(cx);
    this.handle.focus();
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  key(e, cx) {
    if (e.key === "escape") this.leave();
    else if (e.key === "enter" || e.key === "space" && !e.is_held && !this.down) this.finish(cx);
    cx.stop_propagation();
  }

  // ---- The card ----------------------------------------------------------------

  hint() {
    if (this.problem) return "Esc closes";
    if (this.ending) return "Esc cancels";
    if (!this.typing) return "Click this card, then press Enter to paste";
    return this.down ? "Release to paste · Esc cancels" : "Enter to paste · Esc cancels";
  }

  render() {
    const t = /** @type {Record<string, Color>} */ (theme()), { state, text, level, language, languages } = this.live;
    const on = state === "listening" && !this.ending && !this.problem;
    const says = this.problem ? "Voice stopped" : this.ending && this.heard ? SAYS.finishing : SAYS[state] ?? SAYS.starting;
    const words = [this.problem, text].filter(Boolean).join(" ") || (on ? "Say something…" : "");
    return v_flex().id("voice").role("group").accessibility_label("Voice").track_focus(this.handle).size_full().px(14).py(10).gap(6)
      .rounded(12).bg(t.raised).border_1().border_color(on ? t.accent : t.border).shadow_lg().text_color(t.foreground).text_size(12)
      .on_mouse_down("left", () => this.handle.focus())
      .on_key_down((e, cx) => this.key(e, cx))
      .on_key_up((e, cx) => { if (e.key === "space") this.release(cx); })
      .child(h_flex().h(20).flex_none().gap(8).items_center()
        .child(svg("mods/workbench-voice/mic.svg").size(14).flex_none().text_color(on ? t.accent : t.muted))
        .child(h_flex().h(14).gap(2).items_center().flex_none()
          .children(BARS.map((part) => div().w(2).rounded(1).h(Math.round(2 + 12 * part * (on ? level : 0))).bg(on ? t.accent : t.dim))))
        .child(div().flex_none().font_medium().role("status").child(says))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.name ? `to ${this.name}` : ""))
        .when(languages.length > 1 && !this.ending, (el) => el.child(Button.new("voice-language").flex_none().h(18).px(6).rounded(5).text_size(11).cursor_pointer()
          .text_color(t.muted).bg(t.hover).hover((s) => s.text_color(t.foreground))
          .tooltip("Start again in your next language").accessibility_label(`Language ${language}. Start again in your next language`)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation(); // else the button takes the keyboard after this
            this.switch(cx);
          }).on_click((_e, cx) => this.switch(cx)).child(short(language)))))
      // The newest words stay in view: the text grows from the lower edge.
      .child(v_flex().id("voice-words").flex_1().min_h(0).justify_end().overflow_hidden().text_size(13).line_height("19px")
        .text_color(this.problem || text ? t.foreground : t.dim).child(div().w_full().flex_none().child(words)))
      .child(h_flex().flex_none().items_center().text_size(11).text_color(t.dim).child(div().flex_1().min_w(0).truncate().child(this.hint()))
        .when(Boolean(this.problem && text), (el) => el.child(Button.new("voice-copy").flex_none().cursor_pointer().text_color(t.accent)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => {
            cx.write_to_clipboard(text);
            this.leave();
          }).child("Copy your words")))
        .when(!this.problem && !this.ending && !shortcut("workbench-notes.voice"), (el) => el.child(Button.new("voice-key").flex_none().cursor_pointer().hover((s) => s.text_color(t.foreground))
          .accessibility_label("Set a key to hold while you talk").on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click(() => {
            this.leave();
            run("workbench-tabs.use-voice-key");
          }).child("Set a key to hold…"))));
  }
}
