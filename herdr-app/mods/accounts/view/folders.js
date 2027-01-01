// The step that uses or imports a folder that the user already has.
import { div } from "gpui-kit";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { sentence } from "../../../shared/words.js";
import { nameOf } from "../../../shared/tools.js";
import { WAYS } from "../model/folders.js";
import { answerRows, stepFrame } from "./parts.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { State } from "../../../shared/ui/layout/state.js" */
/** @import { Folders } from "../state/folders.js" */
/** @import { Dialog } from "./parts.js" */

/** Why no folder shows, or that the chosen one is added or cannot be. @param {Folders} step @returns {State | null} */
function nothing(step) {
  const { way, sources, using, error } = step;
  if (using) return { kind: "loading", title: `Adding ${nameOf(using.id)}…`, text: "Its tool checks the login. You can close this window." };
  if (error) return { kind: "failed", title: sources ? "Cannot use this folder" : "Cannot look for folders", text: sentence(error) };
  if (!sources) return { kind: "loading", title: "Looking for folders…" };
  return step.choices().length ? null : { title: WAYS[way].none };
}

/** @param {Dialog} dialog @param {Theme} t */
export function drawFolders(dialog, t) {
  const { folders: step } = dialog, { title, about } = WAYS[step.way], state = nothing(step);
  return stepFrame(dialog, title, [
    div().flex_none().line_height("18px").text_color(t.muted).child(about), ...(state ? [stateNote(state, t)] : []),
    ...answerRows(step, "Folders", ({ act, source }) => source?.source ?? act, t),
  ], t);
}
