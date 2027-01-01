// What the shown session loads, or a new session of another tool that the user looks at. The switches change only what Workbench adds.
import { home } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { shownTerminal } from "../../../shared/window/last-terminal.js";
import { targetOf } from "../../../shared/sessions/live/target.js";
import { machineOf } from "../../../shared/paths.js";
import { TOOL_OF } from "../../../shared/tools.js";
import { openFile } from "../../../shared/window/files/open.js";
import { changeSetup, readSources } from "../data/sources.js";
import { POLL, isLoaded, switchArgs } from "../model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Group, Item, Sources } from "../model.js" */
/** What the list is for. `tool` is "" with no agent in the terminal, and `pid` 0 for a new session. `key` has all of it. @typedef {{ tool: string, folder: string, pid: number, machine: string, name: string, key: string }} Target */
/** The last answer for `key`. `failed` says what did not work, `why` the reason, and `again` that it was the read. @typedef {{ key: string, sources: Sources | null, failed: string, why: string, again: boolean }} Result */

/** @param {Omit<Target, "key">} target @returns {Target} */
const keyed = (target) => ({ ...target, key: Object.values(target).join("\n") });

/** The session of the shown terminal. */
function shownSession() {
  const shown = shownTerminal();
  if (!shown) return keyed({ tool: "", folder: home(), pid: 0, machine: "", name: "" });
  const { pane, name } = shown, live = targetOf(pane, name)?.live, tool = TOOL_OF[live?.tool] ?? "";
  return keyed({ tool, folder: pane.cwd, pid: tool ? live.pid : 0, machine: machineOf(pane.terminal), name });
}

export class SessionSources {
  /** The tool that the user chose, until another session shows. */
  chosen = "";
  /** The session of that choice. */
  session = "";
  /** The groups that the user opened or closed. @type {Map<string, boolean>} */
  folds = new Map();
  /** @type {Result} */
  result = { key: "", sources: null, failed: "", why: "", again: false };
  /** When the last read or change ended. */
  at = 0;
  reading = false;
  busy = false; // the setup changes now

  /** @param {(cx: Context) => void} changed the setup changed, so read again */
  constructor(changed) {
    this.changed = changed;
  }

  /** The shown session, or a new session of the tool that the user chose. */
  target() {
    const shown = shownSession(), session = `${shown.tool} ${shown.pid} ${shown.folder}`;
    if (session !== this.session) Object.assign(this, { session, chosen: "" });
    const tool = this.chosen || shown.tool || "claude", { key: _, ...others } = shown;
    return tool === shown.tool ? shown : keyed({ ...others, tool, pid: 0 });
  }

  /** @param {string} tool */
  choose(tool) {
    this.chosen = tool;
  }

  /** Read again if the target changed or the answer is old. @param {Target} target @param {Context} cx */
  follow(target, cx) {
    if (this.reading || this.busy || target.machine || target.key === this.result.key && Date.now() - this.at < POLL) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      /** @type {Result} */
      const found = { key: target.key, sources: null, failed: "", why: "", again: false }, old = this.result;
      try { found.sources = await readSources(target); }
      catch (e) { Object.assign(found, { failed: "Cannot read the rules and skills", why: errorMessage(e), again: true }); }
      Object.assign(this, { reading: false, result: found, at: Date.now() });
      if (JSON.stringify(old) !== JSON.stringify(found)) cx.notify();
    });
  }

  forget() {
    this.result = { ...this.result, key: "" };
  }

  /** @param {string[]} args @param {string} failed @param {Context} cx */
  setup(args, failed, cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let why = "";
      try { await changeSetup(args); }
      catch (e) { why = errorMessage(e); }
      this.busy = false;
      this.at = why ? Date.now() : 0;
      if (why) this.result = { ...this.result, failed, why, again: false };
      this.changed(cx);
      cx.notify();
    });
  }

  /** @param {Context} cx */
  build(cx) {
    this.setup(["build"], "Cannot build the setup", cx);
  }

  /** @param {Item} item @param {Context} cx */
  turn(item, cx) {
    this.setup(switchArgs(item), `Cannot turn ${item.name} ${item.on ? "off" : "on"}`, cx);
  }

  /** What the session does not have starts folded. @param {Group} group */
  isFolded(group) {
    return this.folds.get(group.id) ?? !isLoaded(this.result.sources, group);
  }

  /** @param {Group} group @param {boolean} folded @param {Context} cx */
  fold({ id }, folded, cx) {
    this.folds.set(id, folded);
    cx.notify();
  }

  /** @param {Item} item @param {Context} cx */
  open({ source }, cx) {
    cx.spawn((cx) => openFile({ path: source }, cx));
  }
}
