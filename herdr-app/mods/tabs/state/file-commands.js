// The commands of the tab bar for files: open-file, open and reopen-file, and those for the text of the shown tab or of all
// files, which an editor runs.
import { notify, pickFiles, run, setShared, shared, spaces } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { saveAll } from "../../../shared/window/files/editors.js";
import { AUTOSAVE } from "../../../shared/window/files/shared-keys.js";
import { EDITOR } from "../../../shared/window/files/key.js";
import { openFile } from "../../../shared/window/files/open.js";
import { fileOf, inTab, shownTab } from "./facts.js";

/** @import { AsyncContext } from "gpui-kit" */

/** Sends a command to the editor of the shown tab. Of two, the one with the keyboard takes it, else the first. @param {string} command @param {RegExp} [only] the files that it is for @param {string} [other] what to say about another file */
function toEditor(command, only, other) {
  const editors = inTab(shownTab()?.id).filter((p) => p.mod === EDITOR);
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

export class FileCommands {
  /** Whether the picker of macOS is open. */
  picking = false;

  /** @param {string | null} space @param {AsyncContext} cx */
  async pick(space, cx) {
    if (this.picking) return;
    this.picking = true;
    try {
      const paths = await pickFiles({ prompt: "Open", multiple: false });
      if (paths?.length) cx.spawn((cx) => openFile({ path: paths[0], space }, cx));
    } catch (e) {
      notify({ level: "error", title: "Cannot open a file", body: errorMessage(e) });
    } finally {
      this.picking = false;
    }
  }

  /** @param {string} command @param {AsyncContext} cx */
  handle(command, cx) {
    if (Object.hasOwn(TEXT_COMMANDS, command)) TEXT_COMMANDS[command]();
    // The person can go to another space while the picker is open.
    const space = spaces().find((s) => s.active)?.id ?? null;
    if (command === "open-file") cx.spawn((cx) => this.pick(space, cx));
    // From a popup, whose own tasks stop when it closes. Async, so that a bad argument does not end the loop of the commands.
    if (command.startsWith("open:")) cx.spawn(async (cx) => openFile({ space, ...JSON.parse(command.slice(5)) }, cx));
    const [, path] = /^reopen-file:(.+)/.exec(command) ?? [];
    if (path) cx.spawn(async (cx) => openFile({ path: JSON.parse(path), space }, cx));
  }
}
