// The saved numbers for the filters: which ones show and how, why there are none, and the refresh of them.
import { errorMessage } from "../../../../shared/errors.js";
import { readReport, refresh } from "../data/usage.js";
import { SAVED, SAVED_TOOLS } from "../model/numbers.js";

/** @import { Context } from "gpui-kit" */
/** @import { Filter, Report } from "../model/numbers.js" */
/** How Usage groups its rows. @typedef {"project" | "model" | "tool" | "day"} Breakdown */
/** How Work does. @typedef {"project" | "model"} Group */

export class Usage {
  /** What the numbers are for. @type {Filter | null} */
  filter = null;
  /** The numbers of `filter`, or null until they are read. @type {Report | null} */
  report = null;
  /** What the last report says of all projects of its period, also those that `filter` leaves out. @type {Pick<Report, "projects" | "folders" | "refreshed">} */
  known = { projects: [], folders: {}, refreshed: null };
  /** The project of a chosen folder. The totals have no single folders. */
  name = "";
  /** Why the totals cannot answer `filter`. */
  gap = "";
  error = "";
  refreshError = "";
  refreshing = false;
  /** @type {symbol} */
  request = null;
  /** @type {Breakdown} */
  breakdown = "project";
  /** @type {Group} */
  workBy = "project";
  /** The lists that show all their rows. @type {Set<string>} */
  whole = new Set();

  /** @param {(cx: Context) => void} loaded runs after each read */
  constructor(loaded) {
    this.loaded = loaded;
  }

  /** Show the saved numbers, then refresh them once. @param {Context} cx @param {Filter} filter */
  open(cx, filter) {
    cx.spawn(async (cx) => {
      await this.show(cx, filter);
      this.refresh(cx);
    });
  }

  /** @param {Context} cx @param {Filter} filter */
  async show(cx, filter) {
    if (JSON.stringify(filter) === JSON.stringify(this.filter)) return;
    this.filter = filter;
    this.report = null;
    this.gap = "";
    await this.read(cx);
  }

  /** The project that the last report has for a folder, or "". @param {string} path */
  projectOf(path) {
    const { folders } = this.known;
    return Object.keys(folders).find((name) => folders[name].includes(path)) ?? "";
  }

  /** @param {Context} cx */
  async read(cx) {
    const request = this.request = Symbol(), { tool, project, folder } = this.filter;
    const wanted = () => folder ? this.projectOf(folder.path) : project;
    this.error = "";
    try {
      let report = null, gap = "", name = "";
      if (tool && !SAVED.includes(tool)) gap = `Usage is saved for ${SAVED_TOOLS} only.`;
      else if (folder?.machine) gap = `This project is on ${folder.machine}. Usage is saved for this Mac only.`;
      else {
        // Again only if the report has another project for the folder than the one before had.
        do {
          name = wanted();
          report = await readReport(this.filter, name);
          if (this.request !== request) return;
          const { projects, folders, refreshed } = report;
          this.known = { projects, folders, refreshed };
        } while (wanted() && wanted() !== name);
        if (folder && !wanted()) {
          report = null;
          gap = "No usage is saved for this folder in this period.";
        }
      }
      this.report = report;
      this.gap = gap;
      this.name = folder ? name : "";
    } catch (error) {
      if (this.request !== request) return;
      this.error = errorMessage(error);
    }
    this.loaded(cx);
    cx.notify();
  }

  /** @param {Context} cx */
  refresh(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    this.refreshError = "";
    cx.spawn(async (cx) => {
      try {
        await refresh();
        await this.read(cx);
      } catch (error) {
        this.refreshError = errorMessage(error);
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  /** @param {Breakdown} breakdown */
  group(breakdown) {
    this.breakdown = breakdown;
  }

  /** @param {Group} group */
  groupWork(group) {
    this.workBy = group;
  }

  /** All rows of a list, or only the first ones again. @param {string} list */
  toggle(list) {
    if (!this.whole.delete(list)) this.whole.add(list);
  }

  /** Only the first rows of each list. */
  shorten() {
    this.whole.clear();
  }
}
