// What a tab says about itself: in its tooltip with one fact on each line, and
// in one sentence to a screen reader.
import { shortFolder } from "../../shared/label.js";
import { stateDetail } from "../../shared/live.js";

/** @import { PaneInfo, Status } from "herdr" */
/** @import { TabFile } from "../../shared/label.js" */
/** @typedef {{ name: string, file?: TabFile, lead?: PaneInfo, machine?: string | null, status: Status | null, preview?: boolean, pin?: boolean, dirty?: boolean }} About `name` is the whole one, and `machine` the one of the space */

/** @param {About} about @returns {{ tip: string, spoken: string }} */
export function tabTip({ name, file, lead, machine, status, preview, pin, dirty }) {
  const folder = lead?.terminal && lead.cwd;
  const lines = [
    ...(file ? [file.place, name !== file.name && name] : [name]),
    folder && (machine ? folder : shortFolder(folder)),
    // An idle agent and a shell need no word.
    ["blocked", "working", "done"].includes(status) && stateDetail(status),
    preview && "Preview: the next file takes its place. Double-click to keep it open.",
    pin && "Pinned",
  ].filter(Boolean);
  return { tip: lines.join("\n"), spoken: [...lines, dirty && "unsaved edits"].filter(Boolean).join(", ") };
}
