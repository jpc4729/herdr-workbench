// The step that removes an account: what stands in the way or the question, the answers, and the removal itself. It goes
// on when the dialog closes, and holds a lock until its end, for which every other window waits.
import { h_flex, v_flex } from "gpui-base";
import { div } from "gpui-kit";
import { notify, panes, run, spaces, terminals } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { sessionName } from "../../../shared/sessions/live/place.js";
import { accountName } from "../../../shared/tools.js";
import { dialogTitle } from "../../../shared/ui/layout/dialog.js";
import { ICON, icon } from "../../../shared/ui/icon.js";
import { SMALL, faint } from "../../../shared/ui/look.js";
import { stateNote } from "../../../shared/ui/layout/state.js";
import { sentence } from "../../../shared/words.js";
import { toolLogo } from "./logo.js";
import { historyLine, keyOf } from "../model.js";
import { choices, openPrograms, removalText } from "../removal.js";
import { readRemoval, removalEnded, removeAccount } from "../workbench.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Account } from "../../../shared/sessions/accounts.js" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Choice, RemovalFacts, User } from "../removal.js" */
/** @typedef {import("../main.js").default} Accounts */
/** `facts` is null while Workbench reads them, with the `users` that they name. `at` is the chosen answer. @typedef {{a: Account, facts: RemovalFacts | null, users: User[], error: string | null, at: number}} Step */

/** The programs that have the account open, with the session of each one in a pane. @param {RemovalFacts} facts @returns {User[]} */
function openSessions({ users }) {
  const all = panes(), terms = terminals();
  return openPrograms(users).map((program) => {
    const address = terms.find((term) => term.foreground?.pid === program.pid)?.address, pane = address && all.find((p) => p.terminal === address);
    return pane ? { ...program, title: sessionName(pane, spaces(), all).title, pane: pane.pane } : program;
  });
}

export class RemoveStep {
  /** @type {Step | null} */
  step = null;
  /** The keys of the accounts whose removal runs. @type {Set<string>} */
  running = new Set();

  /** @param {Accounts} dialog */
  constructor(dialog) {
    this.dialog = dialog;
  }

  /** @param {Account} a */
  runs(a) {
    return this.running.has(keyOf(a));
  }

  /** The step of `a`. It has no answers until Workbench has read the account. @param {Account} a @param {Context} cx */
  open(a, cx) {
    /** @type {Step} */
    const step = { a, facts: null, users: [], error: null, at: 0 };
    this.step = step;
    cx.notify();
    cx.spawn(async (cx) => {
      // A probe of the account would show as a program that has it open.
      await this.dialog.probeOf(a);
      if (this.step !== step) return;
      try {
        step.facts = await readRemoval(a.id);
        step.users = openSessions(step.facts);
      } catch (e) {
        step.error = errorText(e);
        // Another window or a terminal can have removed it.
        await this.dialog.load(cx);
      }
      cx.notify();
    });
  }

  close() {
    this.step = null;
  }

  /** The answers of the step, none while its removal runs. */
  answers() {
    const { a, facts, users, error } = this.step;
    return this.runs(a) ? [] : choices(facts, error, users);
  }

  /** @param {Choice} choice @param {Context} cx */
  answer({ act, pane }, cx) {
    const { step } = this;
    if (act === "cancel") this.dialog.back(cx);
    else if (act === "show") {
      this.dialog.close();
      run("pane.focus", { pane });
    }
    else if (act === "again") this.open(step.a, cx);
    else if (!this.runs(step.a)) this.remove(step, act, cx);
  }

