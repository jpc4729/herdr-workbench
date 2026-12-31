// The way of a result out of the panel: to the clipboard, or into the input box of a terminal, where only the user presses Enter.
import { focused, notify, run } from "herdr";
import { copyText } from "../../shared/window/copy.js";
import { shownTerminal } from "../../shared/sessions/live/last-terminal.js";
import { paneOf } from "../../shared/sharpen/source.js";

/** @import { Context } from "gpui-kit" */
/** @import { Entry } from "../../shared/sharpen/model.js" */

const TRIES = 20, WAIT = 50; // ms, for the terminal to take the keyboard

/** @param {Entry} entry */
const textOf = ({ result }) => result.replace(/[\r\n]+$/, "");

/** The notice does not repeat the text, which can be private. @param {Entry} entry @param {Context} cx */
export const copyResult = (entry, cx) => copyText(cx, "prompt", textOf(entry), { secret: true });

/** Only when the terminal has the keyboard. The result of a session goes only to that session, and another one to the shown terminal. @param {Entry} entry @param {Context} cx */
export function pasteResult(entry, cx) {
  const { session } = entry, to = session ? null : shownTerminal();
  if (!session && !to) return cx.notify(); // the terminal has closed: draw only Copy
  cx.write_to_clipboard(textOf(entry));
  const name = session?.name ?? to.name;
  /** @param {string} body */
  const copied = (body) => notify({ level: "warning", title: "Prompt copied", body });
  cx.spawn(async (cx) => {
    let pane = to?.pane.pane;
    if (session) {
      try { pane = await paneOf(session); }
      catch { return copied(`Sharpen could not look for “${name}”. Paste it there.`); }
      if (!pane) return copied(`No open terminal has the session “${name}” now. Open it, then paste.`);
    }
    run("pane.focus", { pane });
    for (let tries = 0; tries < TRIES; tries++) {
      if (focused()?.pane === pane) return run("terminal.paste");
      await cx.sleep(WAIT);
    }
    copied(`${name} did not take the keyboard. Paste it there.`);
  });
}
