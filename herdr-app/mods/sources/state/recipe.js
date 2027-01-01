// The user's verify recipe of a repository: how agents try a change there for
// real. The file is outside the repository, and recipe.py of the verify-recipe
// skill gives it to the agents. The panel shows it and is its editor.
import { TextareaState } from "gpui-base";
import { notify } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { askFirst } from "../../../shared/window/ask.js";
import { followTyping } from "../../../shared/ui/keyboard.js";
import { POLL } from "../model.js";
import { readRecipe, writeRecipe } from "../data/recipe.js";

/** @import { Context } from "gpui-kit" */
/** Edits that are not saved, and the file's text when they started. `raw` is the draft as stored under `key`. @typedef {{ base: string | null, text: string, key: string, raw: string }} Draft */

/** What the panel says of it. `action` is the name of the button that opens the editor, if there is one. @typedef {{ title: string, details: string[], action?: string, failed?: boolean }} RecipeState */

/** The drafts of a file, from all editors. @param {string} path @returns {Draft[]} */
function draftsOf(path) {
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key) => key?.startsWith(`${path}#`)).sort();
  return keys.flatMap((key) => {
    const raw = localStorage.getItem(key) ?? "";
    try {
      const { base, text } = JSON.parse(raw);
      return typeof text === "string" ? [{ base, text, key, raw }] : [];
    } catch { return []; }
  });
}

export class Recipe {
  /** The folder that the panel shows, or "" on another machine. */
  folder = "";
  /** The file of its repository, or "" if it can have none. */
  path = "";
  name = "";
  /** When the last read ended. */
  readAt = 0;
  /** The running read. A newer state of the panel drops it. @type {object | null} */
  reading = null;
  /** null with no file, and undefined before the first read. @type {string | null | undefined} */
  text = undefined;
  error = "";
  busy = false;
  hasDraft = false;
  /** The open editor. It stays on its repository, also if the user looks at another one. @type {TextareaState | null} */
  input = null;
  /** Whether it has the keyboard. */
  typing = false;
  /** Why the edits have no draft, or "". */
  unkept = "";
  /** The text of the file that the edits started from. @type {string | null} */
  base = null;
  /** The text that a second save replaces, after this editor said that the file changed. @type {{ now: string | null } | null} */
  conflict = null;
  /** The text that a save of this editor writes now. @type {string | null} */
  writing = null;
  /** Where this editor keeps its edits. Each one has its own place, because two windows share the storage. */
  key = "";
  /** The draft that this editor started from. @type {Draft | null} */
  source = null;

  /** Do not wait for the next read. */
  forget() {
    this.readAt = 0;
  }

  /** Call at each tick. An agent can save a recipe at any time, so this reads the file again after some seconds. @param {string} folder @param {Context} cx */
  follow(folder, cx) {
    if (this.input) return;
    if (folder !== this.folder) {
      Object.assign(this, { folder, path: "", name: "", text: undefined, error: "", readAt: 0, reading: null });
      cx.notify();
    }
    if (!folder || this.reading || Date.now() - this.readAt < POLL) return;
    const reading = this.reading = {};
    cx.spawn(async (cx) => {
      const found = await readRecipe(folder);
      if (this.reading !== reading) return;
      await cx.sleep(0); // resume with the panel's own localStorage
      if (this.reading !== reading) return;
      const { path, name, text, error, hasDraft } = this;
      Object.assign(this, found, { reading: null, readAt: Date.now() });
      this.hasDraft = Boolean(this.path && !this.error && this.draft());
      if (path !== this.path || name !== this.name || text !== this.text || error !== this.error || hasDraft !== this.hasDraft) cx.notify();
    });
  }

  /** @param {string} folder that the panel shows now @param {string} [said] an error that the panel shows already @returns {RecipeState} */
  state(folder, said) {
    if (this.folder === folder && this.error) return { title: "Cannot read it", details: this.error === said ? [] : [this.error], failed: true };
    if (this.folder !== folder || this.text === undefined) return { title: "Loading…", details: [] };
    if (!this.path) return { title: "Only for a folder in a Git repository", details: [] };
    // An empty file is no recipe.
    const exists = Boolean(this.text?.trim()), about = exists ? "Agents follow it when they try a change." : "Write one, or ask a session: “write a verify recipe”.";
    return {
      title: exists ? "Saved for this repository" : "None for this repository", details: [about, ...this.hasDraft ? ["Your last edits are not saved."] : []], action: exists ? "Edit…" : "Write…",
    };
  }

