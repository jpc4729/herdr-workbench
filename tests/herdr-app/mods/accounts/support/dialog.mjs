// The Accounts dialog over a fake accounts.py, with the keyboard, the pointer and what a screen reader says.
import assert from "node:assert/strict";
import { all, Copy, fakeHerdr, fakeStorage, find, focusHandle, text } from "../../../support/herdr.mjs";
import { APP, HOME, account, other } from "./accounts.mjs";

export const app = { home: HOME, props: { overlay: "accounts" } };
export const storage = fakeStorage(), CONNECTING = "workbench-accounts.connecting";
fakeHerdr(app, {
  appHome: () => APP, knownAgents: () => app.agents(), closeOverlay: () => { app.dialog.close(); },
  run: (name, args) => { app.commands.push([name, args]); }, notify: (note) => { app.toasts.push(note); },
});
const { default: Accounts } = await import("../../../../../herdr-app/mods/accounts/main.js");

export const settle = async () => { for (let i = 0; i < 40; i++) await null; };
export const plain = (id, saved = Date.now() / 1000, tried = null) => account(id, { account: "me@example.com", saved, tried });
const SCRIPTS = `${APP}/mods/workbench-accounts/scripts`;
/** The program and its arguments, as a terminal starts it. */
export const inTerminal = (...args) => ["/bin/sh", "-c", '"$@" && HERDR_APP_HOME="$0" herdr-app do workbench-spaces.accounts', APP, "/usr/bin/python3", "-ISB", `${SCRIPTS}/accounts.py`, ...args];
export const reply = (value, code = 0, stderr = "") => ({ code, stderr, stdout: value === undefined ? "" : JSON.stringify(value) });

/**
 * `ready` has the accounts that can start, or null for a list that fails, and `others` the state of the rest by ID. `facts` is what a
 * removal says. Each of `on` answers an action in place of the standard, and `status` gives the exit code of a login check.
 */
class Dialog extends Copy {
  calls = [];
  checked = [];

  constructor({ ready = ["claude-default", "claude-work", "codex-default"].map((id) => plain(id)), others = {}, facts = {}, folders = [], on = {}, status = () => 2, connect, agents = async () => [] } = {}) {
    super();
    Object.assign(this, { ready, others, facts, folders, on, status });
    Object.assign(app, { dialog: this, open: true, commands: [], toasts: [], timers: [], keyboard: null, props: { overlay: "accounts", connect }, agents, exec: (...args) => this.exec(...args) });
    this.cx = this.context({
      notify() {}, stop_propagation() {}, focus_handle: () => focusHandle(app), timer: { after: (_ms, fn) => { app.timers.push(fn); }, every: (_ms, fn) => { app.every = fn; } }, spawn: (fn) => fn(),
    });
    this.view = new Accounts();
    this.run(() => this.view.init({}, this.cx));
  }

  close() {
    super.close();
    app.open = false;
    this.view.close();
  }

  async exec(command, [flags, script, action, ...args]) {
    assert.deepEqual([command, flags], ["/usr/bin/python3", "-ISB"], "the dialog starts only its own scripts");
    return this.answer(script, action, args);
  }

  async answer(script, action, args) {
    if (script === `${SCRIPTS}/session.py`) {
      assert.equal(action, "status");
      this.checked.push(args[0]);
      return reply(undefined, await this.status(args[0]));
    }
    assert.equal(script, `${SCRIPTS}/accounts.py`);
    if (action !== "list") this.calls.push([action, ...args].join(" "));
    const own = await this.on[[action, ...args.filter((arg) => arg.startsWith("--"))].join(" ")]?.(this, ...args);
    if (own) return own;
    if (action === "list") return this.ready ? reply([...this.ready.filter(({ id }) => !this.others[id]), ...Object.entries(this.others).map(([id, status]) => other(id, status, 3, `${id}@example.com`))]) : reply(undefined, 1, "workbench: Cannot read the folder");
    if (action === "removal") return reply({ status: this.others[args[0]] ?? "ready", email: "me@example.com", seen: "1 me@example.com", sessions: 3, size: "4 KB", answers: ["keep", "delete"], users: [], ...this.facts });
    return action === "folders" ? reply(this.folders) : reply();
  }

  elements() { return all(this.view.render()); }
  text() { return text(this.view.render()); }
  find(id) { return find(this.view.render(), id); }
  /** What a screen reader says for the chosen row or answer. */
  spoken() { return this.elements().filter((el) => el.$aria_active_descendant).map((el) => el.$accessibility_label).join("|"); }
  /** The element that has the keyboard, by its ID. */
  keyboard() { return this.elements().find((el) => el.$track_focus && el.$track_focus === app.keyboard)?.$id; }
  /** The arguments of the terminals that it opened. */
  terminals() { return app.commands.filter(([name]) => name === "space.new").map(([, { argv }]) => argv); }

  async key(...keys) {
    for (const keystroke of keys) {
      const [key, held] = keystroke.split(" ");
      this.view.render();
      this.run(() => this.view.onKey({ key: key.replace("shift-", ""), keystroke: key, is_held: Boolean(held) }, this.cx));
      await settle();
    }
  }
  /** Down to the row or the answer whose label starts so. */
  async goTo(label) {
    for (let i = 0; i < 30 && !this.spoken().startsWith(label); i++) await this.key("down");
    assert.ok(this.spoken().startsWith(label), `${label} is a row`);
  }
  async click(id) { this.run(() => this.find(id).$on_click({}, this.cx)); await settle(); }
  async type(name) { app.keyboard.set_value(name); this.run(() => app.keyboard.emit("submit", this.cx)); await settle(); }
}

export const opened = (options) => { storage.clear(); return new Dialog(options); };
export async function dialog(options) {
  const d = opened(options);
  await settle();
  return d;
}
/** With what an earlier dialog kept. */
export async function reopened(options) {
  const d = new Dialog(options);
  await settle();
  return d;
}
