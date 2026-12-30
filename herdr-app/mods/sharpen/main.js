// The Sharpen panel: a rough prompt goes to a headless agent CLI, and the result stays here. Each prompt is a thread:
// what the user writes in it changes only that prompt, and a run gets no other thread. The panel is in the look of the
// terminal, as Checks. workbench-sharpen.py runs the CLIs and owns the history, so a run goes on when this panel or the
// app closes. The text goes there in a file that this panel creates, never in an argument.
import { View, div } from "gpui-kit";
import { Button, TextView, Textarea, h_flex, v_flex } from "gpui-base";
import { appHome, checking, focused, nextCommand, notify, run, setShared, shared, theme, writeTextFile } from "herdr";
import { Filter } from "../../shared/filter.js";
import { location, shownTerminal } from "../../shared/last-terminal.js";
import { Lines } from "../../shared/lines.js";
import { GAP, MARK, PAD, amber, font, lineHeight, lineSize, spoken, textSize } from "../../shared/look.js";
import { MessageField } from "../../shared/message.js";
import { Opening } from "../../shared/panels.js";
import { workbenchRoot } from "../../shared/paths.js";
import { CHANGED as RUNS, RECENT, choices, entryId, toolName } from "../../shared/sharpen-model.js";
import { RepoSource, SessionSource, checkSession, contentOf, helper, paneOf, readsOf } from "../../shared/sharpen-source.js";
import { PROMPT_CHARACTERS, choose, exactly, isLive, label, modelName, otherChoice, preview, threadsOf, when, withChoice } from "./model.js";
import { ModelPicker } from "./picker.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Choice, Entry, Group, Session } from "../../shared/sharpen-model.js" */
/** @import { Reads } from "../../shared/sharpen-source.js" */
/** @import { Thread } from "./model.js" */
/** @typedef {Record<string, Color>} Theme */
/** Where a text comes from: the new prompt, with no thread, or the field of a thread. `check`: only if the shown terminal still has the session. @typedef {{ thread?: string | null, typed?: boolean, check?: boolean }} From */

const MOD = "workbench-sharpen";
const DRAFT = "SharpenDraft"; // the key context of a text that Up and Down can replace
const POLL = 1000;
const LOOKING = "Looking at this terminal…";

/** @param {unknown} error */
const message = (error) => error instanceof Error ? error.message : String(error);
/** The stops of a thread: its row, and its field. @param {string} id */
const rowOf = (id) => `row-${id}`, fieldOf = (/** @type {string} */ id) => `field-${id}`;

/** A quiet button, only text. @param {string} id @param {string} text @param {string} said @param {Color} color @param {Theme} t @param {(cx: Context) => void} press */
const word = (id, text, said, color, t, press) => Button.new(id).flex_none().max_w("100%").min_w(0).line_height(lineHeight()).cursor_pointer().text_color(color)
  .accessibility_label(said).tooltip(said).hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected))
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => press(cx)).child(div().truncate().child(text));

