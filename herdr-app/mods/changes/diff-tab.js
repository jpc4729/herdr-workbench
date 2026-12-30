// The tab that shows the diff of one file or of one commit. Each space has at
// most one, and a shared value says what it shows, so that the next diff
// comes in the same tab.
import { div, svg } from "gpui-kit";
import { Button, Scrollbar, VirtualListScrollHandle, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { checking, exec, nextCommand, panes, props, readTextFile, run, setShared, settings, shared, spaces, theme, writeTextFile } from "herdr";
import { lineColor } from "../../shared/git-letters.js";
import { DIFFS, errorMessage, openFile } from "../../shared/open.js";
import { pause, refreshDue, watchRepo } from "../../shared/refresh.js";
import { CONFIRM_TIME, MOD, agentsIn, ask, flat } from "./ask.js";
import { addedLines, changeEnd, changeStarts, changesOf, charWidth, cutLines, diffRows, drawRow, drawSides, gutterWidth, measure, rowHeight, sideRows } from "./diff.js";
import { commitDiff, discardChange, fileDiff, isTracked, sidesOf, toggleChange } from "./git.js";
import { bodyOf } from "./patch.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Commit, Group } from "./git.js" */
/** @import { DiffRow, SideRow } from "./diff.js" */
/** `cwd` is the folder of the terminal that it came from. @typedef {{ root: string, on: string | null, cwd?: string, above?: string, file?: { group: Group, path: string, status: string, fresh: boolean }, commit?: Pick<Commit, "id" | "subject" | "author"> }} Target */
/** @typedef {{ target: Target, name: string, at: number }} Shown */

const LIMIT = 5000; // rows
const WIDE = 900; // px for two sides
const OPENING = 500; // ms until Herdr shows a new tab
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
    /** The visit, as shared/refresh.js wants it. @type {import("../../shared/refresh.js").Visit | null} */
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
    this.message = "Loading…";
    this.at = 0; // the change that the user is at
    this.width = 0;
    this.inline = false; // the user wants one side, also when two fit
    this.cut = this.named = false;
    this.busy = false;
    this.error = ""; // of the last stage or discard
    /** What a yes to the open question does. @type {{ command: string, act: (cx: Context) => void, until: number } | null} */
    this.pending = null;
    this.handle = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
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
    if (name !== this.pending?.command) return;
    const { act, until } = this.pending;
    this.pending = null;
    if (Date.now() <= until) return act(cx);
    this.error = "The question expired. Nothing changed.";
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
    this.context?.watch?.pending?.cancel();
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
    this.message = "Loading…";
    this.at = 0;
    this.loading = false;
    this.pending = null;
    this.error = "";
    if (!target) return;
    this.context = { on: target.on, dirtyAt: 0 };
    this.load(cx, true);
  }

  /** @param {Target} target @returns {Promise<{ lines: string[], objects?: string[] }>} */
  async read({ root, on, file, commit }) {
    const at = { exec, root, on };
    // A new file can get staged while its diff is open.
    if (file?.fresh && !await isTracked(at, file.path)) return { lines: addedLines(await readTextFile(`${root}/${file.path}`, { on }).catch(/** @returns {null} */ () => null), LIMIT) };
    const text = (await (file ? fileDiff(at, file) : commitDiff(at, commit.id))).replace(/\n$/, ""), body = file ? bodyOf(text) : text;
    if (!text) return { lines: [] };
    return { lines: body ? body.split("\n") : [/^Binary files /m.test(text) ? "Binary file changed" : "No text diff available"], objects: file && sidesOf(text).slice(1, 3) };
  }

  /** @param {Context} cx @param {boolean} [first] */
  load(cx, first = false) {
    if (this.loading) return;
    const { context, target } = this, started = Date.now();
    this.loading = true;
    cx.spawn(async (cx) => {
      if (target.file) watchRepo(this, target.root, context, cx);
      let message = "", /** @type {string[]} */ lines = [], /** @type {string[]} */ objects = [];
      try {
        ({ lines, objects = [] } = await this.read(target));
        if (!lines.length) message = target.file ? "This file has no more changes here." : "This commit changes no files.";
      } catch (e) { message = `Cannot show this diff. ${errorMessage(e)}`; }
      if (this.context !== context) return;
      this.loading = false;
      if (context.dirtyAt <= started) context.dirtyAt = 0;
      context.watchAt = context.pollAt = Date.now();
      context.pollAt += 10000;
      pause(context);
      const text = lines.join("\n"), last = this.changes[this.at];
      // The lines of a side keep their numbers while its object is the same.
      const [oldStays, nextStays] = this.objects.map((object, i) => object === objects[i]);
      this.objects = objects;
      if (!first && text === this.text && message === this.message) return;
      this.setText(text, lines);
      this.message = message;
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
    this.lines = diffRows(cutLines(lines, LIMIT));
    this.changes = changesOf(this.lines);
    this.added = this.lines.filter((row) => row.kind === "+").length;
    this.removed = this.lines.filter((row) => row.kind === "-").length;
    this.size = measure(this.lines);
    this.arrange();
  }

  sides() {
    return this.width >= WIDE && !this.inline;
  }

  arrange() {
    this.two = this.sides();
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
        } catch (e) { error = errorMessage(e); }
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
    const command = ask({
      title: "Discard this change?", detail: "Its lines go back to the staged version, or to the last commit if nothing is staged. You cannot undo this.",
      lines: [`${flat(file.path)}, line ${next}`, ...lines.slice(0, SHORT).map((line) => line.length > SHORT_LINE ? `${line.slice(0, SHORT_LINE)}…` : line), ...(more > 0 ? [`and ${more} more ${more === 1 ? "line" : "lines"}`] : [])],
      verb: "Discard", destructive: true,
    }, agentsIn({ root, on, cwd, above }));
    this.pending = { command, act, until: Date.now() + CONFIRM_TIME };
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
    } else return;
    cx.stop_propagation();
  }

  rowPx() {
    return rowHeight(Number(settings().font_size) || 13);
  }

  /** @param {string} id @param {string | Element} label @param {string} about @param {Record<string, Color>} t @param {(cx: Context) => void} click */
  button(id, label, about, t, click, off = false) {
    return Button.new(id).disabled(off).accessibility_label(about).tooltip(about).flex().flex_none().items_center().h(24).px(9).rounded(4).text_size(13)
      .border_1().border_color(t.border).text_color(off ? t.dim : t.foreground).focus((s) => s.border_color(t.accent))
      .when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => click(cx))).child(label);
  }

  /** @param {Record<string, Color>} t @returns {Element} */
  bar(t) {
    const { file, commit, root, on } = this.target, { path, gone, line } = this.place(), count = this.starts.length;
    const slash = file ? file.path.lastIndexOf("/") + 1 : 0;
    const title = file ? flat(file.path.slice(slash)) : commit.subject || "No message";
    const about = file ? [flat(file.path.slice(0, slash)), file.group === "staged" ? "Staged" : "Not staged"].filter(Boolean).join(" · ") : `${commit.id.slice(0, 7)} · ${commit.author}`;
    /** @param {string} name */
    const icon = (name) => svg(name).size(13).text_color(off ? t.dim : t.foreground);
    const staged = file?.group === "staged", off = !this.canTake();
    return h_flex().id("diff-bar").h(38).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).text_size(13)
      .child(h_flex().id("diff-title").flex_1().min_w(0).gap(8).items_center().tooltip(`${title}\n${about}`)
        .child(div().min_w(0).truncate().child(title)).child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(about)))
      .child(div().flex_none().text_size(12).text_color(lineColor("A")).child(`+${this.added}`)).child(div().flex_none().text_size(12).text_color(lineColor("D")).child(`−${this.removed}`))
      .child(div().id("diff-count").role("status").flex_none().text_size(12).text_color(t.muted).child(count ? `${this.at + 1} of ${count}` : "No changes"))
      .child(this.button("diff-previous", "↑", "Previous change (⇧⌥F5)", t, (cx) => this.go(-1, cx), !count))
      .child(this.button("diff-next", "↓", "Next change (⌥F5)", t, (cx) => this.go(1, cx), !count))
      .when(file?.status === "M", (el) => el
        .child(this.button("diff-stage", icon(`mods/workspace-chrome/${staged ? "minus" : "plus"}.svg`), `${staged ? "Unstage" : "Stage"} this change (Space)`, t, (cx) => this.take(cx), off))
        .when(this.canDiscard(), (el) => el.child(this.button("diff-discard", icon("mods/workbench-spaces/icons/undo-2.svg"), "Discard this change… (Delete)", t, (cx) => this.take(cx, true), off))))
      .when(this.width >= WIDE, (el) => el.child(this.button("diff-sides", this.inline ? "Side by side" : "One column", this.inline ? "Show the old and the new file side by side" : "Show the whole lines in one column", t, (cx) => {
        this.inline = !this.inline;
        this.rearrange(cx);
      })))
      .child(this.button("diff-open", "Open file", gone ? "This file was deleted" : path ? `Open ${flat(path)}` : "There is no file to open", t,
        (cx) => { cx.spawn((cx) => openFile({ path: `${root}/${path}`, on, space: this.space, line }, cx)); }, gone || !path));
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Record<string, Color>} */ (theme()), font = /** @type {{ font_family?: string, font_size?: number, zoom?: number }} */ (settings());
    if (!checking()) this.follow(cx);
    const size = font.font_size || 13, height = rowHeight(size), gutter = gutterWidth(this.size.gutterChars, size), { rows, two, target } = this;
    const from = this.starts[this.at] ?? -1, to = from < 0 ? -1 : changeEnd(rows, from);
    /** Whether this row is in the change that the user is at. @param {number} i */
    const marked = (i) => i >= from && i < to;
    const longest = two ? 0 : this.size.longest * charWidth(size) + gutter + 20;
    return v_flex().id("changes-diff-tab").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .accessibility_label("Diff").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .on_size_change(({ width }, cx) => {
        this.width = width / (Number(settings().zoom) || 1);
        this.rearrange(cx);
        cx.notify();
      })
      .when(Boolean(target), (el) => el.child(this.bar(t)))
      .when(Boolean(this.error), (el) => el.child(div().id("diff-error").role("alert").flex_none().px(12).py(6).text_size(13).text_color(t.blocked).child(this.error)))
      .when(!target || Boolean(this.message), (el) => el.child(div().p(12).text_color(t.dim).child(target ? this.message : "Choose a file or a commit in Git.")))
      .when(this.cut, (el) => el.child(div().flex_none().px(12).py(4).text_size(12).text_color(t.dim).child(`Showing the first ${LIMIT.toLocaleString("en")} lines`)))
      .child(div().flex_1().min_h(0).relative().font_family(font.font_family ?? "JetBrains Mono").text_size(size)
        .child(div().id("diff-tab-x").size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.max(300, longest)).h_full().child(v_virtual_list("diff-tab-rows", rows.length, height, (i) => String(i), ({ start, end }) =>
            rows.slice(start, end).map((row, i) => "kind" in row ? drawRow(row, t, size, gutter, marked(start + i)) : drawSides(row, start + i, t, size, gutter, marked(start + i))))
            .size_full().track_scroll(this.scroll))))
        .child(Scrollbar.vertical("diff-tab-rows").viewport_from_layout().absolute().inset_0()));
  }
}
