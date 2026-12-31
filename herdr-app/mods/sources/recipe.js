// The user's verify recipe of a repository: how agents try a change there for
// real. The file is outside the repository, and recipe.py of the verify-recipe
// skill gives it to the agents. The panel shows it and is its editor.
import { TextareaState } from "gpui-base";
import { appHome, exec, readTextFile, writeTextFile } from "herdr";
import { dataHome, repoLabel } from "../../shared/paths.js";
import { POLL, message } from "./model.js";

/** @import { Context } from "gpui-kit" */
/** Edits that are not saved, and the file's text when they started. `raw` is the draft as stored under `key`. @typedef {{ base: string | null, text: string, key: string, raw: string }} Draft */

/** What the panel says of it. `action` is the name of the button that opens the editor, if there is one. @typedef {{ title: string, details: string[], action?: string, failed?: boolean }} RecipeState */

const CHANGED = "The recipe changed on disk after you opened it. Save again to replace it, or discard your edits to see it.";

const folder = () => `${dataHome(appHome())}/data/verify-recipes`;

/** As in recipe.py. @param {string} repo the common Git folder, the same in each worktree */
const recipePath = (repo) => `${folder()}/${encodeURIComponent(repo)}.md`;

/** The common Git folder of a folder, or "" outside a repository. @param {string} folder */
async function repoOf(folder) {
  const { code, stdout, stderr } = await exec("env", ["LC_ALL=C", "git", "-C", folder, "rev-parse", "--path-format=absolute", "--git-common-dir"], { timeout: 10_000 });
  if (code === 0) return stdout.replace(/\n$/, "");
  if (stderr.includes("not a git repository")) return "";
  if (stderr.includes("No such file or directory")) throw Error("The folder of this terminal is gone.");
  throw Error(stderr.trim() || "Git gave no answer.");
}

/** The recipe of a folder. @param {string} folder */
async function readRecipe(folder) {
  let path = "", name = "";
  try {
    const repo = await repoOf(folder);
    if (!repo) return { path, name, text: null, error: "" };
    path = recipePath(repo);
    name = repoLabel(folder, repo, appHome());
    return { path, name, text: await readTextFile(path), error: "" };
  } catch (e) { return { path, name, text: undefined, error: message(e) }; }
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
  /** The text that the next save replaces. @type {string | null} */
  base = null;
  /** Where this editor keeps its edits. Each one has its own place, because two windows share the storage. */
  key = "";
  /** The draft that this editor started from. @type {Draft | null} */
  source = null;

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

  /** An empty file is no recipe. */
  exists() {
    return Boolean(this.text?.trim());
  }

  /** @param {string} folder that the panel shows now @param {string} [said] an error that the panel shows already @returns {RecipeState} */
  state(folder, said) {
    if (this.folder === folder && this.error) return { title: "Cannot read it", details: this.error === said ? [] : [this.error], failed: true };
    if (this.folder !== folder || this.text === undefined) return { title: "Loading…", details: [] };
    if (!this.path) return { title: "Only for a folder in a Git repository", details: [] };
    const exists = this.exists(), about = exists ? "Agents follow it when they try a change." : "Write one, or ask a session: “write a verify recipe”.";
    return {
      title: exists ? "Saved for this repository" : "None for this repository", details: [about, ...this.hasDraft ? ["Your last edits are not saved."] : []], action: exists ? "Edit…" : "Write…",
    };
  }

  /** The drafts of a file, from all editors. @param {string} path @returns {Draft[]} */
  drafts(path) {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key) => key?.startsWith(`${path}#`)).sort();
    return keys.flatMap((key) => {
      const raw = localStorage.getItem(key) ?? "";
      try {
        const { base, text } = JSON.parse(raw);
        return typeof text === "string" ? [{ base, text, key, raw }] : [];
      } catch { return []; }
    });
  }

  /** Edits that the file does not have. */
  draft() {
    return this.drafts(this.path).find(({ text }) => text !== (this.text ?? "")) ?? null;
  }

  dirty() {
    return Boolean(this.input) && this.input.value() !== (this.base ?? "");
  }

  /** Remove the draft that this editor started from, unless another window changed it. */
  dropSource() {
    if (this.source && localStorage.getItem(this.source.key) === this.source.raw) localStorage.removeItem(this.source.key);
    this.source = null;
  }

  /** Keep the edits, so that a closed panel or a restart does not lose them. @param {boolean} [edited] */
  keep(edited = this.dirty()) {
    if (edited) localStorage.setItem(this.key, JSON.stringify({ base: this.base, text: this.input.value() }));
    else localStorage.removeItem(this.key);
    this.dropSource();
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
    for (const [event, typing] of /** @type {const} */ ([["focus", true], ["blur", false]])) input.on(event, (_e, cx) => {
      if (this.input !== input) return;
      this.typing = typing;
      cx.notify();
    });
    input.focus();
  }

  /** Close the editor. The edits stay for the next time, unless `discard`. @param {boolean} [discard] */
  shut(discard) {
    if (this.input) this.keep(this.dirty() && !discard);
    this.hasDraft = Boolean(this.draft());
    this.release();
    this.readAt = 0; // the file can have changed since
    this.error = "";
  }

  release() {
    this.reading = null;
    this.input?.blur();
    this.input?.release();
    this.input = null;
    this.typing = false;
  }

  /** @param {Context} cx @param {(cx: Context) => void} saved runs when the editor closes */
  save(cx, saved) {
    if (this.busy || !this.dirty()) return;
    const { input, path, base } = this, text = input.value();
    Object.assign(this, { busy: true, error: "" });
    cx.notify();
    cx.spawn(async (cx) => {
      let now = text, error = "";
      try {
        const { code, stderr } = await exec("mkdir", ["-p", "-m", "700", folder()]);
        if (code !== 0) throw Error(stderr.trim() || "Cannot create the folder of the recipes.");
        await writeTextFile(path, text, base);
      } catch (e) {
        now = await readTextFile(path).catch(() => base);
        error = now === base ? `Cannot save the recipe. ${message(e)}` : CHANGED;
      }
      await cx.sleep(0); // Herdr gives this view its own localStorage when a task resumes
      this.busy = false;
      if (!error) for (const draft of this.drafts(path)) if (draft.text === text) localStorage.removeItem(draft.key);
      if (this.input !== input) { // Escape closed it, and a read since then can be older than the save
        Object.assign(this, { reading: null, readAt: 0 });
        return cx.notify();
      }
      this.base = now;
      this.error = error;
      this.keep();
      if (!error) this.text = text;
      if (!error && !this.dirty()) {
        this.shut();
        saved(cx);
      }
      cx.notify();
    });
  }
}
