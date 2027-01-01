// The settings of one repo. Those of Git are in its config, and the preferences of auto-fetch in Herdr's shared state, where the sidebar reads them.
import { appHome, setShared, shared } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { repoLabel } from "../../../shared/paths.js";
import { outlive } from "../../../shared/window/outlive.js";
import { setEntry } from "../../../shared/table.js";
import { findCheckout, readConfig, writeConfig } from "../data/git.js";
import { configChange, fieldWrites, settings } from "../model/settings.js";

/** @import { Context } from "gpui-kit" */
/** @import { Choices, ConfigEntry, Field } from "../model/settings.js" */

const SAVED_FOR = 1500;
const CHANGED = "workbench-git.changed";

/** The last write in each repo, by its common Git folder. All dialogs wait for it. @type {Map<string, Promise<string>>} */
const saving = new Map();

export class RepoSettings {
  /** @type {string | null} */
  checkout = null; // once Git confirms it
  commonDir = "";
  checkouts = 1;
  /** @type {ConfigEntry[] | null} */
  entries = null;
  error = "";
  /** What shows beside a setting. @type {Partial<Record<Field, "saving" | "saved">>} */
  status = {};
  /** Why the last write of a setting failed. @type {Partial<Record<Field, string>>} */
  failed = {};
  /** The inherited settings that Override made editable. @type {Set<Field>} */
  unlocked = new Set();

  /** @param {string | null} repo as owner/repo, or null to name it by its folder @param {() => void} lost */
  constructor(repo, lost) {
    this.repo = repo;
    this.lost = lost;
  }

  get preferencesKey() {
    return `workbench-git.autofetch:${this.commonDir}`;
  }

  values() {
    return settings(this.entries, shared(this.preferencesKey));
  }

  /** `given`: the sidebar named the folder, and the log has its checkouts by that name. @param {string | null} folder @param {boolean} given */
  async locate(folder, given) {
    const found = folder && await findCheckout(folder);
    if (!found) return;
    this.checkout = given ? folder : found.root;
    this.commonDir = found.common;
    this.checkouts = found.count;
    this.repo ??= repoLabel(this.checkout, found.common, appHome());
  }

  async read() {
    this.error = this.checkout ? "" : "Select a local Git checkout.";
    if (this.error) return;
    try { this.entries = await readConfig(this.checkout); }
    catch (e) { this.error = errorText(e); }
  }

  /** @param {Context} cx */
  readAgain(cx) {
    this.lost();
    this.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      await this.read();
      cx.notify();
    });
  }

  /** @param {Field} field @param {Context} cx */
  unlock(field, cx) {
    this.lost();
    this.unlocked.add(field);
    cx.notify();
  }

  /** Null goes back to the value without this repo. @template {Field} F @param {F} field @param {Choices[F] | null} choice @param {Context} cx */
  apply(field, choice, cx) {
    if (!this.checkout || this.status[field] === "saving") return;
    const writes = fieldWrites(field, choice);
    if (writes.length) {
      this.status[field] = "saving";
      delete this.failed[field];
      cx.spawn((cx) => this.save(field, writes, choice === null, cx));
    } else {
      if (choice === null) this.lost();
      setEntry(this.preferencesKey, field, choice);
    }
    cx.notify();
  }

  /** @param {Field} field @param {[string, string | null][]} writes @param {boolean} reset @param {Context} cx */
  async save(field, writes, reset, cx) {
    // Two controls and two dialogs can write the same file. Finish each write and its read before the next one starts, also
    // when the dialog closes: half of the keys of a setting would be another setting.
    const repo = this.commonDir, before = saving.get(repo), mine = outlive(cx, async () => {
      await before;
      return this.write(writes).finally(() => { if (saving.get(repo) === mine) saving.delete(repo); });
    });
    saving.set(repo, mine);
    const error = await mine;
    if (error) {
      delete this.status[field];
      this.failed[field] = error;
      return cx.notify();
    }
    this.status[field] = "saved";
    if (reset) this.unlocked.delete(field);
    cx.notify();
    await cx.sleep(SAVED_FOR);
    if (this.status[field] === "saved") delete this.status[field];
    cx.notify();
  }

  /** @param {[string, string | null][]} writes @returns {Promise<string>} why it failed */
  async write(writes) {
    let error = "";
    try { await writeConfig(this.checkout, writes); }
    catch (e) { error = errorText(e); }
    await this.read();
    setShared(CHANGED, configChange(this.commonDir, shared(CHANGED), Date.now()));
    return error;
  }
}
