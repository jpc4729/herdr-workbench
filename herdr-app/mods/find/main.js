// Finds a file, an open tab or an agent by name, and with % a text in the
// files, as VS Code's quick open does. Its own tasks stop when it closes, so
// the tab bar opens the file.
import { View, div } from "gpui-kit";
import { InputState, Scrollbar, VirtualListScrollHandle, v_flex, v_virtual_list } from "gpui-base";
import { checking, closeOverlay, props, run, theme } from "herdr";
import { textField } from "../../shared/ui/controls/field.js";
import { footer } from "../../shared/ui/layout/footer.js";
import { ICON } from "../../shared/ui/icon.js";
import { followTyping } from "../../shared/ui/keyboard.js";
import { SMALL, TEXT } from "../../shared/ui/look.js";
import { FIND_SIZE, overlaySize } from "../../shared/ui/layout/popup.js";
import { stateNote } from "../../shared/ui/layout/state.js";
import { entryOf, selectTab } from "../../shared/window/files/global.js";
import { isGlobal } from "../../shared/window/files/editors.js";
import { keyPath } from "../../shared/window/files/key.js";
import { onMac } from "../../shared/window/platform.js";
import { formatShortcut } from "../../shared/ui/shortcut.js";
import { limitNote, nothing } from "./model/notes.js";
import { placeIn } from "./model/query.js";
import { Results } from "./state/results.js";
import { ROW, drawRow } from "./view/rows.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Row } from "./state/results.js" */
/** `start` is what the field starts with, such as "%" for a text search, and `recent` the IDs of the last used tabs. @typedef {{ start?: string, recent?: string[], overlay: string }} Props */

