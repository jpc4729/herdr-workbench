// The parts of the dialog with the top processes: the totals, the headings, a row, and the question before a process ends.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { buttonRow, textButton } from "../../shared/ui/controls/button.js";
import { ICON, icon } from "../../shared/ui/icon.js";
import { BUTTON_ROW, SMALL, faint, focusRing, spoken } from "../../shared/ui/look.js";
import { stateNote } from "../../shared/ui/layout/state.js";
import { LABELS, details } from "./model.js";
import { keyOf, memoryText } from "./processes.js";

/** @import { Context } from "gpui-kit" */
/** @import { Line } from "../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Reading } from "./model.js" */
/** @import { Process, Sort } from "./processes.js" */
/** `ending`: it was asked to close. `stuck`: it did not. @typedef {"runs" | "ending" | "stuck"} State */

/** In px: the space at the sides of a row, which its color covers. */
export const SIDE = 10;
const WIDTHS = { pid: 56, cpu: 56, memory: 66, action: 96 }, GAP = 10;

/** @param {number} width */
const cell = (width) => div().w(width).flex_none().text_right();

/** What the bar shows, with the exact numbers. @param {{ vitals: Reading | null, error: string }} reading @param {Theme} t */
export function totals({ vitals, error }, t) {
  const failed = `Cannot read CPU, RAM and disk: ${error}. Trying again…`;
  const shown = vitals ? details(vitals) : LABELS.map((label) => ({ label, value: "–", of: "", warn: false }));
  return h_flex().id("processes-totals").flex_none().gap(8).when(Boolean(error), (el) => el.tooltip(failed).role("alert").accessibility_label(failed)).children(shown.map(({ label, value, of, warn }) =>
    v_flex().flex_1().min_w(0).px(SIDE).py(6).gap(2).rounded(4).border_1().border_color(t.border).line_height("16px")
      .child(h_flex().gap(4).items_center().text_size(SMALL).text_color(t.muted).child(label).when(warn || Boolean(error), (el) => el.child(icon(ICON.warning).text_color(t.blocked))))
      .child(div().truncate().text_color(warn ? t.blocked : t.foreground).child(value))
      .child(div().h(16).truncate().text_size(SMALL).text_color(t.muted).child(of))));
}

/** @param {Sort} current @param {(sort: Sort, cx: Context) => void} choose @param {Theme} t */
export function heading(current, choose, t) {
  /** @param {Sort} id @param {string} text @param {string} about */
  const sort = (id, text, about) => {
    const on = current === id;
    return focusRing(Button.new(`sort-${id}`), t).selected(on).w(WIDTHS[id]).flex_none().flex().justify_end().rounded(4).cursor_pointer().tooltip(about).accessibility_label(spoken(about, on && "selected"))
      .text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_semibold()).hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => choose(id, cx)).child(on ? `${text} ↓` : text);
  };
  return h_flex().flex_none().gap(GAP).items_center().text_size(SMALL).text_color(t.muted).child(div().flex_1().child("Name")).child(cell(WIDTHS.pid).child("PID"))
    .child(sort("cpu", "CPU", "Sort by CPU. 100% is one core")).child(sort("memory", "Memory", "Sort by memory")).child(cell(WIDTHS.action));
}

/** A line of text in the list. @param {string} text @param {Theme} t @returns {Line} */
export const note = (text, t) => ({ height: BUTTON_ROW, draw: () => div().px(SIDE).py(5).text_color(t.muted).child(text) });

/** What stands in place of the rows before the first list. @param {boolean} failed @param {Theme} t @returns {Line} */
export const unread = (failed, t) => ({ draw: () => h_flex().flex_none().px(SIDE).py(5).gap(6).items_start()
  .when(failed, (el) => el.child(div().mt(3).child(icon(ICON.warning).text_color(t.blocked))))
  .child(stateNote(failed ? { kind: "failed", title: "Cannot read the processes", text: "Trying again…" } : { kind: "loading", title: "Loading processes…" }, t)) });

/** @param {Process} process @param {State} state @param {string | null} asked the process that the question is about @param {(cx: Context) => void} press @param {Theme} t @returns {Line} */
export function row(process, state, asked, press, t) {
  const { pid, name, comm, block } = process, key = keyOf(process), cpu = `${process.cpu.toFixed(1)}%`, memory = memoryText(process.memory);
  return { height: BUTTON_ROW, stops: [{ id: key, press: block ? undefined : press }], draw: (chosen) => {
    const on = key === (asked ?? chosen), quiet = faint(on, t);
    const action = block || state === "ending" ? div().text_size(SMALL).text_color(quiet).child(block ? block.short : "Ending…")
      : textButton({ id: `end-${pid}`, text: state === "stuck" ? "Force end…" : "End…", about: state === "stuck" ? `${name} did not close when asked` : `Asks before it ends ${name}, process ${pid}`, press }, t);
    return h_flex().id(`process-${pid}`).role("list_item").h(BUTTON_ROW - 2).px(SIDE).gap(GAP).items_center().rounded(4)
      .accessibility_label(spoken(name, `process ${pid}`, `${cpu} of a core, ${memory}`, block && block.why)).tooltip([comm, block?.why].filter(Boolean).join("\n"))
      .when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .child(div().flex_1().min_w(0).truncate().text_color(block ? quiet : t.foreground).child(name))
      .child(cell(WIDTHS.pid).text_size(SMALL).text_color(quiet).child(`${pid}`)).child(cell(WIDTHS.cpu).child(cpu)).child(cell(WIDTHS.memory).child(memory))
      .child(h_flex().w(WIDTHS.action).flex_none().justify_end().child(action));
  } };
}

/** What happened, below the list. @param {string} text @param {boolean} failed @param {Theme} t */
export const message = (text, failed, t) => h_flex().id("processes-said").role("status").accessibility_label(text).flex_none().gap(6).items_center().text_color(t.muted)
  .when(failed, (el) => el.child(icon(ICON.warning).text_color(t.blocked))).child(div().flex_1().min_w(0).child(text));

/** @param {Process} process @param {boolean} force it did not close when asked @param {{ cancel: (cx: Context) => void, end: (cx: Context) => void }} answers @param {Theme} t */
export function question({ name, pid }, force, { cancel, end }, t) {
  const verb = force ? "Force end" : "End process", title = `${force ? "Force end" : "End"} ${name} (${pid})?`;
  const detail = force ? "It did not close when asked. If you force it, it cannot save, and you can lose work." : "It can save and close first. You can lose work that it does not save.";
  return v_flex().id("processes-question").role("alert").accessibility_label(`${title} ${detail}`).flex_none().pt(12).gap(8).border_t_1().border_color(t.border)
    .child(div().text_size(15).line_height("20px").font_semibold().child(title))
    .child(div().line_height("18px").text_color(t.muted).child(detail))
    .child(buttonRow(
      textButton({ id: "processes-cancel", text: "Cancel", size: "dialog", press: cancel }, t),
      textButton({ id: "processes-end", text: verb, kind: "danger", size: "dialog", press: end }, t),
    ));
}
