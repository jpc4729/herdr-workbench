// The pages that the user asks for and the questions about visuals. Each one is a run of
// workbench-visuals.py, outside of the session: the panel sends nothing to its terminal. The
// helper owns the history, so a run goes on when the panel or the app closes. The request goes
// there in a file that this makes, never in an argument. All copies of this mod share the list.
import { appHome, exec, props, run, writeTextFile } from "herdr";
import { helperPath, workbenchRoot } from "../../shared/paths.js";
import { entryId } from "../../shared/sharpen-model.js";

/** @import { Context, Task } from "gpui-kit" */
/** @import { Visual } from "./sets.js" */
/** @typedef {{ profile: string, id: string }} Session */
/** Which visual a question is about. A page that moves to a newer set keeps all but its `set` and `place`. @typedef {{ set: string, place: number, when: string, label: string, at: number }} About */
/** `prompt` is the question, or the name of the page. `result` is the answer, and `set` has the finished page. @typedef {{ kind: "page" | "question", prompt: string, session: Session, page?: string, cwd?: string, visual?: About }} Request */
/** @typedef {Request & { id: string, at: number, state: "queued" | "running" | "done" | "failed", result?: string, set?: string, error?: string }} Job */

const START = 150_000; // ms until a request that did not start never will: the copy that sent it closed
const PACE = 1000, REST = 10_000; // between two looks during a run, and after one that failed

const store = {
  /** Whether the history was read, or a read failed. */ loaded: false, error: "",
  /** @type {Job[]} */ saved: [],
  /** The requests that the history does not have yet, and those that could not start. @type {Map<string, Job>} */ sent: new Map(),
  /** The requests that go to the helper now. Before that, there is nothing to stop. @type {Map<string, Promise<void>>} */ starting: new Map(),
  /** @type {Set<string>} */ stopping: new Set(),
  /** Whether a start or a stop failed since the last look, which `follow` cannot see by itself. */ failed: false,
  /** Counts the changes, so that each copy of the mod draws what another one read or started. */ version: 0,
  /** What the large view gives to the panel to do. @type {(() => Promise<void>)[]} */ work: [],
  /** The read that goes on during a run. The panel that started it can close, which ends it. @type {Task | null} */ task: null,
};

const folder = () => `${workbenchRoot(appHome())}/state/workbench/visuals`;
/** @param {unknown} error */
const message = (error) => error instanceof Error ? error.message : String(error);
/** @param {Job} job */
export const isLive = ({ state }) => state === "queued" || state === "running";
/** @param {string} id */
export const isStopping = (id) => store.stopping.has(id);

/** @param {string[]} args */
async function helper(...args) {
  const { code, stdout, stderr } = await exec("python3", ["-I", helperPath(appHome(), "visuals"), ...args], { timeout: 60_000 });
  if (code !== 0) throw Error(stderr.trim().split("\n").at(-1) || "The Visuals helper failed.");
  return stdout;
}

async function load() {
  const reply = JSON.parse(await helper("list"));
  if (reply.folder !== folder()) throw Error("The Visuals history is in another folder.");
  store.saved = reply.entries.filter((/** @type {Job} */ { kind }) => kind === "page" || kind === "question");
  // A run that could not start stays `queued` there. Its reason is only here.
  for (const { id, state } of store.saved) if (!store.starting.has(id) && !(state === "queued" && store.sent.get(id)?.state === "failed")) store.sent.delete(id);
  for (const [id, job] of store.sent) {
    if (!isLive(job) || Date.now() - job.at < START) continue;
    store.sent.set(id, { ...job, state: "failed", error: "This run did not start." });
    store.starting.delete(id);
  }
  for (const id of store.stopping) if (!all().some((job) => job.id === id && isLive(job))) store.stopping.delete(id);
}

/** @param {Context} cx */
function changed(cx) {
  store.version++;
  cx.notify();
}

const seen = () => JSON.stringify([all(), store.error, [...store.stopping]]);