export default class Finder extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { start = "", recent = [] } = /** @type {Partial<Props>} */ (props() ?? {});
    this.results = new Results(recent, (cx) => this.searched(cx));
    this.at = 0;
    this.scroll = VirtualListScrollHandle.new();
    /** An Enter that waits for the end of a text search, and whether it opens the file beside. @type {{ beside: boolean } | null} */
    this.waiting = null;
    this.chosen = false;
    this.size = overlaySize(FIND_SIZE);
    this.typing = true;
    this.input = InputState.new({ placeholder: "Go to file or tab. Start with % to find text in files" });
    this.input.on("change", (_e, cx) => this.changed(cx));
    this.input.on("submit", (e) => this.enter(Boolean(e.secondary)));
    followTyping(this.input, (typing) => { this.typing = typing; });
    if (start) {
      this.input.set_value(start);
      this.input.set_selected_range({ start: start.length, end: start.length });
    }
    if (checking()) return;
    if (start) this.changed(cx);
    this.input.focus();
    cx.spawn((cx) => this.results.load(cx));
  }

  /** @param {Context} cx */
  changed(cx) {
    this.at = 0;
    this.waiting = null;
    this.results.look(this.input.value(), cx);
    cx.notify();
  }

  /** @param {Pick<Context, "notify">} cx */
  searched(cx) {
    if (this.at >= this.results.rows().length) this.at = 0;
    if (this.waiting) this.choose(this.waiting.beside);
    cx.notify();
  }

  /** What Enter opens, in the words of the tab bar. @param {Exclude<Row, { kind: "tab" }>} row */
  target(row) {
    const { place: { root, on }, query: { line, column }, text } = this.results;
    if (row.kind === "file") return { path: `${root}/${row.path}`, on, line, column };
    const { found } = row;
    // The text of a long line ends before a late match. Then rg's count of bytes is near enough: letters such as é make it too high.
    return { path: `${root}/${found.path}`, on, line: found.line, column: placeIn(found.text, text.words) + 1 || found.column };
  }

  /** During a text search, the first row is still of the old text. A row that the user went to is not a surprise. @param {boolean} beside */
  enter(beside) {
    if (this.results.searching && this.at === 0) this.waiting = { beside };
    else this.choose(beside);
  }

  /** @param {boolean} beside @param {Row} [row] @returns {void} */
  choose(beside, row = this.results.rows()[this.at]) {
    if (!row || this.chosen) return;
    this.chosen = true; // ⌘Enter can come as a key and as a submit
    closeOverlay(props().overlay);
    if (row.kind !== "tab") return this.open({ ...this.target(row), ...(beside ? { beside } : { preview: true }) });
    const { id, file, on, here } = row.tab, { line, column } = this.results.query;
    if (file && line) this.open({ path: keyPath(file), on, line, column, preview: true });
    // A file of all spaces comes to this one.
    else selectTab(isGlobal(file) && !here ? entryOf(file) : id);
  }

  /** @param {{ path: string, on: string | null, line?: number, column?: number, beside?: boolean, preview?: boolean }} file */
  open(file) {
    run(`workbench-tabs.open:${JSON.stringify(file)}`);
  }

  /** @param {number} at @param {number} count @param {Context} cx */
  move(at, count, cx) {
    this.at = Math.max(0, Math.min(count - 1, at));
    this.waiting = null;
    this.scroll.scroll_to_item(this.at);
    cx.notify();
  }

  /** @param {import("gpui-kit").KeyEvent} e @param {Context} cx */
  key(e, cx) {
    const count = this.results.rows().length;
    const page = Math.max(1, Math.floor(this.scroll.viewport_size().height / ROW) - 1);
    if (e.key === "down") this.move(this.at + 1 < count ? this.at + 1 : 0, count, cx);
    else if (e.key === "up") this.move(this.at > 0 ? this.at - 1 : count - 1, count, cx);
    else if (e.key === "pagedown") this.move(this.at + page, count, cx);
    else if (e.key === "pageup") this.move(this.at - page, count, cx);
    else if (e.key === "enter" && (e.modifiers.platform || e.modifiers.control)) this.enter(true);
    else if (e.key === "escape") closeOverlay(props().overlay);
    else return;
    cx.stop_propagation();
  }

  /** @param {Context} cx */
  clear(cx) {
    this.input.set_value("");
    this.input.focus();
    this.changed(cx);
  }

  /** @param {Row[]} rows @param {Theme} t */
  list(rows, t) {
    const words = this.results.text?.words ?? "";
    return div().id("found").role("list_box").accessibility_label("Results").relative().flex_1().min_h(0)
      .child(v_virtual_list("find-rows", rows.length, ROW, (i) => rows[i].key, ({ start, end }) => rows.slice(start, end).map((row, i) => drawRow(row, start + i === this.at, { t, words })))
        .size_full().track_scroll(this.scroll).on_item_click((key) => this.choose(false, rows.find((row) => row.key === key))))
      .child(Scrollbar.vertical("find-rows").viewport_from_layout().absolute().inset_0());
  }

  render() {
    const t = /** @type {Theme} */ (theme()), { input, typing } = this, facts = this.results.facts();
    const rows = this.results.rows(), limit = rows.length ? limitNote(facts) : "", failed = facts.problem?.kind === "failed", { width, height } = overlaySize(this.size);
    return v_flex().id("workbench-find").w(width).h(height).min_h(0).rounded(8).bg(t.popover).text_color(t.foreground).text_size(TEXT).p(8).pb(2).gap(6)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(textField({
        id: "find-field", input, typing, size: "dialog", icon: ICON.search, label: "Go to file or tab. Start with % for text in files",
        clear: input.value() ? (cx) => this.clear(cx) : undefined, clearAbout: "Clear",
      }, t))
      .child(rows.length ? this.list(rows, t) : div().flex_1().min_h(0).px(10).py(6).child(stateNote(nothing(facts), t)))
      // All of it, because it can say why files are missing.
      .when(Boolean(limit), (el) => el.child(div().id("find-limit").role("status").flex_none().px(10).text_size(SMALL).line_height("16px").text_color(failed ? t.blocked : t.muted).child(limit)))
      .child(footer(["% text", ":12 line", `${formatShortcut("secondary-enter", onMac())} open beside`, "Esc close", "↵ open"], t));
  }
}
