// Draws the search: its field, what it searches and how it sorts, the views and sessions that it found, and why there are none.
import { div } from "gpui-kit";
import { Scrollbar, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { shortcut } from "../../../../shared/ui/shortcut.js";
import { spacer, textButton } from "../../../../shared/ui/controls/button.js";
import { textField } from "../../../../shared/ui/controls/field.js";
import { ICON } from "../../../../shared/ui/icon.js";
import { SMALL, faint } from "../../../../shared/ui/look.js";
import { stateNote, tryAgain } from "../../../../shared/ui/layout/state.js";
import { logo } from "../../../../shared/ui/icons/status.js";
import { segments } from "../../../../shared/ui/controls/tabs.js";
import { noMatch, total } from "../../../../shared/words.js";
import { FOOTER_HEIGHT, footer } from "../../../../shared/ui/layout/footer.js";
import { identity, lastOpenWords, speaker } from "../state/hits.js";
import { ROW_PAD } from "../../view/rows.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { State } from "../../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Finder, Line } from "../state/results.js" */
const FIELD = 34, CONTROLS = 32, GAP = 4;
const FILTERS = { short: "you:   ai:   tool:   repo:   after:   is:", full: 'Try "exact words", you:, ai:, tool:, repo:, after:7d, is:running or is:saved' };
const RECENT_FILTERS = { short: "you:   ai:   tool:   repo:   after:", full: 'Try "exact words", you:, ai:, tool:, repo: or after:7d' };

/** @param {Line} line @param {boolean} selected @param {Theme} t */
function drawLine({ key, height, label, header, hit, recent, agent }, selected, t) {
  const row = v_flex().id(key).h(height).flex_none().justify_center().pl(ROW_PAD).pr(12);
  if (header) return row.text_size(SMALL).font_semibold().text_color(t.muted).child(label);
  const matches = hit?.count ? total(hit.count, "match", "matches") : "";
  const excerpt = hit && hit.role !== "name" ? `${speaker(hit.role)} · ${hit.excerpt}` : "";
  const detail = hit ? identity(hit, recent ? "" : undefined) : "", last = recent ? lastOpenWords(hit) : null, key_ = key === "app.palette" ? shortcut(key) : "";
  const description = [label, matches, detail, last?.full, hit?.cwd, hit && !hit.name && `ID ${hit.id}`, excerpt].filter(Boolean).join("\n");
  /** @param {string} text */
  const side = (text) => div().flex_none().text_size(SMALL).text_color(faint(selected, t)).child(text);
  return row.role("list_box_option").aria_selected(selected).accessibility_label(description)
    .tooltip(recent && !hit.gone ? `${description}\nClick to resume, right-click for more` : description)
    .rounded(4).cursor_pointer().when(selected, (el) => el.bg(t.selected).aria_active_descendant())
    .when(!selected, (el) => el.hover((s) => s.bg(t.hover)))
    .child(h_flex().items_center().gap(6)
      .when(Boolean(recent), (el) => el.child(logo(agent, t.muted, 14)))
      .child(div().flex_1().min_w(0).truncate().when(Boolean(hit?.gone), (el) => el.text_color(faint(selected, t))).child(label))
      .when(Boolean(matches), (el) => el.child(div().flex_none().text_size(SMALL).text_color(selected ? t.foreground : t.accent).child(matches)))
      .when(Boolean(last?.short), (el) => el.child(side(last.short)))
      .when(Boolean(key_), (el) => el.child(side(key_))))
    .when(Boolean(detail), (el) => el.child(div().truncate().text_size(SMALL).text_color(faint(selected, t)).child(detail)))
    .when(Boolean(excerpt), (el) => el.child(div().truncate().child(excerpt)));
}

/** Why no session shows, or null. @param {Finder} finder @returns {State | null} */
function nothing(finder) {
  const { search: s, query, opening, prompts, recent } = finder;
  if (s.rows.length) return null;
  if (s.loading || s.refreshing) return { title: "Loading sessions…", kind: "loading" };
  if (s.warnings.length) return { title: "Cannot search the sessions", text: s.warnings.join(" "), kind: "failed", action: tryAgain("Search again (⌃R)", (cx) => finder.retry(cx)) };
  if (query.trim() && query !== opening) return { title: noMatch(query.trim()) };
  if (query.trim()) return { title: "No recent sessions here", text: "Clear the field to see those of other folders." };
  return { title: prompts ? "No prompts yet" : recent ? "No recent sessions" : "No sessions yet" };
}

/** @param {Element} state */
const boxed = (state) => div().flex_none().px(ROW_PAD).py(6).child(state);

