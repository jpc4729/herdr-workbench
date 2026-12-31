// What the sidebar knows of each checkout that it shows, and when it reads it again: its Git state, its open pull request
// and its config. reads.js has the queue, and engine.js the commands.
import { checking, shared, watchFolder, window } from "herdr";
import { CONFIG_ARGS, repoConfig } from "../../../../shared/git/config.js";
import { DISCOVER, duePrs, openPr, prTarget, refreshPrs } from "../../../../shared/git/pull/list.js";
import { panelShown } from "../../../../shared/window/layout/panels.js";
import { configDue, failureAfterRead, fsmonitorOnly } from "./commands.js";
import { gitOf, runGit, settled } from "./io.js";
import { GitReads, readStatus } from "./reads.js";

/** @import { Context } from "gpui-kit" */
/** @import { FolderWatch } from "herdr" */
/** @import { Config, Failure, Git } from "./commands.js" */
/** @import { ReadKind, Scan } from "./reads.js" */
/** @import { PrCache } from "../../../../shared/git/pull/list.js" */

export class Checkouts {
  /** The paths on screen. @type {Set<string>} */
  shown = new Set();
  /** @type {import("gpui-kit").Task} */
  refreshTimer = null;
  /** By path: the state with `common`, the Git folder of its repo, or null outside Git. @type {Map<string, Git>} */
  git = new Map();
  reads = new GitReads(async (path, scan, kind, cx) => {
    const before = this.rowState(path);
    await this.readGit(path, scan, kind, cx);
    return before !== this.rowState(path);
  });
  /** By GitHub repo: its open pull requests, as last read. @type {PrCache} */
  prs = new Map();
  /** By checkout or common Git folder: the watch that waits. @type {Map<string, FolderWatch>} */
  watching = new Map();
  /** By the common Git folder: the last fetch. @type {Map<string, { started?: number, ended?: number, error: string, okAt: number }>} */
  fetched = new Map();
  /** By path: the last action that failed there. @type {Map<string, Failure>} */
  failed = new Map();
  /** By path: the last read of the config, and then what it gave. @type {Map<string, { at: number, pending: Promise<Config> }>} */
  config = new Map();
  /** @type {Map<string, Config>} */
  configKnown = new Map();
  configStamp = shared("workbench-git.changed");

  close() {
    this.refreshTimer?.cancel();
    this.reads.close();
    this.prs.clear();
    this.config.clear();
    for (const watch of this.watching.values()) watch.cancel();
    this.watching.clear();
  }

  /** @param {string} path */
  prOf(path) {
    return openPr(this.prs, this.git.get(path)?.prTarget);
  }

  // Invalidate closed paths immediately. cx.spawn runs up to the first await
  // inline, so even the initial batch must start after the frame.
  /** @param {string[]} paths @param {Context} cx */
  show(paths, cx) {
    if (checking() || this.reads.closed) return;
    const shown = new Set(paths);
    if (shown.size === this.shown.size && paths.every((path) => this.shown.has(path))) return;
    this.shown = shown;
    this.reads.retain(shown);
    for (const known of [this.git, this.config, this.configKnown, this.failed]) {
      for (const path of known.keys()) if (!shown.has(path)) known.delete(path);
    }
    this.refreshTimer ??= cx.timer.after(0, (cx) => {
      this.refreshTimer = null;
      this.refreshDue(cx);
    });
  }

