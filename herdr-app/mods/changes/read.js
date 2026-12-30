// One look of the panel at Git: the checkout of its folder, or the repositories below it. The panel decides when.
import { exec } from "herdr";
import { repoStatus, watchRepo } from "../../shared/git/refresh.js";
import { gitError } from "../../shared/git/state.js";
import { flat } from "./ask.js";
import { readBranch } from "./branch.js";
import { stoppedIn } from "./git.js";
import { reposBelow } from "./repos.js";
import { readFiles } from "./status.js";

/** @import { Context } from "gpui-kit" */
/** @import { At } from "./git.js" */
/** @import Changes from "./main.js" */
/** @import { Location, Visit } from "./main.js" */
/** `after`: an older scan is too old. @typedef {{ after: number, visiting: boolean, urgent: boolean, allowInactive: boolean }} Request */

const NO_REPO = 128; // the exit code of Git outside a repository, and after some other fatal errors

/** A repository that the user opened can go away. Then Git fails, or it finds one around it. @param {Location} place */
const topOf = ({ cwd, on, above }) => above ? exec("git", ["-C", cwd, "rev-parse", "--show-toplevel", "--show-prefix"], { cwd: above, on }) : exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });

/** Changes nothing if the user went to another folder meanwhile. @param {Changes} panel @param {Request} request @param {Context} cx */
export async function readCheckout(panel, request, cx) {
  const { context } = panel, place = panel.location(), { cwd, on, above, name } = place, asked = context.dirtyAt, current = () => panel.context === context;
  const top = await topOf(place);
  if (!panel.current(context)) return;
  if (top.code !== 0 && top.code !== NO_REPO) throw Error(gitError(top, "rev-parse")); // such as a lost connection
  if (above && (top.code || !top.stdout.endsWith("\n\n"))) return panel.closeRepo(cx, `Git cannot open ${flat(name)} any more.`);
  if (top.code) {
    const repos = await reposBelow(cwd, on, request, cx, current);
    if (!panel.current(context)) return;
    panel.leaveCheckout();
    panel.repos = repos;
    panel.outside = !repos;
    if (context.dirtyAt === asked) context.dirtyAt = 0;
    return;
  }
  const root = top.stdout.replace(above ? /\n\n$/ : /\n$/, "");
  watchRepo(panel, root, context, cx);
  const scan = await repoStatus(root, on, request, cx, current);
  if (!scan || !panel.current(context)) return;
  const { status, started, pollAt, watchAt } = scan;
  Object.assign(context, { lastStatus: started, pollAt, watchAt });
  // A failed scan still answers the edit that asked for it: retrying at once would spin.
  if (context.dirtyAt <= started) context.dirtyAt = 0;
  if (scan.error) throw scan.error;
  if (status.code !== 0) throw Error(gitError(status, "status"));
  if (request.urgent && request.after > started) context.catchUp = true;
  /** @type {At} */
  const at = { exec, root, on };
  const changed = await readFiles(at, status.stdout), stopped = await stoppedIn(at), branch = await readBranch(at);
  if (panel.current(context)) await panel.found(root, on, changed, { stopped, branch });
}
