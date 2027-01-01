// The work of the session that the user sees: what the reader says of it and the
// changes in its checkout. All panels share one result and one running read. A
// read starts only for a panel on screen, and only if something can have changed
// that it shows. Git runs only if a panel that needs the checkout shows.
import { exceptionMessage } from "../errors.js";
import { agents, checking, machines, window } from "herdr";
import { panelShown } from "../window/layout/panels.js";
import { askWork } from "./request.js";
import { shownTarget, targetKey } from "./live/target.js";
import { readTree } from "./tree.js";

/** @import { Context, Task } from "gpui-kit" */
/** @import { Tree, Unknown, Work } from "./record.js" */
/** @typedef {import("./live/target.js").Target} Target */
/** `target` is null with no agent in the terminal, and `work` before the first reply. @typedef {{ target: Target | null, work: Work | Unknown | null, tree: Tree | null }} Shown */

const TICK = 500;
const PACE = 2000; // between the starts of two reads, and between two looks at the layout
const POLL = 10000; // for changes from outside of the session, as the Explorer and Git do

const empty = () => ({
  /** @type {Work | Unknown | null} */ work: null,
  /** @type {Tree | null} */ tree: null,
  /** The running read. The panel that started it can close, which ends it. @type {Task | null} */ task: null,
  /** The start of the last session read that ended. */ readAt: 0,
  activity: "", changedAt: 0, nextAt: 0, pollAt: 0, since: 0,
  /** The last panel to ask for the checkout and when it was on screen. */ treePanel: "", treeAt: 0,
  /** Whether Checks must finish a missed checkout scan before showing `work`. */ bare: false,
});
// The panels are separate mods, but they share the data of one VM.
/** @type {ReturnType<typeof empty> & { key: string }} */
const store = (/** @type {any} */ (globalThis))[Symbol.for("workbench-checks.session.v2")] ??= { key: "", ...empty() };

/** Whether something of the session is still at work, such as an agent, while the session waits. @param {Work | Unknown | null} work */
const unfinished = (work) => work?.status === "ok"
  && (work.steps.some(({ state }) => state === "running") || work.agents.some(({ runs }) => runs.some(({ state }) => state === "running")));

/** Which session it is, or why nobody knows. @param {Work | Unknown | null} work */
const identity = (work) => work?.status === "ok" ? [work.session.tool, work.session.profile, work.session.id] : work;
/** What can have changed the checkout: what ended, and the files that it edited. @param {Work | Unknown | null} work */
const revision = (work) => JSON.stringify([identity(work), ...work?.status === "ok" ? [
  work.files, work.steps.flatMap(({ kind, at, end }) => kind === "command" && end !== null ? [at, end] : []),
  work.agents.map(({ runs }) => runs.filter(({ end }) => end !== null).map(({ end }) => end)),
] : []]);

/** The terminal can change between ticks, and even change back while a read waits. @param {Task} task */
function current(task) {
  if (store.task !== task || window()?.visible === false) return false;
  const shown = shownTarget();
  return !!shown && targetKey(shown) === store.key;
}

/** @param {Target} target @param {boolean} full also read the session, not only its checkout @param {number} started @param {Context} cx */
async function read({ machine, live, status }, full, started, cx) {
  const { task, work: old, tree: oldTree, bare: wasBare } = store;
  let work = old, tree = oldTree;
  if (full) {
    try { work = await askWork(machine, store.since ? { live, since: store.since } : { live }); }
    catch (e) { work = { status: "unknown", reason: exceptionMessage(e) }; }
    if (!current(task)) return;
  }
  // Artifacts can still need the session after Checks has closed.
  let needed = started - store.treeAt < PACE && panelShown(store.treePanel);
  const news = revision(work) !== revision(old), scanDue = news || started >= store.pollAt;
  if (work.status === "ok" && needed && scanDue) {
    const visible = (waiting = false) => waiting ? store.task === task : current(task) && panelShown(store.treePanel);
    try { tree = await readTree(work, { cwd: live.cwd, on: machine || null }, news || wasBare ? started : 0, cx, visible); }
    catch { tree = null; }
    if (!current(task)) return;
    needed = panelShown(store.treePanel);
    if (!needed) tree = oldTree;
  }
  if (work.status !== "ok" || news && !needed) tree = null;
  const bare = work.status === "ok" && !needed && scanDue;
  const finished = Date.now(), moved = JSON.stringify(tree) !== JSON.stringify(oldTree);
  store.nextAt = Math.max(store.nextAt, finished + 5 * (finished - started)); // rest after a slow read
  if (!needed) store.pollAt = 0; // look at once when a panel needs it
  else if (scanDue) store.pollAt = finished + POLL;
  if (moved && !full && (status === null || unfinished(work))) store.changedAt = finished;
  if (full) store.readAt = started;
  Object.assign(store, { work, tree, bare }); // each panel looks at it at its next tick
}

