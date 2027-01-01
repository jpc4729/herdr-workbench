// The checkout that the panel works in: what Git said at the last good look, when it looks again, and what the panel keeps
// for it, such as the message and the writes. shared/git/checkout/refresh.js has the scan, the watch and the times.
import { errorMessage } from "../../../shared/errors.js";
import { flat } from "../../../shared/words.js";
import { POLL, nextLook, pause, refreshDue, repoStatus, watchRepo } from "../../../shared/git/checkout/refresh.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { location as place } from "../../../shared/window/last-terminal.js";
import { GROUPS, groupRows } from "../../../shared/git/checkout/groups.js";
import { readBranch } from "../data/branch.js";
import { checkoutAt } from "../data/git.js";
import { reposBelow, rootOf } from "../data/repos.js";
import { readChanges, stoppedIn } from "../data/status.js";
import { Preview } from "../diff/state/preview.js";
import { Asked, agentsIn } from "./asked.js";
import { Draft } from "./draft.js";
import { History } from "./history.js";
import { PullRequest } from "./pull.js";
import { Writes } from "./writes.js";

/** @import { Context } from "gpui-kit" */
/** @import { Conflict } from "../../../shared/git/menu.js" */
/** @import { Row } from "../../../shared/git/checkout/groups.js" */
/** @import { Request } from "../../../shared/git/checkout/refresh.js" */
/** @import { Repo } from "../data/repos.js" */
/** @import { Changed } from "../data/status.js" */
/** @import { File } from "../model/status.js" */
/** @import { Branch } from "../model/branch.js" */
/** `above` is the folder of the terminal, if the user opened a repository below it. @typedef {{ cwd: string | null, on: string | null, above?: string, name?: string }} Location */
/** One stay in a folder. `taken`: the rows that go to the other group. `staged`: what exactly was staged at the last look. @typedef {import("../../../shared/git/checkout/refresh.js").Visit & { key: string, taken: Set<string>, filesOnly?: boolean, staged?: string | null, reload?: boolean }} Visit */
/** `visited`: the panel shows another folder. `moved`: other rows can be under the pointer. `settled`: a look ended, so a button can go away. `closed`: a repository closed. `send`: the user sends the message.
 * @typedef {{ visited: () => void, moved: () => void, settled: () => void, closed: (path: string) => void, send: (cx: Context) => void }} Tell */
/** What the panel draws of the data that a refresh can change. @typedef {ReturnType<Checkout["look"]>} Look */

/** @returns {Partial<Checkout>} */
const noCheckout = () => ({
  root: null, files: [], rows: [], shown: 0, add: 0, del: 0, total: 0, totals: {}, branch: null, stopped: null, repos: null, outside: false, error: null,
});
/** A key for a map, cheap enough for each draw. No path has a zero byte. @param {(string | null | undefined)[]} parts */
const keyOf = (...parts) => parts.join("\0");
/** The old value if the new one is equal, so that a draw can compare them at once. @template T @param {T} old @param {T} now */
const kept = (old, now) => JSON.stringify(old) === JSON.stringify(now) ? old : now;

export class Checkout {
  /** @type {Visit | null} */
  context = null;
  loading = false;
  /** @type {string | null} */
  root = null;
  /** @type {string | null} */
  on = null;
  /** @type {File[]} */
  files = [];
  /** The files, and a title above each group that has some. @type {Row<File>[]} */
  rows = [];
  shown = 0;
  add = 0;
  del = 0;
  total = 0;
  /** @type {Changed["totals"]} */
  totals = {};
  /** @type {Branch | null} */
  branch = null;
  /** The merge or the rebase that waits. @type {Conflict["op"] | null} */
  stopped = null;
  /** Outside a repository, those below the folder. @type {{ repos: Repo[], more: number } | null} */
  repos = null;
  /** The folder is in no repository and has none below it. */
  outside = false;
  /** Why the last look failed. @type {string | null} */
  error = null;
  /** The repository below a folder that the user opened, by folder. @type {Map<string, { path: string, name: string }>} */
  opened = new Map();
  /** @type {Partial<Look>} */
  drawn = {};
  /** The question that is open. */
  asked = new Asked();
  preview = new Preview();
  history = new History();
  pull = new PullRequest();
  writes = new Writes(this);

  /** @param {Tell} tell */
  constructor(tell) {
    this.tell = tell;
    this.draft = new Draft(this, tell.send);
  }

  /** Forgets what the panel knows of a checkout. */
  leave() {
    this.draft.leave();
    this.preview.leave();
    Object.assign(this, noCheckout());
  }

  /** The folder that the panel works in: that of the last terminal, or the repository that the user opened below it. @returns {Location} */
  location() {
    const { cwd, on } = place(), repo = this.opened.get(keyOf(on, cwd));
    return repo ? { cwd: repo.path, on, above: cwd, name: repo.name } : { cwd, on };
  }

