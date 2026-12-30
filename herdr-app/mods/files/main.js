// The Explorer: the projects of Spaces and all other repos of the user, with a lazy file tree for each one, which
// looks like VS Code's explorer. A clone of Herdr 0.1.21's files mod, under the
// Apache License 2.0 in LICENSE. Its preview is gone: a file opens in its own tab.
import { View, div, svg } from "gpui-kit";
import { Button, Scrollbar, VirtualListScrollHandle, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, notify, openOverlay, panes, props, run, setShared, settings, shared, spaces, theme, window } from "herdr";
import { PINNED, ask } from "../../shared/close.js";
import { Filter } from "../../shared/filter.js";
import { RING, giveKeyboardBack } from "../../shared/focus.js";
import { fileIcon } from "../../shared/icons.js";
import { location } from "../../shared/last-terminal.js";
import { LETTER_COLORS } from "../../shared/git-letters.js";
import { DIRTY, EDITOR, baseName, errorMessage, fileKey, keyPath, openFile, replaceTab } from "../../shared/open.js";
import { panelShown } from "../../shared/panels.js";
import { spacesIcon, tilde, workbenchPath } from "../../shared/paths.js";
import { popupSize } from "../../shared/popup.js";
import { MENU_WIDTH, PopupMenu, menuHeight } from "../../shared/popup-menu.js";
import { reveal } from "../../shared/reveal.js";
import { projectList } from "../../shared/views.js";
import { LiveEdits } from "./live-edits.js";
import { folderOf, menuItems } from "./menu.js";
import { NameDialog, askName } from "./name.js";
import { ProjectTree, holds } from "./project.js";
import { hasEdits, trash, under, within } from "./work.js";

/** @import { AsyncContext, Color, Context, Element, FocusHandle, KeyEvent, MouseMoveEvent } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { Project } from "../../shared/views.js" */
/** @import { Checkouts, File, MenuProps } from "./menu.js" */
/** @import { Made } from "./name.js" */
/** @import { Row, State } from "./project.js" */
/** @typedef {Project["places"][number]} Place */
/** A project with the checkout that shows. @typedef {Project & { place: Place, tree: ProjectTree }} Shown */

const ROW = 22, INDENT = 8, BOX = 16, GAP = 6;
const INSET = 4; // from the panel's edge to a row
const ACTION = 20; // the button of the row under the pointer
const CONTROL = /[\x00-\x1f\x7f]/; // Herdr refuses to drag such a path
const BRANCH = 110; // the widest name of a branch
const SCANS = 2, UNSEEN = 2000; // the closed projects that Git reads at a time, and the wait before the next look at a hidden view
const REPOS_EVERY = 60000; // how often it looks for new and deleted repos

// VS Code's Dark 2026 and Light 2026 themes.
/** @typedef {{ text: Color, hover: Color, selected: Color, selectedText: Color, guide: Color } & Record<State, Color>} Look */
/** @type {Look} */
const DARK = { text: "#bfbfbf", hover: "#FFFFFF14", selected: "#2C2D2E", selectedText: "#ededed", guide: "#58585866", ...LETTER_COLORS.dark, I: "#8C8C8C" };
/** @type {Look} */
const LIGHT = { text: "#202020", hover: "#00000014", selected: "#DADADA99", selectedText: "#202020", guide: "#a9a9a966", ...LETTER_COLORS.light, I: "#8E8E90" };

/** @type {Record<State, string>} */
const FILE_STATE = { M: "Modified", A: "Added", U: "Untracked", D: "Deleted", "!": "Conflicted", I: "Ignored by Git" };
/** @type {Record<State, string>} */
const FOLDER_STATE = { ...FILE_STATE, M: "Contains modified files", A: "Contains added files", U: "Contains untracked files", "!": "Contains conflicts" };
/** @param {number} count */
const changedFiles = (count) => count ? `${count} changed ${count === 1 ? "file" : "files"}` : "";
/** @param {{ path: string, on: string | null }} place */
const placeKey = ({ path, on }) => JSON.stringify([on, path]);
/** @param {Place} place */
const branchOf = ({ branch, label }) => branch || label || "";
/** The repos of `workbench --list repos` as projects. Two with the same name also say their owner. @param {string} tsv @returns {Project[]} */
function reposOf(tsv) {
  const rows = tsv.split("\n").map((line) => line.split("\t")).filter(([key, name, path]) => key && name && path);
  return rows.map(([key, name, path]) => ({
    key, name: rows.some((row) => row[1] === name && row[0] !== key) ? key : name,
    places: [{ path, on: /** @type {null} */ (null), branch: /** @type {null} */ (null), label: baseName(path) }],
  }));
}

