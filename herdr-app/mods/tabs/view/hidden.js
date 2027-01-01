// The tabs that the row has no room for: a count at each end, and the list that it opens.
import { div } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { spaces } from "herdr";
import { PREVIEW_WORD } from "../../../shared/window/layout/tab-names.js";
import { ICON, chromeIcon, icon } from "../../../shared/ui/icon.js";
import { SMALL, faint, focusRing } from "../../../shared/ui/look.js";
import { PopupMenu } from "../../../shared/ui/layout/menu.js";
import { selectTab } from "../../../shared/window/files/global.js";
import { stateMark } from "../../../shared/ui/icons/status.js";
import { total } from "../../../shared/words.js";
import { rowFacts } from "../state/facts.js";
import { COUNT } from "./sizes.js";
import { tabIcon, unsavedMark } from "./tab.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Item } from "../../../shared/ui/layout/menu.js" */
/** @import { Facts } from "../state/facts.js" */
/** @import { End } from "./strip.js" */

/** How many tabs are off that end. @param {End} end @param {number} count @param {(cx: Context) => void} press @param {Theme} t */
export function countButton(end, count, press, t) {
  const about = total(count, "more tab"), arrow = icon(chromeIcon(`chevron-${end}`), 11);
  return focusRing(Button.new(`more-${end}`), t).accessibility_label(about).tooltip(about)
    .flex().flex_none().items_center().justify_center().h(22).min_w(COUNT.width).px(4).gap(2).rounded(4).cursor_pointer().text_size(SMALL)
    .bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => { cx.stop_propagation(); press(cx); })
    .when(end === "left", (el) => el.child(arrow)).child(String(count)).when(end === "right", (el) => el.child(arrow));
}

/** The list, with the marks that the tabs have on the row. */
export class HiddenMenu extends PopupMenu {
  /** The hidden tabs as they are now, by their ID. @type {Map<string, Facts>} */
  tabs = new Map();

  /** @param {Context} cx @param {string[]} ids */
  constructor(cx, ids) {
    super(cx, () => {
      const space = spaces().find((s) => s.active), tabs = space ? rowFacts(space).filter(({ id }) => ids.includes(id)) : [];
      this.tabs = new Map(tabs.map((facts) => [facts.id, facts]));
      return [tabs.map(({ id, name }) => ({ id, label: name, run: () => selectTab(id) }))];
    });
  }

  /** @param {Item} item @param {number} at @param {boolean} mine @param {Theme} t */
  row(item, at, mine, t) {
    const facts = this.tabs.get(item.id), { id, tab, note, preview, pin, everywhere, unsaved, deleted, tip, spoken } = facts;
    const state = stateMark(`hidden-state-${id}`, tab.status), quiet = faint(mine, t);
    return super.row({ ...item, icon: tabIcon(facts, t.muted) ?? "" }, at, mine, t).accessibility_label(spoken).tooltip(tip)
      .when(preview, (el) => el.italic()).when(deleted, (el) => el.line_through())
      .child(h_flex().flex_none().gap(7).items_center().not_italic().text_decoration_none().text_size(SMALL).text_color(quiet)
        .when(Boolean(note), (el) => el.child(div().max_w(110).truncate().child(note)))
        .when(preview, (el) => el.child(PREVIEW_WORD))
        .when(Boolean(state), (el) => el.child(state))
        .when(unsaved, (el) => el.child(unsavedMark(facts, t.muted, t)))
        .when(pin, (el) => el.child(icon(ICON.pin)))
        .when(everywhere, (el) => el.child(icon(ICON.spaces))));
  }
}
