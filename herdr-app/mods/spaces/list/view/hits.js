// The search of Sessions: its field with the buttons beside it, what the search says about itself, and the sessions that
// it found, which look like those of the list with an excerpt below.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { hitGroups } from "./menus.js";
import { lastColumn } from "./rows.js";
import { HIT_STATES, stateWords } from "../../../../shared/sessions/live/status.js";
import { SORTS, nextSort, searchCheckout } from "../../../../shared/sessions/search.js";
import { spacesIcon } from "../../../../shared/paths.js";
import { age } from "../../../../shared/time.js";
import { toolName } from "../../../../shared/tools.js";
import { iconButton, linkButton, textButton } from "../../../../shared/ui/controls/button.js";
import { textField } from "../../../../shared/ui/controls/field.js";
import { ICON, icon, spinner } from "../../../../shared/ui/icon.js";
import { SMALL, TEXT, TWO_LINES, amber, faint } from "../../../../shared/ui/look.js";
import { hoverRow } from "../../../../shared/ui/lists/session-row.js";
import { noMatch, stateNote, tryAgain } from "../../../../shared/ui/layout/state.js";
import { logo, stateIcon } from "../../../../shared/ui/icons/status.js";
import { total } from "../../../../shared/words.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { RowMenu, View } from "./rows.js" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */

/** In px: the line of an excerpt. */
const EXCERPT = 18, MARK = 16, SIDE = 8;
/** @param {Hit} hit */
const hasExcerpt = (hit) => hit.role !== "name" && Boolean(hit.excerpt);
/** @param {Hit} hit */
export const hitHeight = (hit) => TWO_LINES + (hasExcerpt(hit) ? EXCERPT : 0);

/** @param {View} view @param {Element[]} beside @param {Theme} t */
export const searchField = (view, beside, t) => h_flex().id("session-search").flex_none().px(8).pb(6).gap(4).items_center().on_key_down(view.search.key)
  .child(textField({
    id: "session-query", input: view.search.query, label: "Search sessions", typing: view.search.focused, icon: ICON.search,
    clear: view.search.results.active ? (cx) => view.search.clear(cx) : undefined,
  }, t).flex_1().min_w(0)).children(beside);

/** Changes the order of the results. @param {View} view @param {Theme} t */
export function sortButton(view, t) {
  const { results } = view.search, next = nextSort(results.sort), icon = spacesIcon("arrow-down-up");
  const about = `Sorted by ${SORTS.get(results.sort).toLowerCase()}. Change to ${SORTS.get(next).toLowerCase()}`;
  /** @param {Context} cx */
  const press = (cx) => {
    if (!results.active) return;
    results.update(cx, results.query, results.status, next);
    cx.notify();
  };
  return iconButton({ id: "search-sort", icon, about, size: 26, glyph: 14, press }, t);
}

/** What the search says while it reads, or why a part of it failed. An error shows in full. @param {View} view @param {Theme} t @returns {Element[]} */
export function searchStatus(view, t) {
  const { results } = view.search, failed = results.picked?.error, errors = failed ? [failed] : results.warnings;
  if (!errors.length) {
    const text = results.loading ? "Searching…" : results.refreshing ? "Updating history…" : results.picked?.acting ? "Resuming…" : "";
    return text ? [h_flex().id("search-status").role("status").accessibility_label(text).flex_none().px(16).h(24).gap(6).items_center().text_size(TEXT).text_color(t.muted).child(spinner(t.muted)).child(text)] : [];
  }
  const text = errors.join("\n"), again = tryAgain(failed ? "Search again" : "Read the history again", (cx) => { results.retry(cx); cx.notify(); });
  return [h_flex().id("search-status").role("alert").accessibility_label(text).tooltip(text).flex_none().px(16).pb(6).gap(8).items_start().text_size(TEXT).line_height("18px").text_color(t.foreground)
    .child(div().pt(3).flex_none().child(icon(ICON.warning).text_color(amber())))
    .child(div().flex_1().min_w(0).whitespace_normal().child(errors[0])).child(textButton(again, t))];
}

/** @param {Hit} hit */
function hitTexts(hit) {
  const title = hit.name || hit.id, checkout = [hit.machine, searchCheckout(hit)].filter(Boolean).join(" › "), account = hit.profile || toolName(hit.tool);
  const state = !hit.terminal ? "Saved" : hit.state ? stateWords(HIT_STATES[hit.state]) : "Open";
  const excerpt = hasExcerpt(hit) ? `${hit.role === "user" ? "You" : "Assistant"} · ${hit.excerpt}` : "";
  const tip = [title, [account, state, hit.gone && "folder removed"].filter(Boolean).join(" · "), checkout, hit.cwd, hit.count > 0 && total(hit.count, "match", "matches"), excerpt];
  return { title, checkout, account, state, excerpt, past: hit.gone ? "folder removed" : age(hit.time, Date.now()), tip: tip.filter(Boolean).join("\n") };
}

/** A session that matches. @param {View} view @param {{ id: string, hit: Hit }} result @param {Theme} t @param {boolean} visible */
export function searchResult(view, { id, hit }, t, visible) {
  const { search } = view, selected = hit.key === search.results.selected, soft = faint(selected, t);
  const row = h_flex().id(id).h(hitHeight(hit)).flex_none().role("list_box_option").aria_selected(selected)
    .when(selected, (el) => el.aria_active_descendant().bg(t.selected)).on_click((_e, cx) => search.readHit(hit, cx));
  if (!visible) return row;
  const { title, checkout, account, state, excerpt, past, tip } = hitTexts(hit);
  /** @type {RowMenu} */
  const menu = { title, groups: () => hitGroups(view, hit) };
  const mark = hit.terminal ? stateIcon(HIT_STATES[hit.state]) : icon(ICON.history).text_color(soft);
  return row.pl(SIDE).pr(2).gap(8).items_start().pt(5).rounded(4).cursor_pointer().tooltip(tip).accessibility_label(tip).text_size(SMALL).text_color(soft).line_height("16px")
    .when(!selected, (el) => el.hover((s) => s.bg(t.hover))).on_mouse_down("right", (_e, cx) => view.openMenu(id, cx, menu)).on_hover((on, cx) => hoverRow(view, id, on, cx))
    .child(div().w(MARK).pt(3).flex_none().flex().justify_center().child(mark))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(h_flex().items_center().gap(4).line_height("18px").child(logo(view.agent(hit.tool), soft))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT).text_color(t.foreground).child(title)).when(Boolean(past), (el) => el.child(div().flex_none().child(past))))
      .child(h_flex().items_center().gap(4).child(div().flex_1().min_w(0).truncate().child(checkout))
        .when(!view.tight, (el) => el.child(div().flex_none().max_w(120).truncate().child(account)).child("·")).child(div().flex_none().child(state)))
      .when(Boolean(excerpt), (el) => el.child(div().w_full().truncate().line_height("17px").text_color(t.foreground).child(excerpt))))
    .child(div().ml(-4).flex_none().child(lastColumn(view, id, menu, null, null, t)));
}

/** @param {View} view @param {Theme} t */
export const noHits = (view, t) => div().id("no-matches").flex_none().py(14).px(SIDE)
  .child(stateNote({ title: noMatch(view.search.results.query), action: { id: "search-clear", text: "Clear search", press: (cx) => view.search.clear(cx) } }, t));

/** @param {View} view @param {Theme} t */
export const moreResults = (view, t) => h_flex().flex_none().px(14).pb(6).child(linkButton({ id: "search-more", text: "More results", press: view.search.more }, t));
