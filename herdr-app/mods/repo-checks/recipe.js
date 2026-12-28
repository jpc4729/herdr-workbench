// The user's verify recipe of a repository: how agents try a change there for
// real. The file is outside the repository, and recipe.py of the verify-recipe
// skill gives it to the agents. The panel shows it and is its editor.
import { TextareaState } from "gpui-base";
import { appHome, exec, readTextFile, writeTextFile } from "herdr";
import { repoLabel } from "../../shared/git-state.js";

/** @import { Context } from "gpui-kit" */
/** @import { Shown } from "../../shared/session.js" */
/** Edits that are not saved, and the file's text when they started. `raw` is the draft as stored under `key`. @typedef {{ base: string | null, text: string, key: string, raw: string }} Draft */

const CHANGED = "The recipe changed on disk after you opened it. Save again to replace it, or discard your edits to see it.";

const folder = () => `${appHome()}/data/verify-recipes`;

/** As in recipe.py. @param {string} repo the common Git folder, the same in each worktree */
export const recipePath = (repo) => `${folder()}/${encodeURIComponent(repo)}.md`;

/** @param {unknown} e */
const message = (e) => e instanceof Error ? e.message : String(e);

export class Recipe {
  /** The file of the shown repository, or "" if it can have none. */
  path = "";
  name = "";
  /** The version of the session data at the last read. */
  version = -1;
  /** null with no file, and undefined before the first read. @type {string | null | undefined} */
  text = undefined;
  error = "";
  busy = false;
  /** The open editor. It stays on its repository, also if the user looks at another one. @type {TextareaState | null} */
  input = null;
  /** The text that the next save replaces. @type {string | null} */
  base = null;
  /** Where this editor keeps its edits. Each one has its own place, because two windows share the storage. */
  key = "";
  /** The draft that this editor started from. @type {Draft | null} */
  source = null;

  /** Call in `render`. An agent that saves a recipe is news of its session, so each version reads the file again. @param {Shown} shown @param {Context} cx */
  follow({ version, target, tree }, cx) {
    if (this.input) return;
    const path = tree?.repo && !target?.machine ? recipePath(tree.repo) : "";
    if (path !== this.path) Object.assign(this, { path, version: -1, text: undefined, error: "" });
    if (!path || version === this.version) return;
    this.version = version;
    this.name = repoLabel(tree.root, tree.repo, appHome());
    cx.spawn(async (cx) => {
      /** @type {string | null | undefined} */
      let text, error = "";
      try { text = await readTextFile(path); }
      catch (e) { error = message(e); }
      if (this.input || this.path !== path || this.version !== version) return;
      if (text === this.text && error === this.error) return;
      Object.assign(this, { text, error });
      cx.notify();
    });
  }

  /** An empty file is no recipe. */
  exists() {
    return Boolean(this.text?.trim());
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
    input.focus();
  }

  /** Close the editor. The edits stay for the next time, unless `discard`. @param {boolean} [discard] */
  shut(discard) {
    if (this.input) this.keep(this.dirty() && !discard);
    this.release();
    this.version = -1; // the file can have changed since
    this.error = "";
  }

  release() {
    this.input?.blur();
    this.input?.release();
    this.input = null;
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
        error = now === base ? message(e) : CHANGED;
      }
      await cx.sleep(0); // Herdr gives this view its own localStorage when a task resumes
      this.busy = false;
      if (!error) for (const draft of this.drafts(path)) if (draft.text === text) localStorage.removeItem(draft.key);
      if (this.input !== input) return cx.notify(); // Escape closed it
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
