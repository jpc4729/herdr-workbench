// The steps of the shown session that the reader gave: the newest ones of each
// reply, and the older ones that the user went to. All copies of this mod share them.
import { request } from "../../shared/search.js";

/** @import { Context, Task } from "gpui-kit" */
/** @import { Agent, Step, Unknown, Work } from "../../shared/checks.js" */
/** @import { Target } from "../../shared/session.js" */
/** `older` counts the steps before these. `views` has the last step that showed each image file. @typedef {{ key: string, steps: Step[], older: number, agents: Agent[], views: Map<string, string> }} StepRecord */
/** @typedef {{ status: "ok", session: Work["session"], steps: Step[], agents: Agent[], cut: { steps: number } }} Page */
/** `text` is null if the record has none, and `cut` if it is only the end. @typedef {{ status: "ok", session: Work["session"], output: { text: string, cut?: boolean } | null }} Output */

const store = {
  version: 0, generation: 0, failed: false,
  /** @type {Work | null} */ work: null,
  /** @type {StepRecord | null} */ record: null,
  /** The running read of older steps. The panel that started it can close, which ends it. @type {Task | null} */ task: null,
};

/** @param {Work["session"]} session @param {string} machine */
const keyOf = ({ tool, profile, id }, machine) => JSON.stringify([machine, tool, profile, id]);

/** The last views win. @param {Step[]} steps */
const viewsOf = (steps) => new Map(steps.flatMap((step) => step.kind === "image" ? [[step.path, step.id]] : []));

/** Put a newer reply after the steps that are known. With a gap between them, only the new ones stay. @param {StepRecord | null} old @param {Work} work @param {string} machine @returns {StepRecord} */
export function merge(old, { session, steps, agents, cut }, machine = "") {
  const key = keyOf(session, machine), known = old?.key === key && steps.length ? old : null;
  const overlap = known ? known.steps.findIndex(({ id }) => id === steps[0].id) : -1;
  const all = overlap > 0 ? [...known.steps.slice(0, overlap), ...steps] : steps, current = new Set(agents.map(({ id }) => id));
  return {
    key, steps: all, older: overlap > 0 ? known.older : cut.steps, views: viewsOf(all),
    // The reply can leave out agents that are at rest.
    agents: [...known?.agents.filter(({ id }) => !current.has(id)) ?? [], ...agents],
  };
}

/** Put a page of older steps before the others. @param {StepRecord} record @param {Page} page @returns {StepRecord} */
export function prepend(record, { steps, agents, cut }) {
  const all = [...steps, ...record.steps], known = new Set(record.agents.map(({ id }) => id));
  return { ...record, steps: all, older: cut.steps, views: viewsOf(all), agents: [...agents.filter(({ id }) => !known.has(id)), ...record.agents] };
}

/** The record with the newest reply, or null without one. @param {Work | Unknown | null} work @param {string} machine */
export function recordOf(work, machine = "") {
  if (work?.status !== "ok") return null;
  if (work !== store.work || keyOf(work.session, machine) !== store.record?.key) {
    const record = merge(store.record, work, machine);
    if (record.key !== store.record?.key) {
      store.generation++;
      store.task = null;
      store.failed = false;
    }
    Object.assign(store, { work, record });
  }
  return store.record;
}

/** Changes when older steps come. */
export const recordVersion = () => store.version;

/** The state of the read of older steps. */
export const olderState = () => store.task && !store.task.is_done() ? "reading" : store.failed ? "failed" : "";

/** Read the page before the known steps, or all pages until one has the step `until`. @param {Target} target @param {Context} cx @param {string} [until] */
export function readOlder({ machine, live }, cx, until = "") {
  if (olderState() === "reading" || !store.record?.older) return;
  const { key } = store.record, { generation } = store;
  if (keyOf(store.work.session, machine) !== key) return;
  store.failed = false;
  store.task = cx.spawn(async (cx) => {
    try {
      do {
        const first = store.record.steps[0].id;
        /** @type {Page | Unknown} */
        const page = await request(machine, { op: "work", live, before: first });
        if (generation !== store.generation) return;
        if (page.status !== "ok" || keyOf(page.session, machine) !== key || !page.steps.length && page.cut.steps) throw Error("no page");
        // A newer reply can have replaced the steps during the read.
        if (store.record.steps[0].id === first) store.record = prepend(store.record, page);
      } while (until && store.record.older && !store.record.steps.some(({ id }) => id === until));
    } catch {
      if (generation !== store.generation) return;
      store.failed = true;
    }
    store.task = null;
    store.version++;
    cx.notify();
  });
}

/** The output of a step, or null if the record cannot give it. @param {Target} target @param {string} key of the record @param {string} id @returns {Promise<Output | null>} */
export async function readOutput({ machine, live }, key, id) {
  try {
    /** @type {Output | Unknown} */
    const reply = await request(machine, { op: "work", live, output: id });
    return reply.status === "ok" && keyOf(reply.session, machine) === key ? reply : null;
  } catch { return null; }
}
