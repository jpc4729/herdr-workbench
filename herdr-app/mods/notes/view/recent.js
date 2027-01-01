// Draws the list of the Notes button: a new note, then the Markdown notes, newest first.
import { div } from "gpui-kit";
import { Popup, h_flex, v_flex } from "gpui-base";
import { stamp } from "../../../shared/time.js";
import { iconButton } from "../../../shared/ui/controls/button.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { BUTTON_ROW, GAP, SMALL, faint, zoom } from "../../../shared/ui/look.js";
import { surface } from "../../../shared/ui/layout/popup.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { baseName } from "../../../shared/paths.js";
import { onMac } from "../../../shared/window/platform.js";
import { NEW } from "../state/recent.js";

/** @import { Element } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Note } from "../data/notes.js" */
/** @import { RecentNotes } from "../state/recent.js" */

const WIDTH = 340, HEIGHT = 420, SLOT = 22; // in px. SLOT is for the button at the end of a row

/** Why no note shows, or that it still searches the others. @param {RecentNotes} recent @returns {State | null} */
function nothing(recent) {
  const { menu } = recent;
  if (menu.error) return { title: "Cannot read the notes", text: menu.error, kind: "failed", action: tryAgain("Read the notes again", (cx) => recent.read(cx)) };
  if (!menu.notes) return { title: "Loading notes…", kind: "loading" };
  if (menu.reading) return { title: "Searching the other notes…", kind: "loading" };
  if (!menu.found.length) return { title: menu.filter.nothing() };
  return menu.notes.length ? null : { title: "No notes yet" };
}

/** @param {RecentNotes} recent @param {Note} note @param {number} i @param {number} now @param {Theme} t */
function row(recent, note, i, now, t) {
  const { menu } = recent, chosen = i === menu.at, fresh = note === NEW, date = fresh ? "" : stamp(note.at, now);
  const title = note.title + (note.unsaved ? " (not saved)" : note.unreadable ? " (cannot be read)" : "");
  // On the row under the pointer and on the chosen one, where Tab reaches it.
  const trashes = !fresh && !note.unsaved && onMac() && (chosen || menu.over === note.path);
  return h_flex().id(fresh ? "new-note" : `note-${note.path}`).role("list_box_option").aria_selected(chosen).accessibility_label(fresh ? title : `${title}, ${date}`)
    .h(BUTTON_ROW).flex_none().pl(8).pr(4).gap(GAP).rounded(4).items_center().cursor_pointer().when(!fresh, (el) => el.tooltip(`${title}\n${baseName(note.path)}`))
    .when(chosen, (el) => el.bg(t.selected)).when(!chosen, (el) => el.hover((s) => s.bg(t.hover)))
    .on_hover((over, cx) => { if (recent.menu === menu) recent.hover(note.path, over, cx); })
    .on_click((_e, cx) => { if (recent.menu === menu) recent.pick(note, cx); })
    .child(div().flex_1().min_w(0).truncate().child(title))
    .when(Boolean(date), (el) => el.child(div().flex_none().text_size(SMALL).text_color(faint(chosen, t)).child(date)))
    .child(h_flex().size(SLOT).flex_none().items_center().justify_center()
      .when(fresh, (el) => el.child(icon(ICON.add, 14).text_color(faint(chosen, t))))
      .when(trashes, (el) => el.child(iconButton({
        id: `trash-${note.path}`, icon: ICON.remove, about: "Move to Trash…", glyph: 14, inRow: true, press: (cx) => { if (recent.menu === menu) recent.remove(note, cx); },
      }, t).accessibility_label(`Move ${note.title} to the Trash…`))));
}

/** The list opens at the left of its button. @param {RecentNotes} recent @param {Element} trigger @param {Theme} t */
export function recentNotes(recent, trigger, t) {
  const anchor = Popup.new("recent-popup", trigger).flex_none().anchor("right_center"), { menu } = recent;
  if (!menu) return anchor;
  const { width, height } = window.viewport_size(), now = Date.now(), state = nothing(recent);
  const most = Math.min(HEIGHT, Math.max(0, height / zoom() - 56));
  // A Popup ignores a margin of its content, so the gap to the rail is a padding around the frame.
  return anchor.content(div().pr(GAP).child(surface(v_flex(), t).id("recent-notes").role("dialog").accessibility_label("Notes")
    .w(Math.min(WIDTH, Math.max(0, width / zoom() - 56))).max_h(most).p(6).gap(6)
    // The list is centered on its button, so a search that made it shorter would move the field.
    .min_h(Math.min(menu.tall, most)).on_size_change((size) => { if (recent.menu === menu) recent.measured(size.height / zoom()); })
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_mouse_down_out((_e, cx) => { if (recent.menu === menu) recent.shut(cx); })
    .on_key_down((e, cx) => { if (recent.menu === menu && recent.key(e, cx)) cx.stop_propagation(); })
    .child(menu.filter.field(t, "dialog"))
    .when(menu.found.length > 0, (el) => el.child(v_flex().id("recent-list").role("list_box").accessibility_label("A new note, then your notes, newest first")
      .min_h(0).overflow_y_scroll().track_scroll(recent.scroll).children(menu.found.map((note, i) => row(recent, note, i, now, t)))))
    .when(menu.more > 0, (el) => el.child(div().flex_none().px(8).py(4).text_size(SMALL).text_color(t.muted).child(`${menu.more} more. Search to find them.`)))
    .when(Boolean(state), (el) => el.child(div().flex_none().px(8).py(6).child(stateNote(state, t))))));
}