  /** Edits that the file does not have. */
  draft() {
    return draftsOf(this.path).find(({ text }) => text !== (this.text ?? "")) ?? null;
  }

  dirty() {
    return Boolean(this.input) && this.input.value() !== (this.base ?? "");
  }

  /** Remove the draft that this editor started from, unless another window changed it. */
  dropSource() {
    if (this.source && localStorage.getItem(this.source.key) === this.source.raw) localStorage.removeItem(this.source.key);
    this.source = null;
  }

  /** Keep the edits, so that a closed panel or a restart does not lose them. Gives whether nothing is lost. @param {boolean} [discard] */
  keep(discard) {
    const text = this.input.value(), dirty = this.dirty();
    // After an undo during a save, the file gets another text than the one here.
    const base = dirty ? this.base : this.writing;
    try {
      if (!discard && (dirty || this.writing !== null)) localStorage.setItem(this.key, JSON.stringify({ base, text }));
      else localStorage.removeItem(this.key);
      this.dropSource();
      this.unkept = "";
    } catch (e) { this.unkept = `Cannot keep a draft of your edits. Save them, or copy the text. ${errorMessage(e)}`; }
    return discard || !this.unkept;
  }

  edit() {
    if (this.input || !this.path || this.text === undefined) return;
    this.reading = null;
    const draft = this.draft();
    this.base = draft ? draft.base : this.text;
    this.source = draft;
    this.key = `${this.path}#${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const input = this.input = TextareaState.new({ value: draft?.text ?? this.text ?? "", placeholder: "1. Start the app with…" });
    input.on("change", (_e, cx) => {
      if (this.input !== input) return;
      this.keep();
      cx.notify();
    });
    followTyping(input, (typing) => { if (this.input === input) this.typing = typing; });
    input.focus();
  }

  /** The command that says yes to the question below, for this editor only. */
  get discardCommand() {
    return `discard-recipe:${JSON.stringify(this.key)}`;
  }

  /** Unlike the way back, this loses the edits. */
  askDiscard() {
    askFirst({
      title: "Discard your edits?", detail: `Your changes to the verify recipe for “${this.name}” go away. Workbench keeps no copy.`,
      verb: "Discard edits", destructive: true, command: { name: `workbench-sources.${this.discardCommand}` },
    });
  }

  /** Close the editor. The edits stay for the next time, unless `discard`. With no place for them, it stays open and gives false. @param {boolean} [discard] */
  shut(discard) {
    if (!this.keep(discard)) return false;
    this.hasDraft = Boolean(this.draft());
    this.input.blur();
    this.input.release();
    Object.assign(this, { input: null, typing: false, error: "", unkept: "", conflict: null, writing: null, readAt: 0 }); // the file can have changed since
    return true;
  }

  /** The panel closes. */
  async close() {
    if (!this.input) return;
    let why = this.keep() ? "" : this.unkept;
    await localStorage.flush().catch((e) => { why ||= errorMessage(e); }); // the app can end right after this
    if (why) notify({ level: "error", title: `Cannot keep your edits of the verify recipe for ${this.name}`, body: why });
  }

  /** @param {Context} cx @param {(cx: Context) => void} saved runs when the editor closes */
  save(cx, saved) {
    if (this.busy || !this.dirty()) return;
    const { input, path } = this, text = input.value(), base = this.conflict ? this.conflict.now : this.base;
    Object.assign(this, { busy: true, error: "", writing: text });
    cx.notify();
    cx.spawn(async (cx) => {
      const { now, error } = await writeRecipe(path, text, base);
      await cx.sleep(0); // Herdr gives this view its own localStorage when a task resumes
      this.busy = false;
      if (!error) for (const draft of draftsOf(path)) if (draft.text === text) localStorage.removeItem(draft.key);
      if (this.input !== input) { // Escape closed it, and a read since then can be older than the save
        Object.assign(this, { reading: null, readAt: 0 });
        return cx.notify();
      }
      Object.assign(this, { writing: null, error });
      // Only this editor says that the file changed. Its draft keeps the first text, so that the next editor says it too.
      this.conflict = error ? { now } : null;
      if (!error) this.base = this.text = text;
      this.keep();
      if (!error && !this.dirty()) {
        this.shut();
        saved(cx);
      }
      cx.notify();
    });
  }
}
