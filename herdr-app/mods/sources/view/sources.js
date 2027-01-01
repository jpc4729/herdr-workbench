// The lines of the Rules & skills panel: the banner, the groups and what is in them, and why there are none.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { textButton } from "../../../shared/ui/controls/button.js";
import { toggle } from "../../../shared/ui/controls/choice.js";
import { chevron } from "../../../shared/ui/icon.js";
import { BUTTON_ROW, GAP, PAD, SMALL, faint, focusRing, spoken } from "../../../shared/ui/look.js";
import { sectionTitle } from "../../../shared/ui/layout/panel.js";
import { stateLine, tryAgain } from "../../../shared/ui/layout/state.js";
import { banner, count, isLoaded, kindOf, ordered, switchAbout } from "../model.js";
import { recipeLine } from "./recipe.js";

/** @import { Context } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Line } from "../../../shared/ui/lists/lines.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Filter } from "../../../shared/ui/lists/filter.js" */
/** @import { Group, Item } from "../model.js" */
/** @import { Recipe } from "../state/recipe.js" */
/** @import { SessionSources, Target } from "../state/sources.js" */

const ARROW = 12, STEP = 6; // px of the chevron, and to the name after it
/** Of a row, which starts below the name of its group. */
const INSET = PAD + ARROW + STEP;
const LINE = "18px";

/** @param {SessionSources} session @param {Theme} t @returns {Line[]} */
function bannerLines(session, t) {
  const found = banner(session.result.sources), id = "sources-build", { busy } = session;
  if (!found) return [];
  /** @param {Context} cx */
  const build = (cx) => session.build(cx);
  return [{
    stops: found.build ? [{ id, press: build }] : [],
    draw: (chosen) => h_flex().id("banner").role("status").flex_none().mx(PAD).my(6).px(10).py(8).gap(10).items_center().rounded(8).bg(t.raised).line_height(LINE).border_1().border_color(t.border)
      .child(div().flex_1().min_w(0).child(found.text))
      .when(Boolean(found.build), (el) => el.child(textButton({ id, text: busy ? "Building…" : found.build, about: "Reads your profile and makes the setup for new sessions", kind: "primary", busy, ring: chosen === id, press: build }, t))),
  }];
}

/** With `found`, the filter decides what shows, and the group does not fold. @param {SessionSources} session @param {Group} group @param {boolean} folded @param {Theme} t @param {number} [found] @returns {Line} */
function groupLine(session, group, folded, t, found) {
  const id = `group-${group.id}`, fixed = found !== undefined, total = fixed ? `${found} found` : count(session.result.sources, group);
  /** @param {Context} cx */
  const press = (cx) => session.fold(group, !folded, cx);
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

/** @param {SessionSources} session @param {string} at the group and place of the item @param {Item} item @param {boolean} loaded @param {Theme} t @returns {Line} */
function itemLine(session, at, item, loaded, t) {
  const id = `item-${at}`, turn = `switch-${at}`, { name, note, about, source, on = true, missing, kind } = item, live = loaded && on && !missing;
  const opens = kind !== "plugin" && !missing, words = [kindOf(item), on ? "" : "Off", note, about, source].filter(Boolean);
  /** @param {Context} cx */
  const open = (cx) => session.open(item, cx), press = (/** @type {Context} */ cx) => session.turn(item, cx);
  return {
    stops: [{ id, press: opens ? open : undefined }, ...item.switch ? [{ id: turn, press }] : []],
    draw: (chosen) => h_flex().role("list_item").flex_none().min_h(BUTTON_ROW).pl(INSET - 1).pr(item.switch ? PAD : PAD - 1).gap(GAP).items_center().hover((s) => s.bg(t.hover)).when(chosen === id, (el) => el.bg(t.selected))
      .child(focusRing(Button.new(id), t).flex().flex_1().min_w(0).py(3).gap(GAP).items_center().rounded(4).accessibility_label(spoken(name, ...words)).tooltip(words.join("\n"))
        .when(opens, (el) => el.cursor_pointer().on_click((_e, cx) => open(cx)))
        .child(v_flex().flex_1().min_w(0).line_height(LINE).child(div().truncate().text_color(live ? t.foreground : faint(chosen === id, t)).child(name))
          .when(Boolean(note), (el) => el.child(div().text_size(SMALL).text_color(missing ? t.blocked : faint(chosen === id, t)).child(note))))
        .child(div().flex_none().text_size(SMALL).text_color(faint(chosen === id, t)).child(kindOf(item))))
      .when(Boolean(item.switch), (el) => el.child(toggle({ id: turn, on, label: name, about: switchAbout(item), off: session.busy, ring: chosen === turn, change: (_on, cx) => press(cx) }, t))),
  };
}

/** @param {SessionSources} session @param {Filter} filter @param {Theme} t @returns {Line[]} */
function groupLines(session, filter, t) {
  const { sources } = session.result, filtered = Boolean(filter.query());
  return sources.groups.flatMap((group) => {
    const folded = !filtered && session.isFolded(group), items = folded ? [] : ordered(group).flatMap((item, i) =>
      filter.matches(item.name, kindOf(item), item.note, item.about, item.source, group.name) ? [itemLine(session, `${group.id}-${i}-${item.name}`, item, isLoaded(sources, group), t)] : []);
    if (filtered) return items.length ? [groupLine(session, group, false, t, items.length), ...items] : [];
    return [groupLine(session, group, folded, t), ...items, ...folded || items.length ? [] : [stateLine({ title: "Nothing here" }, t, INSET)]];
  });
}

/** Why no rule or skill shows, or that the list is an old one. @param {SessionSources} session @param {Target} target @param {(cx: Context) => void} again @returns {State | null} */
function nothing({ result }, target, again) {
  if (target.machine) return { title: `This session runs on ${target.machine}`, text: "Rules & skills reads only the folders of this computer." };
  if (result.key !== target.key) return { title: "Loading rules and skills…", kind: "loading" };
  return result.failed ? { title: result.failed, text: result.why, kind: "failed", action: result.again ? tryAgain("Read the rules and skills again", again) : undefined } : null;
}

/** `again` reads all of it, and `edit` opens the recipe. @param {SessionSources} session @param {Target} target @param {Recipe} recipe @param {Filter} filter @param {{ again: (cx: Context) => void, edit: (cx: Context) => void }} press @param {Theme} t @returns {Line[]} */
export function sourceLines(session, target, recipe, filter, { again, edit }, t) {
  const { result } = session, known = result.key === target.key, state = nothing(session, target, again), note = state ? [stateLine(state, t)] : [];
  if (target.machine) return note;
  const verify = recipe.state(target.folder, known ? result.why : ""), recipes = filter.matches("Verify recipe", verify.title, ...verify.details) ? [recipeLine(verify, edit, t)] : [];
  if (!known || !result.sources) return [...note, ...recipes];
  const groups = groupLines(session, filter, t);
  if (!filter.query()) return [...note, ...bannerLines(session, t), ...recipes, ...groups];
  return [...note, ...recipes, ...groups, ...recipes.length || groups.length ? [] : [stateLine({ title: filter.nothing() }, t)]];
}
