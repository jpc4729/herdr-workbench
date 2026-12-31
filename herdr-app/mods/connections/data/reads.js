// What the panel knows of the shown folder: the servers of each account and of the repository, and the services that the
// repository uses through a CLI. workbench-mcp.py reads the files, and starts no MCP server for it.
import { appHome, exec, home, spaces } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { helperPath } from "../../../shared/paths.js";
import { shownTerminal } from "../../../shared/sessions/live/last-terminal.js";
import { serviceOf } from "../brands.js";
import { groups } from "../model.js";

/** @import { Context } from "gpui-kit" */
/** @import { Connections, Group } from "../model.js" */
/** The accounts of the service CLIs of a repository. `asked` has the services that were asked. @typedef {{ at: number, busy: boolean, asked: string[], found: Record<string, { account: string, note: string }> }} Who */
/** An answer. `moved`: it is of another folder than the last one, and `changed`: it says something else. @typedef {{ moved: boolean, changed: boolean, began: number }} Arrived */

export const TICK = 500;
const POLL = 10_000; // for changes of the files, as Rules & skills does
export const FRESH = 600_000; // of a check, of the account of a service, and before a website is asked again

export const helper = () => helperPath(appHome(), "mcp");

/** @param {string[]} args @param {number} [timeout] */
export async function ask(args, timeout = 30_000) {
  const r = await exec("python3", ["-I", helper(), ...args], { timeout });
  if (r.code !== 0) throw Error(errorMessage(r.stderr.trim().split("\n").at(-1) || "The program ended with an error and gave no reason."));
  return JSON.parse(r.stdout);
}

/** The folder of the shown terminal, and the other computer that it is on. */
export function shownFolder() {
  const pane = shownTerminal()?.pane, on = pane ? pane.terminal.split("/").slice(0, -1)[0] : spaces().find(({ active }) => active)?.machine; // a new tab opens there
  return { folder: pane?.cwd ?? home(), machine: on ?? "" };
}

export class Reads {
  /** The answer is for this folder. */
  folder = "";
  at = 0;
  /** @type {Connections | null} */
  found = null;
  error = "";
  /** When something made the answer old. A read that began before it does not count. */
  expired = 0;
  reading = false;
  closed = false;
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

  /** Each service once. */
  groups() {
    return this.made ??= this.found ? groups(this.found, serviceOf) : [];
  }

  /** Read again if the folder changed or the answer is old. @param {Context} cx */
  follow(cx) {
    if (this.reading) return;
    const { folder, machine } = shownFolder();
    if (machine || folder === this.folder && Date.now() - this.at < POLL) return;
    this.read(folder, cx);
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
      let found = null, error = "";
      try { found = await ask(["list", folder]); }
      catch (e) { error = errorMessage(e); }
      this.reading = false;
      if (this.closed) return;
      const moved = this.folder !== folder, old = moved ? null : this.found, before = JSON.stringify([old, this.error]);
      // One failed read says nothing about the servers, so the last list of this folder stays below the error.
      Object.assign(this, { folder, at: began < this.expired ? 0 : Date.now(), found: found ?? old, error });
      const changed = moved || before !== JSON.stringify([this.found, error]);
      if (changed) this.made = null;
      this.arrived({ moved, changed, began: found ? began : 0 }, cx);
      this.askWho(cx);
    });
  }

  /** Ask each service CLI of the repository for its account. @param {Context} cx @param {boolean} [again] also if the answer is new */
  askWho(cx, again = false) {
    const { found, root } = this, last = this.signedIn.get(root), asked = found?.repo.services.map(({ id }) => id) ?? [];
    if (!asked.length || last?.busy || !again && last && Date.now() - last.at < FRESH && asked.every((id) => last.asked.includes(id))) return;
    /** @type {Who} */
    const now = { at: Date.now(), busy: true, asked, found: last && !again ? last.found : {} };
    this.signedIn.set(root, now);
    cx.notify();
    cx.spawn(async (cx) => {
      try { now.found = await ask(["services", root], 180_000); }
      catch { /* The rows say that the account is not known. */ }
      now.busy = false;
      if (!this.closed) cx.notify();
    });
  }
}
