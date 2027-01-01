// What the list and the steps of the Accounts dialog draw with.
import { h_flex, v_flex } from "gpui-base";
import { div, image, svg } from "gpui-kit";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { dialogTitle } from "../../../shared/ui/layout/dialog.js";
import { MARK, SMALL, faint } from "../../../shared/ui/look.js";
import { agentOf } from "../../../shared/tools.js";

/** @import { Context, Element, FocusHandle } from "gpui-kit" */
/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { KnownAgent } from "../../../shared/tools.js" */
/** @import { CursorRow } from "../model/rows.js" */
/** @import { Accounts } from "../state/accounts.js" */
/** @import { Answer, Answers } from "../state/answers.js" */
/** @import { Connect } from "../state/connect.js" */
/** @import { Cursor } from "../state/cursor.js" */
/** @import { Folders } from "../state/folders.js" */
/** @import { Logins } from "../state/logins.js" */
/** @import { Removal } from "../state/removal.js" */
/**
 * What the views read of the dialog, and what they ask of it.
 * @typedef {{
 *   narrow: boolean, short: boolean, hovered: string, button: FocusHandle, accounts: Accounts, logins: Logins, cursor: Cursor, connect: Connect, folders: Folders, removal: Removal,
 *   dismiss: () => void, back: (cx: Context) => void, pressRefresh: (cx: Context) => void, select: (row: CursorRow, cx: Context) => void,
 *   activate: (a: Account, cx: Context) => void, openRemove: (a: Account, cx: Context) => void, hover: (key: string, over: boolean, cx: Context) => void,
 * }} Dialog
 */

/** The logo of a tool, as Herdr draws it: a glyph of one color or a picture. @param {KnownAgent[]} agents @param {string} tool @param {Theme} t */
export function toolLogo(agents, tool, t) {
  const agent = agentOf(agents, tool);
  if (!agent?.icon) return div().w(MARK).flex_none();
  return agent.tint ? svg(agent.icon).size(MARK).flex_none().text_color(t.muted) : image(agent.icon).w(MARK).h(MARK).flex_none();
}

/** The title of a step and what is below it, which scrolls if it has no room. @param {Dialog} dialog @param {string} title @param {Element[]} parts @param {Theme} t */
export const stepFrame = (dialog, title, parts, t) => [
  dialogTitle(title, () => dialog.dismiss(), t, { back: (cx) => dialog.back(cx) }),
  v_flex().id("acc-step").flex_1().min_h(0).gap(12).overflow_y_scrollbar().children(parts),
];

/** The answers of a step, one below the other, which scroll to the chosen one. @template {Answer} T @param {Answers<T>} step @param {string} name for a screen reader @param {(choice: T) => string} idOf @param {Theme} t */
export function answerRows(step, name, idOf, t) {
  const list = step.choices();
  return !list.length ? [] : [v_flex().id("acc-choices").flex_1().min_h(120).gap(6).overflow_y_scrollbar().track_scroll(step.scroll).role("list_box").accessibility_label(name)
    .children(list.map((choice, i) => {
      const { act, label, hint } = choice, chosen = i === step.at;
      return v_flex().id(`acc-choice-${idOf(choice)}`).flex_none().px(12).py(8).gap(2).rounded(4).border_1().cursor_pointer()
        .border_color(chosen ? t.accent : t.input).bg(chosen ? t.selected : t.raised)
        .role("list_box_option").aria_selected(chosen).accessibility_label(hint ? `${label}. ${hint}.` : label)
        .when(chosen, (el) => el.aria_active_descendant()).when(!chosen, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => step.press(choice, i, cx))
        .child(h_flex().gap(6).items_center().font_semibold().when(act === "delete", (el) => el.child(icon(ICON.remove, 13).text_color(t.blocked))).child(label))
        .when(Boolean(hint), (el) => el.child(div().text_size(SMALL).text_color(faint(chosen, t)).child(hint)));
    }))];
}
