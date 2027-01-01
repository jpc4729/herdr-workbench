// The report that checks.py of the report-checks skill saved for a session. Its `--help` describes the file.
// But each program of this user can write in that folder, so `readReport` checks all of it once, and the rest
// of the mod can trust it.
import { unknownNote } from "../../../shared/sessions/record.js";
import { visible } from "./text.js";

/** @import { Shown } from "../../../shared/sessions/session.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Owner } from "../../../shared/sessions/record.js" */
/** `image` is a name in the folder of the report, or null if the file is gone. @typedef {{ image: string | null, width: number, height: number, at: number }} Picture */
/** `folder` is null if the record does not tell where it ran, and `here` says if that is in the checkout of the report. @typedef {{ text: string, step: string, at: number, end: number | null, folder: string | null, here: boolean, exit: number }} Command */
/** @typedef {{ name: string, start: number, at: number, ready: boolean, reason: string, report: string }} Review */
/** `key` is the same in a newer report. At most one of the last three. With none, only the note says why it holds. @typedef {{ id: string, key: string, text: string, note: string | null, failed: boolean, picture: Picture | null, command: Command | null, review: Review | null }} Check */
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
  const { name, start, at, ready, reason, report } = object(value);
  return { name: text(name), start: integer(start ?? at, 0), at: integer(at, 0), ready: flag(ready), reason: text(reason), report: long(report) };
}

/** @param {unknown} value @param {string} id @param {string[]} names @returns {Omit<Check, "key">} */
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
function reportOf({ checkout, rate, verdict, missing, groups }, names) {
  /** The group and the words of each check so far, because two can have the same. @type {string[]} */
  const seen = [];
  return {
    checkout: orNull(checkout, text),
    rate: integer(rate, 1, 10), verdict: text(verdict),
    missing: list(missing, (value, i) => {
      const { text: what, why, blocks } = object(value);
      return { id: `missing-${i}`, text: text(what), why: text(why), blocks: flag(blocks) };
    }),
    groups: list(groups, (value, i) => {
      const { name, checks } = object(value), group = text(name);
      return { name: group, checks: list(checks, (value, n) => {
        const check = checkOf(value, `check-${i}-${n}`, names), words = JSON.stringify([group, check.text]);
        seen.push(words);
        return { ...check, key: `${words} ${seen.filter((one) => one === words).length}` };
      }) };
    }),
  };
}

/** One saved report. @param {string} id the name of its folder @param {string} json @param {string[]} names the files in the folder @returns {Saved} */
export function readReport(id, json, names) {
  /** @type {Saved} */
  const saved = { id, at: Number(id.slice(0, 13)), owner: null, known: true, report: null };
  try {
    const data = object(JSON.parse(json));
    saved.owner = ownerOf(data.session);
    saved.known = !Number.isSafeInteger(data.schema) || Number(data.schema) <= SCHEMA;
    if (data.schema === SCHEMA) {
      const report = reportOf(data, names);
      must(report.groups.reduce((count, group) => count + group.checks.length, 0) <= 40);
      saved.report = report;
    }
  } catch {}
  return saved;
}

/** A report that can be read. @typedef {Saved & { report: Report }} Current */

const ASK = "ask in the session: “update the checks”.";

/** Why no report shows, or null. `own` is what the session saved last. `failed` says that the folder cannot be read, `incomplete` that a report in it cannot, and `again` that another read can help.
 * @param {{ own?: Saved, failed: boolean, incomplete: boolean, loading: boolean }} saved @param {Pick<Shown, "target" | "work">} shown @param {string} folder of the reports, as a person reads it
 * @returns {(State & { again?: boolean }) | null} */
export function nothing({ own, failed, incomplete, loading }, { target, work }, folder) {
  if (!target) return { title: "No session beside this", text: "Checks shows what a Claude Code or Codex session checked." };
  if (target.machine) return { title: `This session runs on ${target.machine}`, text: "Checks shows only what a session on this computer saved." };
  if (!work || loading && !failed) return { title: "Loading the checks…", kind: "loading" };
  if (work.status !== "ok") return { ...unknownNote(work), again: work.reason !== "tool" };
  if (failed || incomplete && !own) return { title: `Cannot read ${failed ? "the" : "some"} saved checks`, text: `Check the permissions of the folder ${folder}.`, kind: "failed" };
  if (!own) return { title: "No checks yet", text: `The agent saves them when it finishes work that is not trivial. To get them now, ${ASK}` };
  return own.report ? null : {
    title: "Cannot read these checks", kind: "failed",
    text: own.known ? `The saved file is damaged. To get a new one, ${ASK}` : "A newer version of Workbench saved them. Install that version to read them.",
  };
}
