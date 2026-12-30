// The report that checks.py of the report-checks skill saved for a session. Its `--help` describes the file.
// But each program of this user can write in that folder, so `readReport` checks all of it once, and the rest
// of the mod can trust it.
import { tilde } from "../../shared/paths.js";
import { reasonOf } from "../../shared/record.js";
import { savedSets } from "../../shared/saved-sets.js";
import { visible } from "./text.js";

/** @import { Shown } from "../../shared/session.js" */
/** @typedef {{ tool: string, profile: string, id: string }} Owner */
/** `image` is a name in the folder of the report, or null if the file is gone. @typedef {{ image: string | null, width: number, height: number, at: number }} Picture */
/** `folder` is null if the record does not tell where it ran, and `here` says if that is in the checkout of the report. @typedef {{ text: string, step: string, at: number, end: number | null, folder: string | null, here: boolean, exit: number }} Command */
/** @typedef {{ name: string, at: number, ready: boolean, reason: string, report: string }} Review */
/** At most one of the last three. With none, only the note says why it holds. @typedef {{ id: string, text: string, note: string | null, failed: boolean, picture: Picture | null, command: Command | null, review: Review | null }} Check */
/** `blocks`: it must happen before the release. @typedef {{ id: string, text: string, why: string, blocks: boolean }} Missing */
/** `checkout` is null outside Git. @typedef {{ checkout: string | null, rate: number, verdict: string, missing: Missing[], groups: { name: string, checks: Check[] }[] }} Report */
/** `owner` is null if nobody can tell whose it is, and `report` if it cannot be read. `known` is false for the format of a newer version. @typedef {{ id: string, at: number, owner: Owner | null, known: boolean, report: Report | null }} Saved */

const SCHEMA = 1;
const LONG = 40_000; // of a command or a report. checks.py takes 20,000 characters, and one can have a length of 2 here
const PIXELS = 1600;

/** @param {unknown} ok */
function must(ok) {
  if (!ok) throw Error("damaged");
}
/** @param {unknown} value @returns {Record<string, unknown>} */
function object(value) {
  must(value && typeof value === "object" && !Array.isArray(value));
  return /** @type {Record<string, unknown>} */ (value);
}
/** @param {unknown} value @returns {string} */
function long(value) {
  must(typeof value === "string" && value.length <= LONG);
  return /** @type {string} */ (value);
}
/** On one line. @param {unknown} value */
function text(value) {
  must(long(value).trim());
  return visible(long(value));
}
/** @param {unknown} value @param {number} least @param {number} [most] @returns {number} */
function integer(value, least, most = Number.MAX_SAFE_INTEGER) {
  must(Number.isSafeInteger(value) && Number(value) >= least && Number(value) <= most);
  return Number(value);
}
/** @param {unknown} value @returns {boolean} */
function flag(value) {
  must(typeof value === "boolean");
  return Boolean(value);
}
/** @template T @param {unknown} value @param {(value: unknown, place: number) => T} read */
function list(value, read) {
  must(Array.isArray(value) && value.length <= 40);
  return /** @type {unknown[]} */ (value).map(read);
}
/** @template T @param {unknown} value @param {(value: unknown) => T} read */
const orNull = (value, read) => value === null ? null : read(value);

/** @param {unknown} value @returns {Owner} */
function ownerOf(value) {
  const { tool, profile, id } = object(value);
  return { tool: long(tool), profile: long(profile), id: long(id) };
}

/** @param {unknown} value @param {string[]} names the files in the folder @returns {Picture} */
function pictureOf(value, names) {
  const { image, width, height, at } = object(value), name = long(image);
  must(/^\d{1,2}\.png$/.test(name));
  return { image: names.includes(name) ? name : null, width: integer(width, 1, PIXELS), height: integer(height, 1, PIXELS), at: integer(at, 0) };
}