export default class Sharpen extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Entry[]} */
    this.entries = [];
    /** Requests that the history does not have yet, and those that could not start. @type {Map<string, Entry>} */
    this.sent = new Map();
    /** @type {Set<string>} */
    this.stopping = new Set();
    /** The new runs whose command has not returned. @type {Map<string, Promise<void>>} */
    this.starting = new Map();
    this.asked = 0; // the last read of the history that began
    this.loaded = 0; // the newest one that shows
    /** @type {Group[]} */
    this.groups = [];
    /** The earlier prompt in the new prompt, and its place from the newest one. @type {{ prompts: string[], at: number } | null} */
    this.recalled = null;
    this.opening = new Opening("sharpen");
    this.folder = "";
    /** What went wrong last, in the thread or with none. `again`: the history could not be read. @type {{ text: string, thread: string | null, again: boolean } | null} */
    this.problem = null;
    /** The field of each open thread. @type {Map<string, MessageField>} */
    this.open = new Map();
    /** The threads whose session the user left out. @type {Set<string>} */
    this.alone = new Set();
    /** The threads whose end is in the list, with what went wrong in them. @type {Set<string>} */
    this.feet = new Set();
    /** The text that the user left in a thread that is closed now. @type {Map<string, string>} */
    this.unsent = new Map();
    /** The threads of the last read, or null before the first one. @type {Set<string> | null} */
    this.known = null;
    /** The thread that the user wants to delete, with its entries at that moment. @type {{ thread: string, ids: string[] } | null} */
    this.confirm = null;
    /** The line to show in the next frame, and the run whose end shows it. */
    this.goal = this.awaited = "";
    this.polling = this.loadingModels = this.closed = false;
    /** The field with the keyboard. @type {MessageField | null} */
    this.typing = null;
    this.source = new SessionSource(checkSession);
    this.repo = new RepoSource();
    /** The field that lost the keyboard last, and when. @type {{ field: MessageField, at: number } | null} */
    this.left = null;
    /** The field that had the keyboard when the model menu opened. @type {MessageField | null} */
    this.back = null;
    /** The ID of the session that the next new prompt leaves out. */
    this.without = "";
    /** The space on screen, and the text that the user left in the others. @type {string | undefined} */
    this.space = undefined;
    /** @type {Map<string, string>} */
    this.drafts = new Map();
    this.runs = shared(RUNS); // the last run of “Sharpen what I typed” that this read
    this.free = true; // what `recalls` gave in the last frame
    this.drawn = ""; // what the line under the new prompt says that Enter sends
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.filter = new Filter({ name: "prompts", lines: this.lines, back: () => this.handle.focus(), fixed: true });
    this.draft = this.newField("Write it rough…", 2, (text, cx) => this.submit(text, cx));
    this.picker = new ModelPicker({
      model: (tool, model, cx) => this.setChoice(choose(tool, model, this.recent()[0].effort), cx),
      effort: (effort, cx) => this.setChoice({ ...this.recent()[0], effort }, cx),
      opened: (cx) => {
        // The click takes the keyboard before the menu opens.
        this.back = this.typing ?? (this.left && Date.now() - this.left.at < 1000 ? this.left.field : null);
        this.loadModels(cx);
      },
      closed: () => ([...this.feet].some((id) => this.open.get(id) === this.back) ? this.back : this.draft).input.focus(),
    });
    if (checking()) return;
    // The text area's own bindings take Up and Down before a key handler does.
    cx.bind_keys(["up", "down"].map((keystroke) => ({ keystroke, action: `${MOD}.${keystroke}`, context: `${DRAFT} > Input` })));
    this.refresh(cx);
    this.loadModels(cx);
    cx.spawn(async () => {
      for (;;) if (await nextCommand() === "focus") this.draft.input.focus();
    });
  }

  close() {
    this.closed = this.source.closed = true;
    this.picker.release();
    this.filter.release();
    this.draft.input.release();
    for (const field of this.open.values()) field.input.release();
    this.lines.release();
    this.handle.release();
  }

  /** @param {string} placeholder @param {number} rows @param {(text: string, cx: Context) => void} send */
  newField(placeholder, rows, send) {
    /** @type {MessageField} */
    const field = new MessageField({
      placeholder, rows: [rows, 12], enter: true, send,
      changed: (cx) => {
        const over = Boolean(this.problem) && !this.problem.again; // the user goes on
        if (over) this.problem = null;
        if (over || this.recalls() !== this.free) cx.notify();
      },
      focus: (on, cx) => {
        if (on) this.typing = field;
        else if (this.typing === field) {
          this.typing = null;
          this.left = { field, at: Date.now() };
        }
        cx.notify();
      },
    });
    return field;
  }

  recent() {
    return choices(shared(RECENT));
  }

  /** @param {Choice} choice @param {Context} cx */
  setChoice(choice, cx) {
    setShared(RECENT, withChoice(choice, this.recent()));
    cx.notify();
  }

  /** @param {Context} cx */
  loadModels(cx) {
    if (this.loadingModels) return;
    this.loadingModels = true;
    cx.spawn(async (cx) => {
      // The old list stays if this one fails. The menu says when there is none.
      try { this.groups = JSON.parse(await helper("models")).groups; }
      catch (e) { console.log(`Sharpen: ${message(e)}`); }
      this.loadingModels = false;
      if (!this.closed) cx.notify();
    });
  }

  threads() {
    return threadsOf([...this.entries, ...this.sent.values()]);
  }

  /** Read the history. @returns {Promise<boolean>} if something changed */
  async load() {
    const asked = ++this.asked;
    const { folder, entries } = JSON.parse(await helper("list"));
    if (folder !== `${workbenchRoot(appHome())}/state/workbench/sharpen`) throw Error("Unexpected Sharpen history folder.");
    // A pending submission still needs its destination if the panel closes during this read.
    this.folder = folder;
    if (this.closed || asked < this.loaded) return false; // a newer list came first
    this.loaded = asked;
    const old = JSON.stringify([...this.entries, ...this.sent.values()]), first = !this.known;
    this.entries = entries;
    for (const { id } of this.entries) this.sent.delete(id);
    for (const id of this.stopping) if (!this.sent.has(id) && !this.entries.some((e) => e.id === id && isLive(e))) this.stopping.delete(id);
    const awaited = this.entries.find(({ id }) => id === this.awaited);
    if (awaited && !isLive(awaited)) {
      // It does not move the list under a thread where the user writes now.
      if (!this.typing || this.typing === this.draft || this.typing === this.open.get(awaited.thread ?? awaited.id)) this.goal = awaited.id;
      this.awaited = "";
    }
    this.settle();
    return first || JSON.stringify([...this.entries, ...this.sent.values()]) !== old;
  }

  /** Open the threads that are new here, such as one of “Sharpen what I typed”, or at first only the newest. Forget those that are gone. */
  settle() {
    const ids = this.threads().map(({ id }) => id), { known } = this;
    for (const id of known ? ids.filter((id) => !known.has(id)) : ids.slice(0, 1)) this.show(id);
    const wrote = [...this.open].some(([id, field]) => field === this.typing && !ids.includes(id));
    for (const id of [...this.open.keys()].filter((id) => !ids.includes(id))) this.hide(id);
    for (const id of this.alone) if (!ids.includes(id)) this.alone.delete(id);
    for (const [id, text] of this.unsent) if (!ids.includes(id)) this.rescue(id, text);
    if (wrote) this.draft.input.focus(); // the text is there now
    this.known = new Set(ids);
  }

  /** Another window deleted the thread of this text. @param {string} id @param {string} text */
  rescue(id, text) {
    this.unsent.delete(id);
    this.draft.set([this.draft.input.value(), text].filter(Boolean).join("\n\n"));
    this.problem = { text: "The thread of your text was deleted elsewhere. The text is in this field now.", thread: null, again: false };
  }

  /** Not in `render`: a field is native state. @param {string} id of a thread */
  show(id) {
    if (this.open.has(id)) return;
    const field = this.newField("Change it, such as “shorter”…", 1, (text, cx) => this.goOn(id, text, cx));
    const text = this.unsent.get(id);
    if (text) field.set(text);
    this.unsent.delete(id);
    this.open.set(id, field);
  }

  /** @param {string} id of a thread */
  hide(id) {
    const field = this.open.get(id);
    if (!field) return;
    const text = field.input.value();
    if (text) this.unsent.set(id, text);
    if (this.typing === field) {
      this.typing = null;
      this.handle.focus(); // GPUI would drop the keyboard
    }
    if (this.left?.field === field) this.left = null;
    if (this.confirm?.thread === id) this.confirm = null;
    this.open.delete(id);
    field.input.release();
  }

  /** @param {string} id of a thread @param {Context} cx */
  toggle(id, cx) {
    if (this.open.has(id)) this.hide(id);
    else this.show(id);
    cx.notify();
  }

  /** @param {Context} cx */
  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const { problem } = this;
        this.problem = null;
        if (await this.load() || problem) cx.notify();
      } catch (e) { this.fail(e, cx); }
      this.poll(cx);
    });
  }

  /** @param {unknown} error @param {Context} cx @param {boolean} [again] if a new read of the history can help @param {string | null} [thread] */
  fail(error, cx, again = true, thread = null) {
    if (this.closed) return;
    this.problem = { text: message(error), thread, again };
    cx.notify();
  }

  /** Read the history each second, but only during a run. @param {Context} cx */
  poll(cx) {
    if (this.polling || !this.entries.some(isLive)) return;
    this.polling = true;
    cx.spawn(async (cx) => {
      try {
        while (!this.closed && this.entries.some(isLive)) {
          await cx.sleep(POLL);
          if (!this.closed && await this.load()) cx.notify();
        }
      } catch (e) { this.fail(e, cx); }
      this.polling = false;
    });
  }

  // ---- The new prompt --------------------------------------------------------

  /** Each space keeps its own text. @param {string} space */
  swap(space) {
    this.drafts.set(this.space, this.draft.input.value());
    this.space = space;
    this.draft.set(this.drafts.get(space) ?? "");
    this.problem = null;
  }

  /** Whether Up and Down can replace the text: only an empty one, or an earlier prompt that the user did not change. */
  recalls() {
    const text = this.draft.input.value();
    return !text || Boolean(this.recalled) && text === this.recalled.prompts[this.recalled.at];
  }

  /** As in a shell: Up brings the prompt before this one, and Down goes back to the empty text. Nothing is sent. @param {1 | -1} by @param {Context} cx @returns {boolean} false if the key is for the text area */
  recall(by, cx) {
    const { input } = this.draft, text = input.value();
    if (!this.recalls() || input.selected_range().start) return false;
    // The first prompt of each thread, each one once.
    const { prompts, at } = text ? this.recalled : { prompts: [...new Set(this.threads().map(({ all }) => all[0].prompt))], at: -1 };
    if (at + by >= prompts.length) return Boolean(text);
    if (at + by < -1) return false;
    this.recalled = at + by < 0 ? null : { prompts, at: at + by };
    this.draft.set(this.recalled ? prompts[at + by] : "");
    input.set_selected_range({ start: 0, end: 0 }); // where Up and Down go on
    cx.notify();
    return true;
  }

  /** What the next new prompt reads. */
  reads() {
    return readsOf(this.source.found, this.repo.found, this.without);
  }

  /** The session and the repo of the next Enter. */
  sending() {
    const { session, repo } = this.reads();
    return JSON.stringify([session?.id, repo?.root]);
  }

  /** @param {string} text @param {Context} cx */
  submit(text, cx) {
    if (!text.trim()) return;
    this.source.now(cx);
    this.repo.now(cx);
    const { session, repo, looking } = this.reads(), space = location().space ?? "", moved = this.space !== undefined && this.space !== space;
    const unseen = moved || this.drawn && this.drawn !== this.sending();
    if (unseen || looking) {
      this.draft.set(text); // without the line break of Enter
      if (moved) this.swap(space);
      return this.fail(looking ? `${LOOKING} Nothing was sent. Press Enter again in a moment.` : "The terminal changed, so nothing was sent. See what Enter sends now, then press it again.", cx, false);
    }
    if (!this.send(text, this.recent()[0], { session, repo }, cx, { typed: true, check: true })) return;
    this.draft.set("");
    if (this.filter.query()) this.filter.input.set_value(""); // else the new prompt can be hidden
  }

  // ---- A run -----------------------------------------------------------------

  /** Go on in a thread, with the session or the repo that it had. @param {string} id @param {string} text @param {Context} cx */
  goOn(id, text, cx) {
    const field = this.open.get(id), thread = this.threads().find((thread) => thread.id === id);
    if (!field || !thread || !text.trim()) return;
    if (isLive(thread.last)) {
      field.set(text);
      return this.fail("Wait for the result of this prompt first. Nothing was sent.", cx, false, id);
    }
    if (this.send(text, this.recent()[0], this.readsIn(id, thread.last), cx, { thread: id, typed: true })) field.set("");
  }

  /** What the next run of a thread reads: the same as the last one, but no session that the user left out. @param {string} id @param {Entry} last @returns {Reads} */
  readsIn(id, { session, repo }) {
    return { session: this.alone.has(id) ? null : session, repo };
  }

  /** Give a text that was not sent back to its field. @param {string} text @param {string | null} thread @param {string} space @returns {boolean} false if other text is there now */
  giveBack(text, thread, space) {
    if (this.closed) return false;
    const field = thread ? this.open.get(thread) : this.space === space ? this.draft : null;
    if (field) {
      if (field.input.value()) return false;
      field.set(text);
      return true;
    }
    const kept = thread ? this.unsent : this.drafts, key = thread ?? space;
    if (kept.get(key)) return false;
    kept.set(key, text);
    return true;
  }

  /** @param {string} text @param {Choice} choice @param {Reads} reads @param {Context} cx @param {From} [from] */
  send(text, choice, { session = null, repo = null }, cx, { thread = null, typed = false, check = false } = {}) {
    const prompt = text.trim();
    if (prompt.length > PROMPT_CHARACTERS) {
      this.fail(`Shorten the prompt to ${PROMPT_CHARACTERS.toLocaleString("en")} characters.`, cx, false, thread);
      return false;
    }
    const at = Date.now(), id = entryId(at), { tool, model, effort } = choice, { space } = this;
    const request = { state: /** @type {const} */ ("queued"), prompt, tool, model, name: modelName(choice, this.groups), effort, session, repo, thread };
    this.sent.set(id, { ...request, id, at });
    this.problem = null;
    this.confirm = null;
    this.show(thread ?? id);
    this.known?.add(thread ?? id);
    this.awaited = id;
    // With no result yet, a thread has no field.
    this.goal = this.threads().find((one) => one.id === thread)?.results ? fieldOf(thread) : rowOf(thread ?? id);
    cx.notify();
    /** @type {() => void} */
    let started;
    this.starting.set(id, new Promise((resolve) => { started = () => resolve(undefined); }));
    cx.spawn(async (cx) => {
      let saved = false, moved = false, ran = false;
      try {
        try {
          if (check && session) {
            moved = !await this.source.confirm(session);
            if (moved) throw Error("This terminal has another session now. See what Enter sends, then press it again.");
          }
          if (!this.folder) await this.load();
          await writeTextFile(`${this.folder}/${id}.json`, JSON.stringify(request), null);
          saved = true;
          if (typed && !thread) this.without = ""; // it was for this prompt only
          await helper("run", id);
          ran = true;
        } finally {
          this.starting.delete(id);
          started();
        }
        await this.load();
      } catch (e) {
        const entry = this.sent.get(id);
        if (moved) this.source.forget();
        if (!saved && typed && this.giveBack(text, thread, space)) {
          this.sent.delete(id);
          this.settle();
          this.fail(`“${preview(prompt, 40)}” was not sent. ${message(e)}`, cx, false, thread);
        } else if (entry && !ran) this.sent.set(id, { ...entry, state: "failed", unsaved: !saved, error: `Sharpen could not start: ${message(e)}` });
        else this.fail(e, cx); // only the history could not be read, and Retry reads it again
      }
      if (this.closed) return;
      cx.notify();
      this.poll(cx);
    });
    return true;
  }

  /** Run a failed entry again. One that was never saved gives its place to the new one. @param {Entry} entry @param {Choice} choice @param {Context} cx */
  again(entry, choice, cx) {
    const { id, unsaved, prompt, thread } = entry;
    if (unsaved) this.sent.delete(id);
    this.send(prompt, choice, this.readsIn(thread ?? id, entry), cx, { thread: thread ?? (unsaved ? null : id), check: unsaved && !thread });
    this.settle();
  }

  /** @param {Entry} entry @param {Context} cx */
  stop({ id }, cx) {
    if (this.stopping.has(id)) return;
    this.stopping.add(id);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.starting.get(id); // there is nothing to stop before that
        await helper("stop", id);
      }
      catch (e) { this.stopping.delete(id); this.fail(e, cx); }
    });
  }

  /** Delete the thread as it was when the user was asked. @param {Context} cx */
  remove(cx) {
    const { thread, ids } = this.confirm, saved = ids.filter((id) => !this.sent.get(id)?.unsaved);
    this.confirm = null;
    this.hide(thread);
    for (const id of ids) this.sent.delete(id);
    this.unsent.delete(thread);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (saved.length) await helper("clear", ...saved);
        await this.load();
        cx.notify();
      } catch (e) { this.fail(e, cx); }
    });
  }

  /** @param {Entry} entry @param {Context} cx */
  copy({ result }, cx) {
    cx.write_to_clipboard(result.replace(/[\r\n]+$/, ""));
  }

  /** Paste without Enter, only when the terminal has the keyboard. The result of a session goes only to that session. @param {Entry} entry @param {Context} cx */
  paste(entry, cx) {
    const { session } = entry, to = session ? null : shownTerminal();
    if (!session && !to) return cx.notify(); // the terminal has closed: draw only Copy
    this.copy(entry, cx);
    const name = session?.name ?? to.name;
    /** @param {string} body */
    const copied = (body) => notify({ level: "warning", title: "The prompt is copied", body });
    cx.spawn(async (cx) => {
      let pane = to?.pane.pane;
      if (session) {
        try { pane = await paneOf(session); }
        catch { return copied(`Sharpen could not look for “${name}”. Paste it there.`); }
        if (!pane) return copied(`No open terminal has the session “${name}” now. Open it, then paste.`);
      }
      run("pane.focus", { pane });
      for (let tries = 0; tries < 20; tries++) {
        if (focused()?.pane === pane) return run("terminal.paste");
        await cx.sleep(50);
      }
      copied(`${name} did not take the keyboard. Paste it there.`);
    });
  }

  // ---- The rows --------------------------------------------------------------

  /** For a button that goes away with its click: GPUI would drop the keyboard. @param {(cx: Context) => void} press @returns {(cx: Context) => void} */
  leaving(press) {
    return (cx) => {
      this.handle.focus();
      press(cx);
    };
  }

  /** Text that the user can select with the mouse. @param {string} id @param {string} text @param {Color} color */
  text(id, text, color) {
    return div().flex_1().min_w(0).text_color(color).child(TextView.markdown(id, exactly(text)).raw_html(false).selectable(true).text_color(color));
  }

  /** @param {string} mark @param {Color} color @param {Element} content */
  marked(mark, color, content) {
    return h_flex().items_start().gap(GAP).child(div().flex_none().w(MARK).text_color(color).child(mark)).child(content);
  }

  /** The one line of a thread. @param {Thread} thread @param {Theme} t @returns {Line} */
  row({ id, title, last }, t) {
    const stop = rowOf(id), open = this.open.has(id), live = isLive(last), failed = last.state === "failed", height = lineSize() + 8;
    const place = last.repo?.name.split("/").at(-1) ?? "", time = live ? "sharpening…" : when(last.at, Date.now()), press = (/** @type {Context} */ cx) => this.toggle(id, cx);
    const about = spoken(title, last.session && `Session “${last.session.name}”`, last.repo && `Repo ${last.repo.name}`, label(last));
    return {
      height, stops: [{ id: stop, press }],
      draw: (chosen) => Button.new(stop).flex().w_full().h(height).items_center().gap(GAP).px(PAD).line_height(lineHeight()).cursor_pointer().when(open, (el) => el.bg(t.raised))
        .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).when(chosen === stop, (el) => el.bg(t.selected)).tooltip(about)
        .accessibility_label(spoken(title, failed ? "Failed" : "", place, time, open ? "Open" : "Closed")).on_click((_e, cx) => press(cx))
        .child(div().flex_none().w(MARK).text_color(failed ? t.blocked : t.muted).child(failed ? "✗" : open ? "▾" : "▸"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(title))
        .when(Boolean(place), (el) => el.child(div().flex_none().max_w("35%").truncate().text_color(t.muted).child(place)))
        .child(div().flex_none().text_color(live ? t.accent : t.muted).child(time)),
    };
  }

  /** What the user wrote, and what came of it. @param {Entry} entry @param {boolean} last of its thread @param {ReturnType<typeof shownTerminal>} to @param {Theme} t @returns {Line} */
  entry(entry, last, to, t) {
    const { id } = entry;
    return {
      draw: () => v_flex().id(`sharpen-${id}`).role("group").px(PAD).pt(8).gap(8).when(last && isLive(entry), (el) => el.pb(14))
        .child(this.marked("›", t.muted, this.text(`prompt-${id}`, entry.prompt, t.muted)))
        .child(isLive(entry) ? this.running(entry, t) : entry.state === "failed" ? this.failed(entry, last, t) : this.result(entry, to, t)),
    };
  }

  /** @param {Entry} entry @param {Theme} t */
  running(entry, t) {
    const { id, name } = entry, stopping = this.stopping.has(id);
    return this.marked("•", t.accent, h_flex().flex_1().min_w(0).gap(GAP * 2)
      .child(div().id(`sharpen-status-${id}`).role("status").min_w(0).truncate().text_color(t.muted).child(`${name} is sharpening…`))
      .child(word(`sharpen-stop-${id}`, stopping ? "Stopping…" : "Stop", `Stop ${name}`, stopping ? t.muted : t.accent, t, this.leaving((cx) => this.stop(entry, cx)))));
  }

  /** @param {Entry} entry @param {boolean} last @param {Theme} t */
  failed(entry, last, t) {
    const { id, error, unsaved } = entry, other = otherChoice(entry, this.recent(), this.groups), reads = contentOf(this.readsIn(entry.thread ?? id, entry));
    /** @param {Choice} choice */
    const said = (choice) => `Try again with ${label(choice)}${reads ? `, and send ${reads} to ${toolName(choice)}` : ""}`;
    return this.marked("✗", t.blocked, v_flex().flex_1().min_w(0).gap(4)
      .child(div().id(`sharpen-error-${id}`).role("alert").text_color(t.blocked).child(`${error}${unsaved ? " This prompt is not saved. Copy it before you close Sharpen." : ""}`))
      .when(last, (el) => el.child(h_flex().flex_wrap().gap(GAP * 2)
        .child(word(`sharpen-again-${id}`, "Try again", said(entry), t.accent, t, this.leaving((cx) => this.again(entry, entry, cx))))
        .when(Boolean(other), (el) => el.child(word(`sharpen-other-${id}`, `Use ${other.name}`, said(other), t.muted, t, this.leaving((cx) => {
          this.setChoice(other, cx);
          this.again(entry, other, cx);
        })))))));
  }

  /** @param {Entry} entry @param {ReturnType<typeof shownTerminal>} to @param {Theme} t */
  result(entry, to, t) {
    const { id, result, note, session } = entry, into = session ?? to;
    return this.marked("•", t.accent, v_flex().flex_1().min_w(0).gap(4)
      .child(this.text(`result-${id}`, result, t.foreground))
      .when(Boolean(note), (el) => el.child(this.text(`note-${id}`, note, t.muted)))
      .child(h_flex().gap(GAP * 2).min_w(0)
        .when(Boolean(into), (el) => el.child(word(`sharpen-paste-${id}`, `Paste into ${preview(into.name, 28)}`, `Paste into ${into.name}, without Enter`, t.accent, t, (cx) => this.paste(entry, cx))))
        .child(word(`sharpen-copy-${id}`, "Copy", "Copy the result", t.muted, t, (cx) => {
          this.copy(entry, cx);
          notify({ level: "success", title: "Prompt copied", timeout: 2500 }); // without the text, which can be private
        }))));
  }

  /** What a run reads, with a way to leave out the session. @param {string} id @param {Reads} reads @param {Session | null | undefined} left the session that the user left out @param {{ reason?: string, full: string }} said @param {(alone: boolean, cx: Context) => void} leave @param {Theme} t */
  reading(id, { session, repo }, left, { reason = "", full }, leave, t) {
    const text = session ? `Reads the session “${session.name}”` : repo ? `Reads the repo ${repo.name}` : "Reads only your text";
    return h_flex().flex_1().min_w(0).items_start().gap(GAP).text_color(t.muted)
      .child(div().id(id).role("status").min_w(0).when(!reason, (el) => el.truncate()).accessibility_label(full).tooltip(full).child(reason ? `${text}. ${reason}` : text))
      .when(Boolean(session), (el) => el.child(word(`${id}-leave`, "×", "Leave out the session", t.muted, t, this.leaving((cx) => leave(true, cx)))))
      .when(!session && Boolean(left), (el) => el.child(word(`${id}-use`, "Use the session", `Use the session “${left?.name}”`, t.accent, t, this.leaving((cx) => leave(false, cx)))));
  }

  /** The end of an open thread: the field to go on, what it reads, and the way to delete the thread. @param {Thread} thread @param {Theme} t @returns {Line} */
  foot({ id, all, last, results }, t) {
    const field = this.open.get(id), stop = fieldOf(id), live = isLive(last), reads = this.readsIn(id, last), content = contentOf(reads);
    const full = `${results ? "Enter" : "Try again"} sends ${content ? `${content}, ` : ""}this thread and your text to ${toolName(results ? this.recent()[0] : last)}. No other thread goes with it.`;
    return {
      stops: results ? [{ id: stop, press: () => field.input.focus() }] : [],
      draw: (chosen) => v_flex().pl(PAD + MARK + GAP).pr(PAD).pt(10).pb(14).gap(4)
        .when(results > 0, (el) => el.child(this.box(stop, field, "Change this prompt. Enter sends it, Shift Enter adds a line", chosen === stop, t)))
        .child(this.confirm?.thread === id ? this.question(t) : h_flex().items_start().gap(GAP * 2)
          .child(this.reading(`reads-${id}`, reads, last.session, { full }, (alone, cx) => {
            if (alone) this.alone.add(id);
            else this.alone.delete(id);
            if (results) field.input.focus();
            cx.notify();
          }, t))
          .when(!live, (el) => el.child(word(`sharpen-delete-${id}`, "Delete", "Delete this thread…", t.muted, t, this.leaving((cx) => {
            this.confirm = { thread: id, ids: all.map(({ id }) => id) };
            cx.notify();
          })))))
        .when(this.problem?.thread === id, (el) => el.child(this.trouble(t))),
    };
  }

  /** @param {Theme} t */
  question(t) {
    return h_flex().id("sharpen-question").role("alert").items_start().gap(GAP * 2).child(div().flex_1().min_w(0).child("Delete this thread?"))
      .child(word("sharpen-keep", "Cancel", "Keep the thread", t.muted, t, this.leaving((cx) => {
        this.confirm = null;
        cx.notify();
      })))
      .child(word("sharpen-delete", "Delete", "Delete the thread. You cannot get it back", t.blocked, t, this.leaving((cx) => this.remove(cx))));
  }

  /** @param {string} id @param {MessageField} field @param {string} said @param {boolean} chosen @param {Theme} t */
  box(id, field, said, chosen, t) {
    return div().id(id).flex_none().px(10).py(6).rounded(4).border_1().border_color(this.typing === field || chosen ? t.accent : t.input).bg(t.background)
      .child(Textarea.new(field.input).accessibility_label(said).w_full().text_size(textSize()).line_height(lineHeight()).text_color(t.foreground));
  }

  /** The new prompt, which always starts a thread. @param {Theme} t */
  composer(t) {
    const reads = this.reads(), { found } = this.source, { looking, reason } = reads, to = toolName(this.recent()[0]), content = contentOf(reads);
    this.drawn = this.sending();
    this.free = this.recalls();
    const full = `Enter sends ${content ? `${content} and your text` : "only your text"} to ${to}.${reads.session && found.last ? ` Its last prompt: “${found.last}”` : ""}`;
    return v_flex().id("sharpen-new").flex_none().px(PAD).pt(12).pb(10).gap(4)
      .child(div().when(this.free, (el) => el.key_context(DRAFT))
        .on_action(`${MOD}.up`, (_e, cx) => { if (!this.recall(1, cx)) cx.propagate(); })
        .on_action(`${MOD}.down`, (_e, cx) => { if (!this.recall(-1, cx)) cx.propagate(); })
        .id("sharpen-composer")
        .child(this.box("sharpen-draft", this.draft, "Rough prompt. Enter sharpens it, Shift Enter adds a line, Up in the empty text brings earlier prompts", false, t)))
      .child(h_flex().items_start().gap(GAP * 2)
        .child(looking ? div().id("sharpen-reads").role("status").flex_1().min_w(0).truncate().text_color(t.muted).child(LOOKING)
          : this.reading("sharpen-reads", reads, this.without ? found.session : null, { reason, full }, (/** @type {boolean} */ alone, /** @type {Context} */ cx) => {
            this.without = alone ? found.session.id : "";
            this.draft.input.focus();
            cx.notify();
          }, t))
        .child(this.picker.render(t, { recent: this.recent(), groups: this.groups, loading: this.loadingModels })))
      .when(Boolean(this.problem) && !this.feet.has(this.problem.thread), (el) => el.child(this.trouble(t)));
  }

  /** What went wrong. @param {Theme} t */
  trouble(t) {
    return h_flex().items_start().gap(GAP * 2)
      .child(div().id("sharpen-problem").role("alert").flex_1().min_w(0).text_color(amber()).child(this.problem.text))
      .when(this.problem.again, (el) => el.child(word("sharpen-retry", "Read again", "Read the history again", t.accent, t, this.leaving((cx) => this.refresh(cx)))));
  }

  /** @param {Thread[]} threads @param {Theme} t @returns {Line[]} */
  list(threads, t) {
    this.feet.clear();
    const to = shownTerminal(), shown = threads.filter(({ title, all }) => this.filter.matches(title, ...all.flatMap(({ prompt, result, repo, session }) => [prompt, result, repo?.name, session?.name])));
    if (!shown.length) return [{ draw: () => div().id("sharpen-none").role("status").px(PAD).py(4).text_color(t.muted).child(threads.length ? this.filter.nothing() : "Your sharpened prompts show here.") }];
    /** The place of the line to show. @type {Map<string, number>} */
    const places = new Map();
    /** @type {Line[]} */
    const lines = [];
    /** @param {string} key @param {Line} line */
    const add = (key, line) => places.set(key, lines.push(line) - 1);
    for (const thread of shown) {
      const { id, turns, results, last } = thread;
      add(rowOf(id), this.row(thread, t));
      if (!this.open.has(id)) continue;
      for (const entry of turns) add(entry.id, this.entry(entry, entry === last, to, t));
      if (!results && isLive(last)) continue;
      add(fieldOf(id), this.foot(thread, t));
      this.feet.add(id);
    }
    const goal = places.get(this.goal);
    if (goal !== undefined) this.lines.target = goal;
    this.goal = "";
    return lines;
  }

  /** Call it in `render`. Another space has its own text. @param {Context} cx */
  follow(cx) {
    const space = location().space ?? "";
    this.space ??= space;
    if (space === this.space) return;
    cx.timer.after(0, (cx) => {
      const now = location().space ?? "";
      if (this.closed || now === this.space) return;
      this.swap(now);
      cx.notify();
    });
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event;
    if (key === "escape" && this.confirm) {
      this.confirm = null;
      cx.notify();
    } else {
      if (this.typing && key !== "escape") return; // the text has the keys
      const used = this.typing ? "" : this.filter.key(event, this.handle.is_focused(), cx);
      if (used === "text") return;
      if (key === "escape" && !used) {
        const beside = shownTerminal();
        if (beside) run("pane.focus", { pane: beside.pane.pane });
        else this.typing?.input.blur();
      } else if (!used) {
        if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
        else if (!this.lines.key(key, this.handle.is_focused(), cx)) return;
      }
    }
    cx.stop_propagation();
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    this.opening.now(cx, (cx) => {
      this.draft.input.focus();
      this.refresh(cx);
      this.source.forget();
      this.repo.forget();
      cx.notify();
    });
    this.source.now(cx);
    this.repo.now(cx);
    this.follow(cx);
    if (this.runs !== shared(RUNS)) {
      this.runs = shared(RUNS);
      cx.timer.after(0, (cx) => { if (!this.closed) this.refresh(cx); });
    }
    const threads = this.threads(), lines = this.list(threads, t), keys = !checking() && (this.filter.typing || this.handle.is_focused());
    return v_flex().id("sharpen").size_full().min_h(0).overflow_hidden().text_color(t.foreground).font_family(font()).text_size(textSize()).line_height(lineHeight())
      .accessibility_label("Sharpen").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .child(this.composer(t))
      .when(threads.length > 0, (el) => el.child(this.filter.field(t, textSize())))
      .when(Boolean(this.known) || threads.length > 0, (el) => el.child(this.lines.draw("sharpen-list", lines, keys, cx)));
  }
}
