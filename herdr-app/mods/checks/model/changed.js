// Which files changed after the checks.
import { baseName } from "../../../shared/paths.js";

/** @import { Tree, Work } from "../../../shared/sessions/record.js" */

/** The words of a command or of a file name, without the quotes and the signs of the shell around them. @param {string} text */
const words = (text) => ` ${text.split(/[\s'"`=:,;|&()<>]+/).filter(Boolean).join(" ")} `;

/**
 * The files in a checkout that the session changed after `at`, by their paths. A file with no edit in the record counts
 * only if it changed during a command that names it, because another session can work in the same checkout.
 * @param {Work} work @param {Tree | null} tree @param {number} at @returns {string[]}
 */
export function changedAfter({ files, steps }, tree, at) {
  const edited = files.filter(({ checkout, last }) => checkout !== null && last > at).map(({ path }) => path);
  const commands = steps.flatMap((step) => step.kind === "command" && (step.end ?? Infinity) > at ? [{ ...step, names: words(step.names) }] : []);
  const found = (tree?.files ?? []).filter(({ path, changed }) => changed > at
    && commands.some(({ at: from, end, names }) => from <= changed && changed <= (end ?? Infinity) && names.includes(words(baseName(path)))));
  return [...new Set([...edited, ...found.map(({ path }) => `${tree.root}/${path}`)])];
}
