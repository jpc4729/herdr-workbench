// The sessions that the user checked in Spaces or Sessions, and what the bar below the list does with all of them:
// start a new session from them, copy their IDs and close them.
import { h_flex, v_flex, Button } from "gpui-base";
import { div } from "gpui-kit";
import { notify, panes } from "herdr";
import { copyText } from "../../../../shared/window/copy.js";
import { errorText } from "../../../../shared/errors.js";
import { identifyAll } from "../../../../shared/sessions/fork.js";
import { ask, endings } from "../../../../shared/sessions/close.js";
import { ICON, chromeIcon, icon as drawIcon } from "../../../../shared/ui/icon.js";
import { SMALL, TEXT, focusRing } from "../../../../shared/ui/look.js";
import { LAST, reaches } from "../../../../shared/ui/lists/session-row.js";
import { withWarningIcon } from "../../toasts.js";
import { TOOL_OF } from "../../../../shared/tools.js";
import { total } from "../../../../shared/words.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { Entry, Item, Place, Row } from "../model.js" */
/** @import { RowAction, View } from "../view/rows.js" */
/** @import { Start } from "../../main.js" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** The checkbox of a row. It takes the place of the state icon while it is `shown`. @typedef {{ on: boolean, shown: boolean, toggle: (cx: Context, through?: boolean) => void }} Pick */

/** Whether a row can be checked: a session with a pane on this computer. @param {Row} x @param {Place} place */
export const pickable = (x, place) => Boolean(x.kids && x.pane && x.terminal && !place.machine);

/** The sessions that can be checked, in the order of the list. @param {Item[]} items @returns {Entry[]} */
export const pickableIn = (items) => items.flatMap(({ group, place }) => group?.places ?? [place])
  .flatMap((place) => place.entries.filter((e) => pickable(e, place)));

export class Picked {
  /** In the order in which the user checked them. @type {Set<string>} */
  terminals = new Set();
  /** The rows of the last draw, for a range. @type {string[]} */
  drawn = [];
  /** @type {string | null} */
  last = null;
  /** The row that the bar can cover when it opens, until the next draw brings it into view. @type {string | null} */
  covered = null;

  /** Checks or clears a session, and with `through` also those from the last one to it. @param {string} terminal @param {boolean} through */
  toggle(terminal, through) {
    const on = !this.terminals.has(terminal), from = through ? this.drawn.indexOf(this.last) : -1, to = this.drawn.indexOf(terminal);
    const some = from < 0 || to < 0 ? [terminal] : from < to ? this.drawn.slice(from, to + 1) : this.drawn.slice(to, from + 1).reverse();
    for (const t of some) {
      if (on) this.terminals.add(t);
      else this.terminals.delete(t);
    }
    this.last = terminal;
  }

  clear() {
    this.terminals.clear();
    this.last = null;
  }

  /** The checked sessions that are still open. The others are no longer checked. @param {Entry[]} open @returns {Entry[]} */
  among(open) {
    const found = new Map(open.map((e) => [e.terminal, e]));
    for (const t of this.terminals) if (!found.has(t)) this.terminals.delete(t);
    return [...this.terminals].map((t) => found.get(t));
  }
}

/** The checked sessions with their IDs, and with `start` only those with a folder. It says which ones it leaves out. @param {Entry[]} picked @param {string} failed @param {boolean} [start] */
async function known(picked, failed, start = false) {
  try {
    const agents = picked.filter((e) => TOOL_OF[e.program?.key]);
    const found = (agents.length ? await identifyAll(agents.map((e) => e.terminal)) : []).map((s) => (start && !s?.folder ? null : s));
    const left = picked.filter((e) => !found[agents.indexOf(e)]).map((e) => e.title);
    if (left.length === picked.length) throw new Error("Workbench cannot tell which sessions these are. A new one has an ID only after its first message.");
    if (left.length) notify(withWarningIcon({ title: `Left out ${total(left.length, "session")}`, body: `Workbench cannot tell the ID${start ? " or the folder" : ""} of: ${left.join(", ")}`, level: "warning" }));
    return found.filter(Boolean);
  } catch (e) {
    notify({ title: failed, body: errorText(e), level: "error" });
    return [];
  }
}