  /** The folder as a key. Two folders can have the same checkout. */
  key() {
    const { cwd, on, above, name } = this.location();
    return keyOf(on, cwd, above, name);
  }

  /** The checkout as a key, or "" before the panel knows it. */
  id() {
    return this.root ? keyOf(this.on, this.root) : "";
  }

  at() {
    return checkoutAt(this.root, this.on);
  }

  /** One visit to a folder: results from an earlier visit to the same folder are stale too. @param {Visit} context */
  current(context) {
    return this.context === context && this.key() === context?.key;
  }

  /** What runs in this checkout, also from an earlier visit. Another checkout does not wait for it. */
  get doing() {
    return this.writes.running.get(this.id())?.what ?? "";
  }

  get busy() {
    return Boolean(this.doing);
  }

  /** The agents that work or wait in this checkout. @param {boolean} [all] also the ones without a pane */
  agents(all = true) {
    const { cwd, above } = this.location();
    return agentsIn({ root: this.root, on: this.on, cwd, above }, all);
  }

  /** @param {string | null} key */
  fileOf(key) {
    return this.files.find((file) => file.key === key);
  }

  /** The file goes to the other group. Gives the one of this group that takes its place. @param {File} file */
  leaves({ key, group }) {
    const { files, context: { taken } } = this, at = files.findIndex((file) => file.key === key);
    taken.add(key);
    /** @param {File} file */
    const stays = (file) => file.group === group && !taken.has(file.key);
    return files.slice(at + 1).find(stays) ?? files.slice(0, at).findLast(stays);
  }

  /** What a commit takes. */
  group() {
    return this.totals.staged ? "staged" : "changes";
  }

  /** The checkout whose pull request shows, or null. */
  pullCheckout() {
    return this.root && this.branch?.branch && this.current(this.context) ? { root: this.root, ref: `refs/heads/${this.branch.branch}`, on: this.on, git: this.branch, at: this.context.lastStatus } : null;
  }

  /** @param {string} path @param {Context} cx */
  openRepo(path, cx) {
    const { cwd, on, above } = this.location(), repo = !above && this.repos?.repos.find((repo) => repo.path === path);
    if (!repo) return;
    this.opened.set(keyOf(on, cwd), { path, name: repo.name });
    this.refresh(cx);
    cx.notify();
  }

  /** Back to the list. `note` says why, if the user did not ask. @param {Context} cx @param {string | null} [note] */
  closeRepo(cx, note = null) {
    const { cwd, on, above } = this.location();
    if (!above) return;
    this.opened.delete(keyOf(on, above));
    this.refresh(cx);
    this.tell.closed(cwd);
    this.writes.show(note);
    cx.notify();
  }

  // ---- The looks at Git ----

  /** @param {Context} cx */
  refreshIfDue(cx) {
    if (refreshDue(this, "changes")) this.refresh(cx);
  }

  /** @param {string} key */
  visit(key) {
    this.context?.watch?.cancel();
    this.context = { key, on: this.location().on, dirtyAt: 0, taken: new Set() };
    this.leave();
    this.history.clear();
    this.asked.clear();
    this.writes.show(null);
    this.loading = false;
    this.tell.visited();
  }

