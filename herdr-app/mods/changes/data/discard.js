// Takes the changes of a file back, or moves a new file to the Trash.
import { moveToTrash } from "../../../shared/window/files/outside.js";
import { entryOf, git, onDisk } from "./git.js";
import { CHANGED, NESTED, unstage } from "./stage.js";

/** @import { Entry } from "../model/entry.js" */
/** @import { At, Row } from "./git.js" */

/** Where a link leads to, and nothing for another file. */
const LINK = `[ ! -L "$1" ] || { echo link; readlink "$1"; }`;

/** The mode of the file in the folder, such as one that can run. @param {Entry} entry */
const modeOf = ({ raw }) => raw.split(" ", 6)[5];

/** What a file in the folder has: where a link leads to, or the object of its text. @param {At} at @param {string} path @param {Entry} entry */
async function textIn(at, path, entry) {
  const { code, stdout: link } = await at.exec("sh", ["-c", LINK, "changes", `${at.root}/${path}`], { on: at.on });
  if (code !== 0) throw Error("Cannot read this link. Nothing was discarded.");
  const gone = !entry.untracked && (entry.work === "D" || entry.index === "D");
  // With its filters, Git would hide an edit that it does not store.
  return gone || link ? link : git(at, ["hash-object", "--no-filters", "--", path]);
}

/**
 * What a discard would do, or an error that says why it cannot. `stamp` is
 * what the user saw, so that a later edit is not lost with it.
 * @param {At} at @param {Row} row
 */
export async function planDiscard(at, { group, path }) {
  if (path.endsWith("/")) throw Error(NESTED);
  const entry = await entryOf(at, path), staged = group === "staged";
  if (!entry || (staged ? entry.index === "." : entry.work === "." && !entry.untracked)) throw Error(CHANGED);
  if (entry.conflict) throw Error("Resolve the conflict first.");
  if (entry.submodule) throw Error("Discard the changes of a submodule in the submodule itself.");
  if (staged && entry.untracked) throw Error("A new file has the name of this deleted one. Unstage the deletion first.");
  // Git does not list a file that it ignores, nor one whose name differs only in capitals.
  if (staged && entry.index === "D" && await onDisk(at, path)) throw Error("This file is still in the folder, and a discard would replace it. Unstage the deletion instead.");
  // A file that no commit has goes to the Trash. " A" is from git add --intent-to-add.
  const trash = staged ? entry.index === "A" && entry.work !== "D" : entry.untracked || entry.work === "A";
  if (trash && at.on) throw Error("Herdr can move a new file to the Trash only on this Mac. Delete it in a terminal.");
  const text = await textIn(at, path, entry);
  // The index has the only copy, and the folder has none to move.
  const lost = staged && entry.index === "A" && entry.work === "D";
  return { trash, lost, partial: entry.index !== "." && entry.work !== "." && !entry.untracked, entry, text, stamp: entry.raw + text };
}

/** @param {At} at @param {Row} row @param {string} stamp from planDiscard */
export async function discard(at, row, stamp) {
  const { path } = row, plan = await planDiscard(at, row);
  if (plan.stamp !== stamp) throw Error(CHANGED);
  if (plan.trash) {
    const inIndex = () => git(at, ["--literal-pathspecs", "ls-files", "--stage", "-z", "--", path]);
    const before = await inIndex();
    if (await textIn(at, path, plan.entry) !== plan.text || (await entryOf(at, path))?.raw !== plan.entry.raw) throw Error(CHANGED);
    await moveToTrash(`${at.root}/${path}`);
    if (plan.entry.untracked) return;
    if (await inIndex() !== before) throw Error("The file is in the Trash. Its staged version changed meanwhile, so that one stays.");
    await git(at, ["update-index", "--force-remove", "--", path]);
    return;
  }
  if (row.group === "staged") await unstage(at, row, plan.entry);
  const now = row.group === "staged" ? await entryOf(at, path) : plan.entry;
  if (!now || now.work === "." || now.untracked) return;
  if (row.group === "staged" && (modeOf(now) !== modeOf(plan.entry) || await textIn(at, path, now) !== plan.text)) throw Error("The file changed while Git unstaged it. Its new text stays in the folder.");
  // Without -f, Git does not overwrite what took the place of a deleted file or of its folder.
  const replaces = now.work !== "D" && !(row.group === "staged" && plan.entry.index === "D");
  await git(at, ["checkout-index", "-u", ...(replaces ? ["-f"] : []), "--", path]);
}
