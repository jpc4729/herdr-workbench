// When the panel reads the pull request of the branch, and whether it shows.
import { checking, window } from "herdr";
import { checkoutKey, pullDue, pullOf, refreshPull, refreshSoon } from "../data/pull.js";
import { panelShown } from "../../../shared/window/layout/panels.js";

/** @import { Context } from "gpui-kit" */
/** @import { Open, Unknown } from "../model/pull.js" */
/** @import { PullCheckout } from "../data/pull.js" */
/** @import { Branch } from "../model/branch.js" */

const PACE = 2000; // between two looks at the layout

/** The commit that the branch has here and on its remote, or null if they differ. @param {Branch} branch */
const pushed = ({ upstream, gone, ahead, behind, commit }) => upstream && !gone && !ahead && !behind ? commit : null;

export class PullRequest {
  /** The checkout that a push was asked for, and what its remote had. @type {{ key: string, commit: string | null } | null} */
  asked = null;
  hiddenUntil = 0;

  /** What the panel draws, or null for nothing. @param {PullCheckout | null} checkout @returns {Open | Unknown | null} */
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

  /** Read again if it is time and the user can see the panel. Call it often. @param {PullCheckout | null} checkout @param {Context} cx */
  follow(checkout, cx) {
    if (!checking() && checkout && pullDue(checkout) && this.visible()) refreshPull(checkout, cx);
  }

  /** The sidebar can push from now on. @param {PullCheckout | null} checkout @param {Branch} branch */
  pushAsked(checkout, branch) {
    this.asked = checkout && { key: checkoutKey(checkout), commit: pushed(branch) };
  }

  /** The panel read the branch again. @param {PullCheckout | null} checkout @param {Branch | null} branch */
  looked(checkout, branch) {
    if (!checkout || !branch || this.asked?.key !== checkoutKey(checkout)) return;
    const commit = pushed(branch);
    if (!commit || commit === this.asked.commit) return;
    this.asked = null;
    refreshSoon(checkout);
  }
}
