// Reads one session that the search found, a page of its messages at a time.
import { div } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { canAnalyze } from "../../../shared/sessions/request.js";
import { iconButton, spacer, textButton } from "../../../shared/ui/controls/button.js";
import { chromeIcon } from "../../../shared/ui/icon.js";
import { SMALL } from "../../../shared/ui/look.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { segments } from "../../../shared/ui/controls/tabs.js";
import { identity, speaker } from "./hits.js";
import { ROW_PAD } from "../view/rows.js";

/** @import { Element } from "gpui-kit" */
/** @import { Detail } from "../../../shared/sessions/search.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @typedef {import("./finder.js").SearchPopup} SearchPopup */

/** @param {Detail} d */
export const canOpenInsights = (d) => !d.error && !d.loading && !d.acting && canAnalyze(d.hit);

// scroll_to_item reveals one direct child. Keep the heading and the start
// of its message together. Long replies need several keyboard stops.
/** @param {Detail} detail @param {number} limit */
function messageBlocks({ messages, hit }, limit) {
  const wrap = new RegExp(".{1," + limit + "}(?:\\s|$)|.{1," + limit + "}", "gu");
  return messages.flatMap(({ text, role, at }) => {
    const match = at === hit.at && role === hit.role;
    const label = speaker(role) + " · " + (at + 1) + (match ? " · Match" : "");
    const blocks = text.split(/\r\n|[\r\n\u2028\u2029]/).flatMap((line) => line.match(wrap) ?? [""]);
    return blocks.map((text, i) => ({ text, match, heading: i === 0 ? label : "", last: i === blocks.length - 1 }));
  });
}

/** The messages on the screen, and the block of them that ↑ and ↓ reached. */
export class Transcript {
  scroll = ScrollHandle.new();
  /** @type {Detail["messages"] | null} */
  page = null;
  /** @type {ReturnType<typeof messageBlocks>} */
  blocks = [];
  block = 0;
  limit = 0;

  /** Starts at the match of a new page. @param {Detail} d @param {number} limit the letters of a block */
  show(d, limit) {
    if (d.messages === this.page && limit === this.limit) return;
    this.page = d.messages;
    this.limit = limit;
    this.blocks = messageBlocks(d, limit);
    this.block = Math.max(0, this.blocks.findIndex((block) => block.match));
    if (d.messages.length) this.scroll.scroll_to_item(this.block);
  }

  /** @param {Detail} d @param {number} step */
  move(d, step) {
    if (d.messages !== this.page || !this.blocks.length) return false;
    this.block = Math.max(0, Math.min(this.blocks.length - 1, this.block + step));
    this.scroll.scroll_to_item(this.block);
    return true;
  }

  /** @param {Element | null} state in place of the messages, or above them @param {Theme} t */
  draw(state, t) {
    return v_flex().id("search-transcript").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
      .children(this.blocks.map(({ text, heading, match, last }) =>
        v_flex().flex_none().px(ROW_PAD).when(match, (el) => el.bg(t.selected)).when(last, (el) => el.pb(8))
          .when(Boolean(heading), (el) => el.child(div().h(24).pt(5).text_size(SMALL).font_semibold().text_color(match ? t.foreground : t.muted).child(heading)))
          .child(div().whitespace_normal().child(text || " "))))
      .when(Boolean(state), (el) => el.child(div().flex_none().px(ROW_PAD).py(6).child(state)));
  }
}

/** @param {Detail} d @returns {State | null} */
function readerState({ error, loading, messages, prompts, hit }) {
  if (error) return { title: !messages.length ? "Cannot read this session" : hit.terminal ? "Cannot show this session" : "Cannot resume this session", text: error, kind: "failed" };
  if (loading) return { title: "Loading messages…", kind: "loading" };
  return messages.length ? null : { title: prompts ? "No prompts here" : "No saved messages" };
}

/** All below the title. @param {SearchPopup} finder @param {Detail} d @param {Theme} t @param {number} width @param {number} height */
export function reader(finder, d, t, width, height) {
  const { search: s, transcript } = finder, { hit } = d, compact = width < 300, state = readerState(d);
  transcript.show(d, Math.max(16, Math.floor((width - 40) / 10) * Math.max(1, Math.min(6, Math.floor((height - 130) / 24)))));
  const meta = identity(hit, hit.gone ? "Folder removed" : undefined);
  const failed = state?.kind === "failed", note = state && stateNote({ ...state, action: failed ? tryAgain("Read it again (⌃R)", (cx) => s.retry(cx)) : undefined }, t);
  const starts = !d.error && !d.loading && !hit.gone;
  return [
    ...height >= 170 ? [div().id("search-meta").flex_none().px(ROW_PAD).truncate().text_size(SMALL).line_height("18px").text_color(t.muted).tooltip(`${meta}\n${hit.cwd}`).child(meta)] : [],
    ...height >= 135 ? [h_flex().h(32).flex_none().items_center().gap(6)
      .child(segments({
        id: "search-show", label: "What to read", current: d.prompts, choose: (prompts, cx) => s.prompts(cx, prompts),
        options: compact ? [[false, "All"], [true, "Mine"]] : [[false, "Whole conversation"], [true, "Only my prompts"]],
      }, t))
      .child(spacer())
      .child(iconButton({ id: "search-earlier", icon: chromeIcon("chevron-left"), about: "Earlier messages (←)", off: !d.prev, press: (cx) => s.page(cx, -1) }, t))
      .child(iconButton({ id: "search-later", icon: chromeIcon("chevron-right"), about: "Later messages (→)", off: !d.next, press: (cx) => s.page(cx, 1) }, t))] : [],
    failed && d.messages.length ? div().flex_none().px(ROW_PAD).py(6).child(note) : null,
    transcript.draw(failed && d.messages.length ? null : note, t),
    height >= 100 && (starts || canOpenInsights(d)) ? h_flex().h(33).pt(4).flex_none().items_center().justify_end().gap(8).border_t_1().border_color(t.border)
      .when(canOpenInsights(d), (el) => el.child(textButton({ id: "search-insights", text: "Insights", about: "Open Insights (⌃⇧I)", press: () => finder.analyze(d) }, t)))
      .when(starts, (el) => el.child(textButton({
        id: "search-act", text: hit.terminal ? "Show session" : "Resume", about: hit.terminal ? "Go to its terminal (⌘↵)" : "Resume it in a new space (⌘↵)", kind: "primary", busy: d.acting,
        press: (cx) => { if (s.detail === d) s.act(cx, finder.dismiss); },
      }, t))) : null,
  ].filter(Boolean);
}
