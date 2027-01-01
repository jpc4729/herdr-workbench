// What the panel says of a report, in words.
import { baseName, tilde } from "../../../shared/paths.js";
import { total } from "../../../shared/words.js";
import { changedAfter } from "./changed.js";
import { visible } from "./text.js";

/** @import { Shown } from "../../../shared/sessions/session.js" */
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

/** How many checks passed, failed and are missing, in words. @param {Report} report */
export function summaryOf({ groups, missing }) {
  const checks = groups.flatMap(({ checks }) => checks), failed = checks.filter((check) => check.failed).length;
  const done = !checks.length ? "Nothing checked" : failed ? `${failed} of ${total(checks.length, "check")} failed` : `${total(checks.length, "check")} passed`;
  return `${done}${missing.length ? `, ${missing.length} missing` : ""}.`;
}

/** Where a command ran, in words, or "" for the top folder of the checkout. @param {Command} command @param {string | null} checkout @param {string} home */
export function placeText({ folder, here }, checkout, home) {
  if (folder === null) return ". The record does not tell in which folder";
  if (here && folder === (checkout ?? folder)) return "";
  return ` in ${here && folder.startsWith(`${checkout}/`) ? folder.slice(checkout.length + 1) : tilde(folder, home)}`;
}

/** The start of the oldest proof, or the time of the save for notes alone. @param {{ at: number, report: Report | null }} saved */
export function provedAt({ at, report }) {
  return Math.min(at, ...(report?.groups ?? []).flatMap(({ checks }) =>
    checks.map(({ picture, command, review }) => picture?.at ?? command?.at ?? review?.start ?? at)));
}

/** The files that changed after the checks, in words. @param {Pick<Shown, "work" | "tree">} shown @param {number} at when the oldest proof started */
export function changedText({ work, tree }, at) {
  if (work?.status !== "ok") return "";
  const paths = changedAfter(work, tree, at);
  const names = [...new Set(paths.map((path) => visible(baseName(path))))], shown = names.slice(0, 2), more = paths.length - shown.length;
  const cut = work.cut.steps ? "Some commands did not fit. Check for other changes." : "";
  if (!shown.length) return cut;
  const last = more ? `${more} more` : shown.length > 1 ? shown.pop() : "";
  return `${total(paths.length, "file")} changed after these checks: ${shown.join(", ")}${last ? ` and ${last}` : ""}.` + (cut ? " " + cut : "");
}
