// When the Explorer and Git refresh, and the Git scan that they share. Most of it
// is from Herdr 0.1.21's files and changes mods, under the Apache License 2.0
// in LICENSE. The pause after a refresh and the check for a hidden panel are not.
import { exec, readTextFile, watchFolder, window } from "herdr";
import { panelShown } from "../../window/layout/panels.js";

/** @import { Context } from "gpui-kit" */
/** @typedef {{ root: string, pending?: import("herdr").FolderWatch, refs?: import("herdr").FolderWatch, cancel(): void }} Watch */
/** One stay in a folder. `catchUp`: refresh now, without a pause. `away`: the window was not active. `hiddenUntil`: no look at the layout before then. @typedef {{ on: string | null, dirtyAt: number, watchAt?: number, pollAt?: number, lastStatus?: number, catchUp?: boolean, retry?: boolean, watch?: Watch | null, away?: boolean, hiddenUntil?: number }} Visit */
/** What this module uses of the owner of a visit. It changes only the visit. @typedef {{ context: Visit | null, loading?: boolean, busy?: boolean, refreshIfDue(cx: Context): void, error?: unknown, unread?: unknown }} Panel */
/** What a look at Git asks of a scan: one that began at `after` or later. @typedef {{ after: number, visiting: boolean, urgent: boolean, allowInactive: boolean }} Request */

// The panels share data in one VM, but their host tasks belong to separate copies.
/** @typedef {{ task?: import("gpui-kit").Task, started?: number, status?: import("herdr").ExecResult, error?: unknown, watchAt?: number, pollAt?: number }} Scan */
/** Herdr's own mods use this map too, so keep its key and its records. @type {Map<string, Scan>} */
const scans = (/** @type {any} */ (globalThis))[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

/** How often a panel looks again without a change, in ms. */
export const POLL = 10_000;

/**
 * @param {string} root @param {string | null} on
 * @param {Request} request
 * @param {Context} cx @param {(waiting?: boolean) => boolean} current @returns {Promise<Scan | null>}
 */
export async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      /** @type {Scan} */
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!current() || !allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(POLL, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    // While waiting, current can skip expensive checks of the layout.
    while (!scan.pollAt && !scan.task.is_done() && current(true)) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

/** Spaces needs only the tracked files. Reuse a scan that covers this event, never an older one. @param {string} root @param {number} after */
export function trackedChanges(root, after) {
  const scan = scans.get(JSON.stringify([null, root]));
  if (scan?.status?.code !== 0 || !(scan.started >= after) || Date.now() >= scan.pollAt) return null;
  return /(?:^|\0)[^?!\0]/.test(scan.status.stdout);
}

const PAUSE = 2000;

/** Call at the end of a refresh: in a folder that always changes, the next one must not follow at once. @param {Visit} context */
export function pause(context) {
  const next = Date.now() + PAUSE;
  context.watchAt = Math.max(context.watchAt, next);
  context.pollAt = Math.max(context.pollAt, next);
}

/** The request of a look that begins now, which the visit notes. `visiting`: the first look of the visit. `force`: the user or a write asks for it. @param {Visit} context @param {boolean} visiting @param {boolean} [force] @returns {Request} */
export function nextLook(context, visiting, force = false) {
  const now = Date.now(), urgent = force || visiting || context.catchUp;
  if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
  context.catchUp = false;
  context.pollAt = context.watchAt = now + POLL;
  return { after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1, visiting, urgent, allowInactive: force || visiting };
}

/** Whether the panel must refresh now. Call it often: it also notes a return to the window and when a hidden panel was last looked at. @param {Panel} panel @param {string} id the panel's block in the layout */
export function refreshDue(panel, id) {
  const active = window()?.active !== false, { context } = panel;
  if (!context) return false;
  const refocused = active && context.away;
  context.away = !active;
  if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
  if (!active || panel.loading || panel.busy) return false;
  // Keep polling remote folders, failed reads and folders for which Herdr refused a watch.
  if (context.watch && !context.dirtyAt && !context.catchUp && !context.retry && !panel.error && !panel.unread) return false;
  const now = Date.now();
  if (!context.catchUp && !(context.dirtyAt && now >= context.watchAt) && now < context.pollAt) return false;
  // panelShown() reads the whole layout, so call it last and seldom.
  if (now < context.hiddenUntil) return false;
  const shown = panelShown(id);
  if (!shown) context.hiddenUntil = now + PAUSE;
  return shown;
}

/**
 * Marks the visit when a file in `root` changes, also while the panel is hidden.
 * @param {Panel} panel @param {string} root @param {Visit} context @param {Context} cx
 * @param {(paths: string[]) => void} [changed]
 */
export function watchRepo(panel, root, context, cx, changed) {
  if (context.on || context.watch?.root === root) return;
  context.watch?.cancel();
  /** @type {Watch} */
  const watch = { root, cancel() { if (context.watch === watch) context.watch = null; watch.pending?.cancel(); watch.refs?.cancel(); } };
  context.watch = watch;
  const current = () => panel.context === context && context.watch === watch;
  /** @param {string} folder @param {"pending" | "refs"} slot */
  const listen = async (folder, slot) => {
    while (current()) {
      const paths = await (watch[slot] = watchFolder(folder));
      if (!current()) return;
      if (!paths.length) return watch.cancel();
      context.dirtyAt = Date.now() + 1;
      changed?.(slot === "refs" ? [root] : paths);
      panel.refreshIfDue(cx);
    }
  };
  // In a linked checkout .git is a file. A branch switch can change only the common folder.
  const refs = async () => {
    let link;
    try { link = await readTextFile(root + "/.git"); } catch { return; } // a directory
    if (!link?.startsWith("gitdir:") || !current()) return;
    const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root });
    if (r.code || !r.stdout.startsWith("/")) throw Error("Cannot watch Git references");
    if (!current()) return;
    // A linked checkout can switch branches while Git locates the common directory.
    const pending = listen(r.stdout.replace(/\n$/, ""), "refs");
    context.dirtyAt = Date.now() + 1;
    changed?.([root]);
    panel.refreshIfDue(cx);
    await pending;
  };
  cx.spawn(async () => {
    try { await Promise.all([listen(root, "pending"), refs()]); }
    catch {
      if (!current()) return;
      context.watch = null;
      watch.cancel();
    }
  });
}
