// The open prompt or session: which message shows, the step to the whole session and back, and the copy of a prompt.
import { EditorState, InputState } from "gpui-base";
import { TEXT } from "../../../../shared/ui/look.js";
import { readMessage, readPrompt } from "../data/messages.js";
import { InvalidRead } from "../model/messages.js";

/** @import { Context } from "gpui-kit" */
/** @import { Selection } from "../model/pages.js" */
/** @import { Page, Position } from "../model/messages.js" */

// A UTF-8 turn can take twice its byte count in JS before the native clipboard copy.
const COPY_MIB = 8;

/** A text that can be selected but not changed. */
function readerState(value = "") {
  return EditorState.new({ value, readonly: true, soft_wrap: true, line_numbers: false, folding: false, font_size: TEXT });
}

export class Detail {
  /** @type {Selection} */
  row;
  /** The message that shows. @type {Page} */
  page;
  /** The prompt that the user came from, while its session shows. @type {Page} */
  origin;
  // Each read has a position of its own, and its answer counts only while the field still has that one.
  /** @type {Position} */
  loading;
  /** @type {Position} */
  check;
  /** @type {Position} */
  copying;
  /** What “Try again” reads. @type {Position} */
  failed;
  /** @type {InputState} */
  jump;
  /** @type {EditorState} */
  labels;
  copyStatus = "";
  prompt = false;
  invalid = false;

  /** @param {(id: string) => void} focus gives a control the keyboard */
  constructor(focus) {
    this.focus = focus;
  }

  get pending() {
    return !!(this.loading || this.check);
  }

  /** @param {Context} cx @param {Selection} row @param {string} view */
  open(cx, row, view) {
    this.close();
    this.row = row;
    this.prompt = view === "prompts";
    this.jump = InputState.new();
    this.jump.on("submit", (_e, cx) => {
      this.submit(cx);
      cx.notify();
    });
    this.load(cx, { at: row.at ?? 0 });
  }

  close() {
    this.resetCopy();
    for (const state of new Set([this.jump, this.labels, this.page?.editor, this.origin?.editor])) state?.release();
    this.row = this.jump = this.labels = null;
    this.page = this.origin = null;
    this.loading = this.check = this.failed = null;
  }

  /** The IDs in place of the message, or the message again. @param {string} text */
  toggleLabels(text) {
    this.resetCopy();
    if (this.labels) this.back();
    else this.labels = readerState(text);
  }

  /** One step out. Whether there was one. */
  back() {
    if (this.labels) {
      this.labels.release();
      this.labels = null;
      this.focus("detail-labels");
      return true;
    }
    if (!this.origin || this.failed) return false;
    this.resetCopy();
    if (this.page !== this.origin) this.page.editor.release();
    this.loading = null;
    this.page = this.origin;
    this.origin = null;
    this.prompt = true;
    this.invalid = false;
    this.jump.set_value("");
    this.focus("context");
    return true;
  }

  /** The prompt in its session. Back returns to it. */
  showSession() {
    this.resetCopy();
    this.origin = this.page;
    this.prompt = false;
    this.focus("jump");
  }

  /** @param {Context} cx @param {Position} position */
  load(cx, { at, cursor }) {
    this.resetCopy();
    this.invalid = false;
    /** @type {Position} */
    const position = this.loading = { at, cursor };
    cx.spawn(async (cx) => {
      try {
        const page = await readMessage(this.row, position, this.page?.message);
        if (this.loading !== position) return;
        if (position.stale !== undefined) page.stale = position.stale;
        if (page.message) {
          page.editor = readerState(page.message.text);
          if (page.index > 0) page.editor.set_selected_range({ start: page.index, end: page.index });
        }
        if (this.page !== this.origin) this.page?.editor?.release();
        this.page = page;
        this.failed = null;
      } catch {
        if (this.loading !== position) return;
        this.failed = position;
      }
      this.loading = null;
      cx.notify();
    });
  }

  /** A refresh can delete a result outside the visible list. Recheck its original anchor without replacing the editor or its scroll position. @param {Context} cx */
  verify(cx) {
    const position = this.check = { at: this.row.at ?? 0 };
    if (this.copying) {
      this.resetCopy();
      this.copyStatus = "Copy cancelled, because the history was read again";
    }
    cx.spawn(async (cx) => {
      try {
        const { stale } = await readMessage(this.row, position);
        if (this.check !== position) return;
        // A read that started before this one can come after it.
        for (const shown of [this.loading, this.page, this.origin]) if (shown) shown.stale = stale;
      } catch {
        if (this.check !== position) return;
        this.resetCopy();
        this.loading = null;
        this.failed = position;
      }
      this.check = null;
      cx.notify();
    });
  }

  resetCopy() {
    this.copying = null;
    this.copyStatus = "";
  }

  /** Copies the prompt that shows, or stops that. @param {Context} cx */
  copyPrompt(cx) {
    if (this.copying) {
      this.resetCopy();
      this.copyStatus = "Copy cancelled";
      return;
    }
    const { at, turn, anchor, total } = this.page.message;
    if (total > COPY_MIB * 1024 * 1024) {
      this.copyStatus = `Cannot copy more than ${COPY_MIB} MiB. You can still read all of it here.`;
      return;
    }
    const position = this.copying = { at }, wanted = () => this.copying === position;
    this.copyStatus = "";
    cx.spawn(async (cx) => {
      let writing = false;
      try {
        // In Sessions the visible turn may differ from the original search hit.
        const text = await readPrompt({ ...this.row, at, turn, anchor, role: "user", byte: 0 }, wanted);
        if (!wanted()) return;
        writing = true;
        cx.write_to_clipboard(text);
        this.copyStatus = "Prompt copied";
      } catch (error) {
        if (!wanted()) return;
        if (error instanceof RangeError) this.copyStatus = "Not enough memory to copy. You can still read all of it here.";
        else if (writing) this.copyStatus = "Cannot write to the clipboard";
        else {
          this.failed = position;
          this.copyStatus = error instanceof InvalidRead ? error.message : "The whole prompt could not be checked.";
        }
      }
      this.copying = null;
      cx.notify();
    });
  }

  /** The message with the number in the field. @param {Context} cx */
  submit(cx) {
    if (this.pending) return;
    const value = this.jump.value().trim(), number = Number(value);
    this.invalid = !/^\d+$/.test(value) || number < 1 || number > this.page.messageCount;
    if (this.invalid) return;
    this.jump.set_value("");
    if (number !== this.page.message.at + 1) this.load(cx, { at: number - 1 });
  }
}
