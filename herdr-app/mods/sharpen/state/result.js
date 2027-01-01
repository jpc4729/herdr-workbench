// The way of a result out of the panel: to the clipboard, or into the input box of a terminal, where only the user presses Enter.
import { focused, notify, panes, run, terminals } from "herdr";
import { copyText } from "../../../shared/window/copy.js";
import { shownTerminal } from "../../../shared/window/last-terminal.js";
import { paneOf } from "../../../shared/sharpen/source.js";

/** @import { Context } from "gpui-kit" */
/** @import { Entry } from "../../../shared/sharpen/model.js" */

const TRIES = 20, WAIT = 50; // ms, for the terminal to take the keyboard

/** @param {Entry} entry */
const textOf = ({ result }) => result.replace(/[\r\n]+$/, "");

/** The notice does not repeat the text, which can be private. @param {Entry} entry @param {Context} cx */
export const copyResult = (entry, cx) => copyText(cx, "prompt", textOf(entry), { secret: true });

/** What runs in a pane now. A shell that took the place of an agent would run the text. @param {string} id */
function runsIn(id) {
  const pane = panes().find((p) => p.pane === id), terminal = terminals().find((t) => t.address === pane?.terminal);
  return { program: JSON.stringify([pane?.terminal, pane?.program?.key, terminal?.foreground?.pid]), waits: pane?.status === "blocked" };
}

/** Only when the terminal has the keyboard. The result of a session goes only to that session, and another one to the shown terminal. @param {Entry} entry @param {Context} cx */
export function pasteResult(entry, cx) {
  const { session } = entry, to = session ? null : shownTerminal(), text = textOf(entry);
  if (!session && !to) return; // the terminal has closed, and the next frame has only Copy
  cx.write_to_clipboard(text);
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
    const { program } = runsIn(pane);
    run("pane.focus", { pane });
    for (let tries = 0; focused()?.pane !== pane; tries++) {
      if (tries === TRIES) return copied(`${name} did not take the keyboard. Paste it there.`);
      await cx.sleep(WAIT);
    }
    const now = runsIn(pane);
    if (cx.read_from_clipboard() !== text) notify({ level: "warning", title: "Nothing was pasted", body: "The clipboard changed before the paste. Choose Paste again." });
    else if (now.program !== program) copied(`${name} runs another program now. Paste it where you want.`);
    else if (now.waits) copied(`${name} waits for your answer. Paste it after that.`); // the text could choose one
    else run("terminal.paste");
  });
}
