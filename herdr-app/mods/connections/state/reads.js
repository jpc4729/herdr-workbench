// What the panel knows of the shown folder: the servers of each account and of the repository, and the services that the
// repository uses through a CLI. connections.py reads the files, and starts no MCP server for it.
import { home, spaces } from "herdr";
import { shownTerminal } from "../../../shared/window/last-terminal.js";
import { machineOf } from "../../../shared/paths.js";
import { ask } from "../data/connections.js";
import { groups } from "../model/services.js";

/** @import { Context } from "gpui-kit" */
/** @import { Connections, Failure, Group } from "../model/server.js" */
/** The accounts of the service CLIs of a repository. `asked` has the services that were asked. @typedef {{ at: number, busy: boolean, asked: string[], found: Record<string, { account: string, note: string }> }} Who */
/** An answer. `moved`: it is of another folder than the last one, and `changed`: it says something else. @typedef {{ moved: boolean, changed: boolean, began: number }} Arrived */

export const TICK = 500;
const POLL = 10_000; // for changes of the files, as Rules & skills does
export const FRESH = 600_000; // of a check, of the account of a service, and before a website is asked again

/** The folder of the shown terminal, and the other computer that it is on. */
export function shownFolder() {
  const pane = shownTerminal()?.pane, on = pane ? machineOf(pane.terminal) : spaces().find(({ active }) => active)?.machine; // a new tab opens there
  return { folder: pane?.cwd ?? home(), machine: on ?? "" };
}

export class Reads {
  /** The answer is for this folder. */
  folder = "";
  at = 0;
  /** @type {Connections | null} */
  found = null;
  /** Why the last read failed. @type {Failure | null} */
  error = null;
  /** When something made the answer old. A read that began before it does not count. */
  expired = 0;
  reading = false;
  /** Herdr stops a render after 50 ms, which a long list needs, so they stay until another answer. @type {Group[] | null} */
  made = null;
  /** The signed-in account of each service CLI, by repository. @type {Map<string, Who>} */
  signedIn = new Map();

  /** @param {(what: Arrived, cx: Context) => void} arrived */
  constructor(arrived) {
    this.arrived = arrived;
  }

  /** The top of the repository of the folder. */
  get root() {
    return this.found?.repo.root ?? "";
  }

  get accounts() {
    return this.found?.accounts ?? [];
  }

  /** Whether the answer is of the shown folder. */
  get here() {
    const { folder, machine } = shownFolder();
    return !machine && folder === this.folder;
  }

  /** Each service once. */
  groups() {
    return this.made ??= this.found ? groups(this.found) : [];
  }

  /** Read again if the folder changed or the answer is old. Call it while the panel shows. @param {Context} cx */
  follow(cx) {
    const { folder, machine } = shownFolder();
    if (this.reading || machine) return;
    if (folder !== this.folder || Date.now() - this.at >= POLL) this.read(folder, cx);
    else this.askWho(cx);
  }

  /** The files or the saved sign-ins can be different now, so the next tick reads them again. */
  expire() {
    this.at = 0;
    this.expired = Date.now();
  }

  /** @param {string} folder @param {Context} cx */
  read(folder, cx) {
    this.reading = true;
    const began = Date.now();
    cx.spawn(async (cx) => {
      /** @type {Connections | null} */
      let found = null;
      /** @type {Failure | null} */
      let error = null;
      try { found = await ask(["list", folder]); }
      catch (e) { error = /** @type {Failure} */ (e); }
      this.reading = false;
      const now = shownFolder();
      if (now.machine || now.folder !== folder) return; // the user left it
      const moved = this.folder !== folder, old = moved ? null : this.found, before = JSON.stringify([old, this.error?.message]);
      // One failed read says nothing about the servers, so the last list of this folder stays below the error.
      Object.assign(this, { folder, at: began < this.expired ? 0 : Date.now(), found: found ?? old, error });
      const changed = moved || before !== JSON.stringify([this.found, error?.message]);
      if (changed) this.made = null;
      this.arrived({ moved, changed, began: found ? began : 0 }, cx);
    });
  }

  /** Ask each service CLI of the repository for its account. @param {Context} cx @param {boolean} [again] also if the answer is new */
  askWho(cx, again = false) {
    const { found, root } = this, last = this.signedIn.get(root), asked = found?.repo.services.map(({ id }) => id) ?? [];
    if (!asked.length || last?.busy || !again && last && Date.now() - last.at < FRESH && asked.every((id) => last.asked.includes(id))) return;
    /** @type {Who} */
    const now = { at: Date.now(), busy: true, asked, found: last && !again ? last.found : {} };
    for (const [other, { at }] of this.signedIn) if (now.at - at > FRESH) this.signedIn.delete(other);
    this.signedIn.set(root, now);
    cx.notify();
    cx.spawn(async (cx) => {
      try { now.found = await ask(["services", root], 180_000); }
      catch { /* The rows say that the account is not known. */ }
      now.busy = false;
      cx.notify();
    });
  }
}
