// The lines of the Rules & skills panel: the banner, the verify recipe, the groups and what is in them.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { textButton } from "../../shared/ui/controls/button.js";
import { toggle } from "../../shared/ui/controls/choice.js";
import { chevron } from "../../shared/ui/icon.js";
import { BUTTON_ROW, GAP, PAD, SMALL, faint, focusRing, spoken } from "../../shared/ui/look.js";
import { sectionTitle } from "../../shared/ui/layout/panel.js";
import { banner, count, kindOf, switchAbout } from "./model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Line } from "../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Group, Item, Sources } from "./model.js" */
/** @import { RecipeState } from "./recipe.js" */
/** What the lines need of the panel. `busy`: the setup changes now. @typedef {{ busy: boolean, build: (cx: Context) => void, fold: (group: Group, folded: boolean, cx: Context) => void, open: (item: Item, cx: Context) => void, turn: (item: Item, cx: Context) => void }} View */

const ARROW = 12, STEP = 6; // px of the chevron, and to the name after it
/** Of a row, which starts below the name of its group. */
export const INSET = PAD + ARROW + STEP;
const LINE = "18px";

/** @param {View} view @param {Sources} sources @param {Theme} t @returns {Line[]} */
export function bannerLines({ busy, build }, sources, t) {
  const found = banner(sources), id = "sources-build";
  if (!found) return [];
  return [{
    stops: found.build ? [{ id, press: build }] : [],
    draw: (chosen) => h_flex().id("banner").role("status").flex_none().mx(PAD).my(6).px(10).py(8).gap(10).items_center().rounded(8).bg(t.raised).line_height(LINE).border_1().border_color(t.border)
      .child(div().flex_1().min_w(0).child(found.text))
      .when(Boolean(found.build), (el) => el.child(textButton({ id, text: busy ? "Building…" : found.build, about: "Reads your profile and makes the setup for new sessions", kind: "primary", busy, ring: chosen === id, press: build }, t))),
  }];
}

/** With `found`, the filter decides what shows, and the group does not fold. @param {View} view @param {Sources} sources @param {Group} group @param {boolean} folded @param {Theme} t @param {number} [found] @returns {Line} */
export function groupLine({ fold }, sources, group, folded, t, found) {
  const id = `group-${group.id}`, fixed = found !== undefined, total = fixed ? `${found} found` : count(sources, group);
  /** @param {Context} cx */
  const press = (cx) => fold(group, !folded, cx);
  return {
    stops: fixed ? [] : [{ id, press }],
    draw: (chosen) => div().role("heading").flex_none().pt(10).child(focusRing(Button.new(id), t).disabled(fixed).flex().w_full().h(26).px(PAD - 1).items_center().line_height(LINE)
      .tooltip(group.folder).accessibility_label(spoken(group.name, group.shown, total, fixed ? "" : folded ? "Closed" : "Open"))
      .when(chosen === id, (el) => el.bg(t.selected)).when(!fixed, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => press(cx)))
      .child(h_flex().flex_none().w(ARROW + STEP).text_color(t.muted).when(!fixed, (el) => el.child(chevron(!folded))))
      .child(sectionTitle(group.name, t, { count: total }).text_color(faint(chosen === id, t)))
      .child(div().flex_1().min_w(0).pl(GAP).truncate().text_right().text_size(SMALL).text_color(faint(chosen === id, t)).child(group.shown))),
  };
}

/** @param {View} view @param {string} at the group and place of the item @param {Item} item @param {boolean} loaded @param {Theme} t @returns {Line} */
export function itemLine(view, at, item, loaded, t) {
  const id = `item-${at}`, turn = `switch-${at}`, { name, note, about, source, on = true, missing, kind } = item, live = loaded && on && !missing;
  const opens = kind !== "plugin" && !missing, words = [kindOf(item), on ? "" : "Off", note, about, source].filter(Boolean);
  /** @param {Context} cx */
  const open = (cx) => view.open(item, cx), press = (/** @type {Context} */ cx) => view.turn(item, cx);
  return {
    stops: [{ id, press: opens ? open : undefined }, ...item.switch ? [{ id: turn, press }] : []],
    draw: (chosen) => h_flex().role("list_item").flex_none().min_h(BUTTON_ROW).pl(INSET - 1).pr(item.switch ? PAD : PAD - 1).gap(GAP).items_center().hover((s) => s.bg(t.hover)).when(chosen === id, (el) => el.bg(t.selected))
      .child(focusRing(Button.new(id), t).flex().flex_1().min_w(0).py(3).gap(GAP).items_center().rounded(4).accessibility_label(spoken(name, ...words)).tooltip(words.join("\n"))
        .when(opens, (el) => el.cursor_pointer().on_click((_e, cx) => open(cx)))
        .child(v_flex().flex_1().min_w(0).line_height(LINE).child(div().truncate().text_color(live ? t.foreground : faint(chosen === id, t)).child(name))
          .when(Boolean(note), (el) => el.child(div().text_size(SMALL).text_color(missing ? t.blocked : faint(chosen === id, t)).child(note))))
        .child(div().flex_none().text_size(SMALL).text_color(faint(chosen === id, t)).child(kindOf(item))))
      .when(Boolean(item.switch), (el) => el.child(toggle({ id: turn, on, label: name, about: switchAbout(item), off: view.busy, ring: chosen === turn, change: (_on, cx) => press(cx) }, t))),
  };
}

/** The verify recipe of the repository. @param {RecipeState} state @param {(cx: Context) => void} press opens the editor @param {Theme} t @returns {Line} */
export function recipeLine({ title, details, action, failed }, press, t) {
  const id = "recipe", turn = "recipe-edit";
  return {
    stops: [{ id }, ...action ? [{ id: turn, press }] : []],
    draw: (chosen) => h_flex().id(id).role("list_item").flex_none().px(PAD).py(5).gap(GAP).items_center().line_height(LINE).when(chosen === id, (el) => el.bg(t.selected))
      .accessibility_label(spoken(`Verify recipe: ${title}`, ...details))
      .child(v_flex().flex_1().min_w(0).child(div().child("Verify recipe")).child(div().text_size(SMALL).text_color(failed ? t.blocked : faint(chosen === id, t)).child(title))
        .children(details.map((line) => div().text_size(SMALL).text_color(faint(chosen === id, t)).child(line))))
      .when(Boolean(action), (el) => el.child(textButton({ id: turn, text: action, about: "Opens the verify recipe in this panel", ring: chosen === turn, press }, t))),
  };
}
