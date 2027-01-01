// What the panel asks of the sidebar: its Commit dialog, and the Git actions that need its locks and its questions.
import { notify, run, setShared, shared } from "herdr";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { GitRequest } from "../../../shared/git/menu.js" */
/** @import { Branch } from "../model/branch.js" */
/** `above`: the folder of the terminal, if the checkout is only below it, and `cwd` its own path to the checkout. `message`: the text for the dialog, and `ticket` comes back with its commit. @typedef {{ op?: GitRequest["op"], above?: string, cwd?: string, message?: string, ticket?: string }} More */

const RETRY = 250, TRIES = 8;
/** When the last request ends at the latest. Its window can close, and then it never reaches its end. */
let until = 0;

/** The sidebar takes the request once, and checks the checkout, the branch and its upstream again. @param {"git" | "finish"} what @param {string} path @param {Branch} branch @param {AsyncContext} cx @param {More} more */
export async function askSidebar(what, path, { branch, upstream }, cx, more) {
  if (Date.now() < until) return; // a second click in the same moment
  until = Date.now() + RETRY * (TRIES + 1);
  try {
    const key = `workbench-changes.${what}`, at = Date.now();
    const waits = () => /** @type {{ at: number } | null} */ (shared(key))?.at === at;
    setShared(key, { path, branch, upstream, at, ...more });
    // At the start of the app the sidebar can miss the first command.
    for (let tries = 0; tries < TRIES && waits(); tries++) {
      run(`workbench-spaces.${what}`);
      await cx.sleep(RETRY);
    }
    if (!waits()) return;
    setShared(key, null);
    notify({ level: "warning", title: "The sidebar did not answer", body: "Nothing changed. Try again." });
  } finally {
    until = 0;
  }
}
