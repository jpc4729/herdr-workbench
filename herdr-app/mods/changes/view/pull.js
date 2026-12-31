// The open pull request of the branch, below the row of the branch: its CI, the
// checks that failed, and whether it has the last commit.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { checking, window } from "herdr";
import { textButton } from "../../../shared/ui/controls/button.js";
import { chromeIcon, icon } from "../../../shared/ui/icon.js";
import { GAP, PAD, TEXT, focusRing } from "../../../shared/ui/look.js";
import { panelShown } from "../../../shared/window/layout/panels.js";
import { MAX_FAILED, pullUrl } from "../../../shared/git/pull/model.js";
import { checkoutKey, pullDue, pullOf, refreshPull, refreshSoon } from "../../../shared/git/pull/read.js";

/** @import { Context, Element, FocusHandle } from "gpui-kit" */
/** @import { FailedCheck, Open, Unknown } from "../../../shared/git/pull/model.js" */
/** @import { Checkout } from "../../../shared/git/pull/read.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Branch } from "./branch.js" */
/** @import Changes from "../main.js" */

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
  /** @param {Changes} panel @param {Pick<Context, "focus_handle">} cx */
  constructor(panel, cx) {
    this.panel = panel;
    /** Of “Open PR”, then of each failed check. @type {FocusHandle[]} */
    this.handles = Array.from({ length: 1 + MAX_FAILED }, () => cx.focus_handle());
    /** The checkout that a push was asked for, and what its remote had. @type {{ key: string, commit: string | null } | null} */
    this.asked = null;
    this.hiddenUntil = 0;
  }

  /** What the panel draws, or null for nothing. @param {Checkout | null} checkout @returns {Open | Unknown | null} */
  shown(checkout) {
    const pull = checkout && pullOf(checkout);
    return pull?.state === "open" || pull?.state === "unknown" ? pull : null;
  }

  visible() {
    if (Date.now() < this.hiddenUntil) return false;
    if (window()?.visible !== false && panelShown("changes")) return true;
    this.hiddenUntil = Date.now() + PACE;
    return false;
  }

  /** Read again if it is time and the user can see the panel. Call it often. @param {Checkout | null} checkout @param {Context} cx */
  follow(checkout, cx) {
    if (!checking() && checkout && pullDue(checkout) && this.visible()) refreshPull(checkout, cx);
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

  /** @param {string} url @param {Context} cx */
  open(url, cx) {
    this.panel.endPress();
    cx.open_url(url);
  }

  /** @param {FailedCheck} check @param {number} at @param {Theme} t @returns {Element} */
  failedRow({ name, url }, at, t) {
    const id = `changes-pull-check-${at}`, mark = icon(chromeIcon("x")).text_color(t.blocked), label = div().flex_1().min_w(0).truncate().child(name);
    if (!url) return h_flex().id(id).role("group").accessibility_label(`Failed check: ${name}`).tooltip(name).h(LINE).gap(GAP).items_center().child(mark).child(label);
    // The border takes its pixel off the padding of the section, so the names stay in one line.
    const button = focusRing(Button.new(id), t).track_focus(this.handles[at + 1]).accessibility_label(`Open the page of the failed check ${name}`).tooltip(`${name}\nOpen the page of this check`)
      .flex().items_center().h(LINE).gap(GAP).mx(-5).px(4).rounded(4).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.open(url, cx)).child(mark).child(label);
    return this.panel.fromPointer(button);
  }

  /** @param {Open | Unknown} pull @param {Branch} branch @param {Theme} t @returns {Element} */
  draw(pull, branch, t) {
    const box = v_flex().id("changes-pull").role("group").flex_none().py(6).pl(PAD).pr(10).gap(1).border_b(1).border_color(t.border).text_size(TEXT);
    if (pull.state === "unknown") return box.accessibility_label(`Pull request: ${pull.text}`).child(div().id("changes-pull-unknown").truncate().text_color(t.muted).tooltip(pull.text).child(pull.text));
    const { ci } = pull, title = `#${pull.number} ${pull.title}`, other = otherCommit(pull, branch);
    return box.accessibility_label(`Pull request ${title}`)
      .child(h_flex().h(22).gap(GAP).items_center()
        .child(div().id("changes-pull-title").flex_1().min_w(0).truncate().tooltip(title).child(title))
        .child(this.panel.fromPointer(textButton({ id: "changes-pull-open", text: "Open PR", about: `Open pull request #${pull.number} on GitHub`, press: (cx) => this.open(pullUrl(pull), cx) }, t).track_focus(this.handles[0]))))
      .child(div().id("changes-pull-ci").text_color(ci.failed.length ? t.blocked : t.muted).child(ci.text))
      .children(ci.failed.map((check, at) => this.failedRow(check, at, t)))
      .when(ci.more > 0, (el) => el.child(div().id("changes-pull-more").text_color(t.muted).child(`And ${ci.more} more`)))
      .when(Boolean(other), (el) => el.child(div().id("changes-pull-commit").text_color(t.muted).child(other)));
  }
}
