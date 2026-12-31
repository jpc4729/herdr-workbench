// A new session from a live or saved one, which stays as it is, and the ID of a live one.
import { exceptionMessage } from "../errors.js";
import { notify, panes, terminals } from "herdr";
import { copyText } from "../window/copy.js";
import { request } from "./search.js";
import { ICON, chromeIcon } from "../ui/icon.js";

/** @import { Context } from "gpui-kit" */
/** @typedef {"fork" | "summary" | "copy-id"} Action */
/** What the workbench-start popup needs to start from a session. @typedef {{ step: "fork" | "summary", folder: string, session: { id: string, profile: string, title: string } }} ForkProps */

/** The tool of workbench for each program key of Herdr. @type {Record<string, string>} */
export const TOOL_OF = { claude: "claude", codex: "codex", antigravity: "agy", agy: "agy", grok: "grok" };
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
  return { terminal: address, tool, pid: terminal?.foreground?.pid ?? 0, cwd: folder };
}

/** An answer that names a session and its account. @param {{ id?: unknown, profile?: unknown } | undefined} found @returns {{ id: string, profile: string } | null} */
const proven = (found) => {
  const { id, profile } = found ?? {};
  return typeof id === "string" && id && typeof profile === "string" && profile ? { id, profile } : null;
};

/** The sessions that these terminals of this computer have at this moment, and null for each one that nothing proves. @param {string[]} addresses */
export async function identifyAll(addresses) {
  const asked = addresses.map(probe), { live } = await request("", { op: "identify", live: asked });
  return asked.map(({ terminal, cwd: folder }) => {
    const found = proven(live?.find((/** @type {{ terminal?: string }} */ x) => x.terminal === terminal));
    return found && { ...found, folder };
  });
}

/** The session that a terminal has at this moment. A title or an old answer cannot prove it. @param {string} address */
async function identify(address) {
  const asked = probe(address);
  const { live } = await request(address.includes("/") ? address.split("/")[0] : "", { op: "identify", live: [asked] });
  const found = proven(live?.[0]);
  if (!found) {
    throw new Error("Workbench cannot tell which session this is. A new one has an ID only after its first message.");
  }
  return { ...found, folder: asked.cwd };
}

/** Do what the user chose in the menu of a live session. @param {Context} cx @param {string} address @param {string} title @param {Action} action @param {(props: ForkProps) => void} open */
export function chooseSession(cx, address, title, action, open) {
  // The menu can be a popup that closes before the answer.
  cx.spawn(async (cx) => {
    try {
      const { id, profile, folder } = await identify(address);
      if (action !== "copy-id") {
        if (!folder) throw new Error("Workbench cannot tell the folder of this session.");
        return open({ step: action, folder, session: { id, profile, title } });
      }
      copyText(cx, "session ID", id);
    } catch (e) {
      const failed = action === "copy-id" ? "Cannot copy the session ID" : "Cannot start from this session";
      notify({ title: failed, body: exceptionMessage(e), level: "error" });
    }
  }, { owner: null });
}
