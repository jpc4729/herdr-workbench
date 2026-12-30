// The open pull request of the branch, below the row of the branch: its CI, the
// checks that failed, and whether it has the last commit.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { giveKeyboardBack } from "../../shared/focus.js";
import { panelShown } from "../../shared/panels.js";
import { MAX_FAILED, pullUrl } from "../../shared/pr.js";
import { checkoutKey, pullDue, pullOf, refreshPull, refreshSoon } from "../../shared/read-pr.js";
import { rowButton } from "./branch.js";

/** @import { Color, Context, Element, FocusHandle } from "gpui-kit" */
/** @import { FailedCheck, Open, Unknown } from "../../shared/pr.js" */
/** @import { Checkout } from "../../shared/read-pr.js" */
/** @import { Branch } from "./branch.js" */
/** @typedef {Record<string, Color>} Theme */

const PACE = 2000; // between two looks at the layout
const LINE = 20;

/** The commit that the branch has here and on its remote, or null if they differ. @param {Branch} branch */
const pushed = ({ upstream, gone, ahead, behind, commit }) => upstream && !gone && !ahead && !behind ? commit : null;

/** Why the pull request is not on the commit of the checkout, or "". @param {Open} pull @param {Branch} branch */
function otherCommit(pull, { commit, ahead }) {
  if (!commit || commit === pull.commit) return "";
  return ahead ? "The pull request does not have your last commit yet." : "The pull request is on another commit than this checkout.";
}

export class PullRequest {
  /** @param {Pick<Context, "focus_handle">} cx */
  constructor(cx) {
    /** Of “Open PR”, then of each failed check. @type {FocusHandle[]} */
    this.handles = Array.from({ length: 1 + MAX_FAILED }, () => cx.focus_handle());
    /** The checkout that a push was asked for, and what its remote had. @type {{ key: string, commit: string | null } | null} */
    this.asked = null;
    this.hiddenUntil = 0;
    this.pressed = false; // the pointer pressed a button, not the keyboard
  }

  /** What the panel draws, or null for nothing. @param {Checkout | null} checkout @returns {Open | Unknown | null} */
  shown(checkout) {
    const pull = checkout && pullOf(checkout);
    return pull?.state === "open" || pull?.state === "unknown" ? pull : null;
  }

  /** Read again if it is time and the user can see the panel. Call it often. @param {Checkout | null} checkout @param {Context} cx */
  follow(checkout, cx) {
    const now = Date.now();
    if (checking() || !checkout || !pullDue(checkout) || now < this.hiddenUntil) return;
    // panelShown() reads the whole layout, so call it last and seldom.
    if (window()?.visible === false || !panelShown("changes")) this.hiddenUntil = now + PACE;
    else refreshPull(checkout, cx);
  }

  /** The sidebar can push from now on. @param {Checkout | null} checkout @param {Branch} branch */
  pushAsked(checkout, branch) {
    this.asked = checkout && { key: checkoutKey(checkout), commit: pushed(branch) };
  }

  /** The panel read the branch again. @param {Checkout | null} checkout @param {Branch | null} branch */
  looked(checkout, branch) {
    if (!checkout || !branch || this.asked?.key !== checkoutKey(checkout)) return;
    const commit = pushed(branch);
    if (!commit || commit === this.asked.commit) return;
    this.asked = null;
    refreshSoon(checkout);
  }

  /** Whether the button with the keyboard goes away at the next draw. @param {Checkout | null} checkout */
  losesKeyboard(checkout) {
    const at = this.handles.findIndex((handle) => handle.is_focused()), pull = this.shown(checkout);
    if (at < 0) return false;
    return pull?.state !== "open" || at > 0 && !pull.ci.failed[at - 1]?.url;
  }

  /** @param {(cx: Context) => void} act */
  click(act) {
    return (/** @type {Context} */ cx) => {
      if (this.pressed) giveKeyboardBack(); // at the press, that could cancel the click
      this.pressed = false;
      act(cx);
    };
  }

  /** @param {FailedCheck} check @param {number} at @param {Theme} t @returns {Element} */
  failedRow({ name, url }, at, t) {
    const id = `changes-pull-check-${at}`, mark = div().flex_none().w(12).text_color(t.ansi1).child("✗"), label = div().flex_1().min_w(0).truncate().child(name);
    if (!url) return h_flex().id(id).role("group").accessibility_label(`Failed check: ${name}`).tooltip(name).h(LINE).gap(8).items_center().child(mark).child(label);
    const open = this.click((cx) => cx.open_url(url));
    // The border takes its pixel off the padding of the section, so the names stay in one line.
    return Button.new(id).track_focus(this.handles[at + 1]).accessibility_label(`Open the page of the failed check ${name}`).tooltip(`${name}\nOpen the page of this check`)
      .flex().items_center().h(LINE).gap(8).mx(-5).px(4).rounded(5).border_1().border_color("#00000000").focus((s) => s.border_color(t.accent))
      .cursor_pointer().hover((s) => s.bg(t.hover)).on_mouse_down("left", () => { this.pressed = true; }).on_click((_e, cx) => open(cx)).child(mark).child(label);
  }

  /** @param {Open | Unknown} pull @param {Branch} branch @param {Theme} t @returns {Element} */
  draw(pull, branch, t) {
    const box = v_flex().id("changes-pull").role("group").flex_none().py(6).pl(14).pr(10).gap(1).border_b(1).border_color(t.border).text_size(12);
    if (pull.state === "unknown") return box.accessibility_label(`Pull request: ${pull.text}`).child(div().id("changes-pull-unknown").truncate().text_color(t.muted).tooltip(pull.text).child(pull.text));
    const { ci } = pull, title = `#${pull.number} ${pull.title}`, other = otherCommit(pull, branch);
    return box.accessibility_label(`Pull request ${title}`).on_key_down(() => { this.pressed = false; }) // that press ended outside the button
      .child(h_flex().h(22).gap(8).items_center()
        .child(div().id("changes-pull-title").flex_1().min_w(0).truncate().font_medium().tooltip(title).child(title))
        .child(rowButton("changes-pull-open", "Open PR", `Open pull request #${pull.number} on GitHub`, t, { press: () => { this.pressed = true; }, click: this.click((cx) => cx.open_url(pullUrl(pull))) }).track_focus(this.handles[0])))
      .child(div().id("changes-pull-ci").text_color(ci.failed.length ? t.ansi1 : t.muted).child(ci.text))
      .children(ci.failed.map((check, at) => this.failedRow(check, at, t)))
      .when(ci.more > 0, (el) => el.child(div().id("changes-pull-more").text_color(t.muted).child(`And ${ci.more} more`)))
      .when(Boolean(other), (el) => el.child(div().id("changes-pull-commit").text_color(t.muted).child(other)));
  }
}
