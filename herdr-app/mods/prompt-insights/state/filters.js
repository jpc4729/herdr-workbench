// What the user chose for all sections of Insights, and what each section asks for then.
import { ALL } from "../model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Scope } from "../history/model/pages.js" */
/** @import { Filter, Folder } from "../reports/model/numbers.js" */
/** @import { Usage } from "../reports/state/usage.js" */

export class Filters {
  /** @param {Usage} usage has the folders of each project @param {(cx: Context) => void} changed */
  constructor(usage, changed) {
    this.usage = usage;
    this.changed = changed;
    this.reset();
  }

  reset() {
    /** The period, or 0 for all dates. */
    this.days = 30;
    this.tool = "";
    /** Whose prompts show, while no project or folder is chosen, which has a machine of its own. */
    this.machine = ALL;
    /** The project, by its name in the totals, which are of this Mac. */
    this.project = "";
    /** Its folders, as far as they are known. @type {string[]} */
    this.folders = [];
    /** One folder in place of a project. @type {Folder | null} */
    this.folder = null;
  }

  /** For the totals, which know a project by its name. @returns {Filter} */
  get totals() {
    const { days, tool, project, folder } = this;
    return { days, tool, project, folder };
  }

  /** For the prompts, which know a project by its folders on one machine. @returns {Omit<Scope, "q">} */
  get scope() {
    const { days, tool, machine, project, folders, folder } = this;
    if (folder) return { days, tool, machine: folder.machine, folders: [folder.path] };
    // With no known folder, the name matches no folder, so no prompt of another project shows.
    if (project) return { days, tool, machine: "", folders: folders.length ? folders : [project] };
    return { days, tool, machine, folders: [] };
  }

  /** @param {Context} cx @param {Partial<Pick<Filters, "days" | "tool" | "machine" | "project" | "folders" | "folder">>} patch */
  set(cx, patch) {
    Object.assign(this, patch);
    this.changed(cx);
  }

  /** @param {Context} cx @param {string} machine */
  setMachine(cx, machine) {
    this.set(cx, { machine, project: "", folder: null });
  }

  /** @param {Context} cx @param {string} project or "" for all */
  setProject(cx, project) {
    this.set(cx, { project, folders: this.usage.known.folders[project] ?? [], folder: null });
  }

  /** @param {Context} cx @param {Folder} folder */
  setFolder(cx, folder) {
    this.set(cx, { project: "", folder });
  }

  /** All but the period. @param {Context} cx */
  clear(cx) {
    this.set(cx, { tool: "", machine: ALL, project: "", folder: null });
  }

  /** A new report can have another folder of the project. One of a short period can lack the project, and then its last folders stay. */
  sync() {
    const folders = this.usage.known.folders[this.project];
    if (folders?.length) this.folders = folders;
  }
}
