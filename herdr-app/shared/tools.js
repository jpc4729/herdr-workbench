// The names of the tools, their accounts and their efforts, as the user knows them.

/** @typedef {Awaited<ReturnType<typeof import("herdr").knownAgents>>[number]} KnownAgent */

/** `connect` is for a tool whose accounts can have a name, and its `placeholder` suggests one. Workbench numbers the other accounts. @type {{ tool: string, name: string, connect?: { placeholder: string } }[]} */
export const TOOLS = [
  { tool: "claude", name: "Claude Code", connect: { placeholder: "work" } },
  { tool: "codex", name: "Codex", connect: { placeholder: "work" } },
  { tool: "agy", name: "Antigravity" },
  { tool: "grok", name: "Grok" },
];
/** The tool of workbench for each program key of Herdr. @type {Record<string, string>} */
export const TOOL_OF = { claude: "claude", codex: "codex", antigravity: "agy", agy: "agy", grok: "grok" };
/** Those whose closed sessions the window remembers, so that “Resume a session…” can open them again. @type {Record<string, string>} */
export const REOPENS = { claude: "claude", codex: "codex", antigravity: "agy", agy: "agy" };
const NAMES = new Map([...TOOLS.map(({ tool, name }) => /** @type {[string, string]} */ ([tool, name])), ["antigravity", "Antigravity"]]);
const EFFORTS = new Map([["xhigh", "Extra high"], ["", "Not known"]]);

/** @param {string} tool */
export const toolName = (tool) => NAMES.get(tool) ?? tool;

/** The account `claude-work` is “Claude Code · work”. Its ID is only for a tooltip and for typed commands. @param {string} tool @param {string} id */
export function accountName(tool, id) {
  const name = id.startsWith(`${tool}-`) ? id.slice(tool.length + 1) : id;
  return `${toolName(tool)} · ${name}`;
}

/** The tool of an account, such as "codex" for `codex-work`. @param {string} id */
export const toolOf = (id) => id.split("-", 1)[0];

/** “Codex · work” for the ID alone. @param {string} id of an account */
export const nameOf = (id) => accountName(toolOf(id), id);

/** Match the IDs accepted by `accounts.py`. Only Claude and Codex can have names in addition to the default and numbered accounts. @param {string} tool @param {unknown} id */
export function managedId(tool, id) {
  if (typeof id !== "string" || !id.startsWith(tool + "-")) return false;
  const name = id.slice(tool.length + 1);
  if (tool === "claude" || tool === "codex") return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(name);
  return (tool === "agy" || tool === "grok") && (name === "default" || (/^[1-9]\d{0,9}$/.test(name) && Number(name) <= 0xffffffff));
}

/** The agent of Herdr for a tool. It knows claude and codex by key, and agy by the command that starts it. @param {KnownAgent[]} agents @param {string} tool */
export const agentOf = (agents, tool) => agents.find((a) => a.key === tool || a.run?.[0] === tool);

/** @param {string} effort the word that the tool takes */
export const effortName = (effort) => EFFORTS.get(effort) ?? effort.charAt(0).toUpperCase() + effort.slice(1);
