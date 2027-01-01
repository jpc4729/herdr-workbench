// The menu of a session that is not open: resume or read it, start another one from it, or copy its ID.
import { copyText } from "../../../../shared/window/copy.js";
import { ICON, spacesIcon } from "../../../../shared/ui/icon.js";
import { startsFrom } from "../state/hits.js";

/** @import { Context } from "gpui-kit" */
/** @import { Hit } from "../../../../shared/sessions/request.js" */
/** @import { Group, Item } from "../../../../shared/ui/layout/menu.js" */
/** @import { Finder } from "../state/results.js" */

/** @param {Finder} finder @param {Hit} hit @returns {Group[]} */
export function sessionGroups(finder, hit) {
  const { resumes, continues, choices } = startsFrom(hit);
  /** @type {Item[]} */
  const open = [{ label: "Read session", icon: spacesIcon("eye"), run: (cx) => finder.read(hit, cx) }];
  if (resumes) open.unshift({ label: "Resume in a new space", icon: ICON.history, run: (cx) => finder.resume(hit, cx) });
  /** @type {Item[]} */
  const starts = choices.filter(({ action }) => action !== "copy-id").map(({ action, label, icon }) => ({ label, icon, run: () => finder.startFrom(hit, action) }));
  if (continues) starts.unshift({ label: "Continue in another account…", icon: spacesIcon("users"), run: () => finder.startFrom(hit, "continue") });
  const copy = choices.filter(({ action }) => action === "copy-id").map(({ label, icon }) => ({ label, icon, run: (/** @type {Context} */ cx) => copyText(cx, "session ID", hit.id) }));
  return [open, starts, copy].filter((group) => group.length);
}
