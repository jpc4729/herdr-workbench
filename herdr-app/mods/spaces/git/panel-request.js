// What the Git panel asks of the sidebar, which has the locks and the questions. The panel puts a request in the shared
// state and runs a command, because a command has no arguments that another mod can check.
import { setShared, shared } from "herdr";
import { cannotTitle } from "./actions.js";
import { gitOf, warnToast } from "./io.js";

/** @import { Context } from "gpui-kit" */
/** @import { GitRequest } from "../../../shared/git/menu.js" */
/** @import { GitEngine } from "./engine.js" */

const TTL = 5_000;
export const STALE = "The branch selection expired. Select it again.";
/** @type {GitRequest["op"][]} */
const OPS = ["fetch", "pull", "push", "sync", "stash", "pop", "abort", "output", "settings"];

/**
 * A request counts once, and only at once. @template {{ at: number, path: string, branch: string | null }} T @param {string} key
 * @param {boolean} [detached] whether it can be about a checkout on no branch @returns {T | null} with no path if it is not good
 */
export function takeRequest(key, detached = false) {
  const req = /** @type {T} */ (shared(key));
  if (!req) return null;
  setShared(key, null);
  const age = Date.now() - req.at, onBranch = (typeof req.branch === "string" && req.branch !== "") || (detached && req.branch === null);
  const good = Number.isFinite(req.at) && age >= 0 && age <= TTL && typeof req.path === "string" && req.path.startsWith("/") && onBranch;
  return good ? req : /** @type {T} */ ({ at: 0, path: "", branch: "" });
}

/** An action of the panel. Its checkout needs no terminal and no changed file. @param {GitEngine} engine @param {Context} cx */
export function panelCommand(engine, cx) {
  /** @type {GitRequest | null} */
  const req = takeRequest("workbench-changes.git", true);
  if (!req) return;
  const { op, path, branch, upstream, above, cwd } = req;
  if (!path || !OPS.includes(op)) return warnToast(STALE);
  if (op === "output" || op === "settings") return engine.openGitFor(op, path);
  const publishes = op === "push" || op === "sync";
  cx.spawn(async (cx) => {
    const git = await gitOf(path).catch(/** @returns {null} */ () => null);
    /** @param {string} body */
    const warn = (body) => warnToast(cannotTitle(op, engine.labelOf(path), "", git?.conflict?.op), body);
    if (!git || git.branch !== branch || ((publishes || op === "pull") && git.upstream !== upstream)) return warn("The checkout, branch or upstream changed. Look at Git again.");
    // As in the Commit dialog: a branch from origin/main can still follow it, and one click must not change main.
    if (publishes && git.pushTarget && git.pushTarget.remoteRef !== `refs/heads/${git.branch}`) return warn(`The upstream, ${git.upstream}, has a different branch name.`);
    await engine.request(op, path, cx, { git, above, cwd });
  });
}
