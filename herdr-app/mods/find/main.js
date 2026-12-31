// Finds a file, an open tab or an agent by name, and with % a text in the
// files, as VS Code's quick open does. Its own tasks stop when it closes, so
// the tab bar opens the file.
import { View, div } from "gpui-kit";
import { InputState, Scrollbar, VirtualListScrollHandle, v_flex, v_virtual_list } from "gpui-base";
import { checking, closeOverlay, props, run, theme } from "herdr";
import { errorMessage } from "../../shared/errors.js";
import { location } from "../../shared/sessions/live/last-terminal.js";
import { textField } from "../../shared/ui/controls/field.js";
import { footer } from "../../shared/ui/layout/footer.js";
import { ICON } from "../../shared/ui/icon.js";
import { SMALL, TEXT } from "../../shared/ui/look.js";
import { FIND_SIZE, overlaySize } from "../../shared/ui/layout/popup.js";
import { stateNote } from "../../shared/ui/layout/state.js";
import { entryOf, selectTab } from "../../shared/window/files/global.js";
import { fileKey, isGlobal, keyPath } from "../../shared/window/files/open.js";
import { onMac } from "../../shared/window/files/reveal.js";
import { formatShortcut } from "../../shared/window/shortcut.js";
import { best, parse, placeIn } from "./model.js";
import { NO_FOLDER, emptyState, limitNote } from "./notes.js";
import { listFiles, rootOf, savedList, searchText } from "./ripgrep.js";
import { ROW, drawRow } from "./rows.js";
import { openTabs } from "./tabs.js";

/** @import { Context } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { State } from "../../shared/ui/layout/state.js" */
/** @import { Fit } from "./model.js" */
/** @import { Facts, TextSearch } from "./notes.js" */
/** @import { List, Place } from "./ripgrep.js" */
/** @import { Row } from "./rows.js" */
/** @import { Tab } from "./tabs.js" */
/** `start` is what the field starts with, such as "%" for a text search, and `recent` the IDs of the last used tabs. @typedef {{ start?: string, recent?: string[], overlay: string }} Props */

const FILES = 100, TABS = 30, WAIT = 200;
const BONUS = 10; // an open tab before a file that fits as well

/** Enter on the first row must do something, and the tab in front shows already. @param {Row[]} rows @returns {Row[]} */
function shownSecond(rows) {
  const [first, second, ...rest] = rows;
  return second && first.kind === "tab" && first.tab.shown ? [second, first, ...rest] : rows;
}