  /** @param {Context} cx */
  refreshDue(cx) {
    this.refreshTimer?.cancel();
    this.refreshTimer = null;
    if (this.reads.closed || checking()) return;
    const repos = new Set([...this.git.values()].filter(Boolean).map((g) => g.common));
    for (const scan of this.reads.scans.values()) if (scan.common) repos.add(scan.common);
    for (const [common, pending] of this.watching) if (!repos.has(common) && !this.shown.has(common)) {
      this.watching.delete(common);
      pending.cancel();
    }
    for (const common of this.fetched.keys()) if (!repos.has(common)) this.fetched.delete(common);
    const { active, visible } = window();
    if (!visible) return;
    // A busy queue may never empty. Publish completed rows on the next tick.
    this.reads.flush(cx);
    const reads = this.reads.due(this.shown, active);
    if (active && !this.active) for (const list of this.prs.values()) list.dirty = true;
    this.active = active;
    for (const path of reads) this.markPr(path);
    const prs = duePrs(this.prs, this.git, active);
    if (!reads.length && !this.reads.waiting() && !prs.length && !this.configChanged()) return;
    // A hidden list keeps its timers but no longer renders fresh paths.
    // layout() copies the whole tree, so ask only before work would start.
    if (this.shown.size && !panelShown("spaces")) return;
    this.reads.queue(reads, "scan", cx); // Also resume pending reads when visible again.
    refreshPrs(this.prs, this.git, prs, cx);
    this.followConfigChange(cx);
  }

  /** @param {string} path */
  markPr(path) {
    const list = this.prs.get(this.git.get(path)?.prTarget?.repo);
    if (list) list.dirty = true;
  }

  configChanged() {
    return JSON.stringify(shared("workbench-git.changed")) !== JSON.stringify(this.configStamp);
  }

  // Only a consecutive repo stamp can narrow a refresh. A global write,
  // missed render or older dialog may have changed every checkout's config.
  /** @param {Context} cx */
  followConfigChange(cx) {
    if (checking() || !this.configChanged()) return;
    const stamp = shared("workbench-git.changed"), last = this.configStamp;
    this.configStamp = stamp;
    const previous = last && typeof last === "object" && "at" in last ? last.at : last ?? null;
    const common = stamp && typeof stamp === "object" && "scope" in stamp && stamp.scope === "repo"
      && "previous" in stamp && stamp.previous === previous && "at" in stamp && Number.isSafeInteger(stamp.at)
      && "commonDir" in stamp && typeof stamp.commonDir === "string" && stamp.commonDir.startsWith("/") ? stamp.commonDir : null;
    const paths = [];
    for (const path of this.reads.scans.keys()) {
      const git = this.git.get(path);
      if (git && common && git.common !== common) continue;
      if (!git && !this.config.has(path)) continue;
      this.config.delete(path);
      this.configKnown.delete(path);
      paths.push(path);
    }
    this.reads.queue(paths, "config", cx);
  }

  /** @param {string[]} paths @param {Context} cx */
  refreshGit(paths, cx) {
    this.reads.queue(paths, "explicit", cx);
  }

  // Compare the row and menu data, excluding timestamps used for scheduling.
  /** @param {string} path */
  rowState(path) {
    return JSON.stringify({ git: this.git.get(path), config: this.configKnown.get(path), failure: this.failed.get(path) });
  }

