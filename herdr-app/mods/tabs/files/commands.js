// The commands of the tab bar for files: open-file, open and reopen-file, and those for the text of the shown tab or of all
// files, which an editor runs.
import { nextCommand, notify, pickFiles, run, setShared, shared, spaces } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { AUTOSAVE, EDITOR, openFile, saveAll } from "../../../shared/window/files/open.js";
import { fileOf, inTab } from "../facts.js";

/** @import { AsyncContext } from "gpui-kit" */

/** Sends a command to the editor of the shown tab. Of two, the one with the keyboard takes it, else the first. @param {string} command @param {RegExp} [only] the files that it is for @param {string} [other] what to say about another file */
function toEditor(command, only, other) {
  const shown = spaces().find((s) => s.active)?.tabs.find((t) => t.active), editors = inTab(shown?.id).filter((p) => p.mod === EDITOR);
  const pane = editors.find((p) => p.focused) ?? editors[0];
  if (!pane) notify({ title: "No file is open in this tab", timeout: 3000 });
  else if (only && !only.test(fileOf(pane)?.path ?? "")) notify({ title: other, timeout: 3000 });
  else run(`${EDITOR}.${command}`);
}

/** @type {Record<string, () => void>} */
const TEXT_COMMANDS = {
  "save": () => toEditor("save"),
  "go-to-line": () => toEditor("go-to-line"),
  "preview-markdown": () => toEditor("preview-markdown", /\.(md|markdown)$/i, "This file is not Markdown"),
  "save-all": saveAll,
  "autosave": () => {
    const on = !shared(AUTOSAVE);
    setShared(AUTOSAVE, on);
    notify({ title: on ? "Files save by themselves" : "Files save only when you ask", timeout: 3000 });
  },
};

/** Runs them, and the commands that `other` knows, for as long as the tab bar is there. @param {AsyncContext} cx @param {(command: string, cx: AsyncContext) => boolean} other */
export async function fileCommands(cx, other) {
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
    if (Object.hasOwn(TEXT_COMMANDS, command)) TEXT_COMMANDS[command]();
    // The person can go to another space while the picker is open.
    const space = spaces().find((s) => s.active)?.id ?? null;
    if (command === "open-file") cx.spawn((cx) => pickFile(space, cx));
    // From a popup, whose own tasks stop when it closes. Async, so that a bad argument does not end this loop.
    if (command.startsWith("open:")) cx.spawn(async (cx) => openFile({ space, ...JSON.parse(command.slice(5)) }, cx));
    const [, path] = /^reopen-file:(.+)/.exec(command) ?? [];
    if (path) cx.spawn(async (cx) => openFile({ path: JSON.parse(path), space }, cx));
  }
}
