// The message at the bottom of the panel and the two buttons to commit.
import { Textarea, v_flex } from "gpui-base";
import { shared } from "herdr";
import { buttonRow, textButton } from "../../../shared/ui/controls/button.js";
import { fieldFrame } from "../../../shared/ui/controls/field.js";
import { PAD, TEXT } from "../../../shared/ui/look.js";
import { MessageField } from "../../../shared/ui/controls/message.js";
import { MOD } from "../ask.js";
import { messages } from "../git/commands.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import Changes from "../main.js" */
/** `block` says why no commit can run, and `dialog` whether the sidebar can open its dialog, which also pushes and gets the message. @typedef {{ enabled: boolean, block: string, staged: boolean, dialog: boolean }} FormState */

const FIELD = "WorkbenchCommit"; // the key context of a message field that Up and Down can fill
export const COMMIT = "commit changes"; // what runs meanwhile

/** The field's own bindings take Up and Down before a key handler does. */
export const FIELD_KEYS = ["up", "down"].map((keystroke) => ({ keystroke, action: `${MOD}.${keystroke}`, context: `${FIELD} > Input` }));

export class CommitForm {
  /** @param {Changes} panel */
  constructor(panel) {
    this.panel = panel;
    this.message = "";
    /** Only until Git identifies the next checkout. @type {{ checkout: string, message: string } | null} */
    this.pending = null;
    /** The field has the keyboard. */
    this.typing = false;
    /** The earlier message in the field. @type {{ list: string[], at: number, text: string } | null} */
    this.recalled = null;
    /** The message that the Commit dialog got from the field, and since when. @type {{ checkout: string, message: string, at: number } | null} */
    this.handed = null;
    this.field = new MessageField({
      placeholder: "Commit message", rows: [1, 8],
      changed: (cx) => {
        const hadMessage = Boolean(this.message.trim()), recalls = this.recalls();
        if (this.message !== this.input.value()) this.pending = null; // typing during a lookup wins, even if the user clears it
        this.message = this.input.value();
        if (hadMessage !== Boolean(this.message.trim()) || recalls !== this.recalls()) cx.notify();
      },
      send: (text, cx) => {
        this.set(text);
        panel.commitWhenLoaded(cx);
      },
      focus: (on, cx) => {
        this.typing = on;
        cx.notify();
      },
    });
    this.input = this.field.input;
  }

  /** @param {string} text */
  set(text) {
    this.message = text;
    this.field.set(text);
  }

  /** For another folder, or after a commit with the message. */
  clear() {
    this.set("");
    this.recalled = null;
  }

  /** Hide the draft until Git identifies the next checkout, even for a subfolder. */
  leave() {
    const checkout = this.panel.checkout();
    // A second folder change can arrive before the first lookup ends.
    if (checkout) this.pending = this.message ? { checkout, message: this.message } : null;
    this.clear();
  }

  enter() {
    const checkout = this.panel.checkout();
    if (this.pending?.checkout === checkout && !this.message) this.set(this.pending.message);
    this.pending = null;
    if (this.handed?.checkout !== checkout) this.handed = null;
  }

  /** A commit can finish in another folder or after the user started a new draft. @param {string} checkout @param {string} message */
  committed(checkout, message) {
    if (this.panel.checkout() === checkout && this.message.trim() === message.trim()) this.clear();
    if (this.pending?.checkout === checkout && this.pending.message.trim() === message.trim()) this.pending = null;
  }

  /** The dialog gets the message of the field. Without one it gets nothing. */
  hand() {
    const { message } = this, checkout = this.panel.checkout();
    if (!message.trim()) return {};
    if (this.handed?.message !== message || this.handed.checkout !== checkout) this.handed = { checkout, message, at: Date.now() };
    return { message };
  }

  /** The dialog committed with the message of the field. The sidebar gives the time of the request that opened it. */
  dropCommitted() {
    if (!this.handed || !(Number(shared(`${MOD}.committed`)) >= this.handed.at)) return;
    this.committed(this.handed.checkout, this.handed.message);
    this.handed = null;
  }

  /** Up and Down can fill the field only while the user has written nothing in it. */
  recalls() {
    return !this.message || this.message === this.recalled?.text;
  }

  /** As in a shell: Up brings the message before this one, and Down goes back to the empty field. @param {1 | -1} by @param {Context} cx */
  recall(by, cx) {
    const { recalled, panel } = this, { context } = panel;
    if (!this.recalls() || !panel.root || this.input.selected_range().start) return false;
    if (!recalled || !this.message) {
      if (by < 0) return false;
      cx.spawn(async (cx) => {
        const list = await messages(panel.at()).catch(/** @returns {string[]} */ () => []);
        if (!panel.current(context) || this.message || !list.length) return;
        this.show(list, 0);
        cx.notify();
      });
      return true;
    }
    const at = recalled.at + by;
    if (at < 0) this.clear();
    else if (at < recalled.list.length) this.show(recalled.list, at);
    cx.notify();
    return true;
  }

  /** @param {string[]} list @param {number} at */
  show(list, at) {
    this.recalled = { list, at, text: list[at] };
    this.set(list[at]);
    this.input.set_selected_range({ start: 0, end: 0 }); // where Up and Down go on
  }

  /** @param {FormState} state @param {Theme} t @returns {Element} */
  draw({ enabled, block, staged, dialog }, t) {
    const { panel } = this, busy = panel.doing === COMMIT;
    return v_flex().id("changes-form").flex_none().px(PAD).py(10).gap(8).border_t(1).border_color(t.border)
      .child(fieldFrame("commit-message", { typing: this.typing }, t).w_full().min_h(32).px(10).py(6).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .when(this.recalls(), (el) => el.key_context(FIELD))
        .on_action(`${MOD}.up`, (_e, cx) => { if (!this.recall(1, cx)) cx.propagate(); })
        .on_action(`${MOD}.down`, (_e, cx) => { if (!this.recall(-1, cx)) cx.propagate(); })
        .on_key_down((e, cx) => {
          if (e.key !== "escape") return;
          this.typing = false;
          panel.takeKeyboard();
          cx.stop_propagation();
          cx.notify();
        })
        .child(Textarea.new(this.input).accessibility_label("Commit message. Cmd+Enter commits, Up in the empty field brings earlier messages").w_full().text_size(TEXT).line_height("18px").text_color(t.foreground)))
      .child(buttonRow(
        ...dialog ? [panel.fromPointer(textButton({
          id: "changes-finish", text: "Commit changes…", about: "Review the files, then commit, push, or open a pull request from a new worktree", off: panel.busy, press: (cx) => {
            panel.endPress();
            panel.askSidebar("finish", cx);
          },
        }, t))] : [],
        textButton({
          id: "commit", text: busy ? "Committing…" : staged ? "Commit staged" : "Commit all", kind: "primary", busy, off: !enabled, press: (cx) => panel.commit(cx),
          about: block || (staged ? "Commit only the staged files (⌘↵)" : "Stage and commit all files (⌘↵)"),
        }, t),
      ));
  }
}
