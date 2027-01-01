// "Changing now" at the top of the Explorer.
import { div } from "gpui-kit";
import { Button, v_flex } from "gpui-base";
import { home } from "herdr";
import { baseName, tilde } from "../../../shared/paths.js";
import { ago } from "../../../shared/time.js";
import { RING, giveKeyboardBack } from "../../../shared/ui/keyboard.js";
import { sectionTitle } from "../../../shared/ui/layout/panel.js";
import { SMALL, amber, focusRing } from "../../../shared/ui/look.js";
import { openFile } from "../../../shared/window/files/open.js";
import { flat, total } from "../../../shared/words.js";
import { above } from "../model/paths.js";
import { SHOWN } from "../state/live-edits.js";
import { INSET, ROW } from "../state/pointer.js";
import { glyph, logos } from "./rows.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { LiveEdits, LiveFile } from "../state/live-edits.js" */
/** @import { Pointer } from "../state/pointer.js" */
/** `projectAt`: the name of the project with a file on this computer, or "". @typedef {{ pointer: Pointer, projectAt: (path: string) => string, t: Theme, dark: boolean }} Draw */

const NAME = 22; // from the start of a row to its name
const SCROLLS = 10; // how many show at most before the list of all scrolls

/** The part above the tree, or nothing. @param {LiveEdits} live @param {Draw} draw */
export function liveEdits(live, draw) {
  const { files, now } = live.show(), more = files.length - SHOWN, { t } = draw;
  if (!files.length) return null;
  return v_flex().id("files-live").role("group").accessibility_label(`Changing now: ${total(files.length, "file")}`).flex_none().px(INSET).pb(6).mb(4).border_b(1).border_color(t.border)
    .child(sectionTitle("Changing now", t).role("heading").h(ROW).px(INSET))
    .child(v_flex().id("files-live-list").max_h(SCROLLS * ROW).overflow_y_scroll().children((live.all ? files : files.slice(0, SHOWN)).map((file) => row(file, draw, now))))
    .when(more > 0, (el) => el.child(moreLine(live, more, draw)));
}

/** @param {LiveEdits} live @param {number} more @param {Draw} draw */
function moreLine(live, more, draw) {
  const text = live.all ? "Show fewer files" : `and ${total(more, "more file")}`, said = live.all ? text : `Show ${total(more, "more file")}`;
  return line("files-live-more", draw, (cx) => live.toggle(cx)).accessibility_label(said).text_size(SMALL).text_color(draw.t.muted)
    .child(div().flex_1().min_w(0).ml(NAME).truncate().child(text)); // below the names
}

/** A line that Tab reaches. After a click of the pointer, the keyboard stays in the terminal. @param {string} id @param {Draw} draw @param {(cx: Context) => void} press */
function line(id, { pointer, t }, press) {
  return focusRing(Button.new(id), t).flex().flex_none().items_center().w_full().h(ROW).px(INSET - RING).gap(6).rounded(4).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_mouse_down("left", () => pointer.press())
    .on_click((_e, cx) => {
      if (!pointer.byKeyboard()) giveKeyboardBack(); // at the press, that could cancel the click
      press(cx);
    });
}

/** @param {LiveFile} file @param {Draw} draw @param {number} now */
function row({ path, checkout, last, by }, draw, now) {
  const { t, dark, projectAt } = draw, name = baseName(path), several = by.length > 1;
  const project = projectAt(path) || baseName(checkout ?? above(path)), age = ago(last, now);
  const who = by.map(({ session, last }) => `${session.name} (${session.program.name}), ${ago(last, now)}`);
  const shown = flat(tilde(path, home())), warning = several ? `${by.length} sessions edit this file` : "";
  return line(`live-${path}`, draw, (cx) => { cx.spawn((cx) => openFile({ path, preview: true }, cx)); })
    .tooltip([shown, warning, ...who].filter(Boolean).join("\n")).accessibility_label([`${name} in ${project}`, warning, ...who].filter(Boolean).join(". "))
    .child(glyph(path, dark))
    .child(div().min_w(0).truncate().child(flat(name)))
    .child(div().flex_1().min_w(0).truncate().text_size(SMALL).text_color(t.muted).child(project))
    .child(logos(by, t))
    .child(div().flex_none().text_size(SMALL).text_color(several ? amber() : t.muted).child(several ? `${by.length} sessions` : age));
}
