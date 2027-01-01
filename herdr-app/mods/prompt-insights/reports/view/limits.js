// The limits of each account, beside where even use of each would be now.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { nearLimit } from "../../../../shared/sessions/accounts.js";
import { ago } from "../../../../shared/time.js";
import { SMALL, amber } from "../../../../shared/ui/look.js";
import { tryAgain } from "../../../../shared/ui/layout/state.js";
import { limitRows } from "../model/limits.js";
import { message } from "./numbers.js";
import { note, title } from "./parts.js";

/** @import { Color } from "gpui-kit" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Limit } from "../model/limits.js" */
/** @import { Page } from "./parts.js" */

const EVEN = "Where even use would be now";

/** Red as in Accounts, when little is left, and amber for one that runs out before its reset. @param {Limit} row @param {Theme} t @returns {Color | null} */
const alarm = ({ used, runsOut }, t) => nearLimit(used) ? t.blocked : runsOut ? amber() : null;

/** The mark of even use. @param {Theme} t */
const mark = (t) => div().w(2).h(12).flex_none().bg(t.foreground);

/** @param {Limit} row @param {number} i @param {Theme} t */
function bar(row, i, t) {
  const track = div().relative().h(6).rounded(3).bg(t.selected)
    .child(div().h(6).rounded(3).bg(alarm(row, t) ?? t.accent).w(`${Math.min(100, Math.max(0, row.used))}%`));
  // The mark is too thin to point at, so the area around it has the tooltip.
  if (row.even != null) track.child(h_flex().id("even-" + i).absolute().top(-6).left(`${Math.min(99, row.even)}%`).ml(-6).w(14).h(18)
    .items_center().justify_center().tooltip(EVEN).child(mark(t)));
  return track;
}

/** @param {Limit} row @param {number} i @param {Theme} t */
function limitRow(row, i, t) {
  const { name, window, used, runsOut, outlook, notes } = row, color = alarm(row, t), value = Math.round(used) + "% used";
  const words = h_flex().flex_wrap().gap(4).text_size(SMALL).text_color(t.muted);
  if (outlook) words.child(div().when(runsOut, (el) => el.text_color(color)).child(outlook + (notes.length ? "." : "")));
  if (notes.length) words.child(div().min_w(0).whitespace_normal().child(notes.join(". ")));
  return v_flex().gap(7).pb(22).role("label").accessibility_label([name, window, value, [outlook, ...notes].filter(Boolean).join(". ")].join(", "))
    .child(h_flex().items_center().gap(8)
      .child(h_flex().flex_1().min_w(0).items_center().gap(8).child(div().id("limit-" + i).min_w(0).truncate().tooltip(name).child(name)).child(note(window, t).flex_none()))
      .child(div().flex_none().when(!!color, (el) => el.text_color(color).font_semibold()).child(value)))
    .child(bar(row, i, t))
    .child(words);
}

/** @param {Page} page */
export function limits(page) {
  const { ui: { t }, source, aside, below } = page, { limits, filters } = source, now = Date.now() / 1000;
  const { rows, checked } = limitRows(limits.accounts ?? [], filters.tool, now), marked = rows.some((row) => row.even != null);
  aside.add(v_flex().gap(6).pb(20).pt(below ? 32 : 0)
    .child(h_flex().items_center().justify_between().gap(8).child(title("Limits"))
      .when(checked > 0, (el) => el.child(note("Checked " + ago(checked * 1000, now * 1000), t))))
    .when(marked, (el) => el.child(h_flex().items_center().gap(8).child(mark(t)).child(note(EVEN, t)))));
  if (limits.loading && (limits.error || !limits.accounts)) message(page, aside, { kind: "loading", title: "Loading limits…" });
  else if (limits.error) message(page, aside, { kind: "failed", title: "Cannot read the saved limits", text: limits.error,
    action: tryAgain("Read the saved limits again", (cx) => limits.load(cx), { id: "limits-retry" }) });
  else if (!rows.length) message(page, aside, { title: "No limits are saved", text: "Accounts asks each account for its limits.",
    action: { id: "open-accounts", text: "Open Accounts", press: (cx) => source.openAccounts(cx) } });
  rows.forEach((row, i) => aside.add(limitRow(row, i, t)));
}
