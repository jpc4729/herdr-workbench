// The Explorer: the projects of Spaces and all other repos of the user, with a lazy file tree for each one, which
// looks like VS Code's explorer. A clone of Herdr 0.1.21's files mod, under the
// Apache License 2.0 in LICENSE. Its preview is gone: a file opens in its own tab.
import { View, div } from "gpui-kit";
import { Scrollbar, VirtualListScrollHandle, v_flex, v_virtual_list } from "gpui-base";
import { checking, nextCommand, notify, panes, props, settings, spaces, theme } from "herdr";
import { copyText } from "../../shared/copy.js";
import { location } from "../../shared/sessions/last-terminal.js";
import { RING, giveKeyboardBack } from "../../shared/ui/focus.js";
import { CLEAR, TEXT } from "../../shared/ui/look.js";
import { PopupMenu } from "../../shared/ui/menu.js";
import { stateNote } from "../../shared/ui/state.js";
import { EDITOR, errorMessage, fileKey, keyPath, openFile } from "../../shared/window/open.js";
import { reveal } from "../../shared/window/reveal.js";
import { shareFilesFilter } from "../../shared/window/views.js";
import { FileActions } from "./actions.js";
import { FileFilter } from "./filter.js";
import { LiveEdits } from "./live-edits.js";
import { folderOf, menuItems } from "./menu.js";
import { NameDialog } from "./name.js";
import { Pointer } from "./pointer.js";
import { holds } from "./project.js";
import { Projects } from "./projects.js";
import { DARK, INSET, LIGHT, ROW, drawRow } from "./rows.js";
import { trash, under } from "./work.js";

/** @import { AsyncContext, Color, Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { File } from "./menu.js" */
/** @import { Made } from "./name.js" */
/** @import { ProjectTree, Row } from "./project.js" */
/** @import { Scene } from "./rows.js" */
/** A file with its real path. `on` is undefined if no project is on its machine. @typedef {{ path: string, on: string | null | undefined }} ShownFile */

/** The title of a notice when a command fails. @type {Record<string, string>} */
const FAILED = { "trash-now": "Cannot move it to the Trash", "reveal-in-finder": "Cannot show it in the file manager", "made": "Cannot show the new file" };

