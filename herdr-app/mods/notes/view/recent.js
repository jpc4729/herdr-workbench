// The list of the Notes button: a new note, then the Markdown notes, newest first. It reads the folder each time it opens.
import { div } from "gpui-kit";
import { Popup, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { notify, settings } from "herdr";
import { askFirst, shortName } from "../../../shared/window/ask.js";
import { errorMessage } from "../../../shared/errors.js";
import { NEW_NOTE, checkNote, openNote } from "../../../shared/storage/notes.js";
import { stamp } from "../../../shared/time.js";
import { iconButton } from "../../../shared/ui/controls/button.js";
import { Filter } from "../../../shared/ui/lists/filter.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { BUTTON_ROW, GAP, SMALL, faint } from "../../../shared/ui/look.js";
import { surface } from "../../../shared/ui/layout/popup.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { baseName, showFile } from "../../../shared/window/files/open.js";
import { onMac } from "../../../shared/window/files/reveal.js";
import { activeSpace } from "./place.js";
import { hasEdits, readNotes } from "../saved-notes.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Note } from "../saved-notes.js" */
/** `found`: the notes with the words of the search, and `more` how many of them do not show. `over`: the path of the note under the pointer. `tall`: the most px that it took.
 * @typedef {{ filter: Filter, notes: Note[] | null, error: string, found: Note[], more: number, at: number, over: string, tall: number }} Menu */

/** The command that moves a note to the Trash, with `:` and its path. */
export const TRASH = "trash-note";
const WIDTH = 340, HEIGHT = 420, SLOT = 22; // in px. SLOT is for the button at the end of a row
const SHOWN = 100; // a search finds the others
const REOPENS = 300; // ms: the press that closed the list can be on its button
/** The first row. It has no words, so a search hides it. @type {Note} */
const NEW = { path: "", title: NEW_NOTE, at: 0, words: "" };

export class RecentNotes {
  /** @type {Menu | null} */
  menu = null;
  closedAt = 0;
  scroll = ScrollHandle.new();

  /** @param {Context} cx */
  toggle(cx) {
    if (this.menu) return this.close(cx);
    if (Date.now() - this.closedAt < REOPENS) return;
    /** @type {Menu} */
    const menu = {
      filter: new Filter({
        name: "notes", fixed: true, back: () => menu.filter.input.focus(),
        lines: { choose: () => { if (this.menu === menu) this.search(menu); }, key: (key, _here, cx) => this.menu === menu && key === "enter" && this.pick(menu.found[menu.at], cx) },
      }),
      notes: null, error: "", found: [NEW], more: 0, at: 0, over: "", tall: 0,
    };
    this.menu = menu;
    menu.filter.input.focus();
    this.read(menu, cx);
  }

  /** @param {Menu} menu @param {Context} cx */
  read(menu, cx) {
    menu.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        menu.notes = await readNotes();
      } catch (e) {
        menu.error = errorMessage(e);
      }
      if (this.menu !== menu) return;
      this.search(menu, menu.at);
      cx.notify();
    });
  }

  /** @param {Menu} menu @param {number} [at] the row that is chosen then */
  search(menu, at = 0) {
    const all = [NEW, ...menu.notes ?? []].filter((note) => menu.filter.matches(note.words));
    Object.assign(menu, { found: all.slice(0, SHOWN), more: Math.max(0, all.length - SHOWN), at: Math.min(at, Math.max(0, all.length - 1)) });
    this.scroll.scroll_to_item(menu.at);
  }

  /** @param {Context} cx */
  close(cx) {
    if (!this.menu) return;
    this.release();
    this.closedAt = Date.now();
    cx.notify();
  }

  release() {
    this.menu?.filter.input.blur();
    this.menu?.filter.release();
    this.menu = null;
  }

  /** @param {Note | undefined} note @param {Context} cx */
  pick(note, cx) {
    if (!note) return false;
    this.close(cx);
    const space = activeSpace()?.id ?? null;
    cx.spawn(async (cx) => {
      if (note === NEW) return openNote(space, cx);
      try {
        await checkNote(note.path);
        await showFile({ real: note.path, on: null, name: note.unsaved ? baseName(note.path) : note.title, space }, cx);
      } catch (e) {
        notify({ level: "error", title: "Cannot open this note", body: errorMessage(e) });
      }
    });
    return true;
  }

  /** Asks first, as the Explorer does. Only unsaved edits cannot come back. @param {Note} note @param {Context} cx */
  askTrash({ path, title }, cx) {
    const edits = hasEdits(path);
    this.close(cx);
    askFirst({
      title: `Move “${shortName(title)}” to the Trash?`, detail: "You can put it back from the Trash.", lines: edits ? ["It has unsaved edits"] : [],
      verb: "Move to Trash", destructive: edits, command: { name: `workbench-notes.${TRASH}:${path}` },
    });
  }

  /** Whether the list used the key. @param {Menu} menu @param {KeyEvent} event @param {Context} cx */
  key(menu, event, cx) {
    const used = menu.filter.key(event, false, cx), { length } = menu.found;
    if (used) return used === "done";
    if (event.key === "escape") this.close(cx);
    else if ((event.key === "down" || event.key === "up") && length) {
      menu.at = (menu.at + length + (event.key === "down" ? 1 : -1)) % length;
      this.scroll.scroll_to_item(menu.at);
      cx.notify();
    } else return false;
    return true;
  }

  /** What stands below the rows, or null. @param {Menu} menu @returns {State | null} */
  state(menu) {
    if (menu.error) return { title: "Cannot read the notes", text: menu.error, kind: "failed", action: tryAgain("Read the notes again", (cx) => this.read(menu, cx)) };
    if (!menu.notes) return { title: "Loading notes…", kind: "loading" };
    if (!menu.found.length) return { title: menu.filter.nothing() };
    return menu.notes.length ? null : { title: "No notes yet" };
  }

  /** @param {Menu} menu @param {Note} note @param {number} i @param {number} now @param {Theme} t */
  row(menu, note, i, now, t) {
    const chosen = i === menu.at, fresh = note === NEW, date = fresh ? "" : stamp(note.at, now);
    // On the row under the pointer and on the chosen one, where Tab reaches it.
    const trashes = !fresh && !note.unsaved && onMac() && (chosen || menu.over === note.path);
    return h_flex().id(fresh ? "new-note" : `note-${note.path}`).role("list_box_option").aria_selected(chosen).accessibility_label(fresh ? note.title : `${note.title}, ${date}`)
      .h(BUTTON_ROW).flex_none().pl(8).pr(4).gap(GAP).rounded(4).items_center().cursor_pointer().when(!fresh, (el) => el.tooltip(`${note.title}\n${baseName(note.path)}`))
      .when(chosen, (el) => el.bg(t.selected)).when(!chosen, (el) => el.hover((s) => s.bg(t.hover)))
      .on_hover((over, cx) => {
        if (this.menu !== menu || (over ? menu.over === note.path : menu.over !== note.path)) return;
        menu.over = over ? note.path : "";
        cx.notify();
      })
      .on_click((_e, cx) => { if (this.menu === menu) this.pick(note, cx); })
      .child(div().flex_1().min_w(0).truncate().child(note.title))
      .when(Boolean(date), (el) => el.child(div().flex_none().text_size(SMALL).text_color(faint(chosen, t)).child(date)))
      .child(h_flex().size(SLOT).flex_none().items_center().justify_center()
        .when(fresh, (el) => el.child(icon(ICON.add, 14).text_color(faint(chosen, t))))
        .when(trashes, (el) => el.child(iconButton({
          id: `trash-${note.path}`, icon: ICON.remove, about: "Move to Trash…", glyph: 14, inRow: true, press: (cx) => { if (this.menu === menu) this.askTrash(note, cx); },
        }, t).accessibility_label(`Move ${note.title} to the Trash…`))));
  }

  /** The list opens at the left of its button. @param {Element} trigger @param {Theme} t */
  render(trigger, t) {
    const anchor = Popup.new("recent-popup", trigger).flex_none().anchor("right_center"), { menu } = this;
    if (!menu) return anchor;
    const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1, now = Date.now(), state = this.state(menu);
    const most = Math.min(HEIGHT, Math.max(0, height / zoom - 56));
    // A Popup ignores a margin of its content, so the gap to the rail is a padding around the frame.
    return anchor.content(div().pr(GAP).child(surface(v_flex(), t).id("recent-notes").role("dialog").accessibility_label("Notes")
      .w(Math.min(WIDTH, Math.max(0, width / zoom - 56))).max_h(most).p(6).gap(6)
      // The list is centered on its button, so a search that made it shorter would move the field.
      .min_h(Math.min(menu.tall, most)).on_size_change((size) => { menu.tall = Math.max(menu.tall, size.height / zoom); })
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { if (this.menu === menu) this.close(cx); })
      .on_key_down((e, cx) => { if (this.menu === menu && this.key(menu, e, cx)) cx.stop_propagation(); })
      .child(menu.filter.field(t, "dialog"))
      .when(menu.found.length > 0, (el) => el.child(v_flex().id("recent-list").role("list_box").accessibility_label("A new note, then your notes, newest first")
        .min_h(0).overflow_y_scroll().track_scroll(this.scroll).children(menu.found.map((note, i) => this.row(menu, note, i, now, t)))))
      .when(menu.more > 0, (el) => el.child(div().flex_none().px(8).py(4).text_size(SMALL).text_color(t.muted).child(`${menu.more} more. Search to find them.`)))
      .when(Boolean(state), (el) => el.child(div().flex_none().px(8).py(6).child(stateNote(state, t))))));
  }
}
