// Finds a file, an open tab or an agent by name, and with % a text in the
// files, as VS Code's quick open does. Its own tasks stop when it closes, so
// the tab bar opens the file.
import { View, div, image, svg } from "gpui-kit";
import { Input, InputState, Scrollbar, VirtualListScrollHandle, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { checking, closeOverlay, panes, props, run, spaces, theme, window } from "herdr";
import { fileGlyph } from "../../shared/icons.js";
import { label, leadOf, tabFiles } from "../../shared/label.js";
import { location } from "../../shared/last-terminal.js";
import { baseName, errorMessage } from "../../shared/open.js";
import { FIND_SIZE, overlaySize } from "../../shared/popup.js";
import { listFiles, rootOf, savedList, searchText } from "./ripgrep.js";
import { best, parse, placeIn } from "./model.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Program, Status } from "herdr" */
/** @import { Fit, Found } from "./model.js" */
/** @typedef {{ id: string, name: string, where: string, program?: Program, status: Status | null, file: boolean, active: boolean }} Tab */
/** @typedef {{ kind: "tab", key: string, tab: Tab, hits: number[] } | { kind: "file", key: string, path: string, hits: number[] } | { kind: "line", key: string, found: Found, first: boolean }} Row */

const ROW = 30, FILES = 100, TABS = 30, WAIT = 200;

export default class Finder extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.at = 0;
    this.scroll = VirtualListScrollHandle.new();
    /** @type {{ root: string, on: string | null } | null} */
    this.place = null;
    /** @type {string[]} */
    this.files = [];
    this.cut = false; // the folder has more files
    /** The files that fit the last words. @type {{ files: string[], words: string, found: { item: string, fit: Fit }[] } | null} */
    this.best = null;
    this.loading = true;
    this.error = ""; // of the list of files
    /** The last finished text search. @type {{ words: string, found: Found[], more: boolean, error: string } | null} */
    this.text = null;
    this.searching = false;
    this.turn = 0;
    this.chosen = false;
    this.size = overlaySize(FIND_SIZE);
    this.input = InputState.new({ placeholder: "Go to a file, tab or agent. Start with % to find text in files" });
    this.input.on("change", (_e, cx) => this.changed(cx));
    this.input.on("submit", (e) => this.choose(Boolean(e.secondary)));
    /** What the field starts with, such as "%" for a text search. @type {string} */
    const start = props()?.start ?? "";
    if (start) {
      this.input.set_value(start);
      this.input.set_selected_range({ start: start.length, end: start.length });
    }
    if (checking()) return;
    if (start) this.changed(cx);
    this.input.focus();
    cx.spawn(async (cx) => {
      const { cwd, on } = location();
      try {
        const root = cwd ? await rootOf(cwd, on ?? null) : null;
        if (!root) this.error = "Open a terminal in a project folder to find its files.";
        else {
          this.place = { root, on: on ?? null };
          this.setFiles(savedList(this.place));
          cx.notify();
          this.setFiles(await listFiles(this.place));
        }
      } catch (e) {
        this.error = errorMessage(e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  close() {
    this.input.release();
  }

  /** @param {import("./ripgrep.js").List | null} list */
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

  /** @returns {Tab[]} */
  tabs() {
    const all = panes(), list = spaces();
    return [...list.filter((s) => s.active), ...list.filter((s) => !s.active)].flatMap((space) => {
      const lead = (/** @type {import("herdr").TabInfo} */ tab) => leadOf(tab, all), files = tabFiles(space.tabs, lead);
      return space.tabs.map((tab) => {
        const pane = lead(tab), file = files.get(tab.id);
        return {
          id: tab.id, name: label(tab, pane, file), where: [space.name, file?.place ?? pane?.program?.name].filter(Boolean).join(" · "),
          program: pane?.program, status: tab.status, file: Boolean(file), active: space.active && tab.active,
        };
      });
    });
  }

  /** A large folder takes some time, so the same words do not search it again. @param {string} words */
  bestFiles(words) {
    if (this.best?.files !== this.files || this.best.words !== words) this.best = { files: this.files, words, found: best(this.files, words, (path) => path, FILES) };
    return this.best.found;
  }

  /** @returns {Row[]} */
  rows() {
    const { mode, words } = parse(this.input.value());
    if (mode === "text") {
      const found = words.length > 1 && this.text ? this.text.found : [];
      return found.map((f, i) => ({ kind: "line", key: `line-${i}`, found: f, first: f.path !== found[i - 1]?.path }));
    }
    /** @type {(item: { item: Tab, fit: { hits: number[] } }) => Row} */
    const tabRow = ({ item, fit }) => ({ kind: "tab", key: `tab-${item.id}`, tab: item, hits: fit.hits.filter((hit) => hit < item.name.length) });
    const tabs = this.tabs();
    if (!words) return tabs.map((item) => tabRow({ item, fit: { hits: [] } }));
    // The name first, so that its letters keep their places.
    const inTabs = best(tabs, words, (tab) => `${tab.name} ${tab.where.replaceAll("/", " ")}`, TABS);
    /** @type {{ score: number, row: Row }[]} */
    const all = [
      ...inTabs.map((x) => ({ score: x.fit.score + 10, row: tabRow(x) })),
      ...this.bestFiles(words).map(({ item, fit }) => ({ score: fit.score, row: /** @type {Row} */ ({ kind: "file", key: `file-${item}`, path: item, hits: fit.hits }) })),
    ];
    return all.sort((a, b) => b.score - a.score).map(({ row }) => row);
  }

  /** @param {boolean} beside @param {Row} [row] */
  choose(beside, row = this.rows()[this.at]) {
    if (!row || this.chosen) return;
    this.chosen = true; // ⌘Enter can come as a key and as a submit
    closeOverlay(props().overlay);
    if (row.kind === "tab") return void run("tab.select", { id: row.tab.id });
    const { root, on } = this.place, { line, column, words } = parse(this.input.value());
    const path = `${root}/${row.kind === "file" ? row.path : row.found.path}`;
    // The text of a long line ends before a late match. Then rg's count of bytes is near enough: letters such as é make it too high.
    const place = row.kind === "file" ? { line, column } : { line: row.found.line, column: placeIn(row.found.text, words) + 1 || row.found.column };
    run(`workbench-tabs.open:${JSON.stringify({ path, on, ...place, ...(beside ? { beside } : { preview: true }) })}`);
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

  /** Text with its matched letters in the accent color. @param {string} text @param {number[]} hits @param {Record<string, Color>} t @returns {Element} */
  marked(text, hits, t) {
    const on = new Set(hits), parts = [];
    let from = 0;
    for (let i = 1; i <= text.length; i++) {
      if (i < text.length && on.has(i) === on.has(from)) continue;
      const part = text.slice(from, i);
      parts.push(div().flex_none().whitespace_nowrap().when(on.has(from), (el) => el.text_color(t.accent).font_semibold()).child(part));
      from = i;
    }
    return h_flex().min_w(0).overflow_hidden().children(parts);
  }

  /** @param {Row} row @param {number} i @param {Record<string, Color>} t */
  row(row, i, t) {
    const el = h_flex().id(row.key).role("list_box_option").aria_selected(i === this.at).h(ROW).w_full().px(10).gap(9).items_center().rounded(4).cursor_pointer()
      .when(i === this.at, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover));
    const faint = i === this.at ? t.foreground : t.dim; // the gray is hard to read on the chosen row
    /** @param {string} text */
    const dim = (text) => div().flex_1().min_w(0).truncate().text_size(11).text_color(faint).child(text);
    if (row.kind === "tab") {
      const { name, where, program, status, file, active } = row.tab;
      return el.accessibility_label(`Tab ${name}, ${where}`)
        .child(file ? fileGlyph(name) : div().size(14).flex_none().when(Boolean(program?.icon), (el) => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14))))
        .child(this.marked(name, row.hits, t).max_w(360)).child(dim(where))
        .when(status === "working" || status === "blocked" || status === "done", (el) => el.child(div().size(6).rounded(3).flex_none().bg(t[status]).tooltip(status)))
        .child(div().flex_none().text_size(11).text_color(faint).child(active ? "this tab" : "tab"));
    }
    if (row.kind === "file") {
      const start = row.path.lastIndexOf("/") + 1, folder = row.path.slice(0, Math.max(0, start - 1));
      return el.accessibility_label(`File ${row.path}`).child(fileGlyph(baseName(row.path)))
        .child(this.marked(row.path.slice(start), row.hits.filter((h) => h >= start).map((h) => h - start), t).max_w(360)).child(dim(folder));
    }
    const { path, line, text } = row.found, { words } = parse(this.input.value());
    // Drop the indent, and what stands far before the match.
    const place = placeIn(text, words), cut = Math.max(text.length - text.trimStart().length, place - 40);
    const shown = text.slice(Math.max(0, cut), Math.max(0, cut) + 200), at = place - Math.max(0, cut);
    return el.accessibility_label(`${path}, line ${line}: ${text.trim()}`).tooltip(`${path}:${line}`)
      .child(h_flex().w(190).flex_none().gap(6).items_center().when(row.first, (el) => el.child(fileGlyph(baseName(path))))
        .child(div().min_w(0).truncate().text_color(row.first ? t.foreground : t.dim).child(row.first ? baseName(path) : "")))
      .child(div().w(40).flex_none().text_right().text_size(11).text_color(faint).child(String(line)))
      .child(div().flex_1().min_w(0).overflow_hidden().child(this.marked(shown, place < 0 ? [] : Array.from(words, (_, i) => at + i), t)));
  }

  /** What stands below the field when there is no row, or when the list is not whole. @param {number} count */
  note(count) {
    const { mode, words } = parse(this.input.value());
    if (this.error && (mode === "text" ? !this.place : words)) return this.error;
    if (mode === "text") {
      if (words.length < 2) return "Type at least two letters.";
      if (this.searching) return "Searching…";
      if (this.text?.error) return this.text.error;
      return this.text?.more ? "At most 100 lines of a file and 500 in all show." : count ? "" : "No file has this text.";
    }
    if (words && this.loading) return "Loading files…";
    if (words && this.cut) return `This folder has too many files. The list has only ${this.files.length} of them.`;
    return count ? "" : "Nothing has this name.";
  }

  render() {
    const t = /** @type {Record<string, Color>} */ (theme());
    const rows = this.rows(), note = this.note(rows.length), { width, height } = overlaySize(this.size);
    return v_flex().id("workbench-find").w(width).h(height).min_h(0).bg(t.popover).text_color(t.foreground).text_size(12).p(8).gap(6)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().h(34).flex_none().px(10).gap(8).items_center().rounded(4).border_1().border_color(t.input).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(t.muted))
        .child(Input.new(this.input).flex_1().min_w(0).h_full().text_size(13).text_color(t.foreground).accessibility_label("Find a file, tab or agent. Start with % for text in files")))
      .when(rows.length > 0, (el) => el.child(div().id("found").role("list_box").accessibility_label("Results").relative().flex_1().min_h(0)
        .child(v_virtual_list("find-rows", rows.length, ROW, (i) => rows[i].key, ({ start, end }) => rows.slice(start, end).map((row, i) => this.row(row, start + i, t)))
          .size_full().track_scroll(this.scroll)
          .on_item_click((key) => this.choose(false, rows.find((row) => row.key === key))))
        .child(Scrollbar.vertical("find-rows").viewport_from_layout().absolute().inset_0())))
      .when(!rows.length, (el) => el.child(div().flex_1()))
      .child(h_flex().flex_none().h(20).px(4).gap(12).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().role("status").child(note))
        .child("↵ open").child(`${window()?.platform === "macos" ? "⌘" : "Ctrl "}↵ open beside`).child("% text").child(":12 line"));
  }
}