export default class RepoFiles extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { menu, checkouts, caption, ask } = props() ?? {};
    if (menu || checkouts) {
      this.menu = new PopupMenu(cx, () => menuItems(props()), caption);
      return;
    }
    if (ask) {
      this.dialog = new NameDialog();
      return;
    }
    this.projects = new Projects(this);
    this.actions = new FileActions(this);
    this.scroll = VirtualListScrollHandle.new();
    /** The rows of the last render. @type {Row[]} */
    this.rows = [];
    /** The row that the keyboard is on. The path of the project itself is "". */
    this.cursor = { project: "", path: "" };
    this.pointer = new Pointer(this);
    this.live = new LiveEdits({ projectAt: (path) => this.projects.nameAt(path), pointer: this.pointer });
    this.keyboard = false; // the keyboard moved last, not the pointer: only then its row has a ring
    /** @type {FocusHandle | null} */
    this.focus = null;
    /** Whether the panel had the keyboard when its last popup opened, until the "focus" that Herdr sends after it. @type {boolean | null} */
    this.overlayKeys = null;
    /** What the last press of the pointer asks of a click. */
    this.press = { beside: false, preview: true };
    this.filter = new FileFilter({
      back: () => this.focus?.focus(), found: () => this.chooseFound(),
      press: (cx) => { const row = this.rows[this.cursorRow()]; if (row) this.activate(row, cx); },
    });
    if (checking()) return;
    shareFilesFilter(false); // an earlier copy of this panel can have ended with an open one
    this.focus = cx.focus_handle();
    this.projects.sync();
    this.projects.tick(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
      }
    });
    cx.timer.every(500, (cx) => {
      this.projects.tick(cx);
      this.live.refresh(cx);
    });
  }

  close() {
    this.filter?.release();
    this.dialog?.input.release();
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

  /** @param {string} command a name, and for a row of the menu a colon and its JSON @param {AsyncContext} cx */
  command(command, cx) {
    const [, name, arg = "null"] = /^([a-z-]+)(?::(.*))?$/s.exec(command) ?? [], { actions, projects } = this;
    /** @type {Record<string, (arg: any, cx: AsyncContext) => unknown>} */
    const commands = {
      "focus": (_arg, cx) => this.focusCommand(cx),
      "reveal": (_arg, cx) => this.revealShown(cx),
      "collapse-all": (_arg, cx) => this.foldAll(cx),
      "filter": (_arg, cx) => this.filter.open ? this.filter.hide(cx) : this.filter.show(cx),
      "checkout": (choice, cx) => projects.choose(choice, cx),
      "new-file": (/** @type {File} */ file) => actions.askName("file", file),
      "new-folder": (/** @type {File} */ file) => actions.askName("folder", file),
      "rename": (/** @type {File} */ file) => actions.askName("rename", file),
      "made": (/** @type {Made} */ made, cx) => actions.made(made, cx),
      "copy-path": (/** @type {File} */ { path }, cx) => copyText(cx, "path", path),
      "copy-relative-path": (/** @type {File} */ { relative }, cx) => copyText(cx, "path", relative),
      "reveal-in-finder": (/** @type {File} */ file) => reveal(file.path, folderOf(file)),
      "trash": (/** @type {File} */ file) => actions.askTrash(file),
      "trash-now": (/** @type {File} */ file) => trash(file),
    };
    if (!name || !Object.hasOwn(commands, name)) return;
    // Each one in its own task: a slow one stops no later command.
    cx.spawn(async (cx) => {
      try { await commands[name](JSON.parse(arg), cx); }
      catch (e) { notify({ level: "error", title: FAILED[name] ?? "That did not work", body: errorMessage(e) }); }
    });
  }

  /** Closes all folders and all projects. @param {Context} cx */
  foldAll(cx) {
    this.projects.foldAll();
    this.scroll.scroll_to_item(0);
    cx.notify();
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
  putCursor({ tree, path }) {
    this.cursor = { project: tree.project, path };
  }

  /** @param {number} at @param {Context} cx */
  moveTo(at, cx) {
    this.keyboard = true;
    this.pointer.row = null; // the rows can scroll away from it
    if (this.rows[at]) {
      this.putCursor(this.rows[at]);
      this.scroll.scroll_to_item(at); // only as far as needed
    }
    cx.notify();
  }

  // Pane navigation gave this panel the keyboard, or its popup closed. After a
  // popup that the pointer opened, the keyboard stays where it was.
  /** @param {Context} cx */
  focusCommand(cx) {
    const had = this.overlayKeys, shown = had ? -1 : this.shownRow();
    this.overlayKeys = null;
    if (had === false) return;
    this.focus.focus();
    this.moveTo(shown >= 0 ? shown : this.cursorRow(), cx);
  }

  /** Before a popup or dialog of this panel. @param {boolean} keys */
  overlayOpens(keys) {
    this.overlayKeys = keys;
  }

  /** @param {{ height: number }} size */
  below({ height }) {
    return this.pointer.below(this.cursorRow(), height);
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
    this.rows = this.filter.rows(this.projects);
    const at = this.rows.findIndex((row) => row.tree === tree && holds(row, path));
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
    this.rows = this.filter.rows(this.projects);
    const at = this.rows.findIndex((row) => this.filter.matches(row.label));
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
      cx.stop_propagation();
      this.moveTo(at, cx); // first, because the menu opens at the row
      return this.actions.openMenu(row, true);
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

  /** The color of the ring, or null while the keyboard is elsewhere. The row of an open menu keeps it. @param {Theme} t @param {Context} cx */
  ring(t, cx) {
    if (!this.keyboard || !(this.hasKeyboard() || this.overlayKeys)) return null;
    this.watchRing(cx);
    return t.accent;
  }

  // Herdr does not say when the keyboard leaves, and then the ring must go.
  /** @param {Context} cx */
  watchRing(cx) {
    if (this.watching) return;
    this.watching = true;
    cx.timer.after(80, (cx) => {
      this.watching = false;
      if (this.keyboard && (this.hasKeyboard() || this.overlayKeys)) this.watchRing(cx);
      else cx.notify();
    });
  }

  /** @param {Row} row @param {Context} cx @param {{ preview?: boolean, beside?: boolean }} [look] */
  activate({ kind, tree, dir, gone, path }, cx, look = {}) {
    if (kind === "project") this.projects.toggle(tree.project, cx);
    else if (kind === "new") this.actions.askName("file", tree.rootFile());
    else if (kind) return;
    else if (dir) {
      this.projects.keep(tree.project);
      tree.toggle(path, cx);
    } else if (!gone) {
      const { on } = tree, { space } = location();
      cx.spawn((cx) => openFile({ path: under(tree.path, path), on, space, ...look }, cx));
    }
  }

  /** A click on a button over a row. @param {Row} row @param {"menu" | "checkouts"} what @param {boolean} keys */
  chosen(row, what, keys) {
    this.putCursor(row);
    if (what === "menu") this.actions.openMenu(row, keys);
    else this.actions.openCheckouts(row, keys);
  }

  // The list draws only the rows on screen, and takes the clicks for them.
  /** @param {Row} row @param {Scene} scene @param {ShownFile | null} shown @param {boolean} current */
  row(row, scene, shown, current) {
    return drawRow(row, scene, { selected: this.shows(row, shown), current });
  }

  /** @param {Scene} scene */
  list(scene) {
    const { rows } = this, shown = this.shownFile(), current = this.cursorRow();
    return v_virtual_list("files-rows", rows.length, ROW, (i) => rows[i].key, ({ start, end }) => rows.slice(start, end).map((row, i) => this.row(row, scene, shown, start + i === current)))
      .size_full().track_scroll(this.scroll)
      .on_item_click((key, cx) => {
        const row = this.rows.find((row) => row.key === key);
        if (!row) return;
        this.putCursor(row);
        this.activate(row, cx, this.press);
      })
      .on_item_secondary_click((key) => {
        const row = this.rows.find((row) => row.key === key);
        if (!row) return;
        this.putCursor(row);
        this.actions.openMenu(row, false);
      });
  }

  /** Without rows. It has the ring of the keyboard. @param {Theme} t @param {Color | null} ring */
  empty(t, ring) {
    return div().size_full().p(INSET * 2 - RING).rounded(4).border_1().border_color(ring ?? CLEAR).child(stateNote(this.filter.empty(), t));
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.menu) return this.menu.render();
    if (this.dialog) return this.dialog.render();
    const { projects, filter } = this;
    projects.readFirst(cx);
    const rows = this.rows = filter.rows(projects), t = /** @type {Theme} */ (theme()), look = settings().dark ? DARK : LIGHT, ring = this.ring(t, cx);
    if (projects.goTo) {
      const at = rows.findIndex((row) => row.kind === "project" && row.tree.project === projects.goTo);
      if (at >= 0) this.scroll.scroll_to_item(at);
      projects.goTo = "";
    }
    const live = this.live.draw(t, look.dark);
    /** @type {Scene} */
    const scene = { t, look, ring, hovered: this.pointer.row, live: this.live, several: ({ tree }) => projects.get(tree.project).places.length > 1 };
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      // After a press that ended outside its button, a key such as Tab comes before the next click from the keyboard.
      .on_key_up(() => { this.pointer.pressed = false; })
      .when(filter.open, (el) => el.child(div().id("files-filter").flex_none().on_key_down((e, cx) => this.anyKey(e, cx)).child(filter.field(t).mx(INSET))))
      .when(Boolean(live), (el) => el.child(live))
      .child(div().id("files-tree").role("tree").accessibility_label("Explorer. Shift F10 opens the menu of a row").relative().flex_1().min_h(0).overflow_hidden()
        .when(Boolean(this.focus), (el) => el.track_focus(this.focus)).tab_index(0)
        .on_key_down((e, cx) => this.anyKey(e, cx))
        .on_window_mouse_move((e, cx) => this.pointer.moved(e, cx))
        .on_scroll_wheel((_e, cx) => this.pointer.goTo(null, cx))
        // The key down for Tab into this panel went to the previous view.
        .on_key_up((e, cx) => { if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.moveTo(this.cursorRow(), cx); })
        .on_mouse_down("left", (e, cx) => {
          this.overlayKeys = null;
          // As in VS Code, a double-click keeps the file open and Option opens it beside the terminal.
          this.press = { beside: Boolean(e.modifiers?.alt), preview: !(e.click_count > 1) };
          this.pointerPressed(cx);
        })
        .on_mouse_down("right", (_e, cx) => this.pointerPressed(cx))
        .child(rows.length ? this.list(scene) : this.empty(t, ring))
        .children(this.pointer.buttons(scene))
        .child(Scrollbar.vertical("files-rows").viewport_from_layout().absolute().inset_0()));
  }
}