/** The session data for one panel. Its `follow` keeps it fresh, and its `now` gives it to `render`. */
export class SessionData {
  /**
   * @param {string} panel its block in the layout
   * @param {{ tree?: boolean, since?: () => number, look?: (shown: Shown) => unknown, visible?: () => boolean }} [needs] `tree`: the panel needs the work and the changes in the checkout, and not only which session this is. `look`: what it shows of them, because each redraw draws the whole window. `visible`: whether the user can see it, if it is no block of the layout
   */
  constructor(panel, { tree = true, since = () => 0, look = () => null, visible } = {}) {
    this.panel = panel;
    this.tree = tree;
    this.since = since;
    this.look = look;
    this.visible = visible;
    /** What the last render got. @type {Shown} */
    this.drawn = this.shows(null);
    this.onScreen = false;
    this.lookAt = 0;
  }

  /** Whether the user can see the panel. panelShown() reads the whole layout, so look seldom. @param {number} now */
  shown(now) {
    if (window()?.visible === false) return false;
    if (this.visible) return this.visible();
    if (now >= this.lookAt) Object.assign(this, { onScreen: panelShown(this.panel), lookAt: now + PACE });
    return this.onScreen;
  }

  /** Call once, in `init`. @param {Context} cx */
  follow(cx) {
    if (checking()) return;
    cx.timer.every(TICK, (cx) => {
      if (!this.shown(Date.now())) return;
      const target = shownTarget();
      this.refresh(target, cx);
      if (this.isNew(this.shows(target))) cx.notify(); // another panel can have read it
    });
  }

  /** @param {Context} cx @returns {Shown} */
  now(cx) {
    const target = checking() ? null : shownTarget();
    this.lookAt = 0; // a changed layout draws again
    this.refresh(target, cx);
    return this.drawn = this.shows(target);
  }

  /** @param {Target | null} target @returns {Shown} */
  shows(target) {
    // Without its checkout, the work looks as if no file changed.
    return { target, work: target && !(this.tree && store.bare) ? store.work : null, tree: target && store.tree };
  }

  /** Whether the panel would show something else than at its last draw. @param {Shown} shown */
  isNew(shown) {
    const { drawn } = this, keyOf = (/** @type {Shown} */ { target }) => target && targetKey(target);
    if (keyOf(shown) !== keyOf(drawn)) return true;
    if (shown.work === drawn.work && shown.tree === drawn.tree) return false;
    const view = (/** @type {Shown} */ one) => JSON.stringify([identity(one.work), this.look(one)]);
    if (view(shown) !== view(drawn)) return true;
    this.drawn = shown;
    return false;
  }

  /** Read again now, after a failure. @param {Context} cx */
  retry(cx) {
    store.changedAt = Date.now();
    store.nextAt = 0;
    this.refresh(shownTarget(), cx);
  }

  /** Start a read if one is due. @param {Target | null} target @param {Context} cx */
  refresh(target, cx) {
    const key = target ? targetKey(target) : "";
    if (key !== store.key) Object.assign(store, empty(), { key });
    if (!target) return;
    const now = Date.now(), { terminal, machine, status, title } = target;
    if (this.tree && this.shown(now)) {
      const since = store.work?.status === "ok" ? this.since() : 0;
      if (since !== store.since) store.changedAt = now;
      Object.assign(store, { treePanel: this.panel, treeAt: now, since });
    }
    // A session at work can turn a spinner in its title. Else a new title is news, such as after /clear.
    const working = status === "working", layout = machines().find(({ name }) => (name ?? "") === machine)?.layout;
    const activity = JSON.stringify([working, agents().find((agent) => agent.address === terminal)?.since, working ? "" : title, layout]);
    if (activity !== store.activity) Object.assign(store, { activity, changedAt: now });

    // During the rest after a read without the checkout, Checks can still get just the checkout.
    const due = now >= store.nextAt;
    if (!due && !(this.tree && store.bare) || store.task && !store.task.is_done()) return;
    // The last records can come after the change of the status, so read once more after it.
    // Never read a session at rest on a timer: a first read of an old one can be slow.
    // Its work changes while it works, but not which session it is.
    const grows = working && (this.tree || store.work?.status !== "ok");
    const full = due && (grows || store.readAt < store.changedAt + PACE);
    if (!full && (now < store.pollAt || now - store.treeAt >= PACE)) return;
    this.lookAt = 0; // it can have closed since the last look
    if (!this.shown(now)) return;
    const task = cx.spawn(async (cx) => {
      await cx.sleep(0); // the draw that requested this read must finish first
      this.lookAt = 0;
      if (!this.shown(Date.now()) || !current(task)) return;
      store.nextAt = Math.max(store.nextAt, now + PACE);
      await read(target, full, now, cx);
    });
    store.task = task;
  }
}