/** Read the history once, and then each second while something runs. @param {Context} cx */
async function follow(cx) {
  do {
    if (store.loaded) await cx.sleep(store.error ? REST : PACE);
    const old = seen();
    try {
      await load();
      store.error = "";
    } catch (e) { store.error = message(e); }
    if (!store.loaded || store.failed || seen() !== old) changed(cx);
    store.failed = false;
    store.loaded = true;
  } while (all().some(isLive));
}

/** Call in `render`: it keeps the list fresh. @param {Context} cx */
export function watchJobs(cx) {
  if ((!store.loaded || all().some(isLive)) && (!store.task || store.task.is_done())) store.task = cx.spawn(follow);
}

/** Keep this copy fresh, also when another one reads the history or closes while it does. Call once, in `init`. @param {Context} cx */
export function shareJobs(cx) {
  let drawn = store.version;
  cx.timer.every(PACE, (cx) => {
    if (all().some(isLive)) watchJobs(cx);
    if (drawn === store.version) return;
    drawn = store.version;
    cx.notify();
  });
}

const all = () => [...store.saved.filter(({ id }) => !store.sent.has(id)), ...store.sent.values()].sort((a, b) => a.at - b.at);
/** @param {Session} a @param {Session} b */
const isSame = (a, b) => a.profile === b.profile && a.id === b.id;

/** The pages of a session, oldest first. @param {Session} session */
export const pageJobs = (session) => all().filter((job) => job.kind === "page" && isSame(job.session, session));

/** @param {Visual} visual @returns {About} */
const aboutVisual = ({ set, place, when, label, at }) => ({ set, place, when, label, at });

/** The questions about a visual, oldest first. @param {Visual} visual */
export const questionsOf = (visual) => all().filter(({ kind, session, visual: about }) => kind === "question" && isSame(session, visual.owner.session)
  && about.when === visual.when && about.label === visual.label && about.at === visual.at);

/** Why the history could not be read, or "". */
export const jobsError = () => store.error;

/** Work that goes on when the large view closes. Herdr then drops all that this copy of the mod waits for, also in a task
 * with no owner, so the panel does it. What it changes shows with the next look of `follow`. @param {() => Promise<void>} work @param {Context} cx */
function outlive(work, cx) {
  if (!props()?.overlay) return cx.spawn(work, { owner: null });
  store.work.push(work);
  run("workbench-visuals.work");
}

/** The panel does what the large view gave it. @param {Context} cx */
export function doWork(cx) {
  for (const work of store.work.splice(0)) cx.spawn(work, { owner: null });
}

/** @param {Request} request @param {Context} cx */
export function start(request, cx) {
  const at = Date.now(), id = entryId(at);
  /** @type {Job} */
  const job = { ...request, id, at, state: "queued" };
  store.sent.set(id, job);
  /** @type {() => void} */
  let started;
  store.starting.set(id, new Promise((resolve) => { started = resolve; }));
  outlive(async () => {
    try {
      await helper("list"); // it makes the folder
      await writeTextFile(`${folder()}/${id}.json`, JSON.stringify({ ...request, state: "queued" }), null);
      await helper("run", id);
    } catch (e) {
      store.sent.set(id, { ...job, state: "failed", error: message(e) });
      store.failed = true;
    }
    store.starting.delete(id);
    started();
  }, cx);
  watchJobs(cx); // a window that does not show draws nothing, so do not wait for `render`
  changed(cx);
}

/** @param {string} question @param {Visual} visual @param {Context} cx */
export function askAbout(question, visual, cx) {
  const { profile, id } = visual.owner.session;
  start({ kind: "question", prompt: question, session: { profile, id }, visual: aboutVisual(visual) }, cx);
}

/** @param {string} id @param {Context} cx */
export function stop(id, cx) {
  if (store.stopping.has(id)) return;
  store.stopping.add(id);
  changed(cx);
  outlive(async () => {
    try {
      await store.starting.get(id);
      await helper("stop", id);
    } catch { // so that the user can try again
      store.stopping.delete(id);
      store.failed = true;
    }
  }, cx);
}
