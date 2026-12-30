// What the Rules & skills panel says, without the native parts. workbench-sources.py finds the data.
import { errorMessage } from "../../shared/window/open.js";

/** `on` is set only for what the setup of Workbench gives, and `switch` says if the user can turn it off. @typedef {{ kind: "flow" | "rules" | "skill" | "role" | "plugin" | "options" | "theme" | "branches", name: string, source: string, note: string, about: string, missing?: boolean, on?: boolean, switch?: boolean }} Item */
/** `shown` is the folder as a person reads it. @typedef {{ id: "workbench" | "profile" | "tool" | "shared" | "folder" | "managed", name: string, folder: string, shown: string, items: Item[] }} Group */
/** @typedef {"none" | "new" | "not" | "old" | "loaded" | "worker"} State */
/** `stale`: a file of the setup changed after the build. @typedef {{ tool: string, account: string, state: State, stale: boolean, groups: Group[] }} Sources */
/** `build`: the button that repairs it. @typedef {{ text: string, build?: string }} Banner */

export const POLL = 10_000; // for changes of the files, as the Explorer and Git do

/** Why a helper failed, in words. @param {unknown} error */
export const message = (error) => errorMessage(error).replace(/^workbench: /, "");

export const TOOLS = [
  { id: "claude", name: "Claude", full: "Claude Code" }, { id: "codex", name: "Codex", full: "Codex" },
  { id: "agy", name: "Antigravity", full: "Antigravity" }, { id: "grok", name: "Grok", full: "Grok" },
];

/** @param {string} tool */
export const isTool = (tool) => TOOLS.some(({ id }) => id === tool);

const KINDS = ["flow", "rules", "options", "theme", "branches", "role", "skill", "plugin"];
/** @type {Record<Item["kind"], string>} */
export const KIND = { flow: "Flow", rules: "Rules", options: "Options", theme: "Theme", branches: "Branch names", role: "Role", skill: "Skill", plugin: "Plugin" };
/** What a row says of the kind of its item: nothing if that is also its name. @param {Item} item */
export const kindOf = ({ kind, name }) => KIND[kind] === name ? "" : KIND[kind];

/** What the user must know before the list, or null. @param {Sources} sources @returns {Banner | null} */
export function banner({ tool, state, stale }) {
  const { full } = TOOLS.find(({ id }) => id === tool);
  if (state === "none") return { text: "Workbench has no setup, and starts no session without it.", build: "Build setup" };
  if (stale) return { text: "A file of your setup changed. Build it again to use the change.", build: "Build again" };
  if (state === "not") return { text: `Workbench did not start this ${full} session, so the session does not have the parts of Workbench.` };
  if (state === "old") return { text: "The setup changed after this session started. Start the session again to use it." };
  if (state === "worker") return { text: "This is a worker. It has the skills and roles of Workbench, but not the flow or your rules." };
  return null;
}

/** Whether the shown session has the parts that Workbench adds. @param {Sources} sources @param {Group} group */
export const isLoaded = ({ state }, { id }) => !["workbench", "profile"].includes(id) || !["none", "not"].includes(state);

/** The flow and rules first, because a session always reads them. @param {Group} group */
export const ordered = ({ items }) => KINDS.flatMap((kind) => items.filter((item) => item.kind === kind));

/** What the header of a group counts: only what a session loads. @param {Sources} sources @param {Group} group */
export function count(sources, group) {
  if (!isLoaded(sources, group)) return "Not loaded";
  const loaded = group.items.filter(({ on = true, missing }) => on && !missing).length;
  return loaded === group.items.length ? `${loaded}` : `${loaded} of ${group.items.length}`;
}

/** The arguments of `workbench` that turn an item on or off. @param {Item} item */
export function switchArgs({ kind, name, on }) {
  const to = on ? "off" : "on";
  return kind === "flow" || kind === "rules" ? ["--setup", to, kind] : ["--setup", to, "skill", name];
}

/** What a switch does, in words. All rules have one switch. @param {Item} item */
export const switchAbout = ({ kind, name, on }) => kind === "flow" ? `Turns the flow of Workbench ${on ? "off" : "on"} for new sessions.` : kind === "rules" ? `Turns all rules of your profile ${on ? "off" : "on"} for new sessions.` : `Turns ${name} ${on ? "off" : "on"} for new sessions.`;