/** @param {Entry[]} picked @param {Context} cx */
async function copyIds(picked, cx) {
  const ids = (await known(picked, "Cannot copy the session IDs")).map(({ id }) => id);
  if (!ids.length) return;
  copyText(cx, total(ids.length, "session ID"), ids.join("\n"));
}

/** Opens the popup that starts a new session from these, in the folder of the first one. @param {Entry[]} picked @param {(props: Start) => void} open */
async function combine(picked, open) {
  const from = await known(picked, "Cannot start from these sessions", true);
  if (from.length) open({ step: "combine", folder: from[0].folder, session: { title: total(from.length, "session"), profile: from[0].profile, from } });
}

/** What stops when these sessions close. @param {Entry[]} picked @param {PaneInfo[]} panes */
export function closing(picked, panes) {
  const title = new Map(picked.map((e) => [e.terminal, e.title]));
  return endings(panes.filter((p) => title.has(p.terminal)), (p) => title.get(p.terminal));
}

/** The question before these sessions close. @param {Entry[]} picked @param {PaneInfo[]} panes */
function closeQuestion(picked, panes) {
  const ends = closing(picked, panes), busy = ends.filter((x) => x.busy).map((x) => x.terminal);
  const detail = [
    busy.length > 0 && "This stops what runs there.",
    ends.some((x) => !x.busy) && "“Resume a session…” can reopen an idle Claude Code, Codex or Antigravity agent.",
  ].filter(Boolean).join(" ") || "Nothing runs there.";
  return {
    title: `Close ${total(picked.length, "session")}?`, detail, ends, verb: `Close ${total(picked.length, "session")}`,
    command: { name: `workbench-spaces.close-picked:${JSON.stringify({ terminals: picked.map((e) => e.terminal), named: busy })}` },
  };
}

/** The checkbox of the row `id`, or null for one that has none. All rows show theirs while a session is checked. @param {View} view @param {string} id @param {Row} x @param {Place} place @returns {Pick | null} */
export function pickOf(view, id, x, place) {
  if (!pickable(x, place)) return null;
  const { terminals } = view.picked;
  return {
    on: terminals.has(x.terminal),
    shown: terminals.size > 0 || reaches(view, id),
    toggle: (cx, through = false) => {
      if (!terminals.size) view.picked.covered = id;
      view.picked.toggle(x.terminal, through);
      cx.notify();
    },
  };
}

/** @param {View} view @param {Context} cx */
export function clearPicked({ picked }, cx) {
  picked.clear();
  cx.notify();
}

// What the bar does with the checked sessions, as they are at the click. They stay checked, so that a new session can
// start from them before they close.
/** @param {View} view @param {() => Item[]} items those of the list now */
export function pickedActions(view, items) {
  /** @param {(picked: Entry[], cx: Context) => void} act @returns {RowAction} */
  const each = (act) => (cx) => {
    const picked = view.picked.among(pickableIn(items()));
    if (picked.length) act(picked, cx);
    cx.notify();
  };
  return {
    start: each((picked, cx) => { cx.spawn(() => combine(picked, (props) => view.openStart(props))); }),
    copy: each((picked, cx) => { cx.spawn((cx) => copyIds(picked, cx)); }),
    close: each((picked) => { view.focus.overlayOpening(); ask(closeQuestion(picked, panes())); }),
    clear: (/** @type {Context} */ cx) => clearPicked(view, cx),
    // The bar goes away with the keyboard in it, so the list takes that.
    leave: (/** @type {Context} */ cx) => { clearPicked(view, cx); view.focusCommand(); },
  };
}

