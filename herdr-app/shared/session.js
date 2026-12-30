// The work of the session that the user sees: what the reader says of it and the
// changes in its checkout. All panels share one result and one running read. A
// read starts only for a panel on screen, and only if something can have changed.
// Git and `gh` run only if a panel that needs the checkout shows.
import { agents, checking, machines, window } from "herdr";
import { panelShown } from "./panels.js";
import { pullOf, refreshPull } from "./read-pr.js";
import { request } from "./search.js";
import { shownTarget, targetKey } from "./target.js";
import { readTree } from "./checkout-tree.js";

/** @import { Context, Task } from "gpui-kit" */
/** @import { Tree, Unknown, Work } from "./checks.js" */
/** @import { Pull } from "./pr.js" */
/** @import { Pulls } from "./read-pr.js" */
/** @typedef {import("./target.js").Target} Target */
/** `target` is null with no agent in the terminal, `work` before the first reply, and `pull` with no checkout. @typedef {{ version: number, target: Target | null, work: Work | Unknown | null, tree: Tree | null, pull: Pull | null }} Shown */

const TICK = 500;
const PACE = 2000; // between the starts of two reads, and between two looks at the layout
const POLL = 10000; // for changes from outside of the session, as Files and Changes do

const empty = () => ({
  /** @type {Work | Unknown | null} */ work: null,
  /** @type {Tree | null} */ tree: null,
  /** The running read. The panel that started it can close, which ends it. @type {Task | null} */ task: null,
  /** The start of the last read that ended. */ readAt: 0,
  activity: "", changedAt: 0, nextAt: 0, pollAt: 0,
  /** Whether `work` is newer than any look at its checkout, because no panel needed one. */ bare: false,
});
// The panels are separate mods, but they share the data of one VM.
/** `treeAt` is when a panel that needs the checkout was on screen last. @type {ReturnType<typeof empty> & { key: string, version: number, treeAt: number, pulls: Pulls }} */
const store = (/** @type {any} */ (globalThis))[Symbol.for("workbench-checks.session.v1")] ??= { key: "", version: 0, treeAt: 0, pulls: new Map(), ...empty() };

/** Draw all panels again at their next tick. */
export const redrawPanels = () => { store.version++; };

// /clear and /resume can change a session without changing the terminal,
// process or folder. Never use the displayed report alone to authorize a send.
/** @param {Shown} shown */
export async function confirmSession({ target, work }) {
  if (!target || work?.status !== "ok") return false;
  const { machine, live } = target, key = targetKey(target);
  const current = () => {
    const now = shownTarget();
    return now && now.machine === machine && targetKey(now) === key;
  };
  if (!current()) return false;
  const fresh = await request(machine, { op: "work", live });
  const session = fresh.status === "ok" && fresh.session;
  return Boolean(current() && session && session.tool === live.tool && session.tool === work.session.tool
    && typeof session.profile === "string" && session.profile && session.profile === work.session.profile
    && typeof session.id === "string" && session.id && session.id === work.session.id);
}

/** Whether something of the session is still at work, such as an agent, while the session waits. @param {Work | Unknown | null} work */
const unfinished = (work) => work?.status === "ok"
  && (work.steps.some(({ state }) => state === "running") || work.agents.some(({ runs }) => runs.some(({ state }) => state === "running")));

/** Each record in the transcript has a later time than the ones before it. @param {Work | Unknown | null} work */
const revision = (work) => work && JSON.stringify(work.status === "ok" ? [work.session.tool, work.session.profile, work.session.id, work.session.end] : work);