  /** @param {Context} cx @param {boolean} [force] */
  refresh(cx, force = false) {
    const { cwd } = this.location(), key = this.key(), visiting = key !== this.context?.key;
    if (visiting) this.visit(key);
    this.draft.dropCommitted();
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const { context } = this;
    if (!cwd) {
      Object.assign(context, { catchUp: false, dirtyAt: 0, pollAt: Date.now() + POLL });
      return;
    }
    // A write may finish during the first read of a return visit. Keep actions
    // disabled until a second read has seen the completed write.
    if (this.loading && force) context.reload = true;
    if (this.loading || this.busy) return;
    const request = nextLook(context, visiting, force);
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        await this.read(request, cx);
      } catch (e) {
        if (this.current(context)) this.error = errorMessage(e);
      } finally {
        if (this.context === context) {
          this.loading = false;
          pause(context);
          if (context.reload) {
            context.reload = false;
            this.refresh(cx, true);
          }
        }
        this.tell.settled();
        if (this.changed()) cx.notify();
      }
    });
  }

  /** Changes nothing if the user went to another folder meanwhile. @param {Request} request @param {Context} cx */
  async read(request, cx) {
    const { context } = this, folder = this.location(), { cwd, on, above, name } = folder, asked = context.dirtyAt, current = () => this.context === context;
    const filesOnly = context.filesOnly && !request.urgent && !above && this.root && this.branch && !this.error;
    context.filesOnly = undefined;
    const root = filesOnly ? this.root : await rootOf(folder);
    if (!this.current(context)) return;
    if (root === null && above) return this.closeRepo(cx, `Git cannot open ${flat(name)} any more.`);
    if (root === null) {
      watchRepo(this, cwd, context, cx);
      const repos = kept(this.repos, await reposBelow(cwd, on, request, cx, current));
      if (!this.current(context)) return;
      this.leave();
      this.repos = repos;
      this.outside = !repos;
      context.retry = repos?.repos.some((repo) => repo.files === null);
      if (context.dirtyAt === asked) context.dirtyAt = 0;
      return;
    }
    watchRepo(this, root, context, cx, (paths) => {
      // A path equal to a watched folder can mean its event queue overflowed.
      context.filesOnly = context.filesOnly !== false && paths.every((path) => path !== root && path !== cwd && !path.endsWith("/.git") && !path.includes("/.git/"));
    });
    const scan = await repoStatus(root, on, request, cx, current);
    if (!scan || !this.current(context)) return;
    const { status, started, pollAt, watchAt } = scan;
    Object.assign(context, { lastStatus: started, pollAt, watchAt });
    // A failed scan still answers the edit that asked for it: retrying at once would spin.
    if (context.dirtyAt <= started && !(filesOnly && context.filesOnly === false)) context.dirtyAt = 0;
    if (scan.error) throw scan.error;
    if (status.code !== 0) throw Error(gitError(status, "status"));
    if (request.urgent && request.after > started) context.catchUp = true;
    const at = checkoutAt(root, on), { staged, ...changed } = await readChanges(at, status.stdout);
    const stopped = filesOnly ? this.stopped : await stoppedIn(at);
    const branch = filesOnly ? this.branch : await readBranch(at);
    context.retry = !branch;
    if (!this.current(context)) return;
    this.found(root, on, changed, stopped, branch);
    await this.loadPreview();
    await this.loadHistory();
    // A render during the preview read still shows the previous version, even
    // when the new selection has exactly the same paths and line counts.
    if (this.current(context)) context.staged = staged;
  }

  /** @param {string} root @param {string | null} on @param {Changed} changed @param {Conflict["op"] | null} stopped @param {Branch | null} branch */
  found(root, on, changed, stopped, branch) {
    const { files, totals } = changed, entering = root !== this.root || on !== this.on;
    // Removing a nested .git can change the root without a visit to another folder.
    if (entering && this.root) this.draft.leave();
    if (files.length !== this.files.length || files.some((file, i) => file.key !== this.files[i].key)) this.tell.moved();
    const rows = groupRows(Object.fromEntries(Object.keys(GROUPS).map((group) => [group, files.filter((file) => file.group === group)])), totals);
    Object.assign(this, changed, { root, on, rows, stopped, branch: kept(this.branch, branch), repos: null, outside: false, error: null });
    if (entering) this.draft.enter();
    this.pull.looked(this.pullCheckout(), branch);
    const notice = this.writes.earlier(entering);
    if (notice) {
      this.writes.show(notice.note);
      if (notice.message && !this.draft.message) this.draft.set(notice.message);
    }
    if (!this.busy) this.context.taken.clear();
    this.preview.follow(files);
  }

  async loadPreview() {
    const { context, preview } = this, file = this.fileOf(preview.open);
    if (file) await preview.load(this.at(), file, () => this.current(context) && this.fileOf(preview.open) === file);
  }

  async loadHistory() {
    const { context } = this;
    await this.history.load(this.at(), () => this.current(context));
  }

  look() {
    const failed = this.error ?? "", { files, root, preview } = this;
    return {
      root, files, branch: this.branch, total: this.total, repos: this.repos, outside: this.outside, stopped: this.stopped,
      staged: preview.mismatch ? null : this.context?.staged, preview: preview.rows, said: preview.note, open: preview.open,
      note: this.writes.note, history: this.history.look(), pull: this.pull.shown(this.pullCheckout()),
      // The list of the last good look stays, but it can be old.
      failed, retrying: Boolean(failed && this.loading), first: this.loading && !root,
      // A merge can need its commit without a change, such as one that kept all of this side.
      enabled: Boolean(this.draft.message.trim() && root && (files.length || this.stopped === "merge") && !this.totals.conflicts && !this.busy && !this.loading && !failed),
    };
  }

  /** What the panel draws now, and compares with the next look. */
  draws() {
    return this.drawn = this.look();
  }

  /** Each redraw draws the whole window, and most refreshes find nothing new. */
  changed() {
    const { files, ...now } = this.look(), old = this.drawn, before = old.files ?? [];
    return /** @type {(keyof typeof now)[]} */ (Object.keys(now)).some((name) => now[name] !== old[name]) || files.length !== before.length
      || files.some((file, i) => /** @type {const} */ (["key", "status", "add", "del"]).some((name) => file[name] !== before[i][name]));
  }
}
