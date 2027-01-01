// What the finder finds: the files of the folder and the lines with the text. A text search waits for a pause in the typing.
import { errorMessage } from "../../../shared/errors.js";
import { location } from "../../../shared/window/last-terminal.js";
import { fileKey } from "../../../shared/window/files/key.js";
import { listFiles, rootOf, savedList, searchText } from "../data/ripgrep.js";
import { NO_FOLDER } from "../model/notes.js";
import { best, parse } from "../model/query.js";
import { hasMore } from "../model/ripgrep.js";
import { openTabs } from "./tabs.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Facts, TextSearch } from "../model/notes.js" */
/** @import { Fit } from "../model/query.js" */
/** @import { Found, List, Place } from "../model/ripgrep.js" */
/** @import { Tab } from "./tabs.js" */
/** `hits` are the places of the matched letters, and `first` marks the first line of its file. @typedef {{ kind: "tab", key: string, tab: Tab, hits: number[] } | { kind: "file", key: string, path: string, hits: number[] } | { kind: "line", key: string, found: Found, first: boolean }} Row */

const FILES = 100, TABS = 30, WAIT = 200;
const BONUS = 10; // an open tab before a file that fits as well

/** Enter on the first row must do something, and the tab in front shows already. @param {Row[]} rows @returns {Row[]} */
function shownSecond(rows) {
  const [first, second, ...rest] = rows;
  return second && first.kind === "tab" && first.tab.shown ? [second, first, ...rest] : rows;
}

export class Results {
  query = parse("");
  /** @type {Place | null} */
  place = null;
  /** @type {string[]} */
  files = [];
  cut = false; // the folder has more files
  /** The files that fit the query. @type {{ item: string, fit: Fit }[]} */
  best = [];
  loading = true;
  /** Why there are no files. @type {State | null} */
  problem = null;
  /** @type {TextSearch | null} */
  text = null;
  searching = false; // so `text` is of an older query
  turn = 0;

  /** @param {string[]} recent the IDs of the last used tabs @param {(cx: AsyncContext) => void} searched */
  constructor(recent, searched) {
    this.recent = recent;
    this.searched = searched;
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
    this.fitFiles();
  }

  /** A large folder takes some time, so a draw never does this. */
  fitFiles() {
    const { mode, words } = this.query;
    this.best = mode === "go" && words ? best(this.files, words, (path) => path, FILES) : [];
  }

  /** @param {string} value what the field has now @param {Context} cx */
  look(value, cx) {
    const { mode, words } = this.query;
    this.query = parse(value);
    if (this.query.mode === mode && this.query.words === words) return; // only the line is new
    this.turn++;
    this.searching = this.query.mode === "text" && this.query.words.length > 1;
    if (this.searching) this.searchSoon(cx);
    else this.fitFiles();
  }

  /** @param {Context} cx */
  searchSoon(cx) {
    const { turn } = this;
    cx.timer.after(WAIT, (cx) => { if (turn === this.turn) cx.spawn((cx) => this.search(cx)); });
  }

  /** @param {AsyncContext} cx */
  async search(cx) {
    if (!this.place && this.loading) return this.searchSoon(cx);
    const { place, turn, query: { words } } = this;
    if (place) {
      /** @type {Found[]} */
      let found = [], error = "";
      try {
        found = await searchText(place, words);
      } catch (e) {
        error = errorMessage(e);
      }
      if (turn !== this.turn) return;
      this.text = { words, found, more: hasMore(found), error };
    }
    this.searching = false;
    this.searched(cx);
  }

  /** @returns {Row[]} */
  rows() {
    const { mode, words, line } = this.query;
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
      ...this.best.filter(({ item }) => !open.has(fileKey(`${this.place.root}/${item}`, this.place.on)))
        .map(({ item, fit }) => ({ score: fit.score, row: /** @type {Row} */ ({ kind: "file", key: `file-${item}`, path: item, hits: fit.hits }) })),
    ];
    const rows = all.sort((a, b) => b.score - a.score).map(({ row }) => row);
    return line ? rows : shownSecond(rows);
  }

  /** @returns {Facts} */
  facts() {
    const { query, problem, place, loading, searching, text, cut, files } = this;
    // A folder whose list failed can still have text to search.
    return { query, problem: query.mode === "text" && place ? null : problem, loading, searching, text, cut: cut ? files.length : 0 };
  }
}
