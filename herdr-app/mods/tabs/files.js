// What the tab bar adds for files: the mark of unsaved edits, and the commands
// open-file, open and reopen-file.
import { div } from "gpui-kit";
import { nextCommand, notify, pickFiles, shared, spaces } from "herdr";
import { DIRTY, EDITOR, errorMessage, openFile } from "../../shared/open.js";

/** @import { AsyncContext, Color } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */

// A split tab counts each of its files: closing the tab closes them all.
/** @param {PaneInfo[]} onTab */
export function unsaved(onTab) {
  const files = /** @type {Record<string, boolean>} */ (shared(DIRTY));
  return onTab.some((p) => p.mod === EDITOR && files?.[p.name]);
}

// Larger than an agent's 6 px status dot, and never in a status color.
/** @param {Color} ink */
export const unsavedDot = (ink) => div().size(8).rounded(4).flex_none().bg(ink);
/** @param {string} id @param {Color} ink */
export const unsavedMark = (id, ink) => unsavedDot(ink).id(`unsaved-${id}`).accessibility_label("Unsaved edits").tooltip("Unsaved edits");

/** Runs open-file, reopen-file and the commands that `other` knows, for as long as the tab bar is there. @param {AsyncContext} cx @param {(command: string, cx: AsyncContext) => boolean} [other] */
export async function fileCommands(cx, other = () => false) {
  let picking = false;
  /** @param {string | null} space @param {AsyncContext} cx */
  async function pickFile(space, cx) {
    if (picking) return;
    picking = true;
    try {
      const paths = await pickFiles({ prompt: "Open", multiple: false });
      if (paths?.length) cx.spawn((cx) => openFile({ path: paths[0], space }, cx));
    } catch (e) {
      notify({ level: "error", title: "Cannot open a file", body: errorMessage(e) });
    } finally {
      picking = false;
    }
  }
  for (;;) {
    const command = await nextCommand();
    if (other(command, cx)) continue;
    // The person can go to another space while the picker is open.
    const space = spaces().find((s) => s.active)?.id ?? null;
    if (command === "open-file") cx.spawn((cx) => pickFile(space, cx));
    // From a popup, whose own tasks stop when it closes.
    if (command.startsWith("open:")) cx.spawn((cx) => openFile({ space, ...JSON.parse(command.slice(5)) }, cx));
    const [, path] = /^reopen-file:(.+)/.exec(command) ?? [];
    if (path) cx.spawn((cx) => openFile({ path: JSON.parse(path), space }, cx));
  }
}
