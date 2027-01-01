// The rows of the Explorer, the one that the keyboard is on, and that of the file in the active tab.
import { VirtualListScrollHandle } from "gpui-base";
import { notify, panes, spaces } from "herdr";
import { EDITOR, fileKey, keyPath } from "../../../shared/window/files/key.js";
import { under } from "../model/paths.js";
import { holds } from "./project.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { FileFilter } from "./filter.js" */
/** @import { ProjectTree, Row } from "./project.js" */
/** @import { Projects } from "./projects.js" */
/** A file with its real path. `on` is undefined if no project is on its machine. @typedef {{ path: string, on: string | null | undefined }} ShownFile */

export class FileList {
  scroll = VirtualListScrollHandle.new();
  /** The rows of the last draw. @type {Row[]} */
  rows = [];
  /** The row that the keyboard is on. The path of the project itself is "". */
  cursor = { project: "", path: "" };

  /** @param {Projects} projects @param {FileFilter} filter */
  constructor(projects, filter) {
    this.projects = projects;
    this.filter = filter;
  }

  read() {
    return this.rows = this.filter.rows(this.projects);
  }

  // Each redraw draws the whole window, and most refreshes find nothing new.
  changed() {
    const rows = this.filter.rows(this.projects);
    return rows.length !== this.rows.length || rows.some((row, i) => {
      const old = this.rows[i];
      return row.key !== old.key || row.state !== old.state || row.dir !== old.dir || row.gone !== old.gone || row.real !== old.real || row.label !== old.label
        || row.open !== old.open || row.count !== old.count || row.branch !== old.branch || row.about !== old.about;
    });
  }

  /** The file of the active tab. @returns {ShownFile | null} */
  shownFile() {
    const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active);
    const editors = panes().filter((p) => p.mod === EDITOR && p.name && p.tab === tab?.id);
    const name = (editors.find((p) => p.focused) ?? editors[0])?.name;
    if (!name) return null;
    const path = keyPath(name);
    return { path, on: this.projects.list.map(({ tree }) => tree.on).find((on) => name === fileKey(path, on)) };
  }

  /** Whether the row is that of the file. @param {Row} row @param {ShownFile | null} file */
  shows(row, file) {
    return Boolean(file) && !row.dir && !row.kind && row.real === file.path && row.tree.on === file.on;
  }

  /** The place of the file in the active tab, or -1. */
  shownRow() {
    const shown = this.shownFile();
    return shown ? this.rows.findIndex((row) => this.shows(row, shown)) : -1;
  }

  // The place of the row that the keyboard is on. If that row is gone, the
  // folder that held it, else its project, the shown file or the current project.
  cursorRow() {
    const { project, path } = this.cursor;
    /** @param {string} project @param {string} path */
    const find = (project, path) => this.rows.findIndex((row) => row.tree.project === project && holds(row, path));
    if (project) for (let at = path; ; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) {
      const found = find(project, at);
      if (found >= 0) return found;
      if (!at) break;
    }
    const shown = this.shownRow();
    return shown >= 0 ? shown : Math.max(0, find(this.projects.current, ""));
  }

  /** @param {Row} row */
  put({ tree, path }) {
    this.cursor = { project: tree.project, path };
  }

  /** The keyboard goes to the row at this place, if there is one. @param {number} at */
  goTo(at) {
    if (!this.rows[at]) return;
    this.put(this.rows[at]);
    this.scroll.scroll_to_item(at); // only as far as needed
  }

  /** The first row that has the words of the filter. */
  goToFound() {
    this.goTo(this.read().findIndex((row) => this.filter.matches(row.label)));
  }

  /** Shows the file of the active tab in its project. The keyboard stays where it is. @param {AsyncContext} cx @returns {Promise<void>} */
  async revealShown(cx) {
    const { projects } = this, file = this.shownFile(), here = projects.here();
    if (!file) return void notify({ title: "No open file to show in the Explorer", body: "Go to the tab of a file first.", timeout: 4000 });
    // The first list says where the folder really is.
    if (here?.open) await here.listed(here.context, cx);
    // Below a link, only an open row says where the file is.
    const row = projects.rows(false).find((row) => this.shows(row, file)), found = row ? null : projects.find(file.path, file.on);
    const tree = row?.tree ?? found?.tree;
    if (!tree) return void notify({ title: "No project has this file", body: file.path, timeout: 4000 });
    await projects.open(tree, cx);
    const { context } = tree;
    if (!await this.reveal(tree, row?.path ?? file.path.slice(under(found.root, "").length), cx) && tree.current(context)) notify({ title: "The Explorer does not list this file", body: "Its folder has too many entries, or it is no longer there.", timeout: 4000 });
  }

  /** Opens the folders above a path and goes to its row. `fresh`: list them again. @param {ProjectTree} tree @param {string} path @param {AsyncContext} cx @param {boolean} [fresh] @returns {Promise<boolean>} whether it has a row */
  async reveal(tree, path, cx, fresh = false) {
    this.filter.makeWay(cx);
    if (!await tree.openTo(path, cx, fresh)) return false;
    const at = this.read().findIndex((row) => row.tree === tree && holds(row, path));
    if (at >= 0) {
      this.put(this.rows[at]);
      this.scroll.scroll_to_item(at, "center");
    }
    cx.notify();
    return at >= 0;
  }
}
