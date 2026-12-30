// The Sharpen panel: a rough prompt goes to a headless agent CLI, and the result stays here. Each prompt is a thread:
// what the user writes in it changes only that prompt, and a run gets no other thread.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, nextCommand, run, shared, theme } from "herdr";
import { location, shownTerminal } from "../../shared/sessions/last-terminal.js";
import { CHANGED as RUNS, entryId } from "../../shared/sharpen/model.js";
import { Filter } from "../../shared/ui/filter.js";
import { Lines } from "../../shared/ui/lines.js";
import { PAD, TEXT } from "../../shared/ui/look.js";
import { panelHeader } from "../../shared/ui/panel.js";
import { stateNote, tryAgain } from "../../shared/ui/state.js";
import { thousands } from "../../shared/ui/status.js";
import { errorMessage } from "../../shared/window/open.js";
import { Opening } from "../../shared/window/panels.js";
import { modelName } from "./choice.js";
import { Composer } from "./composer.js";
import { KEYS, newPrompt } from "./draw/composer.js";
import { UNDO, deletedLine, fieldOf, rowOf, threadEnd, threadRow, turn } from "./draw/thread.js";
import { Fields } from "./fields.js";
import { History } from "./history.js";
import { Models } from "./models.js";
import { ModelPicker } from "./picker.js";
import { Removal } from "./removal.js";
import { PROMPT_CHARACTERS, isLive, preview } from "./thread.js";
import { Threads } from "./threads.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Choice, Entry } from "../../shared/sharpen/model.js" */
/** @import { Reads } from "../../shared/sharpen/source.js" */
/** @import { Line } from "../../shared/ui/lines.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { State } from "../../shared/ui/state.js" */
/** @import { Thread } from "./thread.js" */
/** Where a text comes from: the new prompt, with no thread, or the field of a thread. `check`: only if the shown terminal still has the session. @typedef {{ thread?: string | null, typed?: boolean, check?: boolean }} From */

