// The menu of the Notes button: a new note, then the app's Markdown notes,
// newest first. It reads the folder each time it opens. A note goes to the Trash from here.
import { div, svg } from "gpui-kit";
import { Button, Input, InputState, Popup, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { exec, notify, panes, readTextFile, run, settings, shared, spaces } from "herdr";
import { ask } from "../../shared/close.js";
import { NEW_NOTE, checkNote, noteTitle, notesFolder, openNote } from "../../shared/notes.js";
import { DIRTY, EDITOR, baseName, errorMessage, fileKey, keyPath, showFile } from "../../shared/open.js";
import { spacesIcon } from "../../shared/paths.js";
import { onMac } from "../../shared/reveal.js";

/** @import { AsyncContext, Color, Context, Element } from "gpui-kit" */
/** @typedef {{ path: string, title: string, at: number, words: string, unsaved?: boolean }} Note */
/** `over`: the path of the note under the pointer. @typedef {{ input: InputState, notes: Note[] | null, error: string, at: number, over: string }} Menu */

const WIDTH = 320, ROW = 34;
/** The command that moves a note to the Trash, with `:` and its path. */
export const TRASH = "trash-note";
const SHOWN = 100; // a search finds the others
/** The first row. It has no words, so a search hides it. @type {Note} */
const NEW = { path: "", title: NEW_NOTE, at: 0, words: "" };
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** @param {number} at @param {number} now */
export function noteDate(at, now) {
  if (Math.abs(now - at) < 60_000) return "now";
  const then = new Date(at), today = new Date(now);
  const day = (/** @type {number} */ back) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - back).getTime();
  if (at >= day(0) && at < day(-1)) return [then.getHours(), then.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
  if (at >= day(1) && at < day(0)) return "yesterday";
  return `${then.getDate()} ${MONTHS[then.getMonth()]}${then.getFullYear() === today.getFullYear() ? "" : ` ${then.getFullYear()}`}`;
}

// A new note that could not save has only a draft, which its editor shows again.
/** @param {string} folder @param {{ path: string }[]} files @returns {Note[]} */
function unsaved(folder, files) {
  const there = new Set(files.map((file) => file.path));
  return Object.keys(/** @type {Record<string, boolean>} */ (shared(DIRTY)) ?? {}).flatMap((key) => {
    const path = keyPath(key), name = baseName(path);
    if (key !== fileKey(path) || path !== `${folder}/${name}` || there.has(path)) return [];
    return [{ path, at: Date.now(), title: `${name} (not saved)`, words: name.toLowerCase(), unsaved: true }];
  });
}

// BSD and GNU stat format file names and timestamps differently. Return each
// full path in JSON so spaces and line breaks survive the listing.
const LIST = `
import json, os, sys
try:
    with os.scandir(sys.argv[1]) as entries:
        rows = [{"path": f.path, "at": f.stat(follow_symlinks=False).st_mtime_ns // 1000000}
                for f in entries if not f.name.startswith(".") and f.name.lower().endswith((".md", ".markdown"))
                and f.is_file(follow_symlinks=False)]
except FileNotFoundError:
    rows = []
print(json.dumps(rows))
`;

/** The notes on their way to the Trash. The copy of each window gets the command. @type {Set<string>} */
const trashing = new Set();

/** @param {string} path */
const hasEdits = (path) => Boolean(/** @type {Record<string, boolean>} */ (shared(DIRTY))?.[fileKey(path)]);

/** @returns {Promise<Note[]>} */
async function readNotes() {
  const folder = notesFolder();
  await checkNote();
  const { code, stdout } = await exec("python3", ["-IS", "-c", LIST, folder]);
  if (code !== 0) throw Error("Cannot read the notes folder");
  /** @type {{ path: string, at: number }[]} */
  const files = JSON.parse(stdout);
  files.sort((a, b) => b.at - a.at || (a.path < b.path ? 1 : -1));
  const notes = await Promise.all(files.map(async ({ path, at }) => {
    const text = await readTextFile(path).catch(/** @returns {string} */ () => "") ?? "", name = baseName(path);
    return { path, at, title: noteTitle(text) || name, words: `${name}\n${text}`.toLowerCase() };
  }));
  return [...unsaved(folder, files), ...notes];
}

export class RecentNotes {
  /** @type {Menu | null} */
  menu = null;
  closedAt = 0;
  scroll = ScrollHandle.new();

  /** @param {Context} cx */
  toggle(cx) {
    if (this.menu) return this.close(cx);
    // The press that closed the menu can be on the button itself.
    if (Date.now() - this.closedAt < 300) return;
    const input = InputState.new({ placeholder: "Search notes" });
    /** @type {Menu} */
    const menu = this.menu = { input, notes: null, error: "", at: 0, over: "" };
    input.on("change", (_e, cx) => {
      if (this.menu !== menu) return;
      menu.at = 0;
      this.scroll.scroll_to_item(0);
      cx.notify();
    });
    input.on("submit", (_e, cx) => { if (this.menu === menu) this.pick(this.matches()[menu.at], cx); });
    input.focus();
    cx.spawn(async (cx) => {
      try {
        menu.notes = await readNotes();
      } catch (e) {
        menu.error = errorMessage(e);
      }
      if (this.menu === menu) cx.notify();
    });
    cx.notify();
  }

  /** @param {Context} cx */
  close(cx) {
    if (!this.menu) return;
    this.release();
    this.closedAt = Date.now();
    cx.notify();
  }

  release() {
    this.menu?.input.blur();
    this.menu?.input.release();
    this.menu = null;
  }

  matches() {
    const words = this.menu.input.value().toLowerCase().split(/\s+/);
    return [NEW, ...this.menu.notes ?? []].filter((note) => words.every((word) => note.words.includes(word)));
  }

  /** @param {Note | undefined} note @param {Context} cx */
  pick(note, cx) {
    if (!note) return;
    this.close(cx);
    const space = spaces().find((s) => s.active)?.id ?? null;
    cx.spawn(async (cx) => {
      if (note === NEW) return openNote(space, cx);
      try {
        await checkNote(note.path);
        await showFile({ real: note.path, on: null, name: note.unsaved ? baseName(note.path) : note.title, space }, cx);
      } catch (e) {
        notify({ level: "error", title: "Cannot open this note", body: errorMessage(e) });
      }
    });
  }

  /** Asks first, as the Explorer does. @param {Note} note @param {Context} cx */
  askTrash({ path, title }, cx) {
    this.close(cx);
    ask({
      title: `Move “${title}” to the Trash?`, detail: "You can put it back from the Trash.", verb: "Move to Trash",
      ends: hasEdits(path) ? [{ line: "It has unsaved edits", busy: true, terminal: "" }] : [],
      command: { name: `workbench-notes.${TRASH}:${path}` },
    });
  }

  /** @param {string} path @param {AsyncContext} cx */
  trash(path, cx) {
    if (trashing.has(path)) return;
    trashing.add(path);
    cx.spawn(async () => {
      try {
        await checkNote(path);
        const { code, stderr } = await exec("/usr/bin/trash", [path]);
        if (code !== 0) throw Error(stderr.trim() || "The Trash did not take it.");
        // The next character in its tab would make the note again. A tab with unsaved edits has the last copy of them.
        if (!hasEdits(path)) for (const { pane, mod, name } of panes()) if (mod === EDITOR && name === fileKey(path)) run("pane.close", { pane });
      } catch (e) {
        notify({ level: "error", title: "Cannot move this note to the Trash", body: errorMessage(e) });
      }
      trashing.delete(path);
    });
  }

  /** @param {Element} trigger @param {Record<string, Color>} t */
  render(trigger, t) {
    const anchor = Popup.new("recent-popup", trigger).flex_none().anchor("bottom_right"), { menu } = this;
    if (!menu) return anchor;
    const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
    const all = this.matches(), notes = all.slice(0, SHOWN), now = Date.now();
    const hint = menu.error || (!menu.notes ? "Opening notes…" : !menu.notes.length ? "No notes yet" : !notes.length ? "No note has these words"
      : all.length > notes.length ? `${all.length - notes.length} more. Search to find them.` : "");
    return anchor.content(v_flex().id("recent-notes").role("dialog").accessibility_label("Recent notes")
      .w(Math.min(WIDTH, Math.max(0, width / zoom - 16))).max_h(Math.min(420, Math.max(0, height / zoom - 56))).min_h(0)
      .p(6).rounded(9).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(13).text_color(t.foreground)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_down_out((_e, cx) => { if (this.menu === menu) this.close(cx); })
      .on_key_down((e, cx) => {
        if (this.menu !== menu) return;
        const { length } = this.matches().slice(0, SHOWN);
        if (e.key === "escape") this.close(cx);
        else if ((e.key === "down" || e.key === "up") && length) {
          menu.at = (menu.at + length + (e.key === "down" ? 1 : -1)) % length;
          this.scroll.scroll_to_item(menu.at);
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(h_flex().flex_none().h(33).px(10).items_center().border_b_1().border_color(t.border)
        .child(Input.new(menu.input).accessibility_label("Search notes").w_full()))
      .when(notes.length > 0, (el) => el.child(v_flex().id("recent-list").role("list_box").accessibility_label("A new note, then your notes, newest first")
        .mt(6).min_h(0).overflow_y_scroll().track_scroll(this.scroll)
        .children(notes.map((note, i) => {
          const chosen = i === menu.at, fresh = note === NEW, deletes = !fresh && !note.unsaved && onMac() && (chosen || menu.over === note.path), date = fresh ? "" : noteDate(note.at, now);
          return h_flex().id(fresh ? "new-note" : `note-${note.path}`).role("list_box_option").aria_selected(chosen).accessibility_label(fresh ? note.title : `${note.title}, ${date}`)
            .h(ROW).flex_none().px(10).gap(16).rounded(6).items_center().cursor_pointer().when(!fresh, (el) => el.tooltip(baseName(note.path)))
            .hover((el) => el.bg(t.hover)).when(chosen, (el) => el.bg(t.selected))
            .on_hover((over, cx) => {
              if (this.menu !== menu || (over ? menu.over === note.path : menu.over !== note.path)) return;
              menu.over = over ? note.path : "";
              cx.notify();
            })
            .on_click((_e, cx) => { if (this.menu === menu) this.pick(note, cx); })
            .child(div().flex_1().min_w(0).truncate().when(chosen, (el) => el.font_medium().text_color(t.accent)).child(note.title))
            .child(fresh ? svg("mods/workspace-chrome/plus.svg").size(14).flex_none().text_color(t.muted)
              : div().flex_none().text_size(12).text_color(t.muted).child(date))
            // On the row under the pointer and on the chosen one, where Tab reaches it.
            .when(deletes, (el) => el.pr(5).gap(8).child(Button.new(`trash-${note.path}`).tooltip("Move to Trash…").accessibility_label(`Move ${note.title} to the Trash…`)
              .flex().flex_none().items_center().justify_center().size(24).rounded(5).cursor_pointer().text_color(t.muted)
              .hover((el) => el.bg(t.hover).text_color(t.foreground)).focus((el) => el.bg(t.raised).text_color(t.foreground))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click((_e, cx) => {
                cx.stop_propagation(); // a click on the row opens the note
                if (this.menu === menu) this.askTrash(note, cx);
              }).child(svg(spacesIcon("trash-2")).size(14))));
        }))))
      .when(Boolean(hint), (el) => el.child(h_flex().id("recent-hint").role("status").h(ROW).flex_none().px(10).items_center().text_color(t.muted)
        .child(div().min_w(0).truncate().tooltip(hint).child(hint)))));
  }
}
