// The Sharpen panel: a rough prompt goes to a headless agent CLI, and the thread
// keeps each result. Session, Repo or Global says what the model gets and which
// results the thread shows. workbench-sharpen.py runs the CLIs and owns the history, so a
// run goes on when this panel or the app closes. The prompt goes there in a file
// that this panel creates, never in an argument.
import { View, div, svg } from "gpui-kit";
import { Button, ScrollHandle, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, focused, nextCommand, notify, run, setShared, settings, shared, theme, writeTextFile } from "herdr";
import { workbenchRoot } from "../../shared/paths.js";
import { location, shownTerminal } from "../../shared/last-terminal.js";
import { CHANGED as RUNS, RECENT, choices, entryId, toolName } from "../../shared/sharpen-model.js";
import {
  PROMPT_CHARACTERS, choose, inScope, isLive, label, modeName, modelName, otherChoice, preview, titleOf, when,
  withChoice,
} from "./model.js";
import { beforeEnter } from "../../shared/message.js";
import { Opening } from "../../shared/panels.js";
import { ModelPicker } from "./picker.js";
import { RepoSource, SessionSource, checkSession, helper, paneOf } from "../../shared/sharpen-source.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Choice, Entry, Group, Repo, Session } from "../../shared/sharpen-model.js" */
/** @import { Mode } from "./model.js" */
/** What a run reads, and where its prompt belongs. @typedef {{ session?: Session | null, repo?: Repo | null }} Reads */

const MOD = "workbench-sharpen";
const DRAFT = "SharpenDraft"; // the key context of a text that Up and Down can replace
const PAGE = 30;
const POLL = 1000;
const MOVED = "This terminal has another session now, so nothing was sent. Look at its last prompt, then press Enter again.";
const CHANGED = "The terminal changed, so nothing was sent. Look at what Enter sends, then press it again.";

/** @param {unknown} error */
const message = (error) => error instanceof Error ? error.message : String(error);

