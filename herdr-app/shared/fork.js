// A new session from a live or saved one, which stays as it is, and the ID of a live one.
import { notify, panes, terminals } from "herdr";
import { spacesIcon } from "./paths.js";
import { request } from "./search.js";

/** @import { Context } from "gpui-kit" */
/** @typedef {"fork" | "summary" | "copy-id"} Action */
/** What the workbench-start popup needs to start from a session. @typedef {{ step: "fork" | "summary", folder: string, session: { id: string, profile: string, title: string } }} ForkProps */

/** The tool of workbench for each program key of Herdr. @type {Record<string, string>} */
export const TOOLS = { claude: "claude", codex: "codex", antigravity: "agy", agy: "agy", grok: "grok" };
/** @type {{ action: Action, label: string, icon: string }[]} */
const CHOICES = [
  { action: "fork", label: "Fork session…", icon: "mods/workspace-chrome/git-branch.svg" },
  { action: "summary", label: "New session from a summary…", icon: "mods/workspace-chrome/file-text.svg" },
  { action: "copy-id", label: "Copy session ID", icon: spacesIcon("copy") },
];

/** What a menu offers for a session of this program, or only its ID: the popup and the accounts are only on this computer. @param {string | undefined} program @param {boolean} idOnly */
export const sessionChoices = (program, idOnly) => (TOOLS[program] ? CHOICES.filter(({ action }) => !idOnly || action === "copy-id") : []);

/** The session that a terminal has at this moment. A title or an old answer cannot prove it. @param {string} address */
async function identify(address) {
  const terminal = terminals().find((t) => t.address === address), pane = panes().find((p) => p.terminal === address);
  const tool = TOOLS[(pane?.program ?? terminal?.program)?.key], folder = pane?.cwd || terminal?.cwd || "";
  const { live } = await request(address.includes("/") ? address.split("/")[0] : "", {
    op: "identify", live: [{ terminal: address, tool, pid: terminal?.foreground?.pid ?? 0, cwd: folder }],
  });
  const { id, profile } = live?.[0] ?? {};
  if (typeof id !== "string" || !id || typeof profile !== "string" || !profile) {
    throw new Error("Workbench cannot tell which session this is. A new one has an ID only after its first message.");
  }
  return { id, profile, folder };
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
      cx.write_to_clipboard(id);
      notify({ title: "Copied session ID", body: id, level: "success" });
    } catch (e) {
      const failed = action === "copy-id" ? "Couldn't copy session ID" : "Couldn't start from this session";
      notify({ title: failed, body: e instanceof Error ? e.message : String(e), level: "error" });
    }
  }, { owner: null });
}
