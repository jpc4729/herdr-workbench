// A new session from a live or saved one, which stays as it is, and the ID of a live one.
import { exceptionMessage } from "../errors.js";
import { notify, panes, terminals } from "herdr";
import { machineOf } from "../paths.js";
import { copyText } from "../window/copy.js";
import { TOOL_OF } from "../tools.js";
import { sessionLabel } from "./live/session-label.js";
import { identify } from "./request.js";
import { ICON, chromeIcon } from "../ui/icon.js";

/** @import { Context } from "gpui-kit" */
/** @typedef {"fork" | "summary" | "copy-id"} Action */
/** What the workbench-start popup needs to start from a session. @typedef {{ step: "fork" | "summary", folder: string, session: { id: string, profile: string, title: string } }} ForkProps */

/** @type {{ action: Action, label: string, icon: string }[]} */
const CHOICES = [
  { action: "fork", label: "Fork session…", icon: ICON.fork },
  { action: "summary", label: "New session from a summary…", icon: chromeIcon("file-text") },
  { action: "copy-id", label: "Copy session ID", icon: ICON.copy },
];

/** What a menu offers for a session of this program, or only its ID: the popup and the accounts are only on this computer. @param {string | undefined} program @param {boolean} idOnly */
export const sessionChoices = (program, idOnly) => (TOOL_OF[program] ? CHOICES.filter(({ action }) => !idOnly || action === "copy-id") : []);

/** What a lookup needs of a terminal. @param {string} address */
function probe(address) {
  const terminal = terminals().find((t) => t.address === address), pane = panes().find((p) => p.terminal === address);
  const tool = TOOL_OF[(pane?.program ?? terminal?.program)?.key], folder = pane?.cwd || terminal?.cwd || "";
  return { terminal: address, tool, pid: terminal?.foreground?.pid ?? 0, cwd: folder, label: sessionLabel(terminal?.labels) };
}

/** The sessions that these terminals of one computer have now, with their folders. @param {string[]} addresses @param {string} [machine] */
export async function sessionsIn(addresses, machine = "") {
  const asked = addresses.map(probe), found = await identify(machine, asked);
  return found.map((one, i) => one && { ...one, folder: asked[i].cwd });
}

/** Do what the user chose in the menu of a live session. @param {Context} cx @param {string} address @param {string} title @param {Action} action @param {(props: ForkProps) => void} open */
export function chooseSession(cx, address, title, action, open) {
  cx.spawn(async (cx) => {
    try {
      const [found] = await sessionsIn([address], machineOf(address));
      if (!found) throw new Error("Workbench cannot tell which session this is. A new one has an ID only after its first message.");
      const { id, profile, folder } = found;
      if (action !== "copy-id") {
        if (!folder) throw new Error("Workbench cannot tell the folder of this session.");
        return open({ step: action, folder, session: { id, profile, title } });
      }
      copyText(cx, "session ID", id);
    } catch (e) {
      const failed = action === "copy-id" ? "Cannot copy the session ID" : "Cannot start from this session";
      notify({ title: failed, body: exceptionMessage(e), level: "error" });
    }
  });
}
