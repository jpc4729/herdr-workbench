// The diff of one file or of one commit in its tab: its changes, the one that the user is at, and what is done with that one.
import { panes, run, spaces } from "herdr";
import { errorMessage } from "../../../../shared/errors.js";
import { flat } from "../../../../shared/words.js";
import { POLL, pause, refreshDue, watchRepo } from "../../../../shared/git/checkout/refresh.js";
import { checkoutAt } from "../../data/git.js";
import { failureNote } from "../../model/words.js";
import { Asked, agentsIn } from "../../state/asked.js";
import { DISK, discardChange, toggleChange } from "../data/change.js";
import { readCommit, readFile } from "../data/diff.js";
import { withMarks } from "../model/marks.js";
import { changesOf, cutLines, diffRows } from "../model/rows.js";
import { diffPane, shownDiff, targetKey } from "./shown.js";

/** @import { Context } from "gpui-kit" */
/** @import { Visit } from "../../../../shared/git/checkout/refresh.js" */
/** @import { State } from "../../../../shared/ui/layout/state.js" */
/** @import { DiffRow } from "../model/rows.js" */
/** @import { Target } from "./shown.js" */

export const LIMIT = 5000; // rows
const SHORT = 6, SHORT_LINE = 80; // lines and characters of a change in the question
/** @type {State} */
const LOADING = { kind: "loading", title: "Loading the diff…" };

export class Diff {
  /** @type {Target | undefined} */
  target = undefined;
  key = "";
  /** The visit, as shared/git/checkout/refresh.js wants it. @type {Visit | null} */
  context = null;
  loading = false;
  text = ""; // the diff as Git gave it, to see if it changed
  /** The Git objects of its two sides, to see which one changed. @type {string[]} */
  objects = [];
  /** @type {DiffRow[]} */
  lines = [];
  cut = false; // the diff has more lines
  /** @type {ReturnType<typeof changesOf>} */
  changes = [];
  added = 0;
  removed = 0;
  /** What stands in place of the lines. @type {State | null} */
  said = LOADING;
  at = 0; // the change that the user is at
  busy = false;
  error = ""; // of the last stage or discard
  asked = new Asked();
  named = false;

  /** @param {string} space @param {() => void} moved the change that the user is at went away, and another one takes its place */
  constructor(space, moved) {
    this.space = space;
    this.moved = moved;
  }

  /** The answer to its question, as a command. @param {string} name @param {Context} cx */
  answer(name, cx) {
    this.error = this.asked.answer(name, cx) || this.error;
    cx.notify();
  }

  /** The user has read it. */
  clearError() {
    this.error = "";
  }

  // Without a name, the pane's header has the name of the mod. Herdr shows a new pane a moment after its mod starts.
  namePane() {
    if (this.named) return;
    const open = diffPane(this.space);
    if (!open) return;
    this.named = true;
    if (!open.pane.name) run("pane.rename", { pane: open.pane.pane, name: "Diff" });
  }

  /** Only a file can still change, and only a shown tab needs to follow it. @param {Context} cx */
  refreshIfDue(cx) {
    if (!this.target?.file) return;
    const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active);
    if (tab && panes().some((p) => p.mod === "workbench-changes" && p.tab === tab.id) && refreshDue(this, "changes-diff")) this.load(cx);
  }

  /** Goes to another diff if the shared value has one. @param {Context} cx */
  follow(cx) {
    const target = shownDiff(this.space), key = targetKey(target);
    if (key === this.key) return;
    this.key = key;
    this.context?.watch?.cancel();
    this.context = null;
    this.target = target;
    this.at = 0;
    this.setText("", []);
    this.objects = [];
    this.said = LOADING;
    this.loading = false;
    this.asked.clear();
    this.error = "";
    if (!target) return;
    this.context = { on: target.on, dirtyAt: 0 };
    this.load(cx, true);
  }

  /** @param {Context} cx */
  retry(cx) {
    this.said = LOADING;
    this.load(cx, true);
    cx.notify();
  }

  /** @param {Context} cx @param {boolean} [first] */
  load(cx, first = false) {
    if (this.loading) return;
    const { context, target: { root, on, file, commit } } = this, started = Date.now();
    this.loading = true;
    cx.spawn(async (cx) => {
      if (file) watchRepo(this, root, context, cx);
      let /** @type {State | null} */ said = null, /** @type {string[]} */ lines = [], /** @type {string[]} */ objects = [];
      try {
        const at = checkoutAt(root, on), diff = await (file ? readFile(at, file, LIMIT) : readCommit(at, commit.id));
        ({ lines, objects = [] } = diff);
        if (diff.note) said = { title: diff.note };
      } catch (e) { said = { kind: "failed", title: "Cannot show this diff", text: errorMessage(e) }; }
      if (this.context !== context) return;
      this.loading = false;
      context.retry = said?.kind === "failed";
      if (context.dirtyAt <= started) context.dirtyAt = 0;
      context.watchAt = context.pollAt = Date.now();
      context.pollAt += POLL;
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
      else this.moved();
      cx.notify();
    });
  }

  /** @param {string} text @param {string[]} lines */
  setText(text, lines) {
    const rows = diffRows(cutLines(lines, LIMIT));
    this.text = text;
    this.cut = lines.length > LIMIT;
    this.lines = this.target?.file?.status === "!" ? withMarks(rows) : rows;
    this.changes = changesOf(this.lines);
    this.added = this.lines.filter((row) => row.kind === "+").length;
    this.removed = this.lines.filter((row) => row.kind === "-").length;
    this.at = Math.max(0, Math.min(this.at, this.changes.length - 1));
  }

  /** @param {-1 | 1} by */
  go(by) {
    const count = this.changes.length;
    if (count) this.at = (this.at + by + count) % count;
  }

  // Git can take one change only from a file that both sides have, and the user must see the whole change.
  canTake() {
    const change = this.changes[this.at];
    return !this.busy && change !== undefined && this.target?.file?.status === "M" && !(this.cut && change.end === this.lines.length);
  }

  // Herdr can write a file only on this Mac.
  canDiscard() {
    return this.target?.file?.group === "changes" && !this.target.on;
  }

  /** Stages or unstages the change that the user is at, or asks to discard it. @param {Context} cx @param {boolean} discards */
  take(cx, discards) {
    const { context, text, at: number, target: { root, on, cwd, above, file } } = this, { lines, next } = this.changes[number], more = lines.length - SHORT;
    /** @param {Context} cx */
    const act = (cx) => {
      this.busy = true;
      this.error = "";
      cx.notify();
      cx.spawn(async (cx) => {
        const at = checkoutAt(root, on);
        let error = "";
        try {
          if (discards) await discardChange({ ...at, ...DISK }, file, text, number);
          else await toggleChange(at, file, text, number);
        } catch (e) { error = failureNote(`${discards ? "discard" : file.group === "staged" ? "unstage" : "stage"} this change`, e); }
        // A read that began before this can have the old diff.
        while (this.loading && this.context === context) await cx.sleep(25);
        this.busy = false;
        run("workbench-changes.refresh"); // the panel cannot see a change on another machine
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
    const { lines, target: { file } } = this, start = this.changes[this.at]?.start ?? 0;
    // After removed lines, the next line that is still there. In a commit, the file is above its changes.
    const next = lines.slice(start).find(({ kind }) => ["+", " ", "@", "file"].includes(kind)), above = file ? null : lines.slice(0, start + 1).findLast(({ kind }) => kind === "file");
    return { path: file?.path ?? above?.path, gone: file ? file.status === "D" : above?.gone, line: next?.number };
  }
}
