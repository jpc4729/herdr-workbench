// The step that names a new Claude Code or Codex account, and says why it cannot have that name.
import { h_flex } from "gpui-base";
import { div } from "gpui-kit";
import { TOOLS, accountName, toolName } from "../../../shared/tools.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { textField } from "../../../shared/ui/controls/field.js";
import { SMALL } from "../../../shared/ui/look.js";
import { newAccount } from "../model/logins.js";
import { ACTIONS } from "../model/rows.js";
import { historyLine } from "../model/words.js";
import { stepFrame, toolLogo } from "./parts.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Dialog } from "./parts.js" */

/** @param {Dialog} dialog @param {Theme} t */
export function drawConnect(dialog, t) {
  const { accounts: { agents, loading }, connect: step } = dialog, { tool, message, typing } = step, { name, account: known } = step.typed();
  const { id } = newAccount(tool, name || TOOLS.find((one) => one.tool === tool).connect.placeholder), account = accountName(tool, id);
  const kept = known?.status === "removed" ? known : null, { text, about } = ACTIONS[kept ? "reconnect" : "login"];
  const help = message || (kept
    ? `${account} has kept history: ${historyLine({ email: kept.account, sessions: kept.sessions })}. Reconnect brings it back.`
    : `Shows as ${account}. Its ID for commands is ${id}.`);
  const field = textField({ id: "acc-name", input: step.inputs[tool], label: `Name of the new ${toolName(tool)} account`, typing, wrong: Boolean(message), size: "dialog" }, t);
  const connect = textButton({ id: "acc-connect-login", text, about: about(account), kind: "primary", size: "dialog", off: !name, busy: loading, press: (cx) => step.submit(cx) }, t);
  return stepFrame(dialog, `Connect ${toolName(tool)} account`, [
    div().flex_none().line_height("18px").text_color(t.muted).child("Workbench sets up the account and opens a terminal. Log in there with your browser."),
    h_flex().flex_none().gap(8).items_center().child(toolLogo(agents, tool, t)).child(field.flex_1().min_w(0)).child(connect),
    div().flex_none().text_size(SMALL).line_height("16px").text_color(message ? t.blocked : t.muted).role(message ? "alert" : "status").accessibility_label(help).child(help),
  ], t);
}
