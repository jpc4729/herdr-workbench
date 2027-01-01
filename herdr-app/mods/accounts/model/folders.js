// The folders of the tools that the user already has: to use one where it is, or to import its history into a new account.
import { tilde } from "../../../shared/paths.js";
import { nameOf } from "../../../shared/tools.js";

/** What `accounts.py folders` says of each one. `use`: it can stay where it is. @typedef {{source: string, id: string, folder: string, use: boolean}} Source */
/** @typedef {"use" | "import"} Way */
/** @typedef {{act: "folder" | "again", label: string, hint?: string, source?: Source}} Offer */

/** The words of each way: its row in the list, and what its step says. @type {Record<Way, {row: string, title: string, about: string, none: string}>} */
export const WAYS = {
  use: {
    row: "Use a folder that I have…", title: "Use a folder that you have", none: "Workbench found no other folder of a tool in your home folder, such as .claude or .codex-work.",
    about: "Workbench uses the folder where it is, with its login and history, and changes nothing in it. The tool still writes there, as when you start it yourself.",
  },
  import: {
    row: "Import a history…", title: "Import a history", none: "Workbench found no other folder of a tool.",
    about: "Workbench makes a new account with a copy of the history of Claude Code or Codex. For Antigravity and Grok it takes only the name. Settings and logins stay behind, so sign in to the account after this.",
  },
};

/** What the step offers, nothing while it reads the folders. @param {Way} way @param {Source[] | null} sources @param {string} homeDir @returns {Offer[]} */
export const offers = (way, sources, homeDir) => (sources ?? []).filter(({ use }) => use || way === "import")
  .map((source) => ({ act: "folder", label: nameOf(source.id), hint: tilde(source.folder, homeDir), source }));