  /** @param {Step} step @param {Choice["act"]} act @param {Context} cx */
  remove(step, act, cx) {
    const { a, facts } = step, key = keyOf(a), account = accountName(a.tool, a.id);
    this.running.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let error = null;
      try {
        await removeAccount(a.id, act);
      } catch (e) {
        error = errorText(e);
      }
      await this.dialog.load(cx);
      this.running.delete(key);
      if (this.step !== step) this.dialog.checkLogins(cx);
      if (error && this.step === step) [step.error, step.at] = [error, 0];
      else if (error) notify({ level: "error", title: `Cannot remove ${account}`, body: sentence(error) });
      else {
        const linked = facts.answers.includes("unlink"), kept = act === "keep" || (act === "finish" && facts.answers.includes("keep"));
        if (kept && !linked) this.dialog.open.add(a.tool);
        if (this.step === step) this.dialog.back(cx);
        const body = linked ? "Its login and history did not change." : facts.logsOut ? `Its history is ${kept ? "kept" : "in the Trash"}.` : "Its folder is in the Trash. Nothing was logged out.";
        notify({ level: "success", title: `${account} is removed`, body });
      }
      cx.notify();
    });
  }

  /** Shows the removals that an earlier dialog started until they end. One that stopped holds no lock, so its wait ends at once. @param {Context} cx */
  async awaitEarlier(cx) {
    const earlier = (this.dialog.list ?? []).filter((a) => a.status === "removing" && !this.runs(a));
    if (!earlier.length) return;
    for (const a of earlier) this.running.add(keyOf(a));
    await Promise.allSettled(earlier.map((a) => removalEnded(a.id)));
    await this.dialog.load(cx);
    for (const a of earlier) this.running.delete(keyOf(a));
    cx.notify();
  }

  /** Whether the step used the key. `pressed`: it is new, and no button has the keyboard. @param {KeyEvent} e @param {boolean} pressed @param {Context} cx */
  key({ key, keystroke }, pressed, cx) {
    const { step } = this, list = this.answers();
    if (key === "enter") {
      if (pressed && list.length) this.answer(list[step.at], cx);
      return true;
    }
    const move = key === "down" || keystroke === "tab" ? 1 : key === "up" || keystroke === "shift-tab" ? -1 : 0;
    if (!move || !list.length) return false;
    step.at = (step.at + move + list.length) % list.length;
    this.dialog.handle.focus();
    return true;
  }

  /** @param {Choice} choice @param {boolean} chosen @param {Theme} t */
  choice(choice, chosen, t) {
    const { act, label, hint, pane } = choice;
    return v_flex().id(`acc-choice-${act}${pane ? `-${pane}` : ""}`).flex_none().px(12).py(8).gap(2).rounded(4).border_1().cursor_pointer()
      .border_color(chosen ? t.accent : t.input).bg(chosen ? t.selected : t.raised)
      .role("list_box_option").aria_selected(chosen).accessibility_label(hint ? `${label}. ${hint}.` : label)
      .when(chosen, (el) => el.aria_active_descendant()).when(!chosen, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => this.answer(choice, cx))
      .child(h_flex().gap(6).items_center().font_semibold()
        .when(act === "delete", (el) => el.child(icon(ICON.remove, 13).text_color(t.blocked)))
        .child(label))
      .when(Boolean(hint), (el) => el.child(div().text_size(SMALL).text_color(faint(chosen, t)).child(hint)));
  }

  /** What the step waits for, what failed, or what it asks. @param {string} account @param {Theme} t */
  says(account, t) {
    const { a, facts, users, error } = this.step;
    if (this.runs(a)) return stateNote({ kind: "loading", title: `Removing ${account}…`, text: "You can close this window. The removal goes on." }, t);
    if (error) return stateNote({ kind: "failed", title: `Cannot ${facts ? "remove" : "check"} ${account}`, text: sentence(error) }, t);
    if (!facts) return stateNote({ kind: "loading", title: this.dialog.refreshing?.has(keyOf(a)) ? "Waiting for the usage refresh to end…" : "Checking the account…" }, t);
    const text = removalText(facts, account, users);
    return div().flex_none().line_height("18px").role(facts.users ? "alert" : "status").accessibility_label(text).child(text);
  }

  /** @param {Theme} t */
  draw(t) {
    const { step, dialog } = this, { a, facts } = step, account = accountName(a.tool, a.id), list = this.answers();
    const logsOut = a.status !== "removed" && facts?.logsOut;
    return [
      dialogTitle(`${a.status === "removed" ? "Delete the history of" : "Remove"} ${account}`, () => dialog.close(), t, { back: (cx) => dialog.back(cx) }),
      v_flex().id("acc-step").flex_1().min_h(0).gap(12).overflow_y_scrollbar()
        .child(v_flex().flex_none().gap(6).text_color(t.muted)
          .child(h_flex().gap(8).items_center().child(toolLogo(dialog.agents, a.tool, t))
            .child(div().flex_1().min_w(0).truncate().child((facts ? historyLine(facts) : a.account) || "No saved email")))
          .when(logsOut, (el) => el.child(div().line_height("18px").child("A removal logs the account out on this computer."))))
        .child(this.says(account, t))
        .when(list.length > 0, (el) => el.child(v_flex().flex_none().gap(6).role("list_box").accessibility_label("Answers")
          .children(list.map((choice, i) => this.choice(choice, i === step.at, t))))),
    ];
  }
}