/** @param {unknown} value @returns {Command} */
function commandOf(value) {
  const { text: command, step, at, end, folder, here, exit } = object(value);
  return { text: long(command), step: long(step), at: integer(at, 0), end: orNull(end, (value) => integer(value, 0)), folder: orNull(folder, text), here: flag(here), exit: integer(exit, -(2 ** 31), 2 ** 32) };
}

/** @param {unknown} value @returns {Review} */
function reviewOf(value) {
  const { name, at, ready, reason, report } = object(value);
  return { name: text(name), at: integer(at, 0), ready: flag(ready), reason: text(reason), report: long(report) };
}

/** @param {unknown} value @param {string} id @param {string[]} names @returns {Check} */
function checkOf(value, id, names) {
  const data = object(value);
  const check = {
    id, text: text(data.text), note: orNull(data.note, text), failed: flag(data.failed),
    picture: orNull(data.picture, (value) => pictureOf(value, names)), command: orNull(data.command, commandOf), review: orNull(data.review, reviewOf),
  };
  must([check.picture, check.command, check.review].filter(Boolean).length < 2);
  return check;
}

/** @param {Record<string, unknown>} data @param {string[]} names @returns {Report} */
const reportOf = ({ checkout, rate, verdict, missing, groups }, names) => ({
  checkout: orNull(checkout, text),
  rate: integer(rate, 1, 10), verdict: text(verdict),
  missing: list(missing, (value, i) => {
    const { text: what, why, blocks } = object(value);
    return { id: `missing-${i}`, text: text(what), why: text(why), blocks: flag(blocks) };
  }),
  groups: list(groups, (value, i) => {
    const { name, checks } = object(value);
    return { name: text(name), checks: list(checks, (value, n) => checkOf(value, `check-${i}-${n}`, names)) };
  }),
});

/** One saved report. @param {string} id the name of its folder @param {string} json @param {string[]} names the files in the folder @returns {Saved} */
export function readReport(id, json, names) {
  /** @type {Saved} */
  const saved = { id, at: Number(id.slice(0, 13)), owner: null, known: true, report: null };
  try {
    const data = object(JSON.parse(json));
    saved.owner = ownerOf(data.session);
    saved.known = !Number.isSafeInteger(data.schema) || Number(data.schema) <= SCHEMA;
    if (data.schema === SCHEMA) saved.report = reportOf(data, names);
  } catch {}
  return saved;
}

export const SavedReports = savedSets("checks", readReport);

/** @typedef {{ id: string, at: number, report: Report }} Current */

/**
 * The report of the shown session, or why there is none. `again`: another read can help.
 * @param {{ sets: Saved[] | null, failed: boolean }} saved @param {Pick<Shown, "target" | "work">} shown @returns {{ current: Current | null, why: string[], again?: boolean }}
 */
export function currentOf({ sets, failed }, { target, work }) {
  /** @param {string[]} why @returns {{ current: Current | null, why: string[] }} */
  const none = (...why) => ({ current: null, why });
  if (!target) return none("The terminal of this space has no agent. Checks shows what a Claude Code or Codex session checked.");
  if (target.machine) return none(`This session runs on ${target.machine}. Checks shows only what a session on this computer saved.`);
  if (!work || !sets && !failed) return none("Reading the session…");
  if (work.status !== "ok") return { ...none(reasonOf(work)), again: work.reason !== "tool" };
  if (failed) return none("The folder of the saved checks cannot be read.");
  const { tool, profile, id } = work.session;
  const own = sets.find(({ owner }) => owner && owner.tool === tool && owner.profile === profile && owner.id === id);
  if (!own) return none("This session has saved no checks yet.", "The agent saves them when it finishes work that is not trivial. To get them now, ask in the session: “update the checks”.");
  if (own.report) return { current: { id: own.id, at: own.at, report: own.report }, why: [] };
  return none(own.known ? "The saved checks are damaged. Ask in the session: “update the checks”." : "A newer version of Workbench saved these checks. Install that version to read them.");
}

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
