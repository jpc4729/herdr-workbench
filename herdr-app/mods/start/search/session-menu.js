// The menu of a session that is not open: resume or read it, start another one from it, or copy its ID.
import { exceptionMessage } from "../../../shared/errors.js";
import { copyText } from "../../../shared/window/copy.js";
import { spacesIcon } from "../../../shared/paths.js";
import { ICON } from "../../../shared/ui/icon.js";
import { openStart } from "../../../shared/window/start.js";
import { hitName, startsFrom } from "./hits.js";
import { workbench } from "../launch.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hit } from "../../../shared/sessions/request.js" */
/** @import { Group, Item } from "../../../shared/ui/layout/menu.js" */
/** @typedef {import("./finder.js").SearchPopup} SearchPopup */

/** @param {SearchPopup} finder @param {Hit} hit @returns {Group[]} */
export function sessionGroups(finder, hit) {
  const { resumes, continues, choices } = startsFrom(hit);
  /** @type {Item[]} */
  const open = [{ label: "Read session", icon: spacesIcon("eye"), run: (cx) => finder.read(hit, cx) }];
  if (resumes) open.unshift({ label: "Resume in a new space", icon: ICON.history, run: (cx) => finder.resume(hit, cx) });
  /** @type {Item[]} */
  const starts = choices.filter(({ action }) => action !== "copy-id").map(({ action, label, icon }) => ({ label, icon, run: () => startFrom(finder, hit, action) }));
  if (continues) starts.unshift({ label: "Continue in another account…", icon: spacesIcon("users"), run: (cx) => continueIn(finder, hit, cx) });
  const copy = choices.filter(({ action }) => action === "copy-id").map(({ label, icon }) => ({ label, icon, run: (/** @type {Context} */ cx) => copyText(cx, "session ID", hit.id) }));
  return [open, starts, copy].filter((group) => group.length);
}

/** @param {SearchPopup} finder @param {Hit} hit @param {string} step */
function startFrom(finder, hit, step) {
  finder.dismiss();
  openStart({ step, folder: hit.cwd, session: { id: hit.id, profile: hit.profile, title: hitName(hit) }, agents: finder.agents });
}

// The popup says why it could not. Another query or a close stops it, as for a resume.
/** @param {SearchPopup} finder @param {Hit} hit @param {Context} cx */
function continueIn(finder, hit, cx) {
  const s = finder.search, picked = s.picked = { hit, acting: true, error: "" };
  finder.trying = "continue";
  cx.spawn(async (cx) => {
    try {
      const target = await transcriptOf(hit);
      if (s.picked !== picked) return;
      finder.dismiss();
      openStart({ step: "continue", folder: hit.cwd, session: { target, title: hitName(hit), profile: hit.profile }, agents: finder.agents });
    } catch (e) {
      if (s.picked !== picked) return;
      Object.assign(picked, { acting: false, error: exceptionMessage(e) });
      cx.notify();
    }
  });
}

// The transcript of a Claude session, which the launcher takes to continue it in another account.
/** @param {Hit} hit @returns {Promise<string>} */
async function transcriptOf(hit) {
  for (const line of (await workbench(["--sessions-batch", hit.cwd])).split("\n")) {
    const [kind, target, , profile] = line.split("\t");
    if (kind === "r" && profile === hit.profile && target.split("/").pop() === `${hit.id}.jsonl`) return target;
  }
  throw new Error("Only the 30 latest sessions of a folder can continue in another account. Fork this one.");
}