export default class RepoFiles extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** The projects in the order of Spaces, then the other repos. @type {Shown[]} */
    this.projects = [];
    /** All repos of the user, also those in Spaces. @type {Project[]} */
    this.repos = [];
    this.reposAt = 0; // when their last read ended, 0 for never
    this.readingRepos = false;
    /** The tree of each checkout, which keeps its open folders. @type {Map<string, ProjectTree>} */
    this.trees = new Map();
    /** The checkout that the person chose for a project. @type {Map<string, string>} */
    this.chosen = new Map();
    /** The key of the project with the focused terminal. @type {string} */
    this.current = "";
    /** The key of the checkout there. @type {string} */
    this.at = "";
    /** The person chose another checkout than that of the focused terminal, which has not moved since. */
    this.override = false;
    /** The project that opened by itself, until the person opens or closes something in it. */
    this.auto = "";
    /** The project to scroll to in the next frame. @type {string} */
    this.goTo = "";
    this.scans = 0;
    this.hiddenUntil = 0;
    this.scroll = VirtualListScrollHandle.new();
    /** The rows of the last render. @type {Row[]} */
    this.rows = [];
    /** The row that the keyboard is on. The path of the project itself is "". */
    this.cursor = { project: "", path: "" };
    /** The key of the row under the pointer. @type {string | null} */
    this.hovered = null;
    this.keyboard = false; // the keyboard moved last, not the pointer: only then its row has a ring
    /** @type {FocusHandle | null} */
    this.focus = null;
    /** Whether the panel had the keyboard when its last popup opened, until the "focus" that Herdr sends after it. @type {boolean | null} */
    this.overlayKeys = null;
    /** What the last press of the pointer asks of a click. */
    this.press = { beside: false, preview: true };
    /** Whether the pointer pressed the button that the next click is for. */
    this.pointer = false;
    if (props()?.menu || props()?.checkouts) {
      this.menu = new PopupMenu(cx, () => menuItems(props()));
      return;
    }
    if (props()?.ask) {
      this.dialog = new NameDialog();
      return;
    }
    this.filter = new Filter({
      name: "files", back: () => this.focus?.focus(),
      lines: {
        choose: () => this.chooseFound(),
        /** @param {string} _key @param {boolean} _focused @param {Context} cx */
        key: (_key, _focused, cx) => { const row = this.rows[this.cursorRow()]; if (row) this.activate(row, cx); return true; },
      },
    });
    this.live = new LiveEdits(this);
    if (checking()) return;
    this.focus = cx.focus_handle();
    this.sync();
    this.tick(cx);
    cx.spawn(async cx => {
      for (;;) {
        this.command(await nextCommand(), cx);
      }
    });
    cx.timer.every(500, cx => {
      this.tick(cx);
      this.live.refresh(cx);
    });
  }

  close() {
    this.filter?.release();
    this.dialog?.input.release();
  }

  /** @param {string} project @param {{ path: string, on: string | null }} place */
  treeOf(project, place) {
    const key = JSON.stringify([project, placeKey(place)]), tree = this.trees.get(key) ?? new ProjectTree(this, project, place.path, place.on);
    this.trees.set(key, tree);
    return tree;
  }

  /** Follows Spaces and the focused terminal: the projects, their checkouts and the one that opens by itself. It reads nothing. */
  sync() {
    const { cwd, on } = location(), list = projectList().filter(({ places }) => places.length);
    const inSpaces = new Set(list.map(({ key }) => key));
    list.push(...this.repos.filter(({ key }) => !inSpaces.has(key)));
    /** @type {{ key: string, place: Place } | null} */
    let here = null;
    for (const { key, places } of cwd ? list : []) for (const place of places) {
      if (place.on === on && within(place.path, cwd) && !(here?.place.path.length >= place.path.length)) here = { key, place };
    }
    if (cwd && !here) {
      const place = { path: cwd, on, branch: /** @type {null} */ (null), label: "" };
      here = { key: `folder ${placeKey(place)}`, place };
      list.push({ key: here.key, name: cwd.split(/[\\/]/).pop() || cwd, places: [place] });
    }
    const at = here ? placeKey(here.place) : "";
    if (at !== this.at) this.override = false;
    this.at = at;
    const before = new Map(this.projects.map(({ key, tree }) => [key, tree]));
    this.projects = list.map((project) => {
      const { key, places } = project, mine = here?.key === key ? here.place : null;
      const chosen = places.find((place) => placeKey(place) === this.chosen.get(key));
      const place = (this.override ? chosen ?? mine : mine ?? chosen) ?? places[0], tree = this.treeOf(key, place), old = before.get(key);
      before.delete(key);
      if (old && old !== tree) {
        if (old.open) tree.start();
        old.stop();
      }
      return { ...project, place, tree };
    });
    for (const tree of before.values()) tree.stop();
    this.arrive(here?.key ?? "");
  }

  /** The project of the focused terminal opens, and the one before closes if it opened the same way. @param {string} key */
  arrive(key) {
    if (key === this.current) return;
    this.projectOf(this.auto)?.tree.stop();
    this.auto = "";
    this.current = this.goTo = key;
    const tree = this.projectOf(key)?.tree;
    if (!tree || tree.open) return;
    tree.start();
    this.auto = key;
  }

  /** @param {string} key */
  projectOf(key) {
    return this.projects.find((project) => project.key === key);
  }

  /** The person opened or closed something in this project, so it does not close by itself. @param {string} project */
  keep(project) {
    if (this.auto === project) this.auto = "";
  }

  /** Reads what is due. @param {Context} cx */
  tick(cx) {
    if (checking()) return;
    for (const { tree } of this.projects) if (tree.open) tree.refreshIfDue(cx);
    this.scanClosed(cx);
  }

  /** Finds all repos. After a failure, the last list stays. @param {Context} cx */
  readRepos(cx) {
    if (checking() || this.readingRepos) return;
    this.readingRepos = true;
    cx.spawn(async cx => {
      const r = await exec(workbenchPath(appHome()), ["--list", "repos"]).catch(/** @returns {null} */ () => null);
      this.readingRepos = false;
      this.reposAt = Date.now();
      if (r?.code !== 0) return;
      const repos = reposOf(r.stdout);
      if (JSON.stringify(repos) === JSON.stringify(this.repos)) return;
      this.repos = repos;
      cx.notify();
    });
  }

  /** What no open tree reads: the list of repos, and the closed projects. @param {Context} cx */
  scanClosed(cx) {
    const now = Date.now();
    if (now < this.hiddenUntil || window()?.active === false) return;
    const due = this.projects.filter(({ tree }) => tree.scanDue(now)).slice(0, SCANS - this.scans);
    const list = !this.readingRepos && now >= this.reposAt + REPOS_EVERY;
    if (!due.length && !list) return;
    // panelShown() reads the whole layout, so call it last and seldom.
    if (!panelShown("files")) {
      this.hiddenUntil = now + UNSEEN;
      return;
    }
    if (list) this.readRepos(cx);
    for (const { tree } of due) {
      this.scans++;
      cx.spawn(async cx => {
        try { await tree.scan(cx); }
        finally {
          this.scans--;
          this.scanClosed(cx);
        }
      });
    }
  }

  // Each redraw draws the whole window, and most refreshes find nothing new.
  changed() {
    const rows = this.visibleRows();
    return rows.length !== this.rows.length || rows.some((row, i) => {
      const old = this.rows[i];
      return row.key !== old.key || row.state !== old.state || row.dir !== old.dir || row.gone !== old.gone || row.real !== old.real || row.label !== old.label
        || row.open !== old.open || row.count !== old.count || row.branch !== old.branch;
    });
  }

  /** Opens or closes a project. @param {Shown} project @param {Context} cx */
  toggleProject({ key, tree }, cx) {
    this.keep(key);
    if (tree.open) tree.stop();
    else {
      tree.start();
      tree.refreshIfDue(cx);
    }
    cx.notify();
  }

  /** Shows a checkout of a project, and opens it if the project is open. @param {{ project: string, path: string, on: string | null }} choice @param {Context} cx */
  choose({ project, path, on }, cx) {
    this.keep(project);
    this.chosen.set(project, placeKey({ path, on }));
    if (project === this.current) this.override = true;
    this.sync();
    this.tick(cx);
    cx.notify();
  }

  /** The checkout with this path, also one that does not show. `root`: how its folder starts the path. @param {string} path @param {string | null} on */
  placeOf(path, on) {
    /** @type {{ project: string, place: Place, tree: ProjectTree, root: string } | null} */
    let best = null;
    for (const { key, places } of this.projects) for (const place of places) if (place.on === on) {
      const tree = this.treeOf(key, place);
      for (const root of [place.path, tree.real]) if (within(root, path) && !(best?.root.length >= root.length)) best = { project: key, place, tree, root };
    }
    return best;
  }

  /** The name of the project that has a file on this computer, or "". @param {string} path */
  projectAt(path) {
    return this.projectOf(this.placeOf(path, null)?.project)?.name ?? "";
  }

  /** Shows and opens the checkout of a tree, and waits for its first list. @param {ProjectTree} tree @param {AsyncContext} cx */
  async openTree(tree, cx) {
    const { project, path, on } = tree;
    this.keep(project);
    if (this.projectOf(project)?.tree !== tree) this.choose({ project, path, on }, cx);
    tree.start();
    tree.refreshIfDue(cx);
    await tree.listed(tree.context, cx);
  }

  /** The file of the active tab, with its real path. `on` is undefined if no project is on its machine. */
  shownFile() {
    const tab = spaces().find(s => s.active)?.tabs.find(t => t.active);
    const editors = panes().filter(p => p.mod === EDITOR && p.name && p.tab === tab?.id);
    const name = (editors.find(p => p.focused) ?? editors[0])?.name;
    if (!name) return null;
    const path = keyPath(name);
    return { path, on: this.projects.map(({ tree }) => tree.on).find(on => name === fileKey(path, on)) };
  }

  /** The place of a file in the active tab, or -1. */
  shownRow(shown = this.shownFile()) {
    return shown ? this.rows.findIndex(row => this.shows(row, shown)) : -1;
  }

  /** Whether the row is that of the file. @param {Row} row @param {{ path: string, on: string | null | undefined } | null} file */
  shows(row, file) {
    return Boolean(file) && !row.dir && !row.kind && row.real === file.path && row.tree.on === file.on;
  }

  // The place of the row that the keyboard is on. If that row is gone, the
  // folder that held it, else its project, the shown file or the current project.
  cursorRow() {
    const { project, path } = this.cursor;
    /** @param {string} project @param {string} path */
    const find = (project, path) => this.rows.findIndex(row => row.tree.project === project && holds(row, path));
    if (project) for (let at = path; ; at = at.slice(0, Math.max(0, at.lastIndexOf("/")))) {
      const found = find(project, at);
      if (found >= 0) return found;
      if (!at) break;
    }
    const shown = this.shownRow();
    return shown >= 0 ? shown : Math.max(0, find(this.current, ""));
  }

  /** @param {Row} row */
  putCursor({ tree, path }) {
    this.cursor = { project: tree.project, path };
  }

  /** @param {number} at @param {Context} cx */
  moveTo(at, cx) {
    this.keyboard = true;
    this.hovered = null; // the rows can scroll away from the pointer
    if (this.rows[at]) {
      this.putCursor(this.rows[at]);
      this.scroll.scroll_to_item(at); // only as far as needed
    }
    cx.notify();
  }

  // Pane navigation gave this panel the keyboard.
  /** @param {Context} cx */
  takeKeyboard(cx) {
    const shown = this.shownRow();
    this.focus.focus();
    this.moveTo(shown >= 0 ? shown : this.cursorRow(), cx);
  }

  /** @param {string} command a name, and for a row of the menu a colon and its JSON @param {AsyncContext} cx */
  command(command, cx) {
    const [, name, arg = "null"] = /^([a-z-]+)(?::(.*))?$/s.exec(command) ?? [];
    /** @type {Record<string, (arg: any, cx: AsyncContext) => unknown>} */
    const commands = {
      "focus": (_arg, cx) => this.focusCommand(cx),
      "reveal": (_arg, cx) => this.revealShown(cx),
      "collapse-all": (_arg, cx) => this.foldAll(cx),
      "filter": (_arg, cx) => this.filter.open ? this.filter.hide(cx) : this.filter.show(cx),
      "checkout": (choice, cx) => this.choose(choice, cx),
      "new-file": (/** @type {File} */ file) => this.askName("file", file),
      "new-folder": (/** @type {File} */ file) => this.askName("folder", file),
      "rename": (/** @type {File} */ file) => this.askName("rename", file),
      "made": (/** @type {Made} */ made, cx) => this.made(made, cx),
      "copy-path": (/** @type {File} */ { path }, cx) => this.copy(path, cx),
      "copy-relative-path": (/** @type {File} */ { relative }, cx) => this.copy(relative, cx),
      "reveal-in-finder": (/** @type {File} */ file) => reveal(file.path, folderOf(file)),
      "trash": (/** @type {File} */ file) => this.askTrash(file),
      "trash-now": (/** @type {File} */ file) => trash(file),
    };
    if (!name || !Object.hasOwn(commands, name)) return;
    // Each one in its own task: a slow one stops no later command.
    cx.spawn(async cx => {
      try { await commands[name](JSON.parse(arg), cx); }
      catch (e) { notify({ level: "error", title: "That did not work", body: errorMessage(e) }); }
    });
  }

  // Pane navigation gave this panel the keyboard, or its popup closed. After a
  // popup that the pointer opened, the keyboard stays where it was.
  /** @param {Context} cx */
  focusCommand(cx) {
    const had = this.overlayKeys;
    this.overlayKeys = null;
    if (had === false) return;
    if (!had) return this.takeKeyboard(cx);
    this.focus.focus();
    this.moveTo(this.cursorRow(), cx);
  }

  /** A click on a button, which can come from the keyboard too. */
  byKeyboard() {
    const { pointer } = this;
    this.pointer = false;
    return !pointer;
  }

  /** @param {MenuProps} what @param {boolean} keys whether the keyboard asks for it */
  openPopup(what, keys) {
    this.overlayKeys = keys;
    openOverlay({ mod: "workbench-files", kind: "popup", ...popupSize(MENU_WIDTH, menuHeight(menuItems(what))), props: what });
  }

  /** The menu of a row, or of its project if it is no file. @param {Row} row @param {boolean} keys as for openPopup */
  openMenu(row, keys) {
    const { tree, kind } = row, checkouts = kind ? this.checkouts(row) : undefined;
    this.openPopup({ menu: kind ? tree.rootFile() : tree.fileOf(row), ...(checkouts ? { checkouts } : {}) }, keys);
  }

  /** The checkouts to choose from, if there are several. @param {Row} row @returns {Checkouts | undefined} */
  checkouts({ tree }) {
    const { key, places, place } = this.projectOf(tree.project);
    if (places.length < 2) return undefined;
    return { project: key, places: places.map((one) => ({ path: one.path, on: one.on, text: [branchOf(one) || baseName(one.path), one.on].filter(Boolean).join(" · "), shown: one === place })) };
  }

  /** @param {import("./work.js").Kind} kind @param {File} file @param {boolean} [keys] as for openMenu */
  askName(kind, file, keys = this.focus.is_focused()) {
    // Unsaved edits belong to the path of their file.
    if (kind === "rename" && hasEdits(file)) {
      notify({ level: "warning", title: `“${baseName(file.path)}” has unsaved edits`, body: "Save them, then rename it.", timeout: 5000 });
      return;
    }
    this.overlayKeys = keys;
    askName(kind, file);
  }

  /** @param {File} file */
  askTrash(file) {
    this.overlayKeys = this.focus.is_focused();
    ask({
      title: `Move “${baseName(file.path)}” to the Trash?`, verb: "Move to Trash",
      detail: file.dir ? "This takes the folder and all that is in it. You can put it back from the Trash." : "You can put it back from the Trash.",
      ends: hasEdits(file) ? [{ line: file.dir ? "A file in it has unsaved edits" : "It has unsaved edits", busy: true, terminal: "" }] : [],
      command: { name: `workbench-files.trash-now:${JSON.stringify(file)}` },
    });
  }

  /** @param {Made} made @param {AsyncContext} cx */
  async made({ kind, file, to }, cx) {
    const { on, space, place } = file;
    const old = kind === "rename" && to !== file.path ? panes().filter(p => p.mod === EDITOR && p.name && within(place, keyPath(p.name)) && p.name === fileKey(keyPath(p.name), on)) : [];
    const found = this.placeOf(to, on);
    if (found) {
      await this.openTree(found.tree, cx);
      await this.reveal(found.tree, to.slice(under(found.root, "").length), cx, true);
    }
    if (kind === "file") await openFile({ path: to, on, space }, cx);
    if (old.length) await this.follow(old, place, under(place.slice(0, place.lastIndexOf("/")), baseName(to)), cx);
  }

  /**
   * Opens the files of a renamed file or folder under the new name. An old tab closes only when the new one
   * is there and the person typed nothing in it since. The new one then takes its place and its pin,
   * and shows only if the old one does: the person can be in another tab, and type there.
   * @param {PaneInfo[]} old @param {string} from @param {string} to @param {AsyncContext} cx
   */
  async follow(old, from, to, cx) {
    for (const { pane, name, tab } of old) {
      const open = () => panes().some(p => p.pane === pane); // the person can close it at any time
      if (!open()) continue;
      const path = to + keyPath(name).slice(from.length), space = spaces().find(s => s.tabs.some(t => t.id === tab));
      await openFile({ path, space: space?.id, quiet: true }, cx);
      const next = panes().find(p => p.mod === EDITOR && p.name === fileKey(path))?.tab;
      if (!next || !open() || /** @type {Record<string, boolean>} */ (shared(DIRTY))?.[name]) continue;
      if (panes().every(p => p.tab !== tab || p.pane === pane)) {
        const { [tab]: pin, ...pins } = /** @type {Record<string, boolean>} */ (shared(PINNED)) ?? {};
        if (pin) setShared(PINNED, { ...pins, [next]: true });
        replaceTab(tab);
        run("tab.move", { id: next, index: spaces().flatMap(s => s.tabs).find(t => t.id === tab).index });
        if (spaces().find(s => s.active)?.tabs.some(t => t.active && t.id === tab)) run("tab.select", { id: next });
      }
      run("pane.close", { pane });
    }
  }

  /** @param {string} text @param {AsyncContext} cx */
  copy(text, cx) {
    cx.write_to_clipboard(text);
    notify({ title: "Path copied", body: text, level: "success", timeout: 2500 });
  }

  /** Closes all folders and all projects. @param {Context} cx */
  foldAll(cx) {
    this.auto = "";
    for (const tree of this.trees.values()) {
      tree.fold();
      tree.stop();
    }
    this.scroll.scroll_to_item(0);
    cx.notify();
  }

  /** Shows the file of the active tab in its project. The keyboard stays where it is. @param {AsyncContext} cx @returns {Promise<void>} */
  async revealShown(cx) {
    const file = this.shownFile(), current = this.projectOf(this.current)?.tree;
    if (!file) return void notify({ title: "No open file to show in the Explorer", body: "Go to the tab of a file first.", timeout: 4000 });
    // The first list says where the folder really is.
    if (current?.open) await current.listed(current.context, cx);
    // Below a link, only an open row says where the file is.
    const row = this.allRows().find(row => this.shows(row, file)), found = row ? null : this.placeOf(file.path, file.on);
    const tree = row?.tree ?? found?.tree;
    if (!tree) return void notify({ title: "No project has this file", body: file.path, timeout: 4000 });
    await this.openTree(tree, cx);
    const { context } = tree;
    if (!await this.reveal(tree, row?.path ?? file.path.slice(under(found.root, "").length), cx) && tree.current(context)) notify({ title: "The Explorer does not list this file", body: "Its folder has too many entries, or it is no longer there.", timeout: 4000 });
  }

  /** Opens the folders above a path and goes to its row. `fresh`: list them again. @param {ProjectTree} tree @param {string} path @param {AsyncContext} cx @param {boolean} [fresh] @returns {Promise<boolean>} whether it has a row */
  async reveal(tree, path, cx, fresh = false) {
    const { filter } = this, { context } = tree, names = path.split("/");
    // The filter could hide the row.
    if (filter.typing) filter.hide(cx);
    else if (filter.open) {
      filter.open = false;
      filter.input.set_value("");
    }
    if (fresh) await tree.loadFolder("", context);
    for (let i = 1; i < names.length && tree.current(context); i++) {
      const folder = names.slice(0, i).join("/"), known = tree.entries.has(folder);
      await tree.unfold(folder, context, cx);
      if (fresh && known) await tree.loadFolder(folder, context);
    }
    if (!context || !tree.current(context)) return false;
    this.rows = this.visibleRows();
    const at = this.rows.findIndex(row => row.tree === tree && holds(row, path));
    if (at >= 0) {
      this.putCursor(this.rows[at]);
      this.scroll.scroll_to_item(at, "center");
    }
    cx.notify();
    return at >= 0;
  }

  // The words of the filter changed: go to the first row that has them.
  chooseFound() {
    if (!this.filter.query()) return;
    this.rows = this.visibleRows();
    const at = this.rows.findIndex(row => this.filter.matches(row.label));
    this.keyboard = true;
    if (at < 0) return;
    this.putCursor(this.rows[at]);
    this.scroll.scroll_to_item(at);
  }

  hasKeyboard() {
    return Boolean(this.focus?.is_focused() || this.filter.typing);
  }

  /** The keys of the list, and of the filter's field. @param {KeyEvent} e @param {Context} cx */
  anyKey(e, cx) {
    this.overlayKeys = null;
    const used = this.filter.key(e, Boolean(this.focus?.is_focused()), cx);
    if (used === "done") cx.stop_propagation();
    else if (!used) this.keyPressed(e, cx);
  }

  // As in VS Code: ← folds or goes to the folder above and then to the project, → unfolds or goes in.
  // Enter opens a file to stay, and Space opens a preview.
  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { rows } = this, at = this.cursorRow(), row = rows[at];
    if (!row) return;
    if (["menu", "shift-f10"].includes(e.keystroke)) {
      this.keyboard = true;
      this.openMenu(row, true);
      cx.stop_propagation();
      return this.moveTo(at, cx);
    }
    const open = this.isOpen(row);
    const page = Math.max(1, Math.floor(this.scroll.viewport_size().height / ROW) - 1);
    let next = at;
    switch (e.keystroke) {
      case "up": next = Math.max(0, at - 1); break;
      case "down": next = Math.min(rows.length - 1, at + 1); break;
      case "pageup": next = Math.max(0, at - page); break;
      case "pagedown": next = Math.min(rows.length - 1, at + page); break;
      case "home": next = 0; break;
      case "end": next = rows.length - 1; break;
      case "left":
        if (open) this.activate(row, cx);
        else if (row.depth) next = rows.findLastIndex(({ depth }, i) => i < at && depth < row.depth);
        break;
      case "right":
        if (row.dir && !open) this.activate(row, cx);
        else if (rows[at + 1]?.depth > row.depth) next++;
        break;
      case "enter": if (!e.is_held) this.activate(row, cx); break;
      case "space": if (!e.is_held) this.activate(row, cx, { preview: true }); break;
      case "cmd-enter": case "ctrl-enter": if (!e.is_held && !row.dir) this.activate(row, cx, { beside: true }); break;
      default: return;
    }
    cx.stop_propagation(); // else the list scrolls too
    this.moveTo(next, cx);
  }

  /** Whether it is a project or a folder that is open. @param {Row} row */
  isOpen({ kind, dir, tree, path }) {
    return kind === "project" ? tree.open : dir && tree.folders.has(path);
  }

  // A click leaves the keyboard in the terminal, as in Spaces. GPUI moves it
  // to the panel, so give it back once the press is over.
  /** @param {Context} cx */
  pointerPressed(cx) {
    this.keyboard = false;
    cx.timer.after(0, () => { if (this.focus?.is_focused()) giveKeyboardBack(); });
  }

  // Herdr does not say when the keyboard leaves, and then the ring must go.
  /** @param {Context} cx */
  watchRing(cx) {
    if (this.watching) return;
    this.watching = true;
    cx.timer.after(80, cx => {
      this.watching = false;
      if (this.keyboard && this.hasKeyboard()) this.watchRing(cx);
      else cx.notify();
    });
  }

  /** @param {Row} row @param {Context} cx @param {{ preview?: boolean, beside?: boolean }} [look] */
  activate({ kind, tree, dir, gone, path }, cx, look = {}) {
    if (kind === "project") this.toggleProject(this.projectOf(tree.project), cx);
    else if (kind === "new") this.askName("file", tree.rootFile(), this.hasKeyboard());
    else if (kind) return;
    else if (dir) {
      this.keep(tree.project);
      tree.toggle(path, cx);
    } else if (!gone) {
      const { on } = tree, { space } = location();
      cx.spawn(cx => openFile({ path: under(tree.path, path), on, space, ...look }, cx));
    }
  }

  /** The frame of a row: its ring, its guides and what a screen reader says. @param {Row} row @param {string} id @param {Look} look @param {{ selected?: boolean, current: boolean, ring: Color | null, about: string, said?: string }} state */
  box({ key, depth }, id, look, { selected = false, current, ring, about, said = about }) {
    const own = h_flex().id(id).role("tree_item").aria_level(depth + 1).aria_selected(selected).accessibility_label(said).tooltip(about)
      .when(current, el => el.aria_active_descendant())
      .size_full().rounded(4).border_1().border_color((current && ring) || "#00000000").pl(INDENT + depth * INDENT - RING).pr((key === this.hovered ? ACTION + 6 : 8) - RING).items_center()
      .when(selected, el => el.bg(look.selected))
      .when(!selected, el => el.hover(s => s.bg(look.hover)));
    // Two projects can have the same file, so the outer ID has the project too.
    return { own, done: () => div().id(key).relative().w_full().h(ROW).px(INSET).child(own)
      // One guide line for each open folder above.
      .children(Array.from({ length: depth }, (_, i) => div().absolute().left(INSET + BOX + i * INDENT).top(0).w(1).h(ROW).bg(look.guide))) };
  }

  // The list draws only the rows on screen, and takes the clicks for them.
  /** @param {Row} row @param {Look} look @param {boolean} selected @param {boolean} current @param {Color | null} ring */
  row(row, look, selected, current, ring) {
    if (row.kind === "project") return this.projectRow(row, look, current, ring);
    if (row.kind) return this.extraRow(row, look, current, ring);
    const { tree, dir, gone, path, label, state } = row, text = selected ? look.selectedText : look.text, color = state ? look[state] : text;
    const open = tree.folders.has(path), icon = dir ? null : fileIcon(baseName(path), look === DARK);
    const full = under(tree.path, path);
    const live = dir || tree.on ? null : this.live.mark(row.real, /** @type {Record<string, Color>} */ (theme()));
    const about = [path.replace(/[\r\n\t]/g, " "), state && (dir ? FOLDER_STATE : FILE_STATE)[state], live?.said].filter(Boolean).join(" · ");
    const { own, done } = this.box(row, `file-${path}`, look, { selected, current, ring, about, said: dir ? `${about}, ${open ? "open" : "closed"}` : about });
    own.when(dir || !gone, el => el.cursor_pointer())
      .when(!gone && !CONTROL.test(full), el => el.drag_paths([full], { on: tree.on }))
      .child(dir
        ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(BOX).ml(3).mr(-3).flex_none().text_color(text)
        // The glyph is 1.5 times the text and hangs 1 px over each side of its box.
        : svg(icon.path).size(BOX + 2).mx(-1).flex_none().text_color(icon.color))
      .child(div().flex_1().min_w(0).ml(GAP).truncate().text_color(color).when(gone, el => el.line_through()).child(label))
      .when(Boolean(live), el => el.child(live.logos().ml(GAP)))
      .when(Boolean(state) && state !== "I", el => el.child(div().ml(GAP).flex_none().text_size(12).font_semibold().text_color(color).child(state)));
    return done();
  }

  /** @param {Row} row @param {Look} look @param {boolean} current @param {Color | null} ring */
  projectRow(row, look, current, ring) {
    const { tree, label, state, branch, count, open } = row, full = tree.path, color = state ? look[state] : look.text;
    const changes = [changedFiles(count), state && FOLDER_STATE[state]], choose = this.hovered === row.key && this.projectOf(tree.project).places.length > 1;
    const { own, done } = this.box(row, "project", look, {
      current, ring, about: [tree.on ? full : tilde(full, home()), tree.on, branch, ...changes].filter(Boolean).join(" · "),
      said: [label, branch, tree.on, ...changes, open ? "open" : "closed"].filter(Boolean).join(", "),
    });
    own.cursor_pointer().when(!CONTROL.test(full), el => el.drag_paths([full], { on: tree.on }))
      .child(svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(BOX).ml(3).mr(-3).flex_none().text_color(look.text))
      .child(div().flex_1().min_w(0).ml(GAP).truncate().font_semibold().text_color(color).child(label))
      // The button over the list has this place while the pointer is here.
      .when(Boolean(branch), el => el.child(this.branchName(row).ml(GAP).when(choose, el => el.opacity(0))))
      .when(count > 0, el => el.child(this.changeCount(row, look)));
    return done();
  }

  /** The branch at the right of a project, with a sign if it has more checkouts. @param {Row} row */
  branchName({ tree, branch }) {
    const t = /** @type {Record<string, Color>} */ (theme());
    return h_flex().flex_none().items_center().gap(2).text_size(12).text_color(t.dim)
      .child(div().max_w(BRANCH).truncate().child(branch))
      .when(this.projectOf(tree.project).places.length > 1, el => el.child(svg("mods/workspace-chrome/chevron-down.svg").size(10).flex_none().text_color(t.dim)));
  }

  /** @param {Row} row @param {Look} look */
  changeCount({ state, count }, look) {
    return div().ml(GAP).flex_none().text_size(12).font_semibold().text_color(state ? look[state] : look.text).child(String(count));
  }

  /** A message in the tree of a project, or the way to a first file. @param {Row} row @param {Look} look @param {boolean} current @param {Color | null} ring */
  extraRow(row, look, current, ring) {
    const t = /** @type {Record<string, Color>} */ (theme()), { kind, label } = row, { own, done } = this.box(row, `${kind}-${label}`, look, { current, ring, about: label });
    own.when(kind === "new", el => el.cursor_pointer().child(svg("mods/workspace-chrome/plus.svg").size(12).mx(2).flex_none().text_color(look.text)))
      .child(div().flex_1().min_w(0).ml(kind === "new" ? GAP : 3).truncate().text_color(kind === "new" ? look.text : t.muted).child(label.replace(/[\r\n\t]+/g, " ")));
    return done();
  }

  // A row of a virtual list cannot have a handler, so the button of the row under the pointer is drawn over the list, as in Git.
  /** @param {MouseMoveEvent} e @param {Context} cx */
  pointerMoved({ local_position: at, bounds }, cx) {
    const zoom = Number(settings().zoom) || 1, over = at && bounds && at.x >= 0 && at.y >= 0 && at.x < bounds.width && at.y < bounds.height;
    const hovered = over ? this.rows[Math.floor((at.y / zoom + this.scroll.offset().y) / ROW)]?.key ?? null : null;
    if (hovered === this.hovered) return;
    this.hovered = hovered;
    cx.notify();
  }

  /** The menu of a right-click, for a click on the row under the pointer. @param {Record<string, Color>} t @returns {Element | null} */
  rowButton(t) {
    const at = this.rows.findIndex(row => row.key === this.hovered), row = this.rows[at];
    if (!row || (row.kind && row.kind !== "project")) return null;
    const said = `Actions for ${(row.kind ? row.label : baseName(row.path)).replace(CONTROL, " ")}`;
    // Shift F10 opens the same menu, so Tab need not stop at a button that comes and goes.
    return Button.new("files-row-menu").tab_stop(false).absolute().right(INSET + 2).top(at * ROW + (ROW - ACTION) / 2 - this.scroll.offset().y).flex().items_center().justify_center().size(ACTION).rounded(4)
      .cursor_pointer().text_color(t.foreground).tooltip(said).accessibility_label(said).hover(s => s.bg(t.hover)).focus(s => s.bg(t.selected))
      .on_mouse_down("left", (_e, cx) => { this.pointer = true; this.pointerPressed(cx); cx.stop_propagation(); }) // the row below must not get the click
      .on_click(() => {
        this.putCursor(row);
        this.openMenu(row, this.byKeyboard());
      }).child(svg(spacesIcon("ellipsis")).size(13).flex_none());
  }

  /** The button on the branch of the project under the pointer, which shows its other checkouts. It covers the branch in the row. @param {Record<string, Color>} t @param {Look} look @returns {Element | null} */
  branchButton(t, look) {
    const at = this.rows.findIndex(row => row.key === this.hovered), row = this.rows[at];
    const checkouts = row?.kind === "project" && row.branch ? this.checkouts(row) : undefined;
    if (!checkouts) return null;
    const said = `${row.branch}. Choose the checkout of ${row.label}`;
    // The menu of the row has the same choice for the keyboard.
    return h_flex().absolute().right(INSET + ACTION + 6).top(at * ROW - this.scroll.offset().y).h(ROW).items_center()
      .child(Button.new("files-branch").tab_stop(false).flex().items_center().h(ACTION - 2).rounded(4).cursor_pointer().tooltip(said).accessibility_label(said)
        .hover(s => s.bg(t.hover)).focus(s => s.bg(t.selected))
        .on_mouse_down("left", (_e, cx) => { this.pointer = true; this.pointerPressed(cx); cx.stop_propagation(); }) // the row below must not get the click
        .on_click(() => {
          this.putCursor(row);
          this.openPopup({ checkouts }, this.byKeyboard());
        }).child(this.branchName(row)))
      // As wide as the number in the row, which stays visible.
      .when(row.count > 0, el => el.child(this.changeCount(row, look).opacity(0)));
  }

  /** The projects, each with its tree below. @param {boolean} notes whether the messages show too */
  allRows(notes = false) {
    return this.projects.flatMap(({ name, place, tree }) => {
      /** @type {Row} */
      const row = {
        key: tree.keyOf(""), tree, kind: "project", depth: 0, dir: true, repo: false, gone: false, top: "", path: "", real: tree.path,
        label: name.replace(/[\r\n\t]/g, " "), state: tree.letter, open: tree.open, branch: branchOf(place) === name && !place.branch ? "" : branchOf(place), count: tree.count,
      };
      return [row, ...tree.rows(notes)];
    });
  }

  /** The rows that the filter leaves: each match and the folders above it. */
  visibleRows() {
    const query = this.filter.query(), rows = this.allRows(!query);
    if (!query) return rows;
    let above = 0;
    return rows.reverse().filter(row => {
      const keep = row.depth < above || this.filter.matches(row.label);
      if (keep) above = row.depth;
      return keep;
    }).reverse();
  }

  /** What the view shows without rows. It has the ring of the keyboard. @param {Record<string, Color>} t @param {Color | null} ring */
  emptyList(t, ring) {
    const [title, more] = this.filter.query() ? [this.filter.nothing(), "It looks only in open projects and folders."] : ["No projects yet", "Start a session with + and its files show here."];
    return v_flex().size_full().p(14 - RING).gap(4).rounded(4).border_1().border_color(ring ?? "#00000000").text_size(13).text_color(t.dim)
      .child(div().text_color(t.foreground).child(title)).child(more);
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.menu) return this.menu.render();
    if (this.dialog) return this.dialog.render();
    this.sync();
    for (const { tree } of this.projects) tree.readFirst(cx);
    // The first list comes with the draw, also in a window that is not active.
    if (!this.reposAt && panelShown("files")) this.readRepos(cx);
    this.tick(cx);
    const t = /** @type {Record<string, Color>} */ (theme()), rows = this.rows = this.visibleRows();
    if (this.goTo) {
      const at = rows.findIndex(row => row.kind === "project" && row.tree.project === this.goTo);
      if (at >= 0) this.scroll.scroll_to_item(at);
      this.goTo = "";
    }
    const look = settings().dark ? DARK : LIGHT, shown = this.shownFile(), current = this.cursorRow();
    const ring = this.keyboard && this.hasKeyboard() ? t.accent : null;
    if (ring) this.watchRing(cx);
    const action = this.rowButton(t), branch = this.branchButton(t, look), live = this.live.draw(t, look === DARK);
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      // After a press that ended outside its button, a key such as Tab comes before the next click from the keyboard.
      .on_key_up(() => { this.pointer = false; })
      .when(this.filter.open, el => el.child(div().id("files-filter").flex_none().on_key_down((e, cx) => this.anyKey(e, cx)).child(this.filter.field(t))))
      .when(Boolean(live), el => el.child(live))
      .child(div().id("files-tree").role("tree").accessibility_label("Explorer. Shift F10 opens the menu of a row").relative().flex_1().min_h(0).overflow_hidden()
        .when(Boolean(this.focus), el => el.track_focus(this.focus)).tab_index(0)
        .on_key_down((e, cx) => this.anyKey(e, cx))
        .on_window_mouse_move((e, cx) => this.pointerMoved(e, cx))
        .on_scroll_wheel((_e, cx) => { if (this.hovered !== null) { this.hovered = null; cx.notify(); } })
        // The key down for Tab into this panel went to the previous view.
        .on_key_up((e, cx) => { if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.moveTo(this.cursorRow(), cx); })
        .on_mouse_down("left", (e, cx) => {
          this.overlayKeys = null;
          // As in VS Code, a double-click keeps the file open and Option opens it to the side.
          this.press = { beside: Boolean(e.modifiers?.alt), preview: !(e.click_count > 1) };
          this.pointerPressed(cx);
        })
        .on_mouse_down("right", (_e, cx) => this.pointerPressed(cx))
        .when(!rows.length, el => el.child(this.emptyList(t, ring)))
        .when(rows.length > 0, el => el.child(v_virtual_list("files-rows", rows.length, ROW, i => rows[i].key, ({ start, end }) =>
          rows.slice(start, end).map((row, i) => this.row(row, look, this.shows(row, shown), start + i === current, ring)))
          .size_full().track_scroll(this.scroll)
          .on_item_click((key, cx) => {
            const row = this.rows.find(row => row.key === key);
            if (!row) return;
            this.putCursor(row);
            this.activate(row, cx, this.press);
          })
          .on_item_secondary_click(key => {
            const row = this.rows.find(row => row.key === key);
            if (!row) return;
            this.putCursor(row);
            this.openMenu(row, false);
          })))
        .when(Boolean(branch), el => el.child(branch))
        .when(Boolean(action), el => el.child(action))
        .child(Scrollbar.vertical("files-rows").viewport_from_layout().absolute().inset_0()));
  }
}
