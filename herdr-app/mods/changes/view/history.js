// The last commits, in the lower part of the panel. The list folds, and it asks
// Git only while it is open.
import { div } from "gpui-kit";
import { ScrollHandle, h_flex, v_flex } from "gpui-base";
import { errorMessage } from "../../../shared/errors.js";
import { ago } from "../../../shared/time.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { chevron } from "../../../shared/ui/icon.js";
import { CLEAR, GAP, PANEL_ROW, SMALL, TEXT } from "../../../shared/ui/look.js";
import { scrollList } from "../../../shared/ui/layout/menu.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { FIRST, history } from "../git/commands.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { At, Commit } from "../git/commands.js" */
/** What the panel does for a click. `amendable`: why Amend is off, or "". `own` prepares a button for the panel. @typedef {{ ring: string, off: boolean, amendable: string, own: (button: Element) => Element, toggle: (cx: Context) => void, load: (cx: Context) => void, more: (cx: Context) => void, open: (commit: Commit, cx: Context) => void, undo: (commit: Commit, cx: Context) => void, amend: (commit: Commit, cx: Context) => void }} Actions */

const PAGE = 10, MAX_HEIGHT = 190;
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
      if (current()) this.error = errorMessage(e);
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

  /** What stands in place of the commits. @param {Theme} t @param {Pick<Actions, "load" | "own">} actions @returns {Element} */
  note(t, { load, own }) {
    if (this.error) return stateNote({ kind: "failed", title: "Cannot read the history", text: this.error, action: tryAgain("Read the history again", load, { id: "history-retry" }), own }, t);
    return stateNote(this.commits ? { title: "No commits yet" } : { kind: "loading", title: "Loading commits…" }, t);
  }

  /** @param {Theme} t @param {Actions} actions @returns {Element} */
  draw(t, { ring, off, amendable, own, toggle, load, more, open, undo, amend }) {
    const last = this.open ? this.commits?.[0] : undefined;
    /** A line that opens with a click and that the arrow keys go to. @param {Element} el @param {string} stop @param {(cx: Context) => void} press */
    const place = (el, stop, press) => el.id(stop).px(5).items_center().rounded(4).border_1().border_color(ring === stop ? t.accent : CLEAR).when(ring === stop, (el) => el.aria_active_descendant())
      .cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => press(cx));
    /** @param {string} id @param {string} text @param {string} about @param {string} block @param {(commit: Commit, cx: Context) => void} press */
    const button = (id, text, about, block, press) => textButton({ id, text, about: block || about, off: off || Boolean(block), press: (cx) => press(last, cx) }, t);
    const pushed = last?.pushed ? "This commit is already on a remote" : "";
    const long = (this.stops().length - 1) * PANEL_ROW > MAX_HEIGHT;
    return v_flex().id("history").flex_none().border_t(1).border_color(t.border).text_size(TEXT)
      .child(h_flex().h(30).pl(8).pr(10).gap(GAP).items_center()
        .child(place(h_flex().flex_1().min_w(0).h(24).gap(5), HEADER, toggle).role("button").accessibility_label(`History, ${this.open ? "open" : "closed"}`)
          .child(chevron(this.open).text_color(t.muted)).child("History"))
        .when(Boolean(last), (el) => el
          .child(button("history-undo", "Undo", "Undo the last commit and keep its changes staged", pushed || (last.parents.length ? "" : FIRST), undo))
          .child(button("history-amend", "Amend", "Put the staged changes and the message in the last commit", pushed || amendable, amend))))
      .when(this.open, (el) => el.child(div().role("list").accessibility_label("Last commits").px(8).pb(6)
        .child(scrollList("history-list", MAX_HEIGHT, this.scroll, this.rows(t, place, { load, own, more, open }, long), long))));
  }

  /** @param {Theme} t @param {(el: Element, stop: string, press: (cx: Context) => void) => Element} place makes a place for the arrow keys @param {Pick<Actions, "load" | "own" | "more" | "open">} actions @param {boolean} long whether a scroll bar is over the right end @returns {Element[]} */
  rows(t, place, { load, own, more, open }, long) {
    const now = Date.now();
    return [
      ...(this.commits ?? []).map((commit) => {
        const age = ago(commit.at, now), subject = commit.subject || "No message", where = commit.pushed ? "Pushed" : "Not pushed";
        return place(h_flex().flex_none().h(PANEL_ROW).gap(GAP), commitStop(commit), (cx) => open(commit, cx)).pr(long ? 14 : 5).role("list_item").accessibility_label(`${subject}, ${commit.author}, ${age}, ${where}`)
          .tooltip(`${subject}\n${commit.author} · ${age} · ${where} · ${commit.id.slice(0, 7)}`)
          // The arrow is the one of Spaces for a commit to push.
          .child(div().w(10).flex_none().text_size(SMALL).text_color(t.accent).child(commit.pushed ? "" : "↑"))
          .child(div().flex_1().min_w(0).truncate().child(subject))
          .child(div().max_w(90).min_w(0).truncate().text_size(SMALL).text_color(t.muted).child(commit.author))
          .child(div().flex_none().text_size(SMALL).text_color(t.muted).child(age));
      }),
      ...this.hasMore ? [place(h_flex().flex_none().h(PANEL_ROW), MORE, more).pl(23).role("button").accessibility_label("Show more commits").text_color(t.muted).child("Show more")] : [],
      ...!this.commits?.length || this.error ? [div().flex_none().px(6).py(5).child(this.note(t, { load, own }))] : [],
    ];
  }

  /** The user asks for more. */
  grow() {
    this.count += 2 * PAGE;
  }
}
