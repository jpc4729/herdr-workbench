// The Git commands that Workbench ran: the log that workbench-spaces writes, one JSON object per line, and how each one reads.
import { elapsed } from "../../../shared/time.js";

/** @typedef {{at: number | string, repo: string, path: string, argv: string[], code: number, ms: number, stdout: string, stderr: string}} LogEntry */

/** The log's entries, newest first. A line cut short by a write in progress is not JSON, and is left out. @param {string | null} text @returns {LogEntry[]} */
export function logEntries(text) {
  const rows = [];
  for (const line of (text ?? "").split("\n")) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e && Array.isArray(e.argv)) rows.push(e);
  }
  return rows.reverse();
}

const MAX_SHOWN = 100;

/** The entries to show: those of the checkout `path`, or all for null. @param {LogEntry[]} entries @param {string | null} path */
export const shownEntries = (entries, path) => (path ? entries.filter((e) => e.path === path) : entries).slice(0, MAX_SHOWN);

/** @param {string} arg */
const quote = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`);

/** The words of a command, without the `env NAME=value` in front. @param {string[]} argv */
function words(argv) {
  let i = argv[0] === "env" ? 1 : 0;
  while (i < argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[i])) i++;
  return argv.slice(i);
}

/** The command as typed in a shell. @param {string[]} argv */
export const commandLine = (argv) => words(argv).map(quote).join(" ");

/** The same without the settings that Workbench gives with -c, which hide what ran. @param {string[]} argv */
export function shortCommand(argv) {
  const [git, ...rest] = words(argv);
  while (rest[0] === "-c") rest.splice(0, 2);
  return [git, ...rest].map(quote).join(" ");
}

/** @param {number} ms */
export function duration(ms) {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : elapsed(ms);
}

/** The command's output as a Markdown code block, with a fence longer than any run of backticks in it, or null when it printed nothing. @param {Pick<LogEntry, "stdout" | "stderr">} entry */
export function outputMarkdown({ stdout, stderr }) {
  const text = [stdout, stderr].filter((s) => s?.trim()).map((s) => s.replace(/\s+$/, "")).join("\n");
  if (!text) return null;
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}\n${text}\n${fence}`;
}