/** @param {Target} target @param {boolean} full also read the session, not only its checkout @param {number} started @param {Context} cx */
async function read({ machine, live, status }, full, started, cx) {
  const { key, work: old, tree: oldTree, bare: wasBare } = store, needed = started - store.treeAt < PACE;
  const current = () => store.key === key;
  let work = old, tree = oldTree;
  if (full) {
    try { work = await request(machine, { op: "work", live }); }
    catch (e) { work = { status: "unknown", reason: e instanceof Error ? e.message : String(e) }; }
  }
  if (!current()) return;
  const news = revision(work) !== revision(old), poll = needed && started >= store.pollAt;
  if (work.status !== "ok" || news && !needed) tree = null;
  else if (needed && (news || poll)) {
    try { tree = await readTree(work, { cwd: live.cwd, on: machine || null }, news || wasBare ? started : 0, cx, current); }
    catch { tree = null; }
    if (!current()) return;
  }
  const bare = work.status === "ok" && !needed && (news || wasBare);
  const finished = Date.now(), moved = JSON.stringify(tree) !== JSON.stringify(oldTree);
  store.nextAt = Math.max(started + PACE, finished + 5 * (finished - started)); // rest after a slow read
  if (!needed) store.pollAt = 0; // look at once when a panel needs it
  else if (news || poll) store.pollAt = finished + POLL;
  if (moved && !full && (status === null || unfinished(work))) store.changedAt = finished;
  Object.assign(store, { work, tree, bare, readAt: started });
  if (news || moved || bare !== wasBare) redrawPanels();
  if (tree && needed) refreshPull(store.pulls, tree, machine || null, cx, redrawPanels);
}

/** The session data for one panel. Its `follow` keeps it fresh, and its `now` gives it to `render`. */
export class SessionData {
  /** @param {string} panel its block in the layout @param {{ tree?: boolean }} [needs] `tree`: also the changes in the checkout and its pull request */
  constructor(panel, { tree = true } = {}) {
    this.panel = panel;
    this.tree = tree;
    this.drawn = store.version;
    this.onScreen = false;
    this.lookAt = 0;
  }

  /** Whether the user can see the panel. panelShown() reads the whole layout, so look seldom. @param {number} now */
  shown(now) {
    if (window()?.visible === false) return false;
    if (now >= this.lookAt) Object.assign(this, { onScreen: panelShown(this.panel), lookAt: now + PACE });
    return this.onScreen;
  }

  /** Call once, in `init`. @param {Context} cx */
  follow(cx) {
    if (checking()) return;
    cx.timer.every(TICK, (cx) => {
      if (!this.shown(Date.now())) return;
      this.refresh(shownTarget(), cx);
      if (this.drawn !== store.version) cx.notify(); // another panel can have read it
    });
  }

  /** @param {Context} cx @returns {Shown} */
  now(cx) {
    const target = checking() ? null : shownTarget();
    this.lookAt = 0; // a changed layout draws again
    this.refresh(target, cx);
    this.drawn = store.version;
    const tree = target && store.tree;
    // Without its checkout, the work looks as if no file changed.
    const work = target && !(this.tree && store.bare) ? store.work : null;
    return { version: store.version, target, work, tree, pull: tree && pullOf(store.pulls, tree, target.machine || null) };
  }

  /** Read again now, after a failure. @param {Context} cx */
  retry(cx) {
    store.changedAt = Date.now();
    store.nextAt = 0;
    this.refresh(shownTarget(), cx);
  }

  /** Start a read if one is due. @param {Target | null} target @param {Context} cx */
  refresh(target, cx) {
    if (!target) return;
    const now = Date.now(), { terminal, machine, status, title } = target;
    if (this.tree && this.shown(now)) store.treeAt = now;
    const key = targetKey(target);
    if (key !== store.key) Object.assign(store, empty(), { key, version: store.version + 1 });
    // A session at work can turn a spinner in its title. Else a new title is news, such as after /clear.
    const working = status === "working", layout = machines().find(({ name }) => (name ?? "") === machine)?.layout;
    const activity = JSON.stringify([working, agents().find((agent) => agent.address === terminal)?.since, working ? "" : title, layout]);
    if (activity !== store.activity) Object.assign(store, { activity, changedAt: now });

    // A panel that needs the checkout does not wait for the rest after a read without it.
    if (now < store.nextAt && !(this.tree && store.bare) || store.task && !store.task.is_done()) return;
    // The last records can come after the change of the status, so read once more after it.
    // Never read a session at rest on a timer: a first read of an old one can be slow.
    const full = working || store.readAt < store.changedAt + PACE;
    if (!full && (now < store.pollAt || now - store.treeAt >= PACE)) return;
    this.lookAt = 0; // it can have closed since the last look
    if (!this.shown(now)) return;
    store.nextAt = now + PACE; // also if this read never ends
    store.task = cx.spawn((cx) => read(target, full, now, cx));
  }
}
