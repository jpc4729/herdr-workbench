// The names of the tools, their accounts and their efforts, as the user knows them.

/** `connect` is for a tool whose accounts can have a name, and its `placeholder` suggests one. Workbench numbers the other accounts. @type {{ tool: string, name: string, connect?: { placeholder: string } }[]} */
export const TOOLS = [
  { tool: "claude", name: "Claude Code", connect: { placeholder: "work" } },
  { tool: "codex", name: "Codex", connect: { placeholder: "work" } },
  { tool: "agy", name: "Antigravity" },
  { tool: "grok", name: "Grok" },
];
/** The tool of workbench for each program key of Herdr. @type {Record<string, string>} */
export const TOOL_OF = { claude: "claude", codex: "codex", antigravity: "agy", agy: "agy", grok: "grok" };
const NAMES = new Map([...TOOLS.map(({ tool, name }) => /** @type {[string, string]} */ ([tool, name])), ["antigravity", "Antigravity"]]);
const EFFORTS = new Map([["xhigh", "Extra high"], ["", "Not known"]]);

/** @param {string} tool */
export const toolName = (tool) => NAMES.get(tool) ?? tool;

/** The account `claude-work` is “Claude Code · work”. Its ID is only for a tooltip and for typed commands. @param {string} tool @param {string} id */
export function accountName(tool, id) {
  const name = id.startsWith(`${tool}-`) ? id.slice(tool.length + 1) : id;
  return `${toolName(tool)} · ${name}`;
}

/** @param {string} effort the word that the tool takes */
export const effortName = (effort) => EFFORTS.get(effort) ?? effort.charAt(0).toUpperCase() + effort.slice(1);