export default class Finder extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    const { start = "", recent = [] } = /** @type {Partial<Props>} */ (props() ?? {});
    this.recent = recent;
    this.at = 0;
    this.scroll = VirtualListScrollHandle.new();
    /** @type {Place | null} */
    this.place = null;
    /** @type {string[]} */
    this.files = [];
    this.cut = false; // the folder has more files
    /** The files that fit the last words. @type {{ files: string[], words: string, found: { item: string, fit: Fit }[] } | null} */
    this.best = null;
    this.loading = true;
    /** Why there are no files. @type {State | null} */
    this.problem = null;
    /** @type {TextSearch | null} */
    this.text = null;
    this.searching = false;
    this.turn = 0;
    this.chosen = false;
    this.size = overlaySize(FIND_SIZE);
    this.typing = true;
    this.input = InputState.new({ placeholder: "Go to file or tab. Start with % to find text in files" });
    this.input.on("change", (_e, cx) => this.changed(cx));
    this.input.on("submit", (e) => this.choose(Boolean(e.secondary)));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    if (start) {
      this.input.set_value(start);
      this.input.set_selected_range({ start: start.length, end: start.length });
    }
    if (checking()) return;
    if (start) this.changed(cx);
    this.input.focus();
    cx.spawn((cx) => this.load(cx));
  }

  close() {
    this.input.release();
  }

  /** @param {Pick<Context, "notify">} cx */
  async load(cx) {
    const { cwd, on = null } = location();
    try {
      const root = cwd ? await rootOf(cwd, on) : null;
      if (!root) this.problem = NO_FOLDER;
      else {
        this.place = { root, on };
        this.setFiles(savedList(this.place));
        cx.notify();
        this.setFiles(await listFiles(this.place));
      }
    } catch (e) {
      this.problem = { title: "Cannot list the files", text: errorMessage(e), kind: "failed" };
    }
    this.loading = false;
    cx.notify();
  }

  /** @param {List | null} list */
  setFiles(list) {
    this.files = list?.names ?? [];
    this.cut = Boolean(list?.cut);
  }

  /** @param {Context} cx */
  changed(cx) {
    this.at = 0;
    const turn = ++this.turn, { mode, words } = parse(this.input.value());
    this.searching = mode === "text" && words.length > 1;
    if (this.searching) {
      cx.timer.after(WAIT, (cx) => { if (turn === this.turn) cx.spawn((cx) => this.search(words, turn, cx)); });
    }
    cx.notify();
  }

  /** @param {string} words @param {number} turn @param {Context} cx */
  async search(words, turn, cx) {
    // The folder can still load.
    if (!this.place) {
      if (this.loading) cx.timer.after(WAIT, (cx) => { if (turn === this.turn) cx.spawn((cx) => this.search(words, turn, cx)); });
      else this.searching = false;
      return cx.notify();
    }
    let result, error = "";
    try {
      result = await searchText(this.place, words);
    } catch (e) {
      error = errorMessage(e);
    }
    if (turn !== this.turn) return;
    this.searching = false;
    this.text = { words, found: result?.found ?? [], more: Boolean(result?.more), error };
    cx.notify();
  }

  /** A large folder takes some time, so the same words do not search it again. @param {string} words */
  bestFiles(words) {
    if (this.best?.files !== this.files || this.best.words !== words) this.best = { files: this.files, words, found: best(this.files, words, (path) => path, FILES) };
    return this.best.found;
  }

  /** @returns {Row[]} */
  rows() {
    const { mode, words, line } = parse(this.input.value());
    if (mode === "text") {
      const found = words.length > 1 && this.text ? this.text.found : [];
      return found.map((f, i) => ({ kind: "line", key: `line-${i}`, found: f, first: f.path !== found[i - 1]?.path }));
    }
    /** @type {(item: { item: Tab, fit: { hits: number[] } }) => Row} */
    const tabRow = ({ item, fit }) => ({ kind: "tab", key: `tab-${item.id}`, tab: item, hits: fit.hits.filter((hit) => hit < item.name.length) });
    const tabs = openTabs(this.place, this.recent);
    if (!words) return tabs.map((item) => tabRow({ item, fit: { hits: [] } }));
    // The name first, so that its letters keep their places.
    const inTabs = best(tabs, words, (tab) => `${tab.name} ${tab.where.replaceAll("/", " ")}`, TABS), open = new Set(inTabs.map(({ item }) => item.file));
    /** @type {{ score: number, row: Row }[]} */
    const all = [
      ...inTabs.map((x) => ({ score: x.fit.score + BONUS, row: tabRow(x) })),
      ...this.bestFiles(words).filter(({ item }) => !open.has(fileKey(`${this.place.root}/${item}`, this.place.on)))
        .map(({ item, fit }) => ({ score: fit.score, row: /** @type {Row} */ ({ kind: "file", key: `file-${item}`, path: item, hits: fit.hits }) })),
    ];
    const rows = all.sort((a, b) => b.score - a.score).map(({ row }) => row);
    return line ? rows : shownSecond(rows);
  }

  /** What Enter opens, in the words of the tab bar. @param {Exclude<Row, { kind: "tab" }>} row */
  target(row) {
    const { root, on } = this.place, { line, column, words } = parse(this.input.value());
    if (row.kind === "file") return { path: `${root}/${row.path}`, on, line, column };
    const { found } = row;
    // The text of a long line ends before a late match. Then rg's count of bytes is near enough: letters such as é make it too high.
    return { path: `${root}/${found.path}`, on, line: found.line, column: placeIn(found.text, words) + 1 || found.column };
  }

  /** @param {boolean} beside @param {Row} [row] @returns {void} */
  choose(beside, row = this.rows()[this.at]) {
    if (!row || this.chosen) return;
    this.chosen = true; // ⌘Enter can come as a key and as a submit
    closeOverlay(props().overlay);
    if (row.kind !== "tab") return this.open({ ...this.target(row), ...(beside ? { beside } : { preview: true }) });
    const { id, file, on, here } = row.tab, { line, column } = parse(this.input.value());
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
    this.scroll.scroll_to_item(this.at);
    cx.notify();
  }

  /** @param {import("gpui-kit").KeyEvent} e @param {Context} cx */
  key(e, cx) {
    const count = this.rows().length;
    const page = Math.max(1, Math.floor(this.scroll.viewport_size().height / ROW) - 1);
    if (e.key === "down") this.move(this.at + 1 < count ? this.at + 1 : 0, count, cx);
    else if (e.key === "up") this.move(this.at > 0 ? this.at - 1 : count - 1, count, cx);
    else if (e.key === "pagedown") this.move(this.at + page, count, cx);
    else if (e.key === "pageup") this.move(this.at - page, count, cx);
    else if (e.key === "enter" && (e.modifiers.platform || e.modifiers.control)) this.choose(true);
    else if (e.key === "escape") closeOverlay(props().overlay);
    else return;
    cx.stop_propagation();
  }

  /** @returns {Facts} */
  facts() {
    const { problem, place, loading, searching, text, cut, files } = this, query = parse(this.input.value());
    // A folder whose list failed can still have text to search.
    return { query, problem: query.mode === "text" && place ? null : problem, loading, searching, text, cut: cut ? files.length : 0 };
  }

  /** @param {Context} cx */
  clear(cx) {
    this.input.set_value("");
    this.input.focus();
    this.changed(cx);
  }

  /** @param {Row[]} rows @param {Theme} t */
  list(rows, t) {
    const { words } = parse(this.input.value());
    return div().id("found").role("list_box").accessibility_label("Results").relative().flex_1().min_h(0)
      .child(v_virtual_list("find-rows", rows.length, ROW, (i) => rows[i].key, ({ start, end }) => rows.slice(start, end).map((row, i) => drawRow(row, start + i === this.at, { t, words })))
        .size_full().track_scroll(this.scroll).on_item_click((key) => this.choose(false, rows.find((row) => row.key === key))))
      .child(Scrollbar.vertical("find-rows").viewport_from_layout().absolute().inset_0());
  }

  render() {
    const t = /** @type {Theme} */ (theme()), { input, typing } = this, facts = this.facts();
    const rows = this.rows(), limit = rows.length ? limitNote(facts) : "", failed = facts.problem?.kind === "failed", { width, height } = overlaySize(this.size);
    return v_flex().id("workbench-find").w(width).h(height).min_h(0).rounded(8).bg(t.popover).text_color(t.foreground).text_size(TEXT).p(8).pb(2).gap(6)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(textField({
        id: "find-field", input, typing, size: "dialog", icon: ICON.search, label: "Go to file or tab. Start with % for text in files",
        clear: input.value() ? (cx) => this.clear(cx) : undefined, clearAbout: "Clear",
      }, t))
      .child(rows.length ? this.list(rows, t) : div().flex_1().min_h(0).px(10).py(6).child(stateNote(emptyState(facts), t)))
      // All of it, because it can say why files are missing.
      .when(Boolean(limit), (el) => el.child(div().id("find-limit").role("status").flex_none().px(10).text_size(SMALL).line_height("16px").text_color(failed ? t.blocked : t.muted).child(limit)))
      .child(footer(["% text", ":12 line", `${formatShortcut("secondary-enter", onMac())} open beside`, "Esc close", "↵ open"], t));
  }
}
