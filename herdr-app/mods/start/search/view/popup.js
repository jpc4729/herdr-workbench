// The search as the whole popup: its keys, and the list, the menu of a session or a session to read.
// In the list of sessions to resume, Enter resumes one, ⌃O reads it and a right-click or ⇧F10 shows what else it can do.
import { dialogFrame, dialogTitle } from "../../../../shared/ui/layout/dialog.js";
import { PopupMenu } from "../../../../shared/ui/layout/menu.js";
import { Finder } from "../state/results.js";
import { hitName, identity } from "../state/hits.js";
import { sessionGroups } from "./menu.js";
import { Transcript, reader } from "./reader.js";
import { browser } from "./results.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Detail } from "../../../../shared/sessions/search/model.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { SearchProps } from "../state/results.js" */

const EDGES = 2 + 12, TITLE = 24, GAP = 4; // in px: the border and the space around all, and the title with the space below it

export class SearchPopup {
  transcript = new Transcript();
  /** That of `finder.menu`. @type {PopupMenu | null} */
  menu = null;

  /** @param {SearchProps} props @param {Context} cx */
  constructor(props, cx) {
    this.finder = new Finder(props, cx);
  }

  /** @param {string} key @param {Context} cx */
  openMenu(key, cx) {
    const { finder } = this, hit = finder.openMenu(key);
    if (hit) this.menu = new PopupMenu(cx, () => sessionGroups(finder, hit), "", (cx) => finder.closeMenu(cx));
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const { finder } = this, { search: s } = finder, d = s.detail, once = !e.is_held;
    if (finder.closed || finder.menu) return; // the menu takes its own keys
    if (e.key === "escape") finder.escape(cx);
    else if (e.keystroke === "ctrl-r" && once && !d?.acting) finder.retry(cx);
    else if (d ? !this.readerKey(e, d, cx) : !this.listKey(e, cx)) return;
    cx.stop_propagation();
    cx.notify();
  }

  /** Whether the reader took the key. @param {KeyEvent} e @param {Detail} d @param {Context} cx */
  readerKey(e, d, cx) {
    const { finder } = this, { search: s } = finder, once = !e.is_held;
    if (e.keystroke === "cmd-enter" && once) s.act(cx, finder.dismiss);
    else if (e.keystroke === "ctrl-shift-i" && once) finder.analyze(d);
    else if (e.key === "left" || e.key === "right") s.page(cx, e.key === "left" ? -1 : 1);
    else if (e.keystroke === "ctrl-p" && once) s.prompts(cx, !d.prompts);
    else return (e.key === "up" || e.key === "down") && this.transcript.move(d, e.key === "up" ? -1 : 1);
    return true;
  }

  /** Whether the list took the key. @param {KeyEvent} e @param {Context} cx */
  listKey(e, cx) {
    const { finder } = this, { recent, selected } = finder, once = !e.is_held;
    if (e.keystroke === "ctrl-s" && once) finder.sort(cx);
    else if (e.keystroke === "ctrl-p" && once) finder.update(cx, !finder.prompts);
    else if (recent && ["menu", "shift-f10"].includes(e.keystroke)) this.openMenu(selected, cx);
    else if (recent && e.keystroke === "ctrl-o") { if (once) finder.pick(selected, cx, true); }
    else if (e.key === "down" || e.key === "up") finder.move(e.key === "down" ? 1 : -1);
    else return false;
    return true;
  }

  /** @param {Theme} t @param {number} width @param {number} height @param {Context} cx */
  render(t, width, height, cx) {
    const { finder } = this, { detail } = finder.search, room = height - EDGES, hit = finder.menu ?? detail?.hit;
    finder.search.sync(cx);
    const root = dialogFrame("workbench-start", t, { tight: true }).track_focus(finder.handle).max_w(width - 2).max_h(height - 2).on_key_down((e, cx) => this.onKey(e, cx));
    if (!hit) {
      finder.arrange();
      return root.children(browser(finder, (key, cx) => this.openMenu(key, cx), t, width, room));
    }
    const back = finder.direct ? undefined : (/** @type {Context} */ cx) => finder.back(cx), below = room - TITLE - GAP;
    root.child(dialogTitle(hitName(hit), finder.dismiss, t, { back }).h(TITLE).pl(back ? 2 : 8).pr(2).tooltip([hitName(hit), identity(hit, hit.gone ? "Folder removed" : ""), hit.cwd].join("\n")));
    return finder.menu ? root.child(this.menu.draw(t, below)) : root.children(reader(finder, this.transcript, detail, t, width, below));
  }
}