/** @param {string} id @param {string} text @param {string} said */
function button(id, text, said) {
  return Button.new(id).flex().flex_none().items_center().h(28).rounded(7).cursor_pointer().text_size(12.5).accessibility_label(said)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(text);
}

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
    this.turn = 0; // the last read of the history that began
    this.loaded = 0; // the newest one that shows
    /** @type {Group[]} */
    this.groups = [];
    /** The text before the last change, and the text now. */
    this.texts = ["", ""];
    /** The earlier prompt in the text area, and its place from the newest one. @type {{ prompts: string[], at: number } | null} */
    this.recalled = null;
    this.opening = new Opening("sharpen");
    this.folder = this.error = "";
    this.limit = PAGE;
    /** IDs of the finished prompts shown when the user asked to clear history. @type {string[] | null} */
    this.confirm = null;
    /** The prompts that the user opened or closed, if that is not how they show by default. @type {Map<string, boolean>} */
    this.toggled = new Map();
    this.polling = this.loadingModels = this.closed = this.typing = false;
    this.source = new SessionSource(checkSession);
    this.repo = new RepoSource();
    /** The space on screen, and the text that the user left in the others. @type {string | undefined} */
    this.space = undefined;
    /** @type {Map<string, string>} */
    this.drafts = new Map();
    this.scope = ""; // what the thread showed in the last frame
    this.runs = shared(RUNS); // the last run of “Sharpen what I typed” that this read
    /** The mode that the user chose for a terminal. @type {Map<string, Mode>} */
    this.modes = new Map();
    /** What the line under the text says that Enter sends: the mode and the session. */
    this.drawn = "";
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: "Write it rough…" });
    this.input.set_auto_grow(2, 12);
    this.input.on("change", (_e, cx) => {
      const value = this.input.value(), recalls = this.recalls(this.texts[1]);
      if (value !== this.texts[1]) this.texts = [this.texts[1], value];
      if (this.recalls() !== recalls) cx.notify();
    });
    this.input.on("submit", (e, cx) => {
      if (!e.shift) this.submit(cx);
    });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.picker = new ModelPicker({
      model: (tool, model, cx) => this.setChoice(choose(tool, model, this.recent()[0].effort), cx),
      effort: (effort, cx) => this.setChoice({ ...this.recent()[0], effort }, cx),
      opened: (cx) => this.loadModels(cx),
      closed: () => this.input.focus(),
    });
    if (checking()) return;
    // The text area's own bindings take Up and Down before a key handler does.
    cx.bind_keys(["up", "down"].map((keystroke) => ({ keystroke, action: `${MOD}.${keystroke}`, context: `${DRAFT} > Input` })));
    this.refresh(cx);
    this.loadModels(cx);
    cx.spawn(async () => {
      for (;;) if (await nextCommand() === "focus") this.input.focus();
    });
  }

  close() {
    this.closed = this.source.closed = true;
    this.picker.release();
    this.input.release();
    this.scroll.release();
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

  /** The prompts of the shown session or repo, or all of them. */
  thread() {
    const mode = this.mode(), { session } = this.source.found, { repo } = this.repo.found;
    return [...this.entries, ...this.sent.values()].filter((entry) => inScope(entry, mode, session, repo)).sort((a, b) => a.at - b.at);
  }

  /** Read the history. @returns {Promise<boolean>} if the thread changed */
  async load() {
    const turn = ++this.turn;
    const { folder, entries } = JSON.parse(await helper("list"));
    if (folder !== `${workbenchRoot(appHome())}/state/workbench/sharpen`) throw Error("Unexpected Sharpen history folder.");
    // A pending submission still needs its destination if the panel closes during this read.
    this.folder = folder;
    if (this.closed || turn < this.loaded) return false; // a newer list came first
    this.loaded = turn;
    const old = JSON.stringify(this.thread());
    this.entries = entries;
    for (const { id } of this.entries) this.sent.delete(id);
    for (const id of this.stopping) if (!this.sent.has(id) && !this.entries.some((e) => e.id === id && isLive(e))) this.stopping.delete(id);
    if (JSON.stringify(this.thread()) === old) return false;
    this.reveal();
    return true;
  }

  // The first child fills the room above a short thread, and "Show earlier" can be the second.
  reveal() {
    this.scroll.scroll_to_item(Math.min(this.limit, this.thread().length) + 1);
  }

  /** @param {Context} cx */
  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const failed = this.error;
        this.error = "";
        if (await this.load() || failed) cx.notify();
      } catch (e) { this.fail(e, cx); }
      this.poll(cx);
    });
  }

  /** @param {unknown} error @param {Context} cx */
  fail(error, cx) {
    if (this.closed) return;
    this.error = message(error);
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

  /** The mode of the shown terminal: Session, unless there is nothing to read in it. Then Repo, or Global outside a repo. @returns {Mode} */
  mode() {
    const { state } = this.source.found;
    return this.modes.get(this.place()) ?? (state !== "none" && state !== "new" ? "session" : this.repo.found.state === "none" ? "global" : "repo");
  }

  /** What a chosen mode belongs to: the terminal, or a space with none. */
  place() {
    return shownTerminal()?.pane.terminal ?? location().space ?? "";
  }

  /** Each space keeps its own text. @param {string} space */
  swap(space) {
    this.drafts.set(this.space, this.input.value());
    this.space = space;
    this.put(this.drafts.get(space) ?? "");
    this.error = "";
  }

  /** @param {Mode} mode @param {Context} cx */
  setMode(mode, cx) {
    this.modes.set(this.place(), mode);
    this.error = "";
    this.input.focus();
    cx.notify();
  }

  /** Whether Up and Down can replace the text: only an empty one, or an earlier prompt that the user did not change. */
  recalls(text = this.input.value()) {
    return !text || Boolean(this.recalled) && text === this.recalled.prompts[this.recalled.at];
  }

  /** As in a shell: Up brings the prompt before this one, and Down goes back to the empty text. Nothing is sent. @param {1 | -1} by @param {Context} cx @returns {boolean} false if the key is for the text area */
  recall(by, cx) {
    const text = this.input.value();
    if (!this.recalls(text) || this.input.selected_range().start) return false;
    // The prompts of the list on screen, each one once.
    const { prompts, at } = text ? this.recalled : { prompts: [...new Set(this.thread().reverse().map(({ prompt }) => prompt))], at: -1 };
    if (at + by >= prompts.length) return Boolean(text);
    if (at + by < -1) return false;
    this.recalled = at + by < 0 ? null : { prompts, at: at + by };
    this.put(this.recalled ? prompts[at + by] : "");
    this.input.set_selected_range({ start: 0, end: 0 }); // where Up and Down go on
    cx.notify();
    return true;
  }

  /** @param {string} text */
  put(text) {
    this.texts = ["", text];
    this.input.set_value(text);
  }

  /** Put an earlier prompt in the text area to edit it. It never replaces what the user wrote. @param {Entry} entry @param {Context} cx */
  reuse({ prompt }, cx) {
    if (!this.recalls()) return;
    this.recalled = null;
    this.put(prompt);
    this.input.focus();
    cx.notify();
  }

  /** The mode, and the session or the repo of the next Enter. */
  sending() {
    const mode = this.mode();
    return `${mode} ${{ session: this.source.found.session?.id, repo: this.repo.found.repo?.root, global: "" }[mode] ?? ""}`;
  }

  /** Why Enter sends nothing in this mode, or "". @param {Mode} mode */
  blocked(mode) {
    const { state, reason } = this.source.found;
    if (mode === "global") return "";
    // The prompt of a session belongs to a repo too, so wait for it.
    if (this.repo.found.state === "looking" || mode === "repo") return this.repo.found.reason;
    return { none: "This terminal has no session.", looking: "Looking for the session of this terminal…", ready: "", new: reason, closed: reason }[state];
  }

  /** @param {Context} cx */
  submit(cx) {
    const value = this.input.value();
    const text = beforeEnter(value, this.input.selected_range().start, value === this.texts[1] ? this.texts[0] : this.texts[1]);
    if (!text.trim()) return;
    this.source.now(cx);
    this.repo.now(cx);
    const mode = this.mode(), session = mode === "session" ? this.source.found.session : null, repo = mode === "global" ? null : this.repo.found.repo;
    const space = location().space ?? "", moved = this.space !== undefined && this.space !== space;
    const unseen = moved || this.drawn && this.drawn !== this.sending(), blocked = this.blocked(mode);
    if (unseen || blocked) {
      this.put(text); // without the line break of Enter
      if (moved) this.swap(space);
      this.fail(unseen ? CHANGED : `${blocked} Nothing was sent.`, cx);
      if (this.source.found.state === "closed") this.source.forget();
      return;
    }
    if (!this.send(text, this.recent()[0], { session, repo }, cx, true)) return;
    this.put("");
  }

  /** With `check`, only if the shown terminal still has the session. @param {string} text @param {Choice} choice @param {Reads} reads @param {Context} cx */
  send(text, choice, { session = null, repo = null }, cx, fromInput = false, check = fromInput) {
    const prompt = text.trim();
    if (!prompt) return false;
    if (prompt.length > PROMPT_CHARACTERS) {
      this.fail(`Shorten the prompt to ${PROMPT_CHARACTERS.toLocaleString("en")} characters.`, cx);
      return false;
    }
    const at = Date.now(), id = entryId(at);
    const { tool, model, effort } = choice, { space } = this;
    const request = { state: /** @type {const} */ ("queued"), prompt, tool, model, name: modelName(choice, this.groups), effort, session, repo };
    this.sent.set(id, { ...request, id, at });
    this.error = "";
    this.confirm = null;
    this.reveal();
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
            if (moved) throw Error(MOVED);
          }
          if (!this.folder) await this.load();
          await writeTextFile(`${this.folder}/${id}.json`, JSON.stringify(request), null);
          saved = true;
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
        if (!saved && fromInput && this.space !== space) {
          if (!this.drafts.get(space)) this.drafts.set(space, text);
        } else if (!saved && fromInput && !this.closed && !this.input.value()) {
          this.put(text);
          if (moved) {
            this.sent.delete(id);
            return this.fail(e, cx);
          }
        }
        if (entry && !ran) { // else only the history could not be read, and Retry reads it again
          this.sent.set(id, { ...entry, state: "failed", unsaved: !saved, error: `Sharpen could not start: ${message(e)}` });
          // The list can show another session or repo now, and not this prompt.
          if (moved || !this.thread().some((shown) => shown.id === id)) {
            this.fail(`“${preview(prompt, 40)}” was not sent. ${moved ? "The terminal has another session now." : message(e)} Global shows the prompt.`, cx);
          }
        } else this.fail(e, cx);
      }
      if (this.closed) return;
      cx.notify();
      this.poll(cx);
    });
    return true;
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

  /** @param {Context} cx */
  clear(cx) {
    const ids = this.confirm;
    if (!ids?.length) return;
    this.confirm = null;
    this.limit = PAGE;
    const saved = ids.filter((id) => !this.sent.get(id)?.unsaved);
    for (const id of ids) this.sent.delete(id);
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

  /** The scope: what a run reads and what the thread shows. @param {Entry[]} thread @param {Mode} mode @param {Record<string, Color>} t */
  header(thread, mode, t) {
    const ids = this.confirm ?? thread.filter((entry) => !isLive(entry)).map(({ id }) => id);
    const ended = ids.length, of = { session: "of this session", repo: "of this repo", global: "" }[mode];
    const name = { session: this.source.found.session?.name ?? "No session", repo: this.repo.found.repo?.name ?? "No repo", global: "All prompts on this Mac" }[mode];
    const row = h_flex().h(28).gap(8).items_center().text_size(12);
    return v_flex().flex_none().pl(18).pr(14).pt(8).pb(4).gap(2).border_b_1().border_color(t.border)
      .child(h_flex().h(28).gap(8).items_center().justify_between().child(div().font_semibold().child("Sharpen")).child(this.modeButtons(mode, t)))
      .child(this.confirm && ended
        ? row.child(div().flex_1().min_w(0).truncate().child(`Delete ${ended === 1 ? `${of ? "the" : "this"} prompt` : `${of ? "the" : "these"} ${ended} prompts`}${of && ` ${of}`}?`))
          .child(button("sharpen-keep", "Cancel", "Keep the history").h(24).px(8).text_color(t.muted).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
            .on_click((_e, cx) => { this.confirm = null; cx.notify(); }))
          .child(button("sharpen-delete", "Delete", `Delete the prompts ${of || "of all repos"}`).h(24).px(8).text_color(t.blocked).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
            .on_click((_e, cx) => this.clear(cx)))
        : row.text_color(t.muted).child(div().id("sharpen-scope").min_w(0).truncate().child(name))
          .child(div().flex_1().child(thread.length ? String(thread.length) : "No prompts yet"))
          .when(ended > 0, (el) => el.child(button("sharpen-clear", "Clear", `Clear the prompts ${of || "of all repos"}…`).h(24).text_size(12).text_color(t.muted)
            .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected))
            .on_click((_e, cx) => { this.confirm = ids; cx.notify(); }))));
  }

  /** If an entry shows all of itself. By default, only the newest one does, and one that exists only here. @param {Entry} entry @param {boolean} newest */
  isOpen(entry, newest) {
    return isLive(entry) || (this.toggled.get(entry.id) ?? (newest || Boolean(entry.unsaved)));
  }

  /** @param {Entry} entry @param {boolean} newest @param {number} child its place in the thread @param {Context} cx */
  toggle(entry, newest, child, cx) {
    const open = !this.isOpen(entry, newest);
    this.toggled.delete(entry.id);
    if (this.isOpen(entry, newest) !== open) this.toggled.set(entry.id, open);
    if (open) this.scroll.scroll_to_item(child);
    cx.notify();
  }

  /** The one line of a finished entry. A click opens or closes the rest. @param {Entry} entry @param {boolean} open @param {(cx: Context) => void} toggle @param {Record<string, Color>} t */
  line(entry, open, toggle, t) {
    const title = titleOf(entry), failed = entry.state === "failed";
    return Button.new(`sharpen-line-${entry.id}`).flex().flex_none().w_full().h(28).px(6).gap(8).items_center().rounded(7).cursor_pointer()
      .accessibility_label(`${title}${failed ? ", failed" : ""}, ${open ? "open" : "closed"}`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => toggle(cx))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().text_color(open ? t.foreground : t.muted).child(title))
      .when(failed, (el) => el.child(div().flex_none().text_size(12).text_color(t.blocked).child("Failed")))
      .when(this.mode() === "global" && Boolean(entry.repo), (el) => el.child(div().max_w("35%").min_w(0).truncate().text_size(12).text_color(t.muted).child(entry.repo.name.split("/").at(-1))))
      .child(div().flex_none().text_size(12).text_color(t.muted).child(when(entry.at, Date.now())));
  }

  /** @param {Entry} entry @param {string} model @param {Record<string, Color>} t */
  about(entry, model, t) {
    return h_flex().gap(8).text_size(12).text_color(t.muted)
      .when(isLive(entry), (el) => el.child(div().flex_none().child(when(entry.at, Date.now())))).child(div().flex_1().min_w(0).truncate().child(modeName(entry)))
      .child(div().max_w("50%").min_w(0).truncate().child(model));
  }

  /** What a click on a button that runs an entry again does. @param {string} start @param {Entry} entry @param {Choice} choice */
  again(start, { session, repo }, choice) {
    const reads = session ? `the session “${session.name}”` : repo ? `the instructions, README and file names of ${repo.name}` : "";
    return `${start} with ${label(choice)}${reads ? `, and send ${reads} to ${toolName(choice)}` : ""}`;
  }

  /** @param {Entry} entry @param {boolean} newest @param {number} child @param {ReturnType<typeof shownTerminal>} to @param {Record<string, Color>} t */
  entry(entry, newest, child, to, t) {
    const open = this.isOpen(entry, newest);
    return v_flex().id(`sharpen-${entry.id}`).flex_none()
      .when(!isLive(entry), (el) => el.child(this.line(entry, open, (cx) => this.toggle(entry, newest, child, cx), t)))
      .when(open, (el) => el.child(this.details(entry, to, t)));
  }

  /** @param {Entry} entry @param {ReturnType<typeof shownTerminal>} to @param {Record<string, Color>} t */
  details(entry, to, t) {
    const { id } = entry, soft = t.raised;
    const row = v_flex().px(6).pt(6).pb(16).gap(10).child(this.about(entry, label(entry), t))
      .child(h_flex().justify_end().child(div().max_w(360).min_w(0).px(12).py(9).rounded(10).rounded_br(3).bg(t.raised).line_height("19px").child(entry.prompt)));
    if (isLive(entry)) {
      const stopping = this.stopping.has(id);
      return row.child(h_flex().py(6).pl(14).gap(8).items_center().border_l(2).border_color(t.input)
        .child(div().id(`sharpen-status-${id}`).role("status").flex_1().min_w(0).text_color(t.muted).child(`${entry.name} is sharpening…`))
        .child(button(`sharpen-stop-${id}`, stopping ? "Stopping…" : "Stop", `Stop ${entry.name}`).px(8).font_semibold().text_color(stopping ? t.muted : t.foreground)
          .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => this.stop(entry, cx))))
        .child(div().text_size(12).text_color(t.muted).child(this.sent.has(id) ? "Wait for your prompt to save before closing this panel." : "You can close the pane. The result waits in the thread."));
    }
    if (entry.state === "failed") {
      const other = otherChoice(entry, this.recent(), this.groups);
      return row.child(v_flex().py(6).pl(14).gap(10).border_l(2).border_color(t.blocked)
        .child(div().id(`sharpen-error-${id}`).role("alert").line_height("19px").text_color(t.blocked).child(`${entry.error} ${entry.unsaved ? "Prompt not saved. Copy it before closing this panel." : "Your prompt is saved."}`))
        .child(h_flex().flex_wrap().gap(8)
          .when(Boolean(other), (el) => el.child(button(`sharpen-other-${id}`, `Use ${other.name}`, this.again("Try again", entry, other)).tooltip(this.again("Try again", entry, other)).px(12).bg(soft)
            .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
            .on_click((_e, cx) => { this.setChoice(other, cx); this.send(entry.prompt, other, entry, cx, false, entry.unsaved); })))
          .child(this.useAgain(entry, t))
          .child(button(`sharpen-again-${id}`, "Try again", this.again("Try again", entry, entry)).tooltip(this.again("Try again", entry, entry)).px(8).text_color(t.muted)
            .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => { this.send(entry.prompt, entry, entry, cx, false, entry.unsaved); }))));
    }
    const into = entry.session ?? to;
    return row.child(div().pl(14).py(4).border_l(2).border_color(t.accent).font_family(this.font).text_size(12).line_height("19px").child(entry.result))
      .when(Boolean(entry.note), (el) => el.child(div().text_size(12).line_height("16px").text_color(t.muted).child(entry.note)))
      .child(h_flex().gap(8).items_center()
        .when(Boolean(into), (el) => el.child(button(`sharpen-paste-${id}`, `Paste into ${preview(into.name, 28)}`, `Paste into ${into.name}, without Enter`).px(12)
          .bg(t.accent).text_color(t.accent_foreground).font_semibold().tooltip(into.name).hover((s) => s.opacity(0.88)).focus((s) => s.opacity(0.8))
          .on_click((_e, cx) => this.paste(entry, cx))))
        .child(button(`sharpen-copy-${id}`, "Copy", "Copy the result").px(12).bg(soft).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
          .on_click((_e, cx) => {
            this.copy(entry, cx);
            notify({ level: "success", title: "Prompt copied", timeout: 2500 }); // without the text, which can be private
          }))
        .child(this.useAgain(entry, t))
        .child(button(`sharpen-again-${id}`, "Run again", this.again("Run again", entry, entry)).tooltip(this.again("Run again", entry, entry)).px(8).text_color(t.muted)
          .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => { this.send(entry.prompt, entry, entry, cx); })));
  }

  /** @param {Entry} entry @param {Record<string, Color>} t */
  useAgain(entry, t) {
    const free = this.recalls(), said = free ? "Put this prompt in the text area to edit it. Nothing is sent." : "Send or clear your text first. This does not replace it.";
    return button(`sharpen-use-${entry.id}`, "Use again", said).tooltip(said).px(8).text_color(t.muted).disabled(!free)
      .when(free, (el) => el.hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => this.reuse(entry, cx)));
  }

  /** What Enter sends, before the user presses it. @param {Mode} mode @param {Record<string, Color>} t */
  sends(mode, t) {
    const { state, session, reason, last } = this.source.found, { repo } = this.repo.found, to = toolName(this.recent()[0]), blocked = this.blocked(mode);
    this.drawn = this.sending();
    const first = state === "new" && mode !== "session" ? `${reason} ` : "";
    const said = blocked || {
      session: `Enter sends the session “${session?.name}” and your text to ${to}.${last ? ` Its last prompt: “${last}”` : ""}`,
      repo: `${first}Enter sends the instructions, README and file names of ${repo?.name} and your text to ${to}. The result is for a new session there.`,
      global: `${first}Enter sends only your text to ${to}. The result stands alone.`,
    }[mode];
    const stuck = blocked && state !== "looking" && this.repo.found.state !== "looking";
    return h_flex().gap(8).items_center().text_size(12).line_height("16px").text_color(t.muted)
      .child(div().id("sharpen-sends").role("status").flex_1().min_w(0).child(said))
      .when(Boolean(stuck), (el) => el.child(button("sharpen-use-global", "Use Global", "Use Global, with no session").h(24).px(8).bg(t.raised).text_size(12).text_color(t.foreground)
        .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => this.setMode("global", cx))));
  }

  /** @param {Mode} mode @param {Record<string, Color>} t */
  modeButtons(mode, t) {
    /** @param {Mode} id @param {string} name @param {string} said */
    const one = (id, name, said) => button(`sharpen-mode-${id}`, name, `${name}: ${said}${id === mode ? ", selected" : ""}`).h(22).px(10).rounded(5).text_size(12).tooltip(said)
      .bg(id === mode ? t.selected : t.raised).text_color(id === mode ? t.foreground : t.muted).when(id === mode, (el) => el.font_semibold())
      .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.hover)).on_click((_e, cx) => this.setMode(id, cx));
    return h_flex().id("sharpen-modes").flex_none().p(2).gap(2).rounded(7).bg(t.raised)
      .child(one("session", "Session", "continue this session, and show its prompts"))
      .child(one("repo", "Repo", "start a new session in this repo, and show its prompts"))
      .child(one("global", "Global", "use no session or repo, and show all prompts"));
  }

  /** @param {Record<string, Color>} t */
  composer(t) {
    const mode = this.mode();
    return div().flex_none().px(12).pb(12).child(v_flex().id("sharpen-composer").pt(12).pb(8).pl(14).pr(12).gap(10).rounded(10).bg(t.canvas)
      .border_1().border_color(this.typing ? t.accent : t.border)
      .when(this.recalls(), (el) => el.key_context(DRAFT))
      .on_action(`${MOD}.up`, (_e, cx) => { if (!this.recall(1, cx)) cx.propagate(); })
      .on_action(`${MOD}.down`, (_e, cx) => { if (!this.recall(-1, cx)) cx.propagate(); })
      .child(Textarea.new(this.input).accessibility_label("Rough prompt. Enter sharpens it, Shift Enter adds a line, Up in the empty text brings earlier prompts").w_full().text_size(13).line_height("18px").text_color(t.foreground))
      .child(this.sends(mode, t))
      .child(h_flex().gap(8).items_center().justify_between()
        .child(this.picker.render(t, { recent: this.recent(), groups: this.groups, loading: this.loadingModels }))
        .child(div().flex_none().text_size(12).text_color(t.muted).child(this.input.value() || !this.thread().length ? "Enter to sharpen" : "↑ for earlier prompts"))));
  }

  /** Call it in `render`. Another space has its own text, and another scope its own thread. @param {Context} cx */
  follow(cx) {
    const space = location().space ?? "", scope = `${space} ${this.sending()}`;
    this.space ??= space;
    if (scope === this.scope) return;
    this.scope = scope;
    this.limit = PAGE;
    this.confirm = null;
    cx.timer.after(0, (cx) => {
      const now = location().space ?? "";
      if (this.closed) return;
      if (now !== this.space) this.swap(now);
      this.reveal();
      cx.notify();
    });
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme());
    this.font = String(settings().font_family ?? "JetBrains Mono");
    this.opening.now(cx, (cx) => {
      this.input.focus();
      this.reveal();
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
    const thread = this.thread(), shown = thread.slice(-this.limit), last = thread.at(-1), to = shownTerminal();
    return v_flex().id("sharpen").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key !== "escape" || !(this.confirm || this.typing)) return;
        if (this.confirm) this.confirm = null;
        else this.input.blur(); // the terminal gets the keyboard back
        cx.stop_propagation();
        cx.notify();
      })
      .child(this.header(thread, this.mode(), t))
      .child(v_flex().id("sharpen-thread").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(12).py(12).gap(2)
        .child(div().flex_1())
        .child(thread.length > shown.length
          ? button("sharpen-earlier", "Show earlier", "Show earlier prompts").text_color(t.muted).hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected))
            .on_click((_e, cx) => { this.limit += PAGE; cx.notify(); })
          : div().flex_none())
        .children(shown.map((entry, i) => this.entry(entry, entry === last, i + 2, to, t))))
      .when(Boolean(this.error), (el) => el.child(h_flex().flex_none().px(18).pb(8).gap(8).items_center().text_size(12).text_color(t.blocked)
        .child(div().id("sharpen-problem").role("alert").flex_1().min_w(0).child(this.error))
        .child(button("sharpen-retry", "Retry", "Read the history again").px(8).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
          .on_click((_e, cx) => this.refresh(cx)))))
      .child(this.composer(t));
  }
}
