// The Sharpen panel: a rough prompt goes to a headless agent CLI, and the thread
// keeps each result. workbench-sharpen.py runs the CLIs and owns the history, so a
// run goes on when this panel or the app closes. The prompt goes there in a file
// that this panel creates, never in an argument.
import { View, div } from "gpui-kit";
import { Button, ScrollHandle, Textarea, TextareaState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, focused, nextCommand, notify, run, setShared, settings, shared, theme, writeTextFile } from "herdr";
import { workbenchRoot } from "../repo-spaces/paths.js";
import { shownTerminal } from "../repo-files/last-terminal.js";
import { PROMPT_CHARACTERS, RECENT, beforeEnter, choices, choose, isLive, label, modelName, otherChoice, preview, when, withChoice } from "./model.js";
import { Opening } from "../repo-spaces/panels.js";
import { ModelPicker } from "./picker.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Choice, Entry, Group } from "./model.js" */

const PAGE = 30;
const POLL = 1000;

/** @param {unknown} error */
const message = (error) => error instanceof Error ? error.message : String(error);

/** @param {string[]} args */
async function helper(...args) {
  const r = await exec("python3", ["-I", `${workbenchRoot(appHome())}/bin/workbench-sharpen.py`, ...args], { timeout: 60_000 });
  if (r.code !== 0) throw Error(r.stderr.trim().split("\n").at(-1) || "The Sharpen helper failed.");
  return r.stdout;
}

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
    this.opening = new Opening("sharpen");
    this.folder = this.error = "";
    this.limit = PAGE;
    /** IDs of the finished prompts shown when the user asked to clear history. @type {string[] | null} */
    this.confirm = null;
    this.polling = this.loadingModels = this.closed = this.typing = false;
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.input = TextareaState.new({ placeholder: "Write it rough…" });
    this.input.set_auto_grow(2, 12);
    this.input.on("change", () => {
      const value = this.input.value();
      if (value !== this.texts[1]) this.texts = [this.texts[1], value];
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
    this.refresh(cx);
    this.loadModels(cx);
    cx.spawn(async () => {
      for (;;) if (await nextCommand() === "focus") this.input.focus();
    });
  }

  close() {
    this.closed = true;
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

  thread() {
    return [...this.entries, ...this.sent.values()].sort((a, b) => a.at - b.at);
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

  /** @param {Context} cx */
  submit(cx) {
    const value = this.input.value();
    const text = beforeEnter(value, this.input.selected_range().start, value === this.texts[1] ? this.texts[0] : this.texts[1]);
    if (!this.send(text, this.recent()[0], cx, true)) return;
    this.texts = ["", ""];
    this.input.set_value("");
  }

  /** @param {string} text @param {Choice} choice @param {Context} cx */
  send(text, choice, cx, fromInput = false) {
    const prompt = text.trim();
    if (!prompt) return false;
    if (prompt.length > PROMPT_CHARACTERS) {
      this.fail(`Shorten the prompt to ${PROMPT_CHARACTERS.toLocaleString("en")} characters.`, cx);
      return false;
    }
    const at = Date.now(), id = `${at}-${Math.floor(Math.random() * 2 ** 32).toString(16).padStart(8, "0")}`;
    const { tool, model, effort } = choice;
    const request = { state: /** @type {const} */ ("queued"), prompt, tool, model, name: modelName(choice, this.groups), effort };
    this.sent.set(id, { ...request, id, at });
    this.error = "";
    this.confirm = null;
    this.reveal();
    cx.notify();
    /** @type {() => void} */
    let started;
    this.starting.set(id, new Promise((resolve) => { started = () => resolve(undefined); }));
    cx.spawn(async (cx) => {
      let saved = false;
      try {
        try {
          if (!this.folder) await this.load();
          await writeTextFile(`${this.folder}/${id}.json`, JSON.stringify(request), null);
          saved = true;
          await helper("run", id);
        } finally {
          this.starting.delete(id);
          started();
        }
        await this.load();
      } catch (e) {
        const entry = this.sent.get(id);
        if (!saved && fromInput && !this.closed && !this.input.value()) {
          this.input.set_value(text);
          this.texts = ["", text];
        }
        if (entry) this.sent.set(id, { ...entry, state: "failed", unsaved: !saved, error: `Sharpen could not start: ${message(e)}` });
        else this.fail(e, cx);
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

  /** Paste without Enter, only when the terminal has the keyboard. @param {Entry} entry @param {Context} cx */
  paste(entry, cx) {
    const to = shownTerminal();
    if (!to) return cx.notify(); // the terminal has closed: draw only Copy
    this.copy(entry, cx);
    const { pane } = to.pane;
    run("pane.focus", { pane });
    cx.spawn(async (cx) => {
      for (let tries = 0; tries < 20; tries++) {
        if (focused()?.pane === pane) return run("terminal.paste");
        await cx.sleep(50);
      }
      notify({ level: "warning", title: "The prompt is copied", body: `${to.name} did not take the keyboard. Paste it there.` });
    });
  }

  /** @param {Entry[]} thread @param {Record<string, Color>} t */
  header(thread, t) {
    const ids = this.confirm ?? thread.filter((entry) => !isLive(entry)).map(({ id }) => id);
    const ended = ids.length;
    const row = h_flex().h(44).flex_none().pl(18).pr(14).gap(8).items_center().border_b_1().border_color(t.border);
    if (this.confirm && ended) {
      return row.child(div().flex_1().min_w(0).truncate().child(`Delete ${ended === 1 ? "this prompt" : `these ${ended} prompts`}?`))
        .child(button("sharpen-keep", "Cancel", "Keep the history").px(8).text_color(t.muted).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
          .on_click((_e, cx) => { this.confirm = null; cx.notify(); }))
        .child(button("sharpen-delete", "Delete", "Delete the Sharpen history").px(8).text_color(t.blocked).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
          .on_click((_e, cx) => this.clear(cx)));
    }
    return row.child(div().flex_1().font_semibold().child("Sharpen"))
      .when(ended > 0, (el) => el.child(button("sharpen-clear", "Clear history", "Clear the Sharpen history…").text_size(12).text_color(t.muted)
        .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected))
        .on_click((_e, cx) => { this.confirm = ids; cx.notify(); })));
  }

  /** @param {Entry} entry @param {string} model @param {Record<string, Color>} t */
  about(entry, model, t) {
    return h_flex().gap(8).text_size(12).text_color(t.muted)
      .child(div().flex_1().child(when(entry.at, Date.now()))).child(div().min_w(0).truncate().child(model));
  }

  /** @param {Entry} entry @param {Record<string, Color>} t */
  older(entry, t) {
    return v_flex().id(`sharpen-${entry.id}`).flex_none().gap(8).child(this.about(entry, entry.name, t))
      .child(div().truncate().text_color(t.muted).child(preview(entry.prompt, 200)))
      .child(h_flex().gap(12).items_center()
        .child(div().flex_1().min_w(0).font_family(this.font).text_size(12).line_height("19px").text_color(t.muted).child(preview(entry.result, 130)))
        .child(button(`sharpen-copy-${entry.id}`, "Copy", `Copy the result of ${preview(entry.prompt, 60)}`).text_size(12).text_color(t.accent)
          .hover((s) => s.opacity(0.8)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => this.copy(entry, cx))));
  }

  /** @param {Entry} entry @param {ReturnType<typeof shownTerminal>} to @param {Record<string, Color>} t */
  entry(entry, to, t) {
    const { id } = entry, soft = t.raised;
    const row = v_flex().id(`sharpen-${id}`).flex_none().gap(10).child(this.about(entry, label(entry), t))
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
          .when(Boolean(other), (el) => el.child(button(`sharpen-other-${id}`, `Use ${other.name}`, `Try again with ${label(other)}`).px(12).bg(soft)
            .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
            .on_click((_e, cx) => { this.setChoice(other, cx); this.send(entry.prompt, other, cx); })))
          .child(button(`sharpen-again-${id}`, "Try again", `Try again with ${label(entry)}`).px(8).text_color(t.muted)
            .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => { this.send(entry.prompt, entry, cx); }))));
    }
    return row.child(div().pl(14).py(4).border_l(2).border_color(t.accent).font_family(this.font).text_size(12).line_height("19px").child(entry.result))
      .when(Boolean(entry.note), (el) => el.child(div().text_size(12).line_height("16px").text_color(t.muted).child(entry.note)))
      .child(h_flex().gap(8).items_center()
        .when(Boolean(to), (el) => el.child(button(`sharpen-paste-${id}`, `Paste into ${preview(to.name, 28)}`, `Paste into ${to.name}, without Enter`).px(12)
          .bg(t.accent).text_color(t.accent_foreground).font_semibold().tooltip(to.name).hover((s) => s.opacity(0.88)).focus((s) => s.opacity(0.8))
          .on_click((_e, cx) => this.paste(entry, cx))))
        .child(button(`sharpen-copy-${id}`, "Copy", "Copy the result").px(12).bg(soft).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
          .on_click((_e, cx) => this.copy(entry, cx)))
        .child(button(`sharpen-again-${id}`, "Run again", `Run again with ${label(entry)}`).px(8).text_color(t.muted)
          .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => { this.send(entry.prompt, entry, cx); })));
  }

  /** @param {Record<string, Color>} t */
  composer(t) {
    return div().flex_none().px(12).pb(12).child(v_flex().id("sharpen-composer").pt(12).pb(8).pl(14).pr(12).gap(10).rounded(10).bg(t.canvas)
      .border_1().border_color(this.typing ? t.accent : t.border)
      .child(Textarea.new(this.input).accessibility_label("Rough prompt. Enter sharpens it, Shift Enter adds a line").w_full().text_size(13).line_height("18px").text_color(t.foreground))
      .child(h_flex().gap(8).items_center().justify_between()
        .child(this.picker.render(t, { recent: this.recent(), groups: this.groups, loading: this.loadingModels }))
        .child(div().flex_none().text_size(12).text_color(t.muted).child("Enter to sharpen"))));
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme());
    this.font = String(settings().font_family ?? "JetBrains Mono");
    this.opening.now(cx, (cx) => {
      this.input.focus();
      this.reveal();
      this.refresh(cx);
    });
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
      .child(this.header(thread, t))
      .child(v_flex().id("sharpen-thread").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(18).py(16).gap(22)
        .child(div().flex_1())
        .child(thread.length > shown.length
          ? button("sharpen-earlier", "Show earlier", "Show earlier prompts").text_color(t.muted).hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected))
            .on_click((_e, cx) => { this.limit += PAGE; cx.notify(); })
          : div().flex_none())
        .children(shown.map((entry) => entry === last || entry.state !== "done" ? this.entry(entry, to, t) : this.older(entry, t))))
      .when(Boolean(this.error), (el) => el.child(h_flex().flex_none().px(18).pb(8).gap(8).items_center().text_size(12).text_color(t.blocked)
        .child(div().id("sharpen-problem").role("alert").flex_1().min_w(0).child(this.error))
        .child(button("sharpen-retry", "Retry", "Read the history again").px(8).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
          .on_click((_e, cx) => this.refresh(cx)))))
      .child(this.composer(t));
  }
}
