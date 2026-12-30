// What the panel says of a report, in words.
import { tilde } from "../../shared/paths.js";
import { visible } from "./text.js";

/** @import { Check, Command, Report } from "./report.js" */
/** The word at the right of a check, and what it means. A `weak` one does not make the check green. @typedef {{ word: string, about: string, weak?: boolean }} Proof */

/** @type {Record<"picture" | "command" | "elsewhere" | "review" | "note", Proof>} */
const PROOFS = {
  picture: { word: "Picture", about: "A picture shows it." },
  command: { word: "Command", about: "The exit code of a command in this checkout shows it." },
  elsewhere: { word: "Other checkout", about: "The command ran in another checkout, or the record does not tell where. So it says less about this one.", weak: true },
  review: { word: "Review", about: "The report of a reviewer agent says it." },
  note: { word: "Not proved", about: "Only the agent says it.", weak: true },
};

/** @param {Check} check */
export const proofOf = ({ picture, command, review }) => PROOFS[picture ? "picture" : command ? command.here ? "command" : "elsewhere" : review ? "review" : "note"];

/** @param {number} count @param {string} one */
export const counted = (count, one) => `${count.toLocaleString("en")} ${count === 1 ? one : `${one}s`}`;

/** How many checks passed, failed and are missing, in words. @param {Report} report */
export function summaryOf({ groups, missing }) {
  const checks = groups.flatMap(({ checks }) => checks), failed = checks.filter((check) => check.failed).length;
  const done = !checks.length ? "Nothing checked" : failed ? `${failed} of ${counted(checks.length, "check")} failed` : `${counted(checks.length, "check")} passed`;
  return `${done}${missing.length ? `, ${missing.length} missing` : ""}.`;
}

/** Where a command ran, in words, or "" for the top folder of the checkout. @param {Command} command @param {string | null} checkout @param {string} home */
export function placeText({ folder, here }, checkout, home) {
  if (folder === null) return ". The record does not tell in which folder";
  if (here && folder === (checkout ?? folder)) return "";
  return ` in ${here && folder.startsWith(`${checkout}/`) ? folder.slice(checkout.length + 1) : tilde(folder, home)}`;
}

/** The files that changed after the checks, in words. @param {string[]} paths */
export function changedText(paths) {
  const names = [...new Set(paths.map((path) => visible(path.slice(path.lastIndexOf("/") + 1))))], shown = names.slice(0, 2), more = paths.length - shown.length;
  if (!shown.length) return "";
  const last = more ? `${more} more` : shown.length > 1 ? shown.pop() : "";
  return `${counted(paths.length, "file")} changed after these checks: ${shown.join(", ")}${last ? ` and ${last}` : ""}.`;
}