/** @param {Pick} pick @param {string} id @param {string} title @param {Theme} t */
export function pickBox({ on, toggle }, id, title, t) {
  return h_flex().id(`pick-${id}`).size(LAST).flex_none().items_center().justify_center().cursor_pointer()
    .role("check_box").aria_selected(on).tooltip(on ? "Clear" : "Select. Shift-click selects all up to here")
    .accessibility_label(`${title}, ${on ? "selected" : "not selected"}`)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation(); toggle(cx, Boolean(e?.modifiers?.shift)); })
    .child(h_flex().size(14).flex_none().items_center().justify_center().rounded(3).border_1().border_color(on ? t.accent : t.muted)
      .when(on, (el) => el.bg(t.accent).child(drawIcon(chromeIcon("check"), 10).text_color(t.background))));
}

// The bar has the columns of a row in Sessions: a 16 px lane for the checkbox or an icon, 8 px, then the text.
/** @param {Element} child */
const lane = (child) => h_flex().w(16).flex_none().justify_center().child(child);

/** The bar below the list while sessions are checked. `leave` clears them too, and gives the keyboard to the list, as the bar goes away with it.
 * @param {number} count @param {Theme} t @param {{ start: RowAction, copy: RowAction, close: RowAction, clear: RowAction, leave: RowAction }} actions @returns {Element} */
export function pickedBar(count, t, actions) {
  const one = count === 1, sessions = total(count, "session");
  /** @param {string} id @param {string} label @param {string} tip @param {RowAction} run */
  const button = (id, label, tip, run) => focusRing(Button.new(id), t).accessibility_label(label).tooltip(tip).flex().h(24).flex_none().px(7).items_center().rounded(4)
    .text_size(TEXT).line_height("18px").cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => run(cx));
  // A Button centers what is in it, so a row says that it starts at the left.
  /** @param {string} id @param {string} icon @param {string} label @param {string} tip @param {RowAction} run @param {boolean} [main] */
  const row = (id, icon, label, tip, run, main = false) => button(id, label, tip, run).w_full().justify_start().gap(8).text_color(t.foreground)
    .when(main, (el) => el.bg(t.raised).border_color(t.input)).hover((s) => s.bg(main ? t.selected : t.hover))
    .child(lane(drawIcon(icon, 14).text_color(main ? t.foreground : t.muted)))
    .child(div().flex_1().min_w(0).truncate().child(label));
  return v_flex().id("picked").role("toolbar").accessibility_label(`${sessions} selected`).mx(8).py(6).gap(2).flex_none().border_t(1).border_color(t.border)
    .on_key_down((e, cx) => {
      if (e.keystroke !== "escape") return;
      cx.stop_propagation();
      actions.leave(cx);
    })
    .child(h_flex().h(24).flex_none().pl(8).gap(8).items_center().text_size(TEXT).text_color(t.foreground)
      .child(lane(h_flex().h(16).min_w(16).px(2).flex_none().items_center().justify_center().rounded(3).bg(t.accent)
        .text_size(SMALL).font_semibold().text_color(t.background).child(count > 99 ? "99+" : String(count))))
      .child(div().flex_1().min_w(0).truncate().child("selected"))
      .child(button("picked-clear", "Clear", "Clear the selection (Esc)", actions.clear).text_color(t.accent).hover((s) => s.bg(t.hover).text_color(t.foreground)).child("Clear")))
    .child(row("picked-start", ICON.add, one ? "New session from this…" : "New session from these…", `Start one session that reads ${one ? "this one" : `these ${count}`}`, actions.start, true))
    .child(row("picked-copy", ICON.copy, one ? "Copy session ID" : "Copy session IDs", one ? "Copy its session ID" : "Copy one ID per line", actions.copy))
    .child(row("picked-close", ICON.close, "Close…", `Close ${sessions}. Asks first`, actions.close));
}
