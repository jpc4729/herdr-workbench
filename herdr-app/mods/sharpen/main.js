// The Sharpen panel: a rough prompt goes to a headless agent CLI, and the result stays here. Each prompt is a thread:
// what the user writes in it changes only that prompt, and a run gets no other thread.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, nextCommand, theme, window } from "herdr";
import { focusTerminal, shownTerminal } from "../../shared/window/last-terminal.js";
import { Filter } from "../../shared/ui/lists/filter.js";
import { Lines } from "../../shared/ui/lists/lines.js";
import { PAD, TEXT } from "../../shared/ui/look.js";
import { panelHeader } from "../../shared/ui/layout/panel.js";
import { stateNote } from "../../shared/ui/layout/state.js";
import { Opening, panelShown } from "../../shared/window/layout/panels.js";
import { fieldOf, isLive, rowOf } from "./model/threads.js";
import { Composer } from "./state/composer.js";
import { Fields } from "./state/fields.js";
import { History } from "./state/history.js";
import { Models } from "./state/models.js";
import { Removal } from "./state/removal.js";
import { Runs } from "./state/runs.js";
import { Threads } from "./state/threads.js";
import { KEYS, newPrompt } from "./view/composer.js";
import { UNDO, deletedLine, nothing, threadEnd, threadRow, turn } from "./view/threads.js";
import { ModelPicker } from "./view/models.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Thread } from "./model/threads.js" */

export default class Sharpen extends View {
  /** The threads whose end is in the list, with what went wrong in them. @type {Set<string>} */
  ends = new Set();
  /** The field that had the keyboard when the model menu opened. @type {ReturnType<Fields["last"]>} */
  back = null;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.opening = new Opening("sharpen");
    this.models = new Models();
    this.history = new History(() => this.runs.settle());
    /** @type {Fields} */
    this.fields = new Fields(() => this.runs.clear());
    this.threads = new Threads(this.fields, {
      send: (id, text, cx) => this.runs.goOn(id, text, cx),
      lost: () => this.handle.focus(), // GPUI would drop the keyboard
      orphan: (text, typing) => this.runs.orphan(text, typing),
    });
    /** @type {Composer} */
    this.composer = new Composer(this.fields, {
      send: (text, cx) => {
        if (this.runs.submit(text, cx) && this.filter.query()) this.filter.input.set_value(""); // else the new prompt can be hidden
      },
      earlier: () => [...new Set(this.history.threads().map(({ all }) => all[0].prompt))],
    });
    /** @type {Runs} */
    this.runs = new Runs({ history: this.history, models: this.models, fields: this.fields, composer: this.composer, threads: this.threads });
    this.removal = new Removal(this.history, this.threads, { back: (id) => this.lines.choose(rowOf(id)), failed: (text, cx, thread) => this.runs.refuse(text, cx, thread) });
    this.lines = new Lines();
    this.filter = new Filter({ name: "sharpened prompts", lines: this.lines, back: () => this.handle.focus(), fixed: true });
    this.picker = new ModelPicker(cx, this.models, {
      opened: (cx) => {
        this.back = this.fields.last();
        this.models.load(cx);
      },
      closed: () => ([...this.ends].some((id) => this.threads.open.get(id) === this.back) ? this.back : this.composer.field).input.focus(),
    });
    if (checking()) return;
    cx.bind_keys(KEYS);
    this.models.load(cx);
    cx.timer.every(1000, (cx) => { if (this.history.all.some(isLive) && window()?.visible && panelShown("sharpen")) cx.notify(); }); // the time of a run
    cx.spawn(async () => {
      for (;;) if (await nextCommand() === "focus") this.composer.focus();
    });
  }

  /** For a button that goes away with its click: GPUI would drop the keyboard. It draws what the click changed. @param {(cx: Context) => void} press @returns {(cx: Context) => void} */
  leaving(press) {
    return (cx) => {
      this.handle.focus();
      press(cx);
      cx.notify();
    };
  }

  /** @param {Thread} thread @param {Context} cx */
  remove(thread, cx) {
    this.removal.remove(thread, cx);
    this.lines.choose(UNDO);
  }

  // ---- The panel -------------------------------------------------------------

  /** The threads that the search finds, and the last deleted one in its place. @param {Thread[]} threads @param {Theme} t @returns {Line[]} */
  list(threads, t) {
    const { filter, runs: { problem }, removal: { last: removed } } = this, goal = this.runs.takeGoal(), to = shownTerminal();
    const shown = threads.filter(({ title, all }) => filter.matches(title, ...all.flatMap(({ prompt, result, repo, session }) => [prompt, result, repo?.name, session?.name])));
    /** @type {Line[]} */
    const lines = [];
    /** @param {string} key @param {Line} line */
    const add = (key, line) => {
      if (key === goal) this.lines.target = lines.length;
      lines.push(line);
    };
    const gone = removed?.thread.last.at ?? Infinity, place = shown.findIndex(({ last }) => last.at < gone);
    this.ends.clear();
    for (const [i, thread] of shown.entries()) {
      const { id, turns, results, last } = thread;
      if (i === place && removed) add(UNDO, deletedLine(this, removed, t));
      add(rowOf(id), threadRow(this, thread, t));
      if (!this.threads.open.has(id)) continue;
      for (const entry of turns) add(entry.id, turn(this, entry, thread, to, t));
      if (!results && isLive(last)) continue;
      add(fieldOf(id), threadEnd(this, thread, problem?.thread === id ? problem.text : "", t));
      this.ends.add(id);
    }
    if (place < 0 && removed) add(UNDO, deletedLine(this, removed, t));
    return lines;
  }

  /** Another space has its own text. @param {Context} cx */
  follow(cx) {
    if (!this.composer.away) return;
    cx.timer.after(0, (cx) => {
      if (!this.composer.away) return;
      this.composer.follow();
      this.runs.clear();
      cx.notify();
    });
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event, { typing } = this.fields, focused = this.handle.is_focused();
    if (typing && key !== "escape") return; // the text has the keys
    const used = typing ? "" : this.filter.key(event, focused, cx);
    if (used === "text") return;
    if (key === "escape" && !used) {
      if (!focusTerminal()) typing?.input.blur();
    } else if (!used && !this.lines.key(key, focused, cx)) return;
    cx.stop_propagation();
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { composer, filter, runs: { problem } } = this;
    const opened = this.opening.now(cx, (cx) => {
      this.runs.clear();
      this.removal.forget();
      composer.focus();
      cx.notify();
    });
    if (opened) { // this frame reads all of it again
      composer.forget();
      this.history.refresh(cx);
    }
    composer.look(cx);
    this.follow(cx);
    this.history.now(cx);
    const threads = this.history.threads(), lines = this.list(threads, t), state = nothing(this, threads), keys = !checking() && (filter.typing || this.handle.is_focused());
    /** @param {Element} el */
    const note = (el) => div().flex_none().px(PAD).pt(4).pb(10).child(el);
    return v_flex().id("sharpen").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT).line_height("20px")
      .accessibility_label("Sharpen").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .child(panelHeader("Sharpen", t))
      .child(newPrompt(this, problem && !this.ends.has(problem.thread) ? problem.text : "", t))
      .when(threads.length > 0, (el) => el.child(filter.field(t)))
      .when(Boolean(state), (el) => el.child(note(stateNote(state, t))))
      .when(threads.length > 0 && !lines.length, (el) => el.child(note(div().id("sharpen-none").role("status").text_color(t.muted).child(filter.nothing()))))
      .when(lines.length > 0, (el) => el.child(this.lines.draw("sharpen-list", lines, keys, cx)));
  }
}
