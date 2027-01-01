// The changes of a server. The panel asks before one that takes something away, a sign-in opens a terminal, and
// connections.py makes the others with the command of the tool.
import { notify, run, window } from "herdr";
import { askFirst } from "../../../shared/window/ask.js";
import { panelShown } from "../../../shared/window/layout/panels.js";
import { LONG_WAIT, ask, terminalArgv } from "../data/connections.js";
import { nameOf } from "../../../shared/tools.js";
import { actions, cannot, inFile, question, waits } from "../model/server.js";
import { groups } from "../model/services.js";
import { TICK } from "./reads.js";

/** @import { Context } from "gpui-kit" */
/** @import { TextButton } from "../../../shared/ui/controls/button.js" */
/** @import { Act, Action, Connections, Failure, Place } from "../model/server.js" */
/** @import { Checks } from "./checks.js" */
/** @import { Reads } from "./reads.js" */
/**
 * `shown` is the service whose page shows, or "add" for the form. `stay`: the button of a row can go away, and the row stays.
 * `added`: the server of the form is there, or why it is not. `after`: a change ended, so the files are new.
 * @typedef {{ shown: () => string, stay: (id: string) => void, added: (failed: { title: string, error: Failure } | null, cx: Context) => void, after: (cx: Context) => void }} Panel
 */

const YES = "change:"; // begins the command that the yes of a question runs
/** What the user says yes to: each option in the file, the whole address, and who shares the sign-in. @param {Place | undefined} place */
const stampOf = (place) => place && JSON.stringify([place.server.version, place.server.link, place.server.shared]);

export class Changes {
  /** The row of the change that runs, or "". */
  busy = "";
  /** Why the last change failed, and at which row. @type {{ id: string, title: string, error: Failure, at: number } | null} */
  failed = null;

  /** @param {Reads} reads @param {Checks} checks @param {Panel} panel */
  constructor(reads, checks, panel) {
    this.reads = reads;
    this.checks = checks;
    this.panel = panel;
  }

  /** The error is from before another view or another answer. */
  clear() {
    this.failed = null;
  }

  /** The files changed after that error. */
  clearOld() {
    if (this.failed && Date.now() - this.failed.at > TICK * 4) this.clear();
  }

  /** @param {Place} place @param {Action} action @returns {TextButton} */
  button(place, { act, text, about }) {
    return { id: `${act}-${place.id}`, text, about, off: Boolean(this.busy), press: (cx) => this.press(place, act, cx) };
  }

  /** The sign-in, if the server waits for it. One that does not connect has another problem. @param {Place} place @returns {TextButton | undefined} */
  login(place) {
    const { account, server } = place, checked = this.checks.state(place);
    if (!this.checks.wants(place) || checked === "failed" || waits(server, checked)) return undefined;
    const login = actions(server, nameOf(account), checked).find(({ act }) => act === "login");
    return login && { ...this.button(place, login), kind: "primary" };
  }

  /** @param {Place} place @param {Act} act @param {Context} cx */
  press(place, act, cx) {
    if (this.busy) return;
    this.clear();
    const { account, server } = place, { folder } = this.reads, asked = question(act, server, nameOf(account));
    if (act === "login") this.inTerminal(`Sign in · ${server.name}`, [account, folder, act, server.name, server.scope, server.source]);
    else if (asked) askFirst({ ...asked, command: { name: `workbench-connections.${YES}${JSON.stringify([folder, act, place.id, stampOf(place)])}` } });
    else this.make(place, act, cx);
    cx.notify();
  }

  /** The user said yes to a question. The files can have changed since, also after the last read. @param {string} command @param {Context} cx */
  answered(command, cx) {
    if (!command.startsWith(YES)) return;
    /** @type {[string, "remove" | "logout", string, string]} */
    const [folder, act, id, stamp] = JSON.parse(command.slice(YES.length)), place = folder === this.reads.folder && this.placeOf(id);
    if (!place || this.busy) return notify({ level: "error", title: "Cannot make the change", body: place ? "Another change runs. Try again after it." : "This server is not in the list any more." });
    this.panel.stay(id);
    this.make(place, act, cx, async () => {
      if (stampOf(this.placeOf(id, await ask(["list", folder]))) !== stamp) throw Error("This server changed after the question. Look at it, then try again.");
    });
  }

  /** @param {string} id @param {Connections | null} [found] @returns {Place | undefined} */
  placeOf(id, found = this.reads.found) {
    const all = found ? groups(found) : [], ofFile = all.find(({ key, file }) => file && key === id);
    return ofFile ? inFile(ofFile, found.accounts) : all.flatMap(({ places }) => places).find((place) => place.id === id);
  }

  /** @param {Place} place @param {Exclude<Act, "login">} act @param {Context} cx @param {() => Promise<void>} [check] throws if the change is not wanted now */
  make({ id, account, server }, act, cx, check) {
    this.start(id, cannot(act, server.name), [account, this.reads.folder, act, server.name, server.scope, server.source], cx, check);
  }

  /** The user signs in with the browser, and the tool can ask for more. A tab keeps this panel beside it. @param {string} name @param {string[]} args */
  inTerminal(name, args) {
    this.checks.forget(args[0], args[3]); // a check from before the sign-in would hide its result
    run("tab.new", { name, folder: this.reads.folder, argv: terminalArgv(...args) });
  }

  /** Whether the user sees the row or the form of a change. No read runs during a change, so the answer can be of another folder than the shown one. @param {string} id */
  onScreen(id) {
    const { reads } = this, shown = this.panel.shown();
    if (!reads.here || window()?.visible === false || !panelShown("connections")) return false;
    return shown === id || Boolean(reads.groups().find(({ key }) => key === shown)?.places.some((place) => place.id === id));
  }

  /** @param {string} id the row of the change, or "add" for the form @param {string} title what to say if it fails @param {string[]} args @param {Context} cx @param {() => Promise<void>} [check] */
  start(id, title, args, cx, check) {
    const { panel, reads } = this, { folder } = reads;
    this.busy = id;
    cx.notify();
    cx.spawn(async (cx) => {
      /** @type {Failure | null} */
      let error = null;
      try {
        await check?.();
        await ask(["change", ...args], LONG_WAIT);
      } catch (e) { error = /** @type {Failure} */ (e); }
      this.busy = "";
      this.checks.forget(args[0], args[3]);
      const seen = folder === reads.folder && this.onScreen(id);
      if (error && !seen) notify({ level: "error", title, body: error.message });
      reads.expire();
      if (id === "add") panel.added(error && { title, error }, cx);
      else if (seen && error) this.failed = { id, title, error, at: Date.now() };
      panel.after(cx);
      cx.notify();
    });
  }
}
