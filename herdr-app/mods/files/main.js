// The Explorer: the projects of Spaces and all other repos of the user, with a lazy file tree for each one, which
// looks like VS Code's explorer. A clone of Herdr 0.1.21's files mod, under the
// Apache License 2.0 in LICENSE. Its preview is gone: a file opens in its own tab.
import { View, div } from "gpui-kit";
import { Scrollbar, v_flex, v_virtual_list } from "gpui-base";
import { checking, nextCommand, notify, openOverlay, props, settings, theme } from "herdr";
import { copyText } from "../../shared/window/copy.js";
import { errorMessage } from "../../shared/errors.js";
import { location } from "../../shared/window/last-terminal.js";
import { RING, giveKeyboardBack, RingWatch } from "../../shared/ui/keyboard.js";
import { CLEAR, TEXT } from "../../shared/ui/look.js";
import { PopupMenu, menuSize } from "../../shared/ui/layout/menu.js";
import { stateNote } from "../../shared/ui/layout/state.js";
import { baseName } from "../../shared/paths.js";
import { openFile } from "../../shared/window/files/open.js";
import { reveal } from "../../shared/window/files/outside.js";
import { shareFilesFilter } from "../../shared/window/layout/views.js";
import { folderOf, under } from "./model/paths.js";
import { FileActions } from "./state/actions.js";
import { FileFilter } from "./state/filter.js";
import { FileList } from "./state/rows.js";
import { LiveEdits } from "./state/live-edits.js";
import { NameDialog } from "./state/name.js";
import { INSET, Pointer, ROW } from "./state/pointer.js";
import { Projects } from "./state/projects.js";
import { liveEdits } from "./view/live-edits.js";
import { menuItems } from "./view/menu.js";
import { nameDialog } from "./view/name.js";
import { DARK, LIGHT, drawRow, nothing, overButtons } from "./view/rows.js";

/** @import { AsyncContext, Color, Context, FocusHandle, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { File } from "./model/paths.js" */
/** @import { ShownFile } from "./state/rows.js" */
/** @import { Made } from "./state/name.js" */
/** @import { Row } from "./state/project.js" */
/** @import { MenuProps } from "./view/menu.js" */
/** @import { Scene } from "./view/rows.js" */

/** The title of a notice when a command fails. @type {Record<string, string>} */
const FAILED = { "trash-now": "Cannot move it to the Trash", "reveal-in-finder": "Cannot show it in the file manager", "made": "Cannot show the new file" };

export default class Files extends View {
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
    this.projects = new Projects({ changed: /** @returns {boolean} */ () => this.files.changed() });
    this.filter = new FileFilter({
      back: () => this.focus?.focus(), found: () => this.chooseFound(),
      press: (cx) => { const row = this.files.rows[this.files.cursorRow()]; if (row) this.activate(row, cx); },
    });
    this.files = new FileList(this.projects, this.filter);
    this.actions = new FileActions({ projects: this.projects, list: this.files, opens: () => { this.overlayKeys = this.hasKeyboard(); } });
    this.pointer = new Pointer(this.files);
    this.live = new LiveEdits();
    this.keyboard = false; // the keyboard moved last, not the pointer: only then its row has a ring
    this.ringWatch = new RingWatch();
    /** @type {FocusHandle | null} */
    this.focus = null;
    /** Whether the panel had the keyboard when its last popup opened, until the "focus" that Herdr sends after it. @type {boolean | null} */
    this.overlayKeys = null;
    /** What the last press of the pointer asks of a click. */
    this.press = { beside: false, preview: true };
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