/** The list, with what it says when it has no session. @param {Finder} finder @param {(key: string, cx: Context) => void} openMenu @param {Theme} t @param {number} height */
function results(finder, openMenu, t, height) {
  const { lines, selected } = finder, state = nothing(finder);
  const list = v_virtual_list("search-results", lines.length, lines.map((r) => r.height), (i) => lines[i].key,
    ({ start, end }) => lines.slice(start, end).map((r) => drawLine(r, r.key === selected, t)))
    .size_full().track_scroll(finder.scroll)
    .on_item_click((id, cx) => { if (finder.lines === lines) finder.pick(id, cx); })
    .when(finder.recent, (el) => el.on_item_secondary_click((id, _e, cx) => {
      if (finder.lines !== lines) return;
      openMenu(id, cx);
      cx.notify();
    }));
  // The virtual list needs a height. It shrinks for what stands below it.
  const full = lines.reduce((sum, line) => sum + line.height, 0);
  return v_flex().flex_1().min_h(0)
    .when(lines.length > 0, (el) => el.child(div().relative().h(Math.min(full, height)).min_h(0).role("list_box").accessibility_label(finder.recent ? "Recent sessions" : "Views and sessions")
      .child(list).child(Scrollbar.vertical("search-results").absolute().inset_0())))
    .when(Boolean(state), (el) => el.child(boxed(stateNote(state, t))));
}

/** What it searches and in what order, and that it works or could not read all of it. @param {Finder} finder @param {Theme} t @param {boolean} compact */
function controls(finder, t, compact) {
  const { search: s, prompts, sorts, recent } = finder, sort = sorts.get(s.sort), filters = recent ? RECENT_FILTERS : FILTERS;
  const warning = s.rows.length ? s.warnings.join(" · ") : "";
  const status = warning || (s.picked?.acting ? "Opening…" : !s.rows.length ? "" : s.loading ? "Searching…" : s.refreshing ? "Updating…" : "");
  return h_flex().h(CONTROLS).flex_none().items_center().gap(6)
    .child(segments({
      id: "search-scope", label: "What to search", current: prompts, options: [[false, "All"], [true, "Prompts"]],
      choose: (value, cx) => { finder.update(cx, value); finder.input.focus(); cx.notify(); },
    }, t))
    .child(textButton({
      id: "search-sort", text: compact ? sort.replace(" match", "").replace("Most recent", "Recent") : `Sort: ${sort.toLowerCase()}`, about: `Sorted by ${sort.toLowerCase()}. Press to change (⌃S)`,
      press: (cx) => { finder.sort(cx); cx.notify(); },
    }, t))
    .child(status || !compact ? div().id("search-status").flex_1().min_w(0).truncate().text_size(SMALL).text_color(warning ? t.blocked : t.muted)
      .tooltip(status || filters.full).child(status || filters.short) : spacer())
    .when(Boolean(warning), (el) => el.child(textButton(tryAgain("Search again (⌃R)", (cx) => finder.retry(cx)), t)));
}

/** The keys that work on the line with the highlight. @param {Finder} finder @param {boolean} compact */
function keys({ recent, selected, lines, opening, input, search }, compact) {
  const line = lines.find((r) => r.key === selected), value = input.value();
  const resumes = recent && line?.hit && !line.hit.gone;
  const verb = !line ? "" : line.key === "more" ? "load more" : resumes ? "resume" : line.hit ? "read" : "open";
  return [
    verb && `↵ ${verb}`,
    ...compact ? [] : [resumes && "⌃O read", recent && line?.hit && "⇧F10 more", !recent && "⌃P prompts", search.rows.length > 0 && "⌃S sort"],
    value && value !== opening ? "Esc clear" : "Esc close",
  ].filter(Boolean);
}

/** @param {Finder} finder @param {(key: string, cx: Context) => void} openMenu @param {Theme} t @param {number} width @param {number} height */
export function browser(finder, openMenu, t, width, height) {
  const { picked } = finder.search, compact = width < 300, hasControls = height >= 110, hasFooter = height >= 175;
  const room = height - FIELD - GAP - (hasControls ? CONTROLS + GAP : 0) - (hasFooter ? FOOTER_HEIGHT + GAP : 0);
  return [
    textField({
      id: "search-field", input: finder.input, label: finder.name, typing: finder.focused, size: "dialog", icon: ICON.search,
      clear: finder.input.value() ? (cx) => finder.clear(cx) : undefined,
    }, t),
    ...hasControls ? [controls(finder, t, compact)] : [],
    results(finder, openMenu, t, room),
    ...picked?.error ? [boxed(stateNote({ title: "Cannot resume this session", text: picked.error, kind: "failed" }, t))] : [],
    ...hasFooter ? [footer(keys(finder, compact), t)] : [],
  ];
}
