// The bar above a diff in its tab: what it shows, the steps between the changes, and what works on one of them.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { letterColor } from "../../../../shared/git/checkout/letter-color.js";
import { iconButton, textButton } from "../../../../shared/ui/controls/button.js";
import { GROUPS } from "../../../../shared/git/checkout/groups.js";
import { ICON, chromeIcon } from "../../../../shared/ui/icon.js";
import { GAP, PAD, SMALL, TEXT } from "../../../../shared/ui/look.js";
import { badge } from "../../../../shared/ui/layout/panel.js";
import { openFile } from "../../../../shared/window/files/open.js";
import { flat, thousands } from "../../../../shared/words.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../../../shared/ui/look.js" */
/** @import { Target } from "../state/shown.js" */
/** @import { DiffTab } from "./tab.js" */

/** The name of a file or the subject of a commit, and what says more about it. @param {Target} target */
function titleOf({ file, commit }) {
  if (!file) return { title: commit.subject || "No message", about: `${commit.id.slice(0, 7)} · ${commit.author}` };
  const slash = file.path.lastIndexOf("/") + 1;
  return { title: flat(file.path.slice(slash)), about: flat(file.path.slice(0, slash)) };
}

/** @param {DiffTab} tab @param {Theme} t @returns {Element} */
export function diffBar(tab, t) {
  const { diff } = tab, { target, changes, added, removed, lines, space } = diff, { file, root, on } = target, { path, gone, line } = diff.place(), { title, about } = titleOf(target);
  const staged = file?.group === "staged", state = file ? GROUPS[file.group] : "", off = !diff.canTake();
  /** @param {number} count @param {string} sign @param {"A" | "D"} letter */
  const total = (count, sign, letter) => count ? [div().flex_none().text_size(SMALL).text_color(letterColor(letter)).child(`${sign}${thousands(count)}`)] : [];
  return h_flex().id("diff-bar").h(38).flex_none().pl(PAD).pr(10).gap(GAP).items_center().border_b(1).border_color(t.border).text_size(TEXT)
    .child(h_flex().id("diff-title").flex_1().min_w(0).gap(GAP).items_center().tooltip([title, about, state].filter(Boolean).join("\n"))
      .child(div().flex_none().min_w(0).max_w("65%").truncate().child(title)).child(div().min_w(0).truncate().text_size(SMALL).text_color(t.muted).child(about))
      .when(Boolean(state), (el) => el.child(badge(state, t))))
    .children([...total(added, "+", "A"), ...total(removed, "−", "D")])
    // Nothing is known before the lines are here, and a binary file has none.
    .when(lines.length > 0, (el) => el.child(div().id("diff-count").role("status").flex_none().text_size(SMALL).text_color(t.muted).child(changes.length ? `${diff.at + 1} of ${changes.length}` : "No changes")))
    .child(iconButton({ id: "diff-previous", icon: chromeIcon("chevron-left"), about: "Previous change (⇧⌥F5)", off: !changes.length, press: (cx) => tab.go(-1, cx) }, t))
    .child(iconButton({ id: "diff-next", icon: chromeIcon("chevron-right"), about: "Next change (⌥F5)", off: !changes.length, press: (cx) => tab.go(1, cx) }, t))
    .when(file?.status === "M", (el) => el
      .child(iconButton({ id: "diff-stage", icon: chromeIcon(staged ? "minus" : "plus"), about: `${staged ? "Unstage" : "Stage"} this change (Space)`, off, press: (cx) => tab.take(cx, false) }, t))
      .when(diff.canDiscard(), (el) => el.child(iconButton({ id: "diff-discard", icon: ICON.discard, about: "Discard this change… (⌫)", off, press: (cx) => tab.take(cx, true) }, t))))
    .when(tab.fitsTwo(), (el) => el.child(textButton({
      id: "diff-sides", text: tab.inline ? "Side by side" : "One column", about: tab.inline ? "Show the old and the new file side by side" : "Show the whole lines in one column",
      press: (cx) => tab.toggleSides(cx),
    }, t)))
    .child(textButton({
      id: "diff-open", text: "Open file", about: gone ? "This file was deleted" : path ? `Open ${flat(path)}` : "There is no file to open", off: gone || !path,
      press: (cx) => { cx.spawn((cx) => openFile({ path: `${root}/${path}`, on, space, line }, cx)); },
    }, t));
}
