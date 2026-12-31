// The changes of a server. The panel asks before one that takes something away, a sign-in opens a terminal, and
// workbench-mcp.py makes the others with the command of the tool.
import { notify, run, window } from "herdr";
import { askFirst } from "../../../shared/window/ask.js";
import { errorMessage } from "../../../shared/errors.js";
import { panelShown } from "../../../shared/window/layout/panels.js";
import { LONG_WAIT } from "./checks.js";
import { actions, cannot, inFile, question, waits, who } from "../model.js";
import { TICK, ask, helper, shownFolder } from "./reads.js";

/** @import { Context } from "gpui-kit" */
/** @import { TextButton } from "../../../shared/ui/controls/button.js" */
/** @import { Act, Action, Place } from "../model.js" */
/** @import ConnectionsPanel from "../main.js" */

const YES = "change:"; // begins the command that the yes of a question runs
const NOTHING = { id: "", title: "", text: "", at: 0 };

export class Changes {
  /** The row of the change that runs, or "". */
  busy = "";
  /** Why the last change failed, and at which row. */
  failed = NOTHING;

  /** @param {ConnectionsPanel} panel */
  constructor(panel) {
    this.panel = panel;
  }

  /** The error is from before another view or another answer. */
  clear() {
    this.failed = NOTHING;
  }

  /** The files changed after that error. */
  clearOld() {
    if (Date.now() - this.failed.at > TICK * 4) this.clear();
  }

  /** @param {Place} place @param {Action} action @returns {TextButton} */
  button(place, { act, text, about }) {
    return { id: `${act}-${place.id}`, text, about, off: Boolean(this.busy), press: (cx) => this.press(place, act, cx) };
  }

  /** The sign-in, if the server waits for it. One that does not connect has another problem. @param {Place} place @returns {TextButton | undefined} */
  login(place) {
    const { account, server } = place, checked = this.panel.checks.state(place);
    if (!this.panel.checks.wants(place) || checked === "failed" || waits(server, checked)) return undefined;
    const login = actions(server, who(account), checked).find(({ act }) => act === "login");
    return login && { ...this.button(place, login), kind: "primary" };
  }

  /** @param {Place} place @param {Act} act @param {Context} cx */
  press(place, act, cx) {
    if (this.busy) return;
    this.clear();
    const { account, server } = place, { folder } = this.panel.reads, asked = question(act, server, who(account));
    if (act === "login") this.inTerminal(`Sign in · ${server.name}`, [account, folder, act, server.name, server.scope, server.source]);
    else if (asked) askFirst({ ...asked, command: { name: `workbench-connections.${YES}${JSON.stringify([folder, act, place.id])}` } });
    else this.make(place, act, cx);
    cx.notify();
  }

  /** The user said yes to a question. The files can have changed since. @param {string} command @param {Context} cx */
  answered(command, cx) {
    if (!command.startsWith(YES) || this.busy) return;
    /** @type {[string, "remove" | "logout", string]} */
    const [folder, act, id] = JSON.parse(command.slice(YES.length)), { panel } = this, place = folder === panel.reads.folder && this.placeOf(id);
    if (!place) return notify({ level: "error", title: "Cannot make the change", body: "This server is not in the list any more." });
    panel.lines.choose(id === panel.page ? `about-${id}` : id); // the button can go away, and this row stays
    this.make(place, act, cx);
  }

  /** @param {string} id @returns {Place | undefined} */
  placeOf(id) {
    const { reads } = this.panel, groups = reads.groups(), ofFile = groups.find(({ key, file }) => file && key === id);
    return ofFile ? inFile(ofFile, reads.accounts) : groups.flatMap(({ places }) => places).find((place) => place.id === id);
  }

  /** @param {Place} place @param {Exclude<Act, "login">} act @param {Context} cx */
  make({ id, account, server }, act, cx) {
    this.start(id, cannot(act, server.name), [account, this.panel.reads.folder, act, server.name, server.scope, server.source], cx);
  }

  /** The user signs in with the browser, and the tool can ask for more. A tab keeps this panel beside it. @param {string} name @param {string[]} args */
  inTerminal(name, args) {
    this.panel.checks.forget(args[0], args[3]); // a check from before the sign-in would hide its result
    run("tab.new", { name, folder: this.panel.reads.folder, argv: ["python3", "-I", helper(), "terminal", ...args] });
  }

  /** Whether the user sees the row or the form of a change. No read runs during a change, so the answer can be of another folder than the shown one. @param {string} id */
  onScreen(id) {
    const { form, page, reads } = this.panel, { folder, machine } = shownFolder();
    if (machine || folder !== reads.folder || window()?.visible === false || !panelShown("connections")) return false;
    const group = reads.groups().find(({ key }) => key === page);
    return id === "add" ? form.open : !form.open && Boolean(group && (group.key === id || group.places.some((place) => place.id === id)));
  }

  /** @param {string} id the row of the change, or "add" for the form @param {string} title what to say if it fails @param {string[]} args @param {Context} cx */
  start(id, title, args, cx) {
    const { panel } = this, { reads } = panel, { folder } = reads;
    this.busy = id;
    cx.notify();
    cx.spawn(async (cx) => {
      let text = "";
      try { await ask(["change", ...args], LONG_WAIT); }
      catch (e) { text = errorMessage(e); }
      this.busy = "";
      panel.checks.forget(args[0], args[3]);
      const seen = !reads.closed && folder === reads.folder && this.onScreen(id);
      if (text && !seen) notify({ level: "error", title, body: text });
      reads.expire();
      if (reads.closed) return;
      if (id === "add") panel.added(text ? { title, text } : null, cx);
      else if (seen && text) this.failed = { id, title, text, at: Date.now() };
      panel.follow(cx);
      cx.notify();
    });
  }
}
