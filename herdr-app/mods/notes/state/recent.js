// The list of the Notes button while it is open: its notes, its search and its keys. It reads the folder each time it opens.
import { ScrollHandle } from "gpui-base";
import { notify } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { NEW_NOTE } from "../../../shared/notes/model.js";
import { checkNote, notesFolder } from "../../../shared/notes/folder.js";
import { Filter } from "../../../shared/ui/lists/filter.js";
import { fileKey, keyPath } from "../../../shared/window/files/key.js";
import { DIRTY } from "../../../shared/window/files/shared-keys.js";
import { baseName } from "../../../shared/paths.js";
import { showFile } from "../../../shared/window/files/open.js";
import { tableOf } from "../../../shared/table.js";
import { listNotes, readNotes } from "../data/notes.js";
import { openNote } from "./new-note.js";
import { activeSpace } from "./place.js";
import { askTrash } from "./trash.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Note, NoteFile } from "../data/notes.js" */
/** `unread`: the older files, which only a search needs. `found`: the notes with the words of the search, and `more` how many of them do not show. `over`: the path of the note under the pointer. `tall`: the most px that it took.
 * @typedef {{ filter: Filter, notes: Note[] | null, unread: NoteFile[], reading: boolean, error: string, found: Note[], more: number, at: number, over: string, tall: number }} Menu */

const SHOWN = 100; // a search finds the others
const REOPENS = 300; // ms: the press that closed the list can be on its button
/** The first row. It has no words, so a search hides it. @type {Note} */
export const NEW = { path: "", title: NEW_NOTE, at: 0, words: "" };

/** A new note that could not save has only a draft, which its editor shows again. @param {NoteFile[]} files @returns {Note[]} */
function unsaved(files) {
  const folder = notesFolder(), there = new Set(files.map((file) => file.path));
  return Object.keys(tableOf(DIRTY)).flatMap((key) => {
    const path = keyPath(key), name = baseName(path);
    if (key !== fileKey(path) || path !== `${folder}/${name}` || there.has(path)) return [];
    return [{ path, at: Date.now(), title: name, words: name, unsaved: true }];
  });
}

export class RecentNotes {
  /** @type {Menu | null} */
  menu = null;
  closedAt = 0;
  scroll = ScrollHandle.new();

  /** @param {Context} cx */
  toggle(cx) {
    if (this.menu) return this.shut(cx);
    if (Date.now() - this.closedAt < REOPENS) return;
    /** @type {Menu} */
    const menu = {
      filter: new Filter({
        name: "notes", fixed: true, back: () => menu.filter.input.focus(),
        lines: {
          choose: (_id, cx) => {
            if (this.menu !== menu) return;
            this.search();
            this.readOthers(cx);
          },
          key: (key, _here, cx) => this.menu === menu && key === "enter" && this.pick(menu.found[menu.at], cx),
        },
      }),
      notes: null, unread: [], reading: false, error: "", found: [NEW], more: 0, at: 0, over: "", tall: 0,
    };
    this.menu = menu;
    menu.filter.input.focus();
    this.read(cx);
  }

  /** @param {Context} cx */
  read(cx) {
    const { menu } = this;
    menu.error = "";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const files = await listNotes();
        if (this.menu !== menu) return;
        const notes = await readNotes(files.slice(0, SHOWN));
        menu.notes = [...unsaved(files), ...notes];
        menu.unread = files.slice(SHOWN);
      } catch (e) {
        menu.error = errorMessage(e);
      }
      if (this.menu !== menu) return;
      this.search();
      this.readOthers(cx);
      cx.notify();
    });
  }

  /** A search looks in the text of all notes. @param {Context} cx */
  readOthers(cx) {
    const { menu } = this;
    if (!menu?.filter.query() || menu.reading || !menu.unread.length) return;
    menu.reading = true;
    cx.spawn(async (cx) => {
      while (this.menu === menu && menu.filter.query() && menu.unread.length) {
        menu.notes.push(...await readNotes(menu.unread.slice(0, SHOWN)));
        menu.unread = menu.unread.slice(SHOWN);
        if (this.menu === menu) this.find();
        cx.notify();
      }
      menu.reading = false;
    });
  }

  /** Older notes come after the ones that show, so the chosen row stays. A note that cannot be read shows in each search, because it can have the words. */
  find() {
    const { menu } = this, all = [NEW, ...menu.notes ?? []].filter((note) => note.unreadable || menu.filter.matches(note.words));
    menu.found = all.slice(0, SHOWN + Number(all[0] === NEW));
    menu.more = all.length - menu.found.length + (menu.filter.query() ? 0 : menu.unread.length);
  }

  /** Another search starts at its first row. */
  search() {
    this.find();
    this.menu.at = 0;
    this.scroll.scroll_to_item(0);
  }

  /** Closes the list. @param {Context} cx */
  shut(cx) {
    const { input } = this.menu.filter;
    input.blur();
    input.release();
    this.menu = null;
    this.closedAt = Date.now();
    cx.notify();
  }

  /** @param {Note | undefined} note @param {Context} cx */
  pick(note, cx) {
    if (!note) return false;
    this.shut(cx);
    const space = activeSpace()?.id ?? null;
    cx.spawn(async (cx) => {
      if (note === NEW) return openNote(space, cx);
      try {
        await checkNote(note.path);
        await showFile({ real: note.path, on: null, name: note.title, space }, cx);
      } catch (e) {
        notify({ level: "error", title: "Cannot open this note", body: errorMessage(e) });
      }
    });
    return true;
  }

  /** @param {Note} note @param {Context} cx */
  remove(note, cx) {
    this.shut(cx);
    askTrash(note);
  }

  /** The pointer comes on a row, or leaves it. @param {string} path @param {boolean} over @param {Context} cx */
  hover(path, over, cx) {
    const { menu } = this;
    if (over === (menu.over === path)) return;
    menu.over = over ? path : "";
    cx.notify();
  }

  /** @param {number} height that the list has now, in px */
  measured(height) {
    this.menu.tall = Math.max(this.menu.tall, height);
  }

  /** Whether the list used the key. @param {KeyEvent} event @param {Context} cx */
  key(event, cx) {
    const { menu } = this, used = menu.filter.key(event, false, cx), { length } = menu.found;
    if (used) return used === "done";
    if (event.key === "escape") this.shut(cx);
    else if ((event.key === "down" || event.key === "up") && length) {
      menu.at = (menu.at + length + (event.key === "down" ? 1 : -1)) % length;
      this.scroll.scroll_to_item(menu.at);
      cx.notify();
    } else return false;
    return true;
  }
}
