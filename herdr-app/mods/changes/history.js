// The last commits, in the lower part of the panel. The list folds, and it asks
// Git only while it is open.
import { div, svg } from "gpui-kit";
import { Button, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { ago } from "../../shared/git-state.js";
import { FIRST, history } from "./git.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { At, Commit } from "./git.js" */
/** What the panel does for a click. `amendable`: why Amend is off, or "". @typedef {{ ring: string, off: boolean, amendable: string, toggle: (cx: Context) => void, more: (cx: Context) => void, open: (commit: Commit, cx: Context) => void, undo: (commit: Commit, cx: Context) => void, amend: (commit: Commit, cx: Context) => void }} Actions */

const PAGE = 10, ROW = 26, MAX_HEIGHT = 190;
export const HEADER = "history", MORE = "history-more";
/** @param {Commit} commit */
export const commitStop = (commit) => `commit-${commit.id}`;

export class History {
  constructor() {
    this.scroll = ScrollHandle.new();
    this.open = false;
    this.clear();
  }

  clear() {
    this.count = PAGE;
    /** @type {Commit[] | null} */
    this.commits = null;
    this.hasMore = false;
    this.error = "";
  }

  /** @param {At} at @param {() => boolean} current */
  async load(at, current) {
    if (!this.open) return;
    try {
      const { commits, more } = await history(at, this.count);
      if (current()) [this.commits, this.hasMore, this.error] = [commits, more, ""];
    } catch (e) {
      if (current()) this.error = e instanceof Error ? e.message : String(e);
    }
  }

  /** What a redraw would show, as text. */
  look() {
    return this.open ? JSON.stringify([this.commits, this.hasMore, this.error]) : "";
  }

  /** The places for the arrow keys. */
  stops() {
    return [HEADER, ...this.open ? (this.commits ?? []).map(commitStop) : [], ...this.open && this.hasMore ? [MORE] : []];
  }

  /** @param {string} stop */
  reveal(stop) {
    const at = this.stops().indexOf(stop) - 1;
    if (at >= 0) this.scroll.scroll_to_item(at);
  }

  /** @param {Record<string, Color>} t @param {Actions} actions @returns {Element} */
  draw(t, { ring, off, amendable, toggle, more, open, undo, amend }) {
    const last = this.open ? this.commits?.[0] : undefined;
    /** @param {string} stop */
    const border = (stop) => ring === stop ? t.accent : "#00000000";
    /** @param {string} id @param {string} label @param {string} about @param {string} block @param {(commit: Commit, cx: Context) => void} click */
    const button = (id, label, about, block, click) => Button.new(id).disabled(off || Boolean(block)).accessibility_label(`${about}. ${block}`).tooltip(block || about)
      .flex().flex_none().items_center().h(20).px(7).rounded(5).text_size(11.5).border_1().border_color(t.border).focus((s) => s.border_color(t.accent))
      .text_color(off || block ? t.dim : t.foreground).when(!off && !block, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => click(last, cx))).child(label);
    const pushed = last?.pushed ? "This commit is already on a remote" : "";
    return v_flex().id("history").flex_none().border_t(1).border_color(t.border)
      .child(h_flex().h(30).px(8).gap(6).items_center().text_size(12)
        .child(h_flex().id(HEADER).role("button").accessibility_label(`History, ${this.open ? "open" : "closed"}`).flex_1().min_w(0).h(24).px(4).gap(5).items_center().rounded(6)
          .border_1().border_color(border(HEADER)).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => toggle(cx))
          .child(svg(`mods/workspace-chrome/chevron-${this.open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted)).child("History"))
        .when(Boolean(last), (el) => el
          .child(button("history-undo", "Undo", "Undo the last commit and keep its changes staged", pushed || (last.parents.length ? "" : FIRST), undo))
          .child(button("history-amend", "Amend", "Put the staged changes and the message in the last commit", pushed || amendable, amend))))
      .when(this.open, (el) => el.child(v_flex().id("history-list").role("list").accessibility_label("Last commits").max_h(MAX_HEIGHT).overflow_y_scrollbar().track_scroll(this.scroll).px(8).pb(6)
        .children((this.commits ?? []).map((commit) => {
          const age = ago(commit.at, Date.now()), subject = commit.subject || "No message", where = commit.pushed ? "Pushed" : "Not pushed";
          return h_flex().id(commitStop(commit)).role("list_item").accessibility_label(`${subject}, ${commit.author}, ${age}, ${where}`)
            .tooltip(`${subject}\n${commit.author} · ${age} · ${where} · ${commit.id.slice(0, 7)}`)
            .flex_none().h(ROW).px(5).gap(8).items_center().rounded(6).border_1().border_color(border(commitStop(commit))).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => open(commit, cx))
            // The arrow is the one of Spaces for a commit to push.
            .child(div().w(10).flex_none().text_size(11).text_color(t.accent).child(commit.pushed ? "" : "↑"))
            .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(subject))
            .child(div().max_w(90).min_w(0).truncate().text_size(11).text_color(t.muted).child(commit.author))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(age));
        }))
        .when(this.hasMore, (el) => el.child(h_flex().id(MORE).role("button").accessibility_label("Show more commits").flex_none().h(ROW).px(23).items_center().rounded(6)
          .border_1().border_color(border(MORE)).text_size(12).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => more(cx)).child("Show more")))
        .when(!this.commits?.length || Boolean(this.error), (el) => el.child(div().p(5).text_size(12).text_color(t.dim).child(this.error || (this.commits ? "No commits yet" : "Loading commits…"))))));
  }

  /** The user asks for more. */
  grow() {
    this.count += 2 * PAGE;
  }
}
