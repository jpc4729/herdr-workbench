// One look of the panel at Git: the checkout of its folder, or the repositories below it. The panel decides when.
import { exec } from "herdr";
import { topOf } from "../../../shared/git/checkout/facts.js";
import { repoStatus, watchRepo } from "../../../shared/git/checkout/refresh.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { flat } from "../ask.js";
import { readBranch } from "../view/branch.js";
import { stagedNow, stoppedIn } from "./commands.js";
import { reposBelow } from "./repos.js";
import { readFiles } from "./status.js";

/** @import { Context } from "gpui-kit" */
/** @import { At } from "./commands.js" */
/** @import Changes from "../main.js" */
/** @import { Location } from "../main.js" */
/** `after`: an older scan is too old. @typedef {{ after: number, visiting: boolean, urgent: boolean, allowInactive: boolean }} Request */

const NO_REPO = 128; // the exit code of Git outside a repository, and after some other fatal errors

/** A repository that the user opened can go away. Then Git fails, or it finds one around it. @param {Location} place */
const locate = ({ cwd, on, above }) => above ? exec("git", ["-C", cwd, "rev-parse", "--show-toplevel", "--show-prefix"], { cwd: above, on }) : topOf(cwd, on, true);

/** Changes nothing if the user went to another folder meanwhile. @param {Changes} panel @param {Request} request @param {Context} cx */
export async function readCheckout(panel, request, cx) {
  const { context } = panel, place = panel.location(), { cwd, on, above, name } = place, asked = context.dirtyAt, current = () => panel.context === context;
  const filesOnly = context.filesOnly && !request.urgent && !above && panel.root && panel.branch && !panel.error;
  context.filesOnly = undefined;
  const top = filesOnly ? { code: 0, stdout: panel.root + "\n", stderr: "" } : await locate(place);
  if (!panel.current(context)) return;
  if (top.code !== 0 && top.code !== NO_REPO) throw Error(gitError(top, "rev-parse")); // such as a lost connection
  if (above && (top.code || !top.stdout.endsWith("\n\n"))) return panel.closeRepo(cx, `Git cannot open ${flat(name)} any more.`);
  if (top.code) {
    watchRepo(panel, cwd, context, cx);
    const repos = await reposBelow(cwd, on, request, cx, current);
    if (!panel.current(context)) return;
    panel.leaveCheckout();
    panel.repos = repos;
    panel.outside = !repos;
    context.retry = repos?.repos.some(repo => repo.files === null);
    if (context.dirtyAt === asked) context.dirtyAt = 0;
    return;
  }
  const root = top.stdout.replace(above ? /\n\n$/ : /\n$/, "");
  watchRepo(panel, root, context, cx, paths => {
    // A path equal to a watched folder can mean its event queue overflowed.
    context.filesOnly = context.filesOnly !== false && paths.every(path =>
      path !== root && path !== cwd && !path.endsWith("/.git") && !path.includes("/.git/"));
  });
  const scan = await repoStatus(root, on, request, cx, current);
  if (!scan || !panel.current(context)) return;
  const { status, started, pollAt, watchAt } = scan;
  Object.assign(context, { lastStatus: started, pollAt, watchAt });
  // A failed scan still answers the edit that asked for it: retrying at once would spin.
  if (context.dirtyAt <= started && !(filesOnly && context.filesOnly === false)) context.dirtyAt = 0;
  if (scan.error) throw scan.error;
  if (status.code !== 0) throw Error(gitError(status, "status"));
  if (request.urgent && request.after > started) context.catchUp = true;
  /** @type {At} */
  const at = { exec, root, on };
  const changed = await readFiles(at, status.stdout);
  // Status and the raw staged diff are separate reads. A change between them
  // must never make a commit accept a different selection than the one on screen.
  let staged = "";
  if (changed.totals.staged) {
    staged = await stagedNow(at);
    const fields = staged.split("\0"), paths = new Map();
    for (let i = 0; i + 1 < fields.length; i += 2) paths.set(fields[i + 1], fields[i]);
    if (paths.size !== changed.stagedPaths.length || changed.stagedPaths.some(path => !paths.has(path))) staged = null;
    for (const file of changed.files) if (file.group === "staged") file.raw = paths.get(file.path);
  }
  const stopped = filesOnly ? panel.stopped : await stoppedIn(at);
  const branch = filesOnly ? panel.branch : await readBranch(at);
  context.retry = !branch;
  if (!panel.current(context)) return;
  await panel.found(root, on, changed, { stopped, branch });
  // A render during the preview read still shows the previous version, even
  // when the new selection has exactly the same paths and line counts.
  if (panel.current(context)) context.staged = staged;
}
