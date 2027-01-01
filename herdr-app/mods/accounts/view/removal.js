// The step that removes an account: what stands in the way or the question, and the answers.
import { h_flex, v_flex } from "gpui-base";
import { div } from "gpui-kit";
import { home } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { accountName } from "../../../shared/tools.js";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { sentence } from "../../../shared/words.js";
import { logsOut, removalText } from "../model/removal.js";
import { keyOf } from "../model/rows.js";
import { historyLine } from "../model/words.js";
import { answerRows, stepFrame, toolLogo } from "./parts.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Dialog } from "./parts.js" */

/** What the step waits for, what failed, or what it asks. @param {Dialog} dialog @param {string} account @param {Theme} t */
function says({ accounts, removal }, account, t) {
  const { a, facts, error } = removal.step;
  if (removal.runs(a)) return stateNote({ kind: "loading", title: `Removing ${account}…`, text: "You can close this window. The removal goes on." }, t);
  if (error) return stateNote({ kind: "failed", title: `Cannot ${facts ? "remove" : "check"} ${account}`, text: sentence(error) }, t);
  if (!facts) return stateNote({ kind: "loading", title: accounts.refreshing?.has(keyOf(a)) ? "Waiting for the usage refresh to end…" : "Checking the account…" }, t);
  const text = removalText(a.tool, facts, account, tilde(a.home, home()));
  return div().flex_none().line_height("18px").role(facts.users.length ? "alert" : "status").accessibility_label(text).child(text);
}

/** @param {Dialog} dialog @param {Theme} t */
export function drawRemoval(dialog, t) {
  const { accounts, removal } = dialog, { a, facts } = removal.step, account = accountName(a.tool, a.id), gone = a.status === "removed";
  const who = h_flex().gap(8).items_center().child(toolLogo(accounts.agents, a.tool, t)).child(div().flex_1().min_w(0).truncate().child((facts ? historyLine(facts) : a.account) || "No saved email"));
  return stepFrame(dialog, `${gone ? "Delete the history of" : "Remove"} ${account}`, [
    v_flex().flex_none().gap(6).text_color(t.muted).child(who)
      .when(!gone && facts && logsOut(a.tool, facts), (el) => el.child(div().line_height("18px").child("A removal logs the account out on this computer."))),
    says(dialog, account, t),
    ...answerRows(removal, "Answers", ({ act, pane }) => (pane ? `${act}-${pane}` : act), t),
  ], t);
}