export default class Sharpen extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.closed = false;
    this.handle = cx.focus_handle();
    this.opening = new Opening("sharpen");
    this.runs = shared(RUNS); // the last run of “Sharpen what I typed” that this read
    /** Why the last text was not sent, in its thread or with none. @type {{ text: string, thread: string | null } | null} */
    this.problem = null;
    /** The line to show in the next frame, and the run whose end shows it. */
    this.goal = this.awaited = "";
    /** The threads whose end is in the list, with what went wrong in them. @type {Set<string>} */
    this.ends = new Set();
    /** The field that had the keyboard when the model menu opened. @type {ReturnType<Fields["last"]>} */
    this.back = null;
    this.history = new History(() => this.settle());
    this.models = new Models();
    /** @type {Fields} */
    this.fields = new Fields(() => {
      const over = Boolean(this.problem); // the user goes on
      this.problem = null;
      return over || this.composer.recalls() !== this.composer.free;
    });
    this.threads = new Threads(this.fields, {
      send: (id, text, cx) => this.goOn(id, text, cx),
      lost: () => this.handle.focus(), // GPUI would drop the keyboard
      orphan: (text, typing) => {
        this.composer.add(text);
        if (typing) this.composer.focus();
        this.problem = { text: "The thread of your text was deleted elsewhere. The text is in this field now.", thread: null };
      },
    });
    /** @type {Composer} */
    this.composer = new Composer(this.fields, { send: (text, cx) => this.submit(text, cx), earlier: () => this.history.threads().map(({ all }) => all[0].prompt) });
    this.removal = new Removal(this.history, this.threads, { back: (id) => this.lines.choose(rowOf(id)), failed: (text, cx, thread) => this.refuse(text, cx, thread) });
    this.lines = new Lines();
    this.filter = new Filter({ name: "sharpened prompts", lines: this.lines, back: () => this.handle.focus(), fixed: true });
    this.picker = new ModelPicker(cx, this.models, {
      opened: (cx) => {
        this.back = this.fields.last();
        this.loadModels(cx);
      },
      closed: () => ([...this.ends].some((id) => this.threads.open.get(id) === this.back) ? this.back : this.composer.field).input.focus(),
    });
    if (checking()) return;
    cx.bind_keys(KEYS);
    this.refresh(cx);
    this.loadModels(cx);
    cx.spawn(async () => {
      for (;;) if (await nextCommand() === "focus") this.composer.focus();
    });
  }

  close() {
    this.closed = this.history.closed = true;
    for (const part of [this.picker, this.filter, this.composer, this.threads, this.lines, this.handle]) part.release();
  }

  /** @param {Context} cx */
  loadModels(cx) {
    cx.spawn(async (cx) => {
      await this.models.load();
      if (!this.closed) cx.notify();
    });
  }

  /** @param {Context} cx */
  refresh(cx) {
    cx.spawn(async (cx) => {
      await this.history.read(cx);
      this.history.poll(cx);
    });
  }

  /** After each read of the history. */
  settle() {
    const { history, threads, fields } = this, awaited = history.entries.find(({ id }) => id === this.awaited);
    if (awaited && !isLive(awaited)) {
      // It does not move the list under a thread where the user writes now.
      if ([null, this.composer.field, threads.open.get(awaited.thread ?? awaited.id)].includes(fields.typing)) this.goal = awaited.id;
      this.awaited = "";
    }
    threads.settle(history.threads().map(({ id }) => id));
  }

  /** @param {string} text @param {Context} cx @param {string | null} [thread] */
  refuse(text, cx, thread = null) {
    if (this.closed) return;
    this.problem = { text, thread };
    cx.notify();
  }

  /** For a button that goes away with its click: GPUI would drop the keyboard. @param {(cx: Context) => void} press @returns {(cx: Context) => void} */
  leaving(press) {
    return (cx) => {
      this.handle.focus();
      press(cx);
    };
  }

  // ---- A run -----------------------------------------------------------------

  /** Start a thread. @param {string} text @param {Context} cx */
  submit(text, cx) {
    if (!text.trim()) return;
    const { composer, filter } = this, refusal = composer.refusal(cx);
    composer.field.set(text); // without the line break of Enter
    if (refusal) {
      if (composer.away) composer.follow();
      return this.refuse(refusal, cx);
    }
    if (!this.send(text, this.models.choice, composer.reads(), cx, { typed: true, check: true })) return;
    composer.field.set("");
    if (filter.query()) filter.input.set_value(""); // else the new prompt can be hidden
  }

  /** Go on in a thread, with the session or the repo that it had. @param {string} id @param {string} text @param {Context} cx */
  goOn(id, text, cx) {
    const field = this.threads.open.get(id), thread = this.history.thread(id);
    if (!field || !thread || !text.trim()) return;
    field.set(text);
    if (isLive(thread.last)) return this.refuse("Wait for the result of this prompt first. Nothing was sent.", cx, id);
    if (this.send(text, this.models.choice, this.threads.reads(id, thread.last), cx, { thread: id, typed: true })) field.set("");
  }

  /** @param {string} text @param {Choice} choice @param {Reads} reads @param {Context} cx @param {From} [from] @returns {boolean} false if the text is too long */
  send(text, choice, { session = null, repo = null }, cx, { thread = null, typed = false, check = false } = {}) {
    const { history, threads, composer } = this, { space } = composer, prompt = text.trim();
    if (prompt.length > PROMPT_CHARACTERS) {
      this.refuse(`Shorten the prompt to ${thousands(PROMPT_CHARACTERS)} characters.`, cx, thread);
      return false;
    }
    const at = Date.now(), id = entryId(at), { tool, model, effort } = choice;
    const request = { state: /** @type {const} */ ("queued"), prompt, tool, model, name: modelName(choice, this.models.groups), effort, session, repo, thread };
    history.sent.set(id, { ...request, id, at });
    this.problem = null;
    threads.show(thread ?? id);
    threads.known?.add(thread ?? id);
    this.awaited = id;
    // With no result yet, a thread has no field.
    this.goal = thread && history.thread(thread)?.results ? fieldOf(thread) : rowOf(thread ?? id);
    cx.notify();
    cx.spawn(async (cx) => {
      const { saved, error } = await history.start(id, request, () => composer.check(check ? session : null)), entry = history.sent.get(id);
      if (saved && typed && !thread) composer.without = ""; // it was for this prompt only
      if (!error) await history.read(cx);
      else if (!saved && typed && this.giveBack(text, thread, space)) {
        history.sent.delete(id);
        this.settle();
        this.refuse(`“${preview(prompt, 40)}” was not sent. ${errorMessage(error)}`, cx, thread);
      } else if (entry) history.sent.set(id, { ...entry, state: "failed", unsaved: !saved, error: `Sharpen could not start: ${errorMessage(error)}` });
      else this.refuse(errorMessage(error), cx, thread);
      if (this.closed) return;
      cx.notify();
      history.poll(cx);
    });
    return true;
  }

  /** Give a text that was not sent back to its field. @param {string} text @param {string | null} thread @param {string} space @returns {boolean} false if other text is there now */
  giveBack(text, thread, space) {
    return !this.closed && (thread ? this.threads.giveBack(thread, text) : this.composer.giveBack(text, space));
  }

  /** Run a failed entry again, with a choice that stays. One that was never saved gives its place to the new one. @param {Entry} entry @param {Choice} choice @param {Context} cx */
  again(entry, choice, cx) {
    const { id, unsaved, prompt, thread } = entry;
    if (choice !== entry) this.models.set(choice);
    if (unsaved) this.history.sent.delete(id);
    this.send(prompt, choice, this.threads.reads(thread ?? id, entry), cx, { thread: thread ?? (unsaved ? null : id), check: unsaved && !thread });
    this.settle();
  }

  /** @param {Thread} thread @param {Context} cx */
  remove(thread, cx) {
    this.removal.remove(thread, cx);
    this.lines.choose(UNDO);
  }

  /** @param {Entry} entry @param {Context} cx */
  stop({ id, thread }, cx) {
    if (this.history.stopping.has(id)) return;
    cx.spawn(async (cx) => {
      try { await this.history.stop(id); }
      catch (e) { this.refuse(errorMessage(e), cx, thread ?? id); }
    });
    cx.notify();
  }

  // ---- The panel -------------------------------------------------------------

  /** The threads that the search finds, and the last deleted one in its place. @param {Thread[]} threads @param {Theme} t @returns {Line[]} */
  list(threads, t) {
    const { filter, goal, problem, removal: { last: removed } } = this, to = shownTerminal();
    const shown = threads.filter(({ title, all }) => filter.matches(title, ...all.flatMap(({ prompt, result, repo, session }) => [prompt, result, repo?.name, session?.name])));
    /** @type {Line[]} */
    const lines = [];
    /** @param {string} key @param {Line} line */
    const add = (key, line) => {
      if (key === goal) this.lines.target = lines.length;
      lines.push(line);
    };
    const gone = removed?.thread.last.at ?? Infinity, place = shown.findIndex(({ last }) => last.at < gone);
    this.goal = "";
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

  /** What shows in place of the list, or above an old one. @param {Thread[]} threads @returns {State | null} */
  state(threads) {
    const { unread } = this.history;
    if (unread) return { kind: "failed", title: "Cannot read your prompts", text: unread, action: tryAgain("Read the history again", this.leaving((cx) => this.refresh(cx))) };
    if (threads.length || this.removal.last) return null;
    return this.threads.known ? { title: "No prompts yet", text: "Write a rough prompt above. The result shows here." } : { kind: "loading", title: "Loading prompts…" };
  }

  /** Another space has its own text. @param {Context} cx */
  follow(cx) {
    if (!this.composer.away) return;
    cx.timer.after(0, (cx) => {
      if (this.closed || !this.composer.away) return;
      this.composer.follow();
      this.problem = null;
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
      const beside = shownTerminal();
      if (beside) run("pane.focus", { pane: beside.pane.pane });
      else typing?.input.blur();
    } else if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
    else if (!used && !this.lines.key(key, focused, cx)) return;
    cx.stop_propagation();
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { composer, filter, problem } = this;
    this.opening.now(cx, (cx) => {
      this.problem = this.removal.last = null;
      composer.focus();
      composer.forget();
      this.refresh(cx);
      cx.notify();
    });
    composer.look(cx);
    this.follow(cx);
    if (this.runs !== shared(RUNS)) {
      this.runs = shared(RUNS);
      cx.timer.after(0, (cx) => { if (!this.closed) this.refresh(cx); });
    }
    const threads = this.history.threads(), lines = this.list(threads, t), state = this.state(threads), keys = !checking() && (filter.typing || this.handle.is_focused());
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