  /** @param {string} command a name, and for a row of the menu a colon and its JSON @param {AsyncContext} cx */
  command(command, cx) {
    const [, name, arg = "null"] = /^([a-z-]+)(?::(.*))?$/s.exec(command) ?? [], { actions, projects } = this;
    /** @type {Record<string, (arg: any, cx: AsyncContext) => unknown>} */
    const commands = {
      "focus": (_arg, cx) => this.focusCommand(cx),
      "reveal": (_arg, cx) => this.files.revealShown(cx),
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
      "trash-now": (/** @type {File} */ file) => actions.trash(file),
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
    this.files.scroll.scroll_to_item(0);
    cx.notify();
  }

  /** @param {number} at @param {Context} cx */
  moveTo(at, cx) {
    this.keyboard = true;
    this.pointer.goTo(null, cx); // the rows can scroll away from it
    this.files.goTo(at);
    cx.notify();
  }

  /** Pane navigation gave this panel the keyboard, or its popup closed. After a popup that the pointer opened, the keyboard stays where it was. @param {Context} cx */
  focusCommand(cx) {
    const had = this.overlayKeys, shown = had ? -1 : this.files.shownRow();
    this.overlayKeys = null;
    if (had === false) return;
    this.focus.focus();
    this.moveTo(shown >= 0 ? shown : this.files.cursorRow(), cx);
  }

  // The words of the filter changed: go to the first row that has them.
  chooseFound() {
    if (!this.filter.query()) return;
    this.keyboard = true;
    this.files.goToFound();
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

  /** As in VS Code: ← folds or goes to the folder above and then to the project, → unfolds or goes in. Enter opens a file to stay, and Space opens a preview. @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { rows, scroll } = this.files, at = this.files.cursorRow(), row = rows[at];
    if (!row) return;
    if (["menu", "shift-f10"].includes(e.keystroke)) {
      cx.stop_propagation();
      this.moveTo(at, cx); // first, because the menu opens at the row
      return this.openMenu(row, true);
    }
    const open = this.isOpen(row);
    const page = Math.max(1, Math.floor(scroll.viewport_size().height / ROW) - 1);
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

  /** A click leaves the keyboard in the terminal, as in Spaces. GPUI moves it to the panel, so give it back once the press is over. @param {Context} cx */
  pointerPressed(cx) {
    this.keyboard = false;
    cx.notify();
    cx.timer.after(0, () => { if (this.focus?.is_focused()) giveKeyboardBack(); });
  }

  /** The color of the ring, or null while the keyboard is elsewhere. The row of an open menu keeps it. @param {Theme} t @param {Context} cx */
  ring(t, cx) {
    if (!this.keyboard || !(this.hasKeyboard() || this.overlayKeys)) return null;
    this.ringWatch.watch(() => this.keyboard && (this.hasKeyboard() || Boolean(this.overlayKeys)), cx);
    return t.accent;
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

  /** `keys`: the keyboard asks for it. Such a menu is at its row, and names it. @param {MenuProps} what @param {string} title @param {boolean} keys */
  openPopup(what, title, keys) {
    const props = keys ? { ...what, caption: title } : what, size = menuSize(menuItems(props), props.caption), at = keys ? this.pointer.below(this.files.cursorRow(), size.height) : null;
    this.overlayKeys = keys;
    openOverlay({ mod: "workbench-files", kind: "popup", ...size, ...(at ? { at } : {}), props });
  }

  /** The menu of a row, or of its project if it is no file. @param {Row} row @param {boolean} keys */
  openMenu(row, keys) {
    const { tree, kind } = row, checkouts = kind ? this.projects.checkouts(tree.project) : undefined;
    this.openPopup({ menu: kind ? tree.rootFile() : tree.fileOf(row), ...(checkouts ? { checkouts } : {}) }, kind ? this.projects.get(tree.project).name : baseName(row.path), keys);
  }

  /** A click on a row puts the cursor there. @param {string} key @param {Context} cx @param {(row: Row) => void} act */
  pick(key, cx, act) {
    const row = this.files.rows.find((row) => row.key === key);
    if (!row) return;
    this.files.put(row);
    cx.notify();
    act(row);
  }

  /** And so does one on a button over it. @param {Row} row @param {"menu" | "checkouts"} what @param {boolean} keys @param {Context} cx */
  choose(row, what, keys, cx) {
    this.files.put(row);
    cx.notify();
    if (what === "menu") this.openMenu(row, keys);
    else this.openPopup({ checkouts: this.projects.checkouts(row.tree.project) }, row.label, keys);
  }

  /** The list draws only the rows on screen, and takes the clicks for them. @param {Row} row @param {Scene} scene @param {ShownFile | null} shown @param {boolean} current */
  row(row, scene, shown, current) {
    return drawRow(row, scene, { selected: this.files.shows(row, shown), current });
  }

  /** @param {Scene} scene */
  list(scene) {
    const { rows, scroll } = this.files, shown = this.files.shownFile(), current = this.files.cursorRow();
    return v_virtual_list("files-rows", rows.length, ROW, (i) => rows[i].key, ({ start, end }) => rows.slice(start, end).map((row, i) => this.row(row, scene, shown, start + i === current)))
      .size_full().track_scroll(scroll)
      .on_item_click((key, cx) => this.pick(key, cx, (row) => this.activate(row, cx, this.press)))
      .on_item_secondary_click((key, _e, cx) => this.pick(key, cx, (row) => this.openMenu(row, false)));
  }

  /** Without rows. It has the ring of the keyboard. @param {Theme} t @param {Color | null} ring */
  empty(t, ring) {
    return div().size_full().p(INSET * 2 - RING).rounded(4).border_1().border_color(ring ?? CLEAR).child(stateNote(nothing(this.filter), t));
  }

  /** @param {Context} cx */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    if (this.menu) return this.menu.render();
    if (this.dialog) return nameDialog(this.dialog, t);
    const { projects, filter, files, pointer } = this;
    projects.readFirst(cx);
    const rows = files.read(), look = settings().dark ? DARK : LIGHT, ring = this.ring(t, cx);
    const arrived = projects.arrived(), at = arrived ? rows.findIndex((row) => row.kind === "project" && row.tree.project === arrived) : -1;
    if (at >= 0) files.scroll.scroll_to_item(at);
    const live = liveEdits(this.live, { pointer, projectAt: (path) => projects.nameAt(path), t, dark: look.dark }), over = pointer.over();
    /** @type {Scene} */
    const scene = { t, look, ring, hovered: pointer.row, live: this.live, several: ({ tree }) => projects.get(tree.project).places.length > 1 };
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      // After a press that ended outside its button, a key such as Tab comes before the next click from the keyboard.
      .on_key_up(() => { pointer.release(); })
      .when(filter.open, (el) => el.child(div().id("files-filter").flex_none().on_key_down((e, cx) => this.anyKey(e, cx)).child(filter.field(t).mx(INSET))))
      .when(Boolean(live), (el) => el.child(live))
      .child(div().id("files-tree").role("tree").accessibility_label("Explorer. Shift F10 opens the menu of a row").relative().flex_1().min_h(0).overflow_hidden()
        .when(Boolean(this.focus), (el) => el.track_focus(this.focus)).tab_index(0)
        .on_key_down((e, cx) => this.anyKey(e, cx))
        .on_window_mouse_move((e, cx) => pointer.moved(e, cx))
        .on_scroll_wheel((_e, cx) => pointer.goTo(null, cx))
        // The key down for Tab into this panel went to the previous view.
        .on_key_up((e, cx) => { if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.moveTo(files.cursorRow(), cx); })
        .on_mouse_down("left", (e, cx) => {
          this.overlayKeys = null;
          // As in VS Code, a double-click keeps the file open and Option opens it beside the terminal.
          this.press = { beside: Boolean(e.modifiers?.alt), preview: !(e.click_count > 1) };
          this.pointerPressed(cx);
        })
        .on_mouse_down("right", (_e, cx) => this.pointerPressed(cx))
        .child(rows.length ? this.list(scene) : this.empty(t, ring))
        .children(over ? overButtons(over, scene, {
          down: (cx) => { pointer.press(); this.pointerPressed(cx); },
          choose: (row, what, cx) => this.choose(row, what, pointer.byKeyboard(), cx),
        }) : [])
        .child(Scrollbar.vertical("files-rows").viewport_from_layout().absolute().inset_0()));
  }
}
