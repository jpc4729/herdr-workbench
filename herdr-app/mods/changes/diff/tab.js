// The tab that shows the diff of one file or of one commit. Each space has at
// most one, and a shared value says what it shows, so that the next diff
// comes in the same tab.
import { div } from "gpui-kit";
import { ScrollHandle, Scrollbar, VirtualListScrollHandle, v_flex, v_virtual_list } from "gpui-base";
import { checking, exec, nextCommand, panes, props, readTextFile, run, setShared, settings, shared, spaces, theme, writeTextFile } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { pause, refreshDue, watchRepo } from "../../../shared/git/checkout/refresh.js";
import { PAD, SMALL, TEXT, font, textSize } from "../../../shared/ui/look.js";
import { stateNote, tryAgain } from "../../../shared/ui/layout/state.js";
import { DIFFS } from "../../../shared/window/files/open.js";
import { thousands } from "../../../shared/words.js";
import { Asked, MOD, agentsIn, flat } from "../ask.js";
import { changeEnd, changeStarts, changesOf, cutLines, diffRows, drawRow, drawSides, gutterWidth, measure, rowHeight, rowsWidth, sideRows, withMarks } from "./diff.js";
import { diffBar } from "./bar.js";
import { readCommit, readFile } from "./file.js";
import { discardChange, toggleChange } from "../git/commands.js";
import { actionNote } from "../view/notes.js";
import { failureNote } from "../git/writes.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Commit } from "../git/commands.js" */
/** @import { File } from "../git/status.js" */
/** @import { DiffRow, SideRow } from "./diff.js" */
/** `cwd` is the folder of the terminal that it came from. @typedef {{ root: string, on: string | null, cwd?: string, above?: string, file?: Pick<File, "group" | "path" | "status" | "fresh">, commit?: Pick<Commit, "id" | "subject" | "author"> }} Target */
/** @typedef {{ target: Target, name: string, at: number }} Shown */

const LIMIT = 5000; // rows
const WIDE = 900; // px for two sides
const OPENING = 500; // ms until Herdr shows a new tab
const STEP = 40; // px that a key moves the two sides
/** @type {State} */
const LOADING = { kind: "loading", title: "Loading the diff…" };
const SHORT = 6, SHORT_LINE = 80; // lines and characters of a change in the question

const shownDiffs = () => /** @type {Record<string, Shown>} */ (shared(DIFFS)) ?? {};

/** Shows a diff in the space's tab for diffs, or in a new one. @param {string} space @param {Target} target @param {string} name the tab's name */
export function openDiff(space, target, name) {
  const all = spaces(), old = shownDiffs(), last = old[space], now = Date.now();
  const tabs = all.find((s) => s.id === space)?.tabs ?? [];
  const pane = panes().find((p) => p.mod === MOD && tabs.some((tab) => tab.id === p.tab));
  setShared(DIFFS, { ...Object.fromEntries(Object.entries(old).filter(([id]) => all.some((s) => s.id === id))), [space]: { target, name, at: now } });
  if (!pane) {
    if (last && now - last.at < OPENING) return; // its tab is on the way
    run("tab.new", { mod: MOD, props: { part: "diff", space }, name, space });
    return;
  }
  // A name that the user gave the tab stays.
  if (tabs.find((tab) => tab.id === pane.tab)?.name === last?.name) run("tab.rename", { id: pane.tab, name });
  run("tab.select", { id: pane.tab });
  run("pane.focus", { pane: pane.pane });
}

export class DiffTab {
  /** @param {Context} cx */
  constructor(cx) {
    this.space = /** @type {{ space?: string }} */ (props()).space ?? "";
    /** @type {Target | undefined} */
    this.target = undefined;
    this.key = "";
    /** The visit, as shared/git/checkout/refresh.js wants it. @type {import("../../../shared/git/checkout/refresh.js").Visit | null} */
    this.context = null;
    this.loading = false;
    /** @type {DiffRow[]} */
    this.lines = [];
    /** @type {(DiffRow | SideRow)[]} */
    this.rows = [];
    /** @type {number[]} */
    this.starts = [];
    /** @type {ReturnType<typeof changesOf>} */
    this.changes = [];
    this.added = this.removed = 0;
    this.size = measure([]);
    this.text = ""; // the diff as Git gave it, to see if it changed
    /** The Git objects of its two sides, to see which one changed. @type {string[]} */
    this.objects = [];
    /** What stands in place of the lines. @type {State | null} */
    this.said = LOADING;
    this.at = 0; // the change that the user is at
    this.sideX = 0; // px that the text of two sides is to the left
    this.width = 0;
    this.inline = false; // the user wants one side, also when two fit
    this.cut = this.named = false;
    this.busy = false;
    this.error = ""; // of the last stage or discard
    this.asked = new Asked();
    this.handle = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    this.errorScroll = ScrollHandle.new();
    if (checking()) return;
    this.handle.focus();
    cx.spawn(async (cx) => {
      for (;;) this.command(await nextCommand(), cx);
    });
    cx.timer.every(500, (cx) => {
      this.namePane();
      this.refreshIfDue(cx);
    });
  }

