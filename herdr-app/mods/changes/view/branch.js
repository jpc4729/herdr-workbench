// The row with the branch of the checkout: its commits to pull and to push, and the menu with all Git actions. The sidebar
// runs them under its locks, and only on this Mac.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { gitItems } from "../../../shared/git/menu.js";
import { commits } from "../../../shared/git/transfers.js";
import { shownTerminal } from "../../../shared/window/last-terminal.js";
import { iconButton, textButton } from "../../../shared/ui/controls/button.js";
import { Dropdown } from "../../../shared/ui/controls/dropdown.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { giveKeyboardBack } from "../../../shared/ui/keyboard.js";
import { PAD, SMALL, TEXT } from "../../../shared/ui/look.js";
import { actsOf, networkActs } from "../model/branch.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Action, Conflict } from "../../../shared/git/menu.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Branch } from "../model/branch.js" */
/** @import { Actions } from "../state/actions.js" */
/** @import { Checkout } from "../state/checkout.js" */
/** @import { Keyboard } from "./keyboard.js" */

/**
 * @param {Branch} branch @param {Theme} t
 * @param {{ conflict: Conflict | null, local: boolean, off: boolean, menu: Element, press: (op: "pull" | "push", cx: Context) => void, own: (button: Element) => Element }} state `off`: Git works now. `own` prepares a button for the panel
 * @returns {Element}
 */
function branchRow(branch, t, { conflict, local, off, menu, press, own }) {
  const { branch: name, upstream, gone, ahead, behind, publish, hasRemote } = branch, shown = name ?? "No branch", { pull, push } = networkActs(branch, conflict);
  const about = !name ? "A detached HEAD: a new commit belongs to no branch" : !upstream ? publish.known ? `Follows a branch of ${publish.remote} that this checkout does not fetch` : "No upstream branch yet" : gone ? `${upstream} was deleted` : `Follows ${upstream}`;
  /** @param {string} id @param {string} text @param {string} tip */
  const count = (id, text, tip) => div().id(id).flex_none().text_size(SMALL).text_color(t.muted).tooltip(tip).child(text);
  /** @param {"pull" | "push"} op @param {string} text @param {Action} act */
  const button = (op, text, act) => own(textButton({ id: `changes-${op}`, text, about: act.tip, off: off || !act.enabled, press: (cx) => press(op, cx) }, t));
  return h_flex().id("changes-branch").role("group").accessibility_label(`Branch ${shown}. ${about}`).flex_none().h(36).pl(PAD).pr(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(TEXT)
    .child(icon(ICON.checkout, 13).text_color(t.muted))
    .child(div().id("changes-branch-name").flex_1().min_w(0).truncate().text_color(name ? t.foreground : t.muted).tooltip(`${shown}\n${about}`).child(shown))
    .when(!local && behind > 0, (el) => el.child(count("changes-behind", `↓${behind}`, `${commits(behind)} to pull, as of the last fetch`)))
    .when(!local && ahead > 0, (el) => el.child(count("changes-ahead", `↑${ahead}`, `${commits(ahead)} to push`)))
    .when(local && behind > 0, (el) => el.child(button("pull", `Pull ↓${behind}`, pull)))
    .when(local && ahead > 0, (el) => el.child(button("push", `Push ↑${ahead}`, push)))
    .when(local && Boolean(name) && !upstream && hasRemote, (el) => el.child(button("push", publish.known ? "Push" : "Publish branch", push)))
    .when(local, (el) => el.child(menu));
}

export class BranchPart {
  keys = false; // the keyboard opened the menu

  /** @param {Context} cx @param {{ checkout: Checkout, actions: Actions, keyboard: Keyboard }} panel */
  constructor(cx, panel) {
    this.panel = panel;
    this.menu = new Dropdown(cx, { placeholder: "", closed: () => { if (this.keys) panel.keyboard.take(); else giveKeyboardBack(); } });
  }

  /** The branch with its buttons, and “…” with all Git actions. @param {Theme} t */
  draw(t) {
    const { menu, panel: { checkout, actions, keyboard } } = this, { branch, stopped, total, totals, on, busy: off } = checkout;
    const conflict = stopped && { op: stopped, files: totals.conflicts ?? 0 }, acts = actsOf(branch, { files: total, conflict, terminal: Boolean(shownTerminal()) });
    const choice = {
      id: "changes-actions", right: true,
      groups: () => gitItems({ conflict, acts, panel: true, choose: (op, cx) => actions.askSidebar(op, cx) }),
    };
    const more = iconButton({
      id: choice.id, icon: ICON.more, about: "Git actions", on: menu.open === choice.id, off,
      press: (cx) => {
        // The menu gives the keyboard back to what opened it.
        this.keys = !keyboard.pressed;
        keyboard.pressed = false;
        menu.toggle(choice, cx);
      },
    }, t);
    return branchRow(branch, t, {
      conflict, local: !on, off, menu: menu.draw(choice, keyboard.own(more), t), own: (button) => keyboard.own(button),
      press: (op, cx) => {
        keyboard.leavesButton(); // with its commits
        actions.askSidebar(op, cx);
      },
    });
  }
}