  // One place's branch, upstream and counts, from local refs only, with
  // `dirty`, whether its tracked files changed (null when that read failed),
  // then a watch on its repo's git folder. A place that went or was read again
  // meanwhile drops this result. On undefined, git did not answer: the place
  // keeps what it showed and is read again later.
  /** @param {string} path @param {Scan} scan @param {ReadKind} kind @param {Context} cx */
  async readGit(path, scan, kind, cx) {
    if (kind === "config") {
      if (this.git.get(path)) await this.configOf(path);
      return;
    }
    const previous = this.git.get(path);
    if (kind === "files" && previous) {
      const dirty = await readStatus(path, scan, previous.dirty, false);
      if (this.reads.scans.get(path) === scan) previous.dirty = dirty;
      return;
    }
    this.watch(path, cx, true);
    const at = Date.now();
    /** @type {Git} */
    let git;
    try {
      const [state, dirty] = await settled([gitOf(path, kind === "scan" ? scan.after : undefined), readStatus(path, scan, this.git.get(path)?.dirty, kind === "explicit")]);
      git = state && { ...state, dirty };
    } catch {
      // git could not start, as in a deleted folder.
    }
    if (this.reads.scans.get(path) !== scan) return;
    if (git === undefined) {
      const previous = this.git.get(path);
      if (previous) previous.prTarget = null;
      return;
    }
    // Publish the refs and their configured remote together. A render between
    // those reads must not drop the repo's PR list and start another gh.
    const linked = git && git.gitDir !== git.common && scan.common !== git.common;
    scan.common = git?.common;
    if (git) {
      this.watch(git.common, cx);
      if (linked && this.watching.has(git.common)) this.reads.watch([path], cx);
      const [target] = await Promise.all([prTarget(git, path, { on: null, fresh: true }), this.configOf(path, at)]);
      git.prTarget = target;
      if (this.reads.scans.get(path) !== scan) return;
    }
    this.git.set(path, git);
    this.markPr(path);
    const failed = failureAfterRead(this.failed.get(path), git, at);
    if (failed) this.failed.set(path, failed);
    else this.failed.delete(path);
    if (git) {
      if (git.dirty !== null && !git.publish?.failed && this.configKnown.has(path) && this.watching.has(path) && this.watching.has(git.common)) {
        const retryRemote = !git.prTarget && (git.pushTarget || git.publish?.remote);
        scan.next = scan.statusAfter || (retryRemote ? at + DISCOVER : Infinity);
      }
    } else scan.next = Infinity; // Only Git's definite "not a repo" stops polling.
  }

  // Fetches, commits and branch switches in any checkout of a repo change its
  // git folder, so a change there reads its checkouts again. As in the shipped
  // spaces mod, a watch that fails is dropped: the next read starts it again.
  // The cookies that the sidebar's own git status writes there change nothing.
  /** @param {string} common @param {Context} cx @param {boolean} [files] */
  watch(common, cx, files = false) {
    if (this.watching.has(common)) return;
    const pending = watchFolder(common);
    this.watching.set(common, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          const changed = await current;
          if (this.watching.get(common) !== current) return;
          if (!changed.length) break;
          if (!fsmonitorOnly(changed)) {
            const paths = files ? [common] : this.checkoutsOf(common);
            if (!paths.length) break;
            const plain = files && changed.every(p => p !== common && !p.includes("/.git/") && !p.endsWith("/.git"));
            this.reads.watch(paths, cx, plain);
          }
          current = watchFolder(common);
          this.watching.set(common, current);
        }
      } catch {}
      if (this.watching.get(common) !== current) return;
      this.watching.delete(common);
      for (const path of files ? [common] : this.checkoutsOf(common)) this.reads.retry(path);
    });
  }

  // The shown local places in the repo with the git folder `common`.
  /** @param {string} common */
  checkoutsOf(common) {
    return [...this.reads.scans].filter(([path, scan]) => (scan.common ?? this.git.get(path)?.common) === common).map(([path]) => path);
  }

  // An operation can finish before the first scan publishes its repo.
  // Include paths the operation knows, as long as the sidebar still shows them.
  /** @param {string} common @param {Context} cx @param {...string} known */
  refreshRepo(common, cx, ...known) {
    const paths = this.checkoutsOf(common);
    for (const path of known) if (this.reads.scans.has(path)) paths.push(path);
    this.refreshGit(paths, cx);
  }

  // Effective config can differ between worktrees. Reuse a read for this
  // path only if it started at `since` or later.
  /** @param {string} path @param {number} since */
  async configOf(path, since = 0) {
    if (configDue(this.config.get(path), since)) {
      // --get-regexp exits 1 when none of the keys is set.
      this.config.set(path, { at: Date.now(), pending: runGit(path, CONFIG_ARGS).then((r) => (r.code === 0 || r.code === 1 ? repoConfig(r.stdout) : null), /** @returns {null} */ () => null) });
    }
    const entry = this.config.get(path);
    const config = await entry.pending;
    if (this.config.get(path) !== entry) return config ?? repoConfig("");
    if (config) this.configKnown.set(path, config);
    else {
      this.config.delete(path);
      this.configKnown.delete(path);
      this.reads.retry(path);
    }
    return config ?? repoConfig("");
  }
}
