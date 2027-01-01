// The removal of an account: what stands in the way, the answer of the user, and the removals that run. One goes on when
// the dialog closes, and holds a lock until its end, for which every other window waits.
import { notify, panes, run, spaces, terminals } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { sessionName } from "../../../shared/sessions/live/place.js";
import { accountName } from "../../../shared/tools.js";
import { outlive } from "../../../shared/window/outlive.js";
import { sentence } from "../../../shared/words.js";
import { readRemoval, removalEnded, removeAccount } from "../data/accounts.js";
import { choices, removedText } from "../model/removal.js";
import { keyOf } from "../model/rows.js";
import { Answers } from "./answers.js";

/** @import { Context } from "gpui-kit" */
/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { Choice, Facts, RemovalAnswer, User } from "../model/removal.js" */
/** @import { Accounts } from "./accounts.js" */
/** `facts` is null while Workbench reads them. @typedef {{a: Account, facts: Facts | null, error: string}} Step */
/**
 * `ended`: a removal ended, and `shown` says if its step waits for that. `kept`: its history goes under its tool with the next read.
 * @typedef {{ focus: () => void, close: () => void, back: (cx: Context) => void, ended: (shown: boolean, cx: Context) => void, kept: (tool: string) => void }} Dialog
 */

/** Adds the session of each program that a pane shows. @param {User[]} users @returns {User[]} */
function withSessions(users) {
  const all = panes(), terms = terminals();
  return users.map((user) => {
    const address = terms.find((term) => !term.machine && term.foreground?.pid === user.pid)?.address, pane = address && all.find((p) => p.terminal === address);
    return pane ? { ...user, title: sessionName(pane, spaces(), all).title, pane: pane.pane } : user;
  });
}

/** @extends {Answers<Choice>} */
export class Removal extends Answers {
  /** @type {Step | null} */
  step = null;
  /** The keys of the accounts whose removal runs. @type {Set<string>} */
  running = new Set();

  /** @param {Accounts} accounts @param {Dialog} dialog */
  constructor(accounts, dialog) {
    super(dialog.focus);
    this.accounts = accounts;
    this.dialog = dialog;
  }

  leave() {
    this.step = null;
  }

  /** @param {Account} a */
  runs(a) {
    return this.running.has(keyOf(a));
  }

  /** Whether no tool may start, because it would have the account open. */
  get busy() {
    return Boolean(this.step) || this.running.size > 0;
  }

  /** @param {Account} a @param {Context} cx */
  open(a, cx) {
    /** @type {Step} */
    const step = { a, facts: null, error: "" };
    [this.step, this.at] = [step, 0];
    cx.notify();
    cx.spawn(async (cx) => {
      // The question for the usage would show as a program that has the account open.
      await this.accounts.probeOf(a);
      if (this.step !== step) return;
      try {
        const facts = await readRemoval(a.id);
        step.facts = { ...facts, users: withSessions(facts.users) };
      } catch (e) {
        step.error = errorText(e);
        await this.accounts.load(cx); // another window or a terminal can have removed it
      }
      cx.notify();
    });
  }

  /** None while the removal runs. */
  choices() {
    const { a, facts, error } = this.step;
    return this.runs(a) ? [] : choices(a.tool, facts, error);
  }

  /** @param {Choice} choice @param {Context} cx */
  answer({ act, pane }, cx) {
    const { step, dialog } = this;
    if (act === "cancel") dialog.back(cx);
    else if (act === "show") {
      dialog.close();
      run("pane.focus", { pane });
    }
    else if (act === "again") this.open(step.a, cx);
    else if (!this.runs(step.a)) cx.spawn((cx) => this.remove(step, act, cx));
  }

  /** @param {Step} step @param {RemovalAnswer} answer @param {Context} cx */
  async remove(step, answer, cx) {
    const { a } = step, key = keyOf(a), account = accountName(a.tool, a.id);
    this.running.add(key);
    cx.notify();
    let error = "";
    try {
      const warning = await outlive(cx, () => removeAccount(a.id, answer, step.facts.seen));
      run(`workbench-spaces.forget:${a.id}`); // it keeps the sessions that were closed last
      notify({ level: warning ? "warning" : "success", title: `${account} is removed`, body: removedText(a.tool, answer, warning) });
    } catch (e) {
      error = errorText(e);
      if (this.step !== step) notify({ level: "error", title: `Cannot remove ${account}`, body: sentence(error) }); // else the step says it
    }
    if (answer === "keep" && !error) this.dialog.kept(a.tool);
    await this.accounts.load(cx);
    this.running.delete(key);
    const shown = this.step === step;
    if (error && shown) [step.error, this.at] = [error, 0];
    else this.dialog.ended(shown, cx);
    cx.notify();
  }

  /** Shows the removals that an earlier dialog started until they end. The wait for one that stopped ends at once. @param {Context} cx */
  async awaitEarlier(cx) {
    const earlier = (this.accounts.list ?? []).filter((a) => a.status === "removing" && !this.runs(a));
    if (!earlier.length) return;
    for (const a of earlier) this.running.add(keyOf(a));
    await Promise.allSettled(earlier.map((a) => removalEnded(a.id)));
    await this.accounts.load(cx);
    for (const a of earlier) this.running.delete(keyOf(a));
    cx.notify();
  }
}
