// The Voice card: it shows what you say while you say it, and then pastes it into the terminal, without Enter.
// This has its keys, its keyboard and its list of languages. The recording is in state/dictation.js.
import { View } from "gpui-kit";
import { checking, closeOverlay, nextCommand, notify, props, run, theme, window } from "herdr";
import { giveKeyboardBack } from "../../shared/ui/keyboard.js";
import { Menu } from "../../shared/ui/layout/menu.js";
import { isDown, voice } from "../../shared/window/voice.js";
import { languageName } from "./model.js";
import { Dictation } from "./state/dictation.js";
import { drawCard } from "./view/card.js";
import { BUTTONS, actionsOf, languageOf } from "./view/controls.js";

/** @import { AsyncContext, Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Name } from "./view/controls.js" */

const HOLD = 400; // a shorter press is a tap: the card then listens until the next one

export default class Voice extends View {
  /** Whether the card has the keyboard. */
  typing = true;
  /** The keys that are down in the card. In the terminal, Enter would send the text, and Escape would stop the agent. @type {Set<string>} */
  holding = new Set();
  repeats = false; // a key that is down came again
  leaving = false;
  /** The buttons that can be pressed. @type {Set<string>} */
  shown = new Set();
  /** The list of languages is open in the card. */
  choosing = false;
  closed = false;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { held = false, pane = "", name = "" } = props() ?? {};
    this.dictation = new Dictation(pane, name, { leave: (cx) => this.leave(cx), focus: () => this.handle.focus(), keyUp: (cx) => this.keyUp(cx), watch: (cx) => this.watch(cx) });
    /** The key is down. */
    this.down = Boolean(held);
    /** The press that opened the card. Its release can come before the card has the keyboard, so the next one can be another press. */
    this.from = voice.press.from;
    this.handle = cx.focus_handle();
    this.buttons = /** @type {Record<Name, FocusHandle>} */ (Object.fromEntries(BUTTONS.map((name) => [name, cx.focus_handle()])));
    this.menu = new Menu(cx.focus_handle(), () => [this.dictation.live.languages.map((id) => ({
      id, label: languageName(this.dictation.live, id), chosen: id === this.dictation.live.language, run: (cx) => this.dictation.speak(id, cx),
    }))], (cx) => this.endChoice(cx));
    if (checking()) return;
    if (voice.card) voice.card.ready = true;
    this.handle.focus(); // the release of the key comes here
    this.dictation.start(cx);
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
    if (!await this.dictation.drop()) notify({ level: "error", title: "Voice still listens", body: this.dictation.problem });
  }

  /** Close the card, once nothing listens and no key would go on in the terminal. @param {Context | AsyncContext} cx @param {string} [next] a command to run then */
  leave(cx, next) {
    if (this.leaving) return;
    this.leaving = true;
    cx.spawn(async (cx) => {
      this.leaving = await this.dictation.drop();
      if (!this.leaving) return cx.notify();
      // A key that does not repeat is up, and its release got lost.
      do this.repeats = false; while (!await this.keyUp(cx) && this.repeats);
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
    for (let tries = 0; this.holding.size && this.typingHere() && window()?.active !== false; tries++) {
      if (tries === 150) return false;
      await cx.sleep(20);
    }
    return true;
  }

  /** The release of the key does not come here if the keyboard went away. @param {Context} cx */
  watch(cx) {
    // A button that had the keyboard can go away, as after the first word.
    if (Object.entries(this.buttons).some(([name, handle]) => handle.is_focused() && !this.shown.has(name))) this.handle.focus();
    if (this.choosing && !this.dictation.canChoose) this.endChoice(cx, this.menu.handle.is_focused());
    const typing = this.typingHere();
    if (!typing) this.holding.clear();
    if (this.down && !this.dictation.problem && window()?.active === false) this.finish(cx);
    // After a click in a terminal, a key that is still down repeats, which brings the keyboard back. One that is up does
    // not, and the card listens on, as after a tap.
    else if (!typing && !isDown()) this.down = false;
    if (typing !== this.typing) cx.notify();
    this.typing = typing;
  }

  // ---- The key -----------------------------------------------------------------

  /** The key repeats while it is down, and only a new press ends a tap. @param {Context} cx */
  press(cx) {
    // While the last words come, a new hold waits: its next repeat opens the next card.
    if (this.dictation.ending && !this.dictation.problem) return;
    this.handle.focus(); // a click can have taken the keyboard, and with it the release
    if (this.down) return cx.notify(); // the first repeat changes the hint
    voice.press.used = true;
    this.finish(cx);
  }

  /** @param {Context} cx */
  release(cx) {
    voice.press.last = 0;
    if (!this.down) return;
    this.down = false;
    // An error is there to be read.
    if (Date.now() - this.from >= HOLD && !this.dictation.problem) this.finish(cx);
    else cx.notify();
  }

  /** @param {Context} cx */
  finish(cx) {
    if (this.leaving) return;
    if (this.dictation.problem) this.take(cx);
    else this.dictation.stop(cx);
  }

  /** Close a card with a problem. Its words are nowhere else. @param {Context} cx */
  take(cx) {
    const { text } = this.dictation.live;
    if (text) {
      cx.write_to_clipboard(text);
      notify({ title: "Your words are on the clipboard", body: "Paste them where you want." });
    }
    this.leave(cx);
  }

  /** After an error without words. @param {Context} cx */
  again(cx) {
    this.down = false;
    this.handle.focus();
    this.dictation.start(cx);
  }

  // ---- The language ------------------------------------------------------------

  /** @param {Context} cx */
  choose(cx) {
    this.choosing = true;
    this.menu.on = this.dictation.live.language;
    this.menu.handle.focus();
    cx.notify();
  }

  /** @param {Context} cx @param {boolean} [keys] whether the card takes the keyboard back. A terminal that the user clicked keeps it. */
  endChoice(cx, keys = true) {
    this.choosing = false;
    if (keys) this.handle.focus();
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  key(e, cx) {
    if (e.keystroke === "tab" || e.keystroke === "shift-tab") return;
    if (e.is_held) this.repeats = true;
    // It closed the list of languages, and is still down.
    if (e.key === "escape" && e.is_held && !this.holding.has("escape")) return cx.stop_propagation();
    if (e.key === "escape" || e.key === "enter" || e.key === "space" && !this.down) this.holding.add(e.key);
    if (e.key === "escape") this.leave(cx);
    else if (!this.handle.is_focused()) return; // a button takes its own Enter and Space
    else if (!e.is_held && (e.key === "enter" || e.key === "space" && !this.down)) this.finish(cx);
    cx.stop_propagation();
  }

  render() {
    const language = languageOf(this), actions = actionsOf(this);
    this.shown = new Set([...language ? [language] : [], ...actions].filter(({ off }) => !off).map(({ name }) => name));
    /** GPUI gives the card the keyboard on a press of any button, and the open list of languages needs it. @param {unknown} _e @param {Context} cx */
    const keep = (_e, cx) => { if (this.choosing) cx.stop_propagation(); };
    return drawCard(this, language, actions, /** @type {Theme} */ (theme())).track_focus(this.handle)
      .on_mouse_down("left", (e, cx) => this.choosing ? keep(e, cx) : this.handle.focus()).on_mouse_down("right", keep).on_mouse_down("middle", keep)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_key_up((e, cx) => {
        this.holding.delete(e.key);
        if (e.key === "space") this.release(cx);
      });
  }
}