  /** @param {string} name @param {Context} cx */
  command(name, cx) {
    if (name === "focus") this.handle.focus();
    this.error = this.asked.answer(name, cx) || this.error;
    cx.notify();
  }

  // Without a name, the pane's header has the name of the mod. Herdr shows a new pane a moment after its mod starts.
  namePane() {
    if (this.named) return;
    const tabs = spaces().find((s) => s.id === this.space)?.tabs ?? [], pane = panes().find((p) => p.mod === MOD && tabs.some((tab) => tab.id === p.tab));
    if (!pane) return;
    this.named = true;
    if (!pane.name) run("pane.rename", { pane: pane.pane, name: "Diff" });
  }

  close() {
    this.context?.watch?.cancel();
    this.context = null;
  }

  // Only a file can still change, and only a shown tab needs to follow it.
  /** @param {Context} cx */
  refreshIfDue(cx) {
    if (!this.target?.file) return;
    const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active);
    if (tab && panes().some((p) => p.mod === MOD && p.tab === tab.id) && refreshDue(this, "changes-diff")) this.load(cx);
  }

  /** Goes to another diff if the shared value has one. @param {Context} cx */
  follow(cx) {
    const target = shownDiffs()[this.space]?.target, key = JSON.stringify(target) ?? "";
    if (key === this.key) return;
    this.key = key;
    this.close();
    this.target = target;
    this.setText("", []);
    this.objects = [];
    this.said = LOADING;
    this.at = this.sideX = 0;
    this.loading = false;
    this.asked.pending = null;
    this.error = "";
    if (!target) return;
    this.context = { on: target.on, dirtyAt: 0 };
    this.load(cx, true);
  }

  /** @param {Context} cx @param {boolean} [first] */
  load(cx, first = false) {
    if (this.loading) return;
    const { context, target } = this, started = Date.now();
    this.loading = true;
    cx.spawn(async (cx) => {
      if (target.file) watchRepo(this, target.root, context, cx);
      let /** @type {State | null} */ said = null, /** @type {string[]} */ lines = [], /** @type {string[]} */ objects = [];
      try {
        const { root, on, file, commit } = target, at = { exec, root, on }, diff = await (file ? readFile(at, file, LIMIT) : readCommit(at, commit.id));
        ({ lines, objects = [] } = diff);
        if (diff.note) said = { title: diff.note };
      } catch (e) { said = { kind: "failed", title: "Cannot show this diff", text: errorMessage(e) }; }
      if (this.context !== context) return;
      this.loading = false;
      context.retry = said?.kind === "failed";
      if (context.dirtyAt <= started) context.dirtyAt = 0;
      context.watchAt = context.pollAt = Date.now();
      context.pollAt += 10000;
      pause(context);
      const text = lines.join("\n"), last = this.changes[this.at];
      // The lines of a side keep their numbers while its object is the same.
      const [oldStays, nextStays] = this.objects.map((object, i) => object === objects[i]);
      this.objects = objects;
      if (!first && text === this.text && JSON.stringify(said) === JSON.stringify(this.said)) return;
      this.setText(text, lines);
      this.said = said;
      const same = last ? this.changes.findIndex((now) => (oldStays && now.old === last.old || nextStays && now.next === last.next) && now.lines.join("\n") === last.lines.join("\n")) : -1;
      if (same >= 0) this.at = same;
      else this.show(); // another one takes its place
      cx.notify();
    });
  }

  /** @param {string} text @param {string[]} lines */
  setText(text, lines) {
    this.text = text;
    this.cut = lines.length > LIMIT;
    const rows = diffRows(cutLines(lines, LIMIT));
    this.lines = this.target?.file?.status === "!" ? withMarks(rows) : rows;
    this.changes = changesOf(this.lines);
    this.added = this.lines.filter((row) => row.kind === "+").length;
    this.removed = this.lines.filter((row) => row.kind === "-").length;
    this.size = measure(this.lines);
    this.arrange();
  }

  fitsTwo() {
    return this.width >= WIDE;
  }

  sides() {
    return this.fitsTwo() && !this.inline;
  }

  arrange() {
    this.two = this.sides();
    this.sideX = Math.min(this.sideX, this.sideRoom());
    this.rows = this.two ? sideRows(this.lines) : this.lines;
    this.starts = changeStarts(this.rows);
    this.at = Math.max(0, Math.min(this.at, this.starts.length - 1));
  }

  // The diff has the same changes with one side and with two, so stay at the same one.
  /** @param {Context} cx */
  rearrange(cx) {
    if (this.two === this.sides()) return;
    this.arrange();
    this.show();
    cx.notify();
  }

  show() {
    if (this.starts.length) this.scroll.scroll_to_item(this.starts[this.at], "center");
  }

  // Whether the change that the user is at starts on the screen.
  onScreen() {
    const top = this.scroll.offset().y, row = this.rowPx(), start = this.starts[this.at] * row;
    return start >= top - 1 && start + row <= top + this.scroll.viewport_size().height + 1;
  }

  /** @param {-1 | 1} by @param {Context} cx */
  go(by, cx) {
    const count = this.starts.length;
    if (!count) return;
    this.at = (this.at + by + count) % count;
    this.show();
    cx.notify();
  }

  // Git can take one change only from a file that both sides have, and the user must see the whole change.
  canTake() {
    const start = this.starts[this.at];
    return !this.busy && start !== undefined && this.target?.file?.status === "M" && !(this.cut && changeEnd(this.rows, start) === this.rows.length);
  }

  // Herdr can write a file only on this Mac.
  canDiscard() {
    return this.target?.file?.group === "changes" && !this.target.on;
  }

  /** Stages or unstages the change that the user is at. @param {Context} cx @param {boolean} [discards] */
  take(cx, discards = false) {
    if (!this.canTake()) return;
    // Never a change that the user does not see: the first time only shows it.
    if (!this.onScreen()) {
      this.show();
      return cx.notify();
    }
    const { context, text, at, target: { root, on, cwd, above, file } } = this, { lines, next } = this.changes[at], more = lines.length - SHORT;
    /** @param {Context} cx */
    const act = (cx) => {
      this.busy = true;
      this.error = "";
      cx.notify();
      cx.spawn(async (cx) => {
        let error = "";
        try {
          if (discards) await discardChange({ exec, root, on, read: readTextFile, write: writeTextFile }, file, text, at);
          else await toggleChange({ exec, root, on }, file, text, at);
        } catch (e) { error = failureNote(`${discards ? "discard" : file.group === "staged" ? "unstage" : "stage"} this change`, e); }
        // A read that began before this can have the old diff.
        while (this.loading && this.context === context) await cx.sleep(25);
        this.busy = false;
        run(`${MOD}.refresh`); // the panel cannot see a change on another machine
        if (this.context === context) {
          this.error = error;
          this.load(cx);
        }
        cx.notify();
      });
    };
    if (!discards) return act(cx);
    this.asked.ask({
      title: "Discard this change?", detail: "Its lines go back to the staged version, or to the last commit if nothing is staged. You cannot undo this.",
      lines: [{ text: `${flat(file.path)}, line ${next}`, as: "M" }, ...lines.slice(0, SHORT).map((line) => ({ text: line.length > SHORT_LINE ? `${line.slice(0, SHORT_LINE)}…` : line, as: /** @type {const} */ ("code") })), ...(more > 0 ? [`and ${more} more ${more === 1 ? "line" : "lines"}`] : [])],
      verb: "Discard change", destructive: true,
    }, agentsIn({ root, on, cwd, above }), act, () => this.context === context);
  }

  /** The file and the line that Open file goes to: those of the change that the user is at. */
  place() {
    const start = this.starts[this.at] ?? 0;
    let line = 0, path = this.target?.file?.path, gone = this.target?.file?.status === "D";
    // After removed lines, the next line that is still there.
    for (let i = start; i < this.rows.length && !line; i++) {
      const row = this.rows[i], side = "kind" in row ? row : row.right ?? row.full;
      if (side?.kind === "file" || side?.kind === "@") break;
      if (side?.kind === "+" || side?.kind === " ") line = side.number;
    }
    for (let i = Math.min(start, this.rows.length - 1); i >= 0 && !this.target?.file; i--) {
      const row = this.rows[i], file = "kind" in row ? row : row.full;
      if (file?.kind !== "file") continue;
      [path, gone] = [file.path, file.gone];
      break;
    }
    return { path, gone, line: line || undefined };
  }

  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { alt, shift, control, platform } = e.modifiers ?? {};
    const page = Math.max(1, Math.floor(this.scroll.viewport_size().height / this.rowPx()) - 1);
    const top = Math.floor(this.scroll.offset().y / this.rowPx()), last = this.rows.length - 1;
    const to = { up: top - 1, down: top + 1, pageup: top - page, pagedown: top + page, home: 0, end: last }[e.keystroke];
    // As in the list of the panel. A button that has the keyboard presses itself.
    const own = this.handle.is_focused() && !e.is_held;
    if (e.key === "f5" && alt && !control && !platform) this.go(shift ? -1 : 1, cx);
    else if (own && e.keystroke === "space") this.take(cx);
    else if (own && e.keystroke === "backspace" && this.canDiscard()) this.take(cx, true);
    else if (to !== undefined && last >= 0) {
      this.scroll.scroll_to_item(Math.max(0, Math.min(last, to)), "top");
      cx.notify();
    } else if (this.two && (e.keystroke === "left" || e.keystroke === "right")) this.moveSides(e.keystroke === "left" ? -STEP : STEP, cx);
    else return;
    cx.stop_propagation();
  }

  rowPx() {
    return rowHeight(textSize());
  }

  /** The px that a side can go to the left. */
  sideRoom() {
    return this.two ? Math.max(0, rowsWidth(this.size, textSize(), true) - (this.width - 1) / 2) : 0;
  }

  /** Both sides go together, so that a line stays beside its old one. @param {number} by px @param {Context} cx */
  moveSides(by, cx) {
    const to = Math.max(0, Math.min(this.sideRoom(), this.sideX + by));
    if (to === this.sideX) return;
    this.sideX = to;
    cx.notify();
  }

  /** Where the two sides are, as a scroll bar shows it. @param {Theme} t @returns {Element[]} */
  sideThumb(t) {
    const { width } = this, room = this.sideRoom(), whole = width + room;
    return room ? [div().id("diff-sides-x").absolute().bottom(2).left(this.sideX / whole * width).w(width * width / whole).h(4).rounded(2).bg(t.muted).opacity(0.5)] : [];
  }

  /** @param {Theme} t @returns {Element} */
  note(t) {
    /** @type {State} */
    const state = !this.target ? { title: "No diff yet", text: "Choose a file or a commit in Git." } : this.said.kind === "failed"
      ? { ...this.said, action: tryAgain("Reads the diff again", (cx) => { this.said = LOADING; this.handle.focus(); this.load(cx, true); cx.notify(); }, { id: "diff-retry" }) } : this.said;
    return div().id("diff-note").flex_none().px(PAD).py(10).child(stateNote(state, t));
  }

  /** @param {Theme} t @returns {Element} */
  drawRows(t) {
    const { rows, two, scroll } = this, size = textSize(), look = { size, gutter: gutterWidth(this.size.gutterChars, size), shift: this.sideX };
    const from = this.starts[this.at] ?? -1, to = from < 0 ? -1 : changeEnd(rows, from);
    /** Whether this row is in the change that the user is at. @param {number} i */
    const current = (i) => i >= from && i < to;
    return div().flex_1().min_h(0).relative().font_family(font()).text_size(size)
      .when(two, (el) => el.on_scroll_wheel(({ delta }, cx) => this.moveSides(-delta.x / (Number(settings().zoom) || 1), cx)))
      .child(div().id("diff-tab-x").size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(two ? 300 : Math.max(300, rowsWidth(this.size, size))).h_full().child(v_virtual_list("diff-tab-rows", rows.length, rowHeight(size), (i) => String(i), ({ start, end }) =>
          rows.slice(start, end).map((row, i) => "kind" in row ? drawRow(row, t, look, current(start + i)) : drawSides(row, t, look, current(start + i))))
          .size_full().track_scroll(scroll))))
      .child(Scrollbar.vertical("diff-tab-rows").viewport_from_layout().absolute().inset_0())
      .children(this.sideThumb(t));
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Theme} */ (theme());
    if (!checking()) this.follow(cx);
    const { target, said, error } = this;
    return v_flex().id("changes-diff-tab").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(TEXT)
      .accessibility_label("Diff").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .on_size_change(({ width }, cx) => {
        this.width = width / (Number(settings().zoom) || 1);
        this.sideX = Math.min(this.sideX, this.sideRoom());
        this.rearrange(cx);
        cx.notify();
      })
      .when(Boolean(target), (el) => el.child(diffBar(this, t)))
      .when(Boolean(error), (el) => el.child(actionNote(error, { scroll: this.errorScroll, close: (cx) => { this.error = ""; this.handle.focus(); cx.notify(); } }, t)))
      .when(!target || Boolean(said), (el) => el.child(this.note(t)))
      .when(this.cut, (el) => el.child(div().flex_none().px(PAD).py(4).text_size(SMALL).text_color(t.muted).child(`Showing the first ${thousands(LIMIT)} lines`)))
      .child(this.drawRows(t));
  }
}
