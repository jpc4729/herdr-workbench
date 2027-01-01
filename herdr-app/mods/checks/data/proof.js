// The proofs that are not in the saved report: the output of a command, which the session record has, and a picture.
import { askWork } from "../../../shared/sessions/request.js";
import { belongsTo } from "../../../shared/sessions/record.js";
import { dataFolder } from "../../../shared/storage/folder.js";
import { copyPictures } from "../../../shared/storage/pictures.js";
import { openOutside } from "../../../shared/window/files/outside.js";
import { linesOf } from "../model/text.js";

/** @import { Shown } from "../../../shared/sessions/session.js" */
/** @import { Command } from "../model/report.js" */
/** `gone`: the record has no output, as for a background command. @typedef {{ state: "reading" | "failed" | "gone" | "none" | "done", lines?: string[], hidden?: number, cut?: boolean }} Output */

const MOST = { passed: 8, failed: 16 }; // lines

/** @param {Command} command @param {Shown} shown @returns {Promise<Output>} */
export async function readOutput({ step, exit }, { target, work }) {
  const reply = await askWork(target.machine, { live: target.live, output: step });
  // The terminal can show another session by now.
  if (work.status !== "ok" || reply.status !== "ok" || !belongsTo(reply.session, work.session)) throw Error("no output");
  const text = reply.output?.text;
  return text?.trim() ? { state: "done", ...linesOf(text, exit ? MOST.failed : MOST.passed, true), cut: reply.output.cut }
    : { state: text === undefined ? "gone" : "none" };
}

/** @param {string} report its ID @param {string} name that model/report.js checked @returns {Promise<Output>} */
export async function readPicture(report, name) {
  await copyPictures("checks", report, [name]);
  return { state: "done" };
}

/** In its app. @param {string} report its ID @param {string} name that model/report.js checked */
export const openPicture = (report, name) => openOutside(`${dataFolder("checks")}/${report}/${name}`);
