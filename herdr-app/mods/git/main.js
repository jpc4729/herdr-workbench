// The Git settings and output dialog. workbench-spaces opens it with props
// { tab: "settings" | "output", repo, path }: `repo` is owner/repo and `path`
// a local checkout of it. Opened with no path (`mod.open workbench-git`), it uses the
// focused terminal's folder. Pull and prune changes use `git config --local`
// for the selected repository. Auto-fetch preferences live in Herdr's shared
// state for the repo. Output lists the commands that workbench-spaces logs. The data
// is in model.js.

import { View, div } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { exec, run, props, closeOverlay, theme, home, appHome, focused, checking, shared, setShared, readTextFile, window } from "herdr";
import {
  TABS, INTERVALS, gitArgs, readArgs, writeArgs, writeFailed, fieldWrites, parseConfig, settings, strategyNote,
  configChange, originLabel, checkoutCount, logEntries, shownEntries, commandLine, shortCommand, duration, outputMarkdown,
} from "./model.js";
import { errorText } from "../../shared/errors.js";
import { logPath, repoLabel, tilde } from "../../shared/paths.js";
import { ago } from "../../shared/time.js";
import { linkButton, spacer, textButton } from "../../shared/ui/controls/button.js";
import { radioRows, toggle } from "../../shared/ui/controls/choice.js";
import { dialogFrame, dialogTitle } from "../../shared/ui/layout/dialog.js";
import { ICON, chromeIcon, icon, spinner } from "../../shared/ui/icon.js";
import { SMALL } from "../../shared/ui/look.js";
import { overlaySize } from "../../shared/ui/layout/popup.js";
import { stateNote, tryAgain } from "../../shared/ui/layout/state.js";
import { segments, viewTabs } from "../../shared/ui/controls/tabs.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Choices, Field, LogEntry, Setting, TabId } from "./model.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @typedef {ReturnType<typeof settings>} Settings */

const TIMEOUT = 10000;
const LOG_EVERY = 3000;
const SAVED_FOR = 1500;

/** @type {{ value: Choices["strategy"], text: string, about: string }[]} */
const STRATEGY_CHOICES = [
  { value: "merge", text: "Merge", about: "Fast-forwards when it can, else makes a merge commit." },
  { value: "rebase", text: "Rebase", about: "Replays your unpushed commits on top. Stops if files have changes." },
  { value: "ff-only", text: "Fast-forward only", about: "Pulls only when you have no commits of your own." },
];
const NAMES = { strategy: "pull strategy", prune: "pruning", autofetch: "auto-fetch", minutes: "auto-fetch interval" };

// Runs git with no prompt. A git that cannot start gives exit code -1.
/** @param {string[]} args */
const git = (args) => exec("env", args, { timeout: TIMEOUT }).catch((e) => ({ code: -1, stdout: "", stderr: errorText(e) }));
/** @param {string} text */
const firstLine = (text) => (text ?? "").trim().split("\n")[0];

export default class RepoGit extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.openingSize = overlaySize();
    /** @type {{tab?: TabId, repo?: string, path?: string}} */
    const p = props() ?? {};
    /** @type {TabId} */
    this.tab = p.tab === "output" ? "output" : "settings";
    this.repo = p.repo ?? null;
    this.checkout = null; // the checkout's path, once git confirms it
    this.entries = null;
    this.readError = null;
    /** @type {Partial<Record<Field, string>>} */
    this.status = {}; // field -> "saving" | "saved" | an error
    /** @type {Promise<void | string | null>} */
    this.saving = Promise.resolve();
    /** @type {Set<Field>} */
    this.unlocked = new Set(); // inherited fields that Override made editable
    this.log = null;
    /** @type {string | null | undefined} */
    this.logText = undefined;
    /** @type {string | null} */
    this.logError = null;
    this.onlyHere = Boolean(p.path);
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    // The dialog takes the keyboard after it opens, as the shipped dialogs do.
    cx.timer.after(600, () => this.handle.focus());
    cx.spawn(async (cx) => {
      await this.locate(p.path ?? focused()?.cwd ?? null, Boolean(p.path));
      await this.reload();
      cx.notify();
    });
    this.readLog(cx);
    cx.timer.every(LOG_EVERY, (cx) => {
      if (this.tab === "output" && window()?.visible !== false) this.readLog(cx);
    });
  }

  // The checkout at `folder`, its repo's git common dir and how many checkouts
  // share it. A path from workbench-spaces stays as given, since the log names
  // checkouts by it; a terminal's folder becomes the root of its checkout.
  /** @param {string | null} folder @param {boolean} given */
  async locate(folder, given) {
    if (!folder) return;
    const r = await git(gitArgs("-C", folder, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"));
    const [top, common] = r.stdout.trim().split("\n");
    if (r.code !== 0 || !common) return;
    this.checkout = given ? folder : top;
    this.commonDir = common;
    this.autoFetchKey = `workbench-git.autofetch:${common}`;
    const list = await git(gitArgs("-C", folder, "worktree", "list", "--porcelain"));
    this.checkouts = list.code === 0 ? checkoutCount(list.stdout) : 1;
    this.repo ??= repoLabel(this.checkout, common, appHome());
  }

  // Reads the values of every scope again: on open and after each write.
  async reload() {
    if (!this.checkout) {
      this.readError = "Select a local Git checkout.";
      return;
    }
    const all = await git(readArgs(this.checkout));
    // Exit 1: none of the keys is set there.
    if (all.code !== 0 && all.code !== 1) {
      this.readError = firstLine(all.stderr) || `git exited with ${all.code}`;
      return;
    }
    this.readError = null;
    this.entries = parseConfig(all.code === 0 ? all.stdout : "");
  }

  // The sidebar reads auto-fetch preferences directly from shared state.
  // Only native Git changes need a config reload.
  /**
   * @template {Field} F
   * @param {F} field @param {Choices[F] | null} choice @param {Context} cx
   */
  apply(field, choice, cx) {
    if (!this.checkout || this.status[field] === "saving") return;
    const writes = fieldWrites(field, choice);
    if (!writes.length) {
      const preferences = { ...(/** @type {Partial<Choices> | undefined} */ (shared(this.autoFetchKey))) };
      if (choice == null) delete preferences[field];
      else preferences[field] = choice;
      setShared(this.autoFetchKey, preferences);
      cx.notify();
      return;
    }
    const checkout = this.checkout;
    this.status[field] = "saving";
    cx.notify();
    // Two controls can write the same file. Finish each write and reload
    // before starting the next, without waiting for the Saved label to fade.
    const saved = this.saving.then(async () => {
      let error = null;
      for (const [key, value] of writes) {
        const r = await git(writeArgs(checkout, key, value));
        if (writeFailed(r.code, value)) {
          error = firstLine(r.stderr) || `git exited with ${r.code}`;
          break;
        }
      }
      await this.reload();
      const stamp = "workbench-git.changed";
      setShared(stamp, configChange(this.commonDir, shared(stamp), Date.now()));
      return error;
    });
    this.saving = saved;
    cx.spawn(async (cx) => {
      const error = await saved;
      this.status[field] = error ?? "saved";
      if (choice == null && !error) this.unlocked.delete(field);
      cx.notify();
      if (error) return;
      await cx.sleep(SAVED_FOR);
      if (this.status[field] === "saved") delete this.status[field];
      cx.notify();
    });
  }

  /** @param {Context} cx */
  readLog(cx) {
    if (this.readingLog) return;
    this.readingLog = true;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(logPath(appHome()));
        if (text === this.logText && !this.logError) return;
        this.logError = null;
        this.logText = text;
        this.log = logEntries(text);
      } catch (e) {
        const error = errorText(e);
        if (this.logError === error) return;
        this.logError = error;
        this.log ??= [];
      } finally {
        this.readingLog = false;
      }
      cx.notify();
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    if (e.key !== "escape") return;
    this.close();
    cx.stop_propagation();
  }

  /** @param {TabId} tab @param {Context} cx */
  showTab(tab, cx) {
    this.tab = tab;
    if (tab === "output") this.readLog(cx);
    cx.notify();
  }

  /** @param {Theme} t @param {Field} field */
  saveState(t, field) {
    const s = this.status[field];
    const line = h_flex().gap(5).items_center().text_size(SMALL).text_color(t.muted);
    if (s === "saving") return line.child(spinner(t.muted)).child("Saving");
    if (s === "saved") return line.child(icon(chromeIcon("check"))).child("Saved");
    return div();
  }

  // One setting: its title and save state, its control, where its value comes
  // from, the link that overrides or resets it at this scope, and a failed write.
  /**
   * @param {Theme} t @param {Settings} view @param {Field} field @param {string} title
   * @param {(disabled: boolean) => Element} control
   */
  field(t, view, field, title, control) {
    const f = view[field];
    const locked = !f.workbench && !f.overridden && !this.unlocked.has(field);
    /** @param {Context} cx */
    const reset = (cx) => this.apply(field, null, cx);
    /** @type {[string, string, (cx: Context) => void] | null} */
    let link = null;
    if (locked) link = ["Override", `Override the ${NAMES[field]} for ${this.repo}`, (cx) => { this.unlocked.add(field); cx.notify(); }];
    else if (f.overridden) link = ["Reset", `Use the ${f.workbench ? "default" : "inherited"} ${NAMES[field]} in ${this.repo}`, reset];
    // With no pull setting at all, the note of the strategy says what Git does.
    const origin = field === "strategy" && f.value === null && !f.origin ? "" : f.workbench ? (f.overridden ? "Saved in Workbench" : "Workbench default")
      : originLabel(f.origin, home()) + (f.winner ? ` · ${originLabel(f.winner, home())} wins in this checkout` : "");
    const error = this.status[field] !== "saving" && this.status[field] !== "saved" ? this.status[field] : null;
    return v_flex().flex_none().pt(14).gap(4)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(SMALL).font_semibold().text_color(t.muted).child(title))
        .child(this.saveState(t, field)))
      .child(control(locked || this.status[field] === "saving"))
      .child(h_flex().px(10).gap(8).items_center().text_size(SMALL).text_color(t.muted)
        .child(div().flex_1().min_w(0).child(origin))
        .when(Boolean(link), (el) => el.child(linkButton({ id: `rg-link-${field}`, text: link[0], about: link[1], press: link[2] }, t))))
      .when(Boolean(error), (el) => el.child(div().px(10).text_color(t.blocked).child(`Cannot save the ${NAMES[field]}: ${error}`)));
  }

  /** @param {Theme} t @param {Setting} f @param {boolean} disabled */
  strategyControl(t, f, disabled) {
    const note = strategyNote(f.values["pull.rebase"], f.values["pull.ff"]);
    return v_flex().gap(4)
      .child(radioRows({
        id: "rg-strategy", label: "Pull strategy", options: STRATEGY_CHOICES, current: f.value, off: disabled, lines: true,
        choose: (value, cx) => this.apply("strategy", /** @type {Choices["strategy"]} */ (value), cx),
      }, t))
      .when(Boolean(note), (el) => el.child(div().px(10).text_color(t.muted).child(note)));
  }

  /**
   * @param {Theme} t @param {"prune" | "autofetch"} field @param {string} label
   * @param {boolean} on @param {boolean} disabled @param {string} [note]
   */
  switchControl(t, field, label, on, disabled, note = "") {
    return toggle({ id: `rg-${field}`, on, label, text: label, note, off: disabled, change: (checked, cx) => this.apply(field, checked, cx) }, t);
  }

  // The interval, off while auto-fetch is off. A value set by hand that is
  // none of the choices shows below them.
  /** @param {Theme} t @param {Settings} view @param {boolean} disabled */
  intervalControl(t, view, disabled) {
    const minutes = Number(view.minutes.value);
    /** @type {[number, string][]} */
    const options = INTERVALS.map((n) => [n, `${n} min`]);
    return v_flex().px(10).gap(4)
      .child(h_flex().child(segments({
        id: "rg-minutes", label: "Fetch every", options, current: minutes, off: disabled || !view.autofetch.value, stacked: this.narrow,
        choose: (n, cx) => this.apply("minutes", n, cx),
      }, t)))
      .when(!INTERVALS.includes(minutes), (el) => el.child(div().text_color(t.muted).child(`Every ${minutes} min, set outside this window`)));
  }

  footer() {
    const scope = this.checkouts === 1 ? "its only checkout" : `all ${this.checkouts} checkouts`;
    return `Pull and prune changes write to ${tilde(this.commonDir, home())}/config, shared by ${scope} of ${this.repo}.`;
  }

  /** @param {Context} cx */
  readAgain(cx) {
    cx.spawn(async (cx) => {
      await this.reload();
      cx.notify();
    });
  }

  /** @param {Theme} t */
  settingsTab(t) {
    const failed = this.readError && stateNote({
      kind: "failed", title: "Cannot read the Git settings", text: this.readError, action: this.checkout ? tryAgain("Read the Git settings again", (cx) => this.readAgain(cx)) : undefined,
    }, t);
    if (!this.entries) return div().pt(12).child(failed || stateNote({ kind: "loading", title: "Loading the Git settings…" }, t));
    const view = settings(this.entries, shared(this.autoFetchKey));
    return v_flex().id("rg-settings").flex_1().min_h(0).mr(-10).pr(10).overflow_y_scrollbar().mode("always")
      .child(div().pt(8).text_color(t.muted).child(`For ${this.repo}. Pull and prune settings also apply to Git in your terminal.`))
      .when(Boolean(failed), (el) => el.child(div().pt(12).child(failed)))
      .child(this.field(t, view, "strategy", "Pull strategy", (off) => this.strategyControl(t, view.strategy, off)))
      .child(this.field(t, view, "prune", "Fetch", (off) => this.switchControl(t, "prune", "Remove remote branches deleted upstream", view.prune.value === true, off)))
      .child(this.field(t, view, "autofetch", "Auto-fetch", (off) => this.switchControl(t, "autofetch", "Fetch in the background", view.autofetch.value === true, off,
        "Updates counts while Herdr is visible. Leaves working files unchanged.")))
      .child(this.field(t, view, "minutes", "Fetch every", (off) => this.intervalControl(t, view, off)))
      .child(div().pt(14).text_size(SMALL).text_color(t.muted).child(this.footer()));
  }

  /** @param {Theme} t @param {LogEntry} e @param {number} i @param {number} now */
  logEntry(t, e, i, now) {
    const ok = e.code === 0;
    const text = outputMarkdown(e);
    /** @param {string} s */
    const meta = (s, color = t.muted) => div().flex_none().text_size(SMALL).text_color(color).child(s);
    return v_flex().flex_none().gap(4).py(8).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(icon(chromeIcon(ok ? "check" : "x")).text_color(ok ? t.muted : t.blocked))
        .child(div().id(`rg-command-${i}`).flex_1().min_w(0).truncate().tooltip(commandLine(e.argv)).child(shortCommand(e.argv)))
        .child(meta(`exit ${e.code ?? "?"}`, ok ? t.muted : t.blocked))
        .child(meta(typeof e.ms === "number" ? duration(e.ms) : ""))
        .child(meta(ago(e.at, now))))
      .when(!this.here(), (el) => el.child(div().pl(20).truncate().text_size(SMALL).text_color(t.muted).child(tilde(e.path ?? "", home()))))
      .when(Boolean(text), (el) => el.child(div().ml(20).rounded(4).overflow_hidden().child(TextView.markdown(`rg-out-${e.at}-${i}`, text).selectable(true))));
  }

  /** The checkout that the output is limited to. */
  here() {
    return this.onlyHere && this.checkout ? this.checkout : null;
  }

  /** @param {Theme} t */
  outputList(t) {
    const here = this.here(), rows = this.log && shownEntries(this.log, here), now = Date.now();
    const instead = this.logError ? stateNote({ kind: "failed", title: "Cannot read the Git output", text: this.logError, action: tryAgain("Read the Git output again", (cx) => this.readLog(cx)) }, t)
      : !rows ? stateNote({ kind: "loading", title: "Loading the Git commands…" }, t)
        : !rows.length ? stateNote({ title: here ? "No Git commands in this checkout yet" : "No Git commands yet" }, t) : null;
    return instead ? [div().py(8).child(instead)] : rows.map((e, i) => this.logEntry(t, e, i, now));
  }

  /** @param {Theme} t */
  outputTab(t) {
    const list = this.outputList(t);
    const terminal = textButton({
      id: "rg-terminal", text: "Open a terminal here", about: `In ${this.checkout}`, icon: ICON.terminal,
      press: () => { this.close(); run("space.new", { folder: this.checkout, machine: "" }); },
    }, t);
    const filter = segments({
      id: "rg-filter", label: "Show commands from", options: [[true, "This checkout"], [false, "All"]], current: Boolean(this.here()),
      choose: (only, cx) => { this.onlyHere = only; cx.notify(); },
    }, t);
    const tools = (this.narrow ? v_flex() : h_flex().items_center()).flex_none().gap(8)
      .child(filter).when(!this.narrow, (el) => el.child(spacer())).child(terminal);
    const log = v_flex().id("rg-log").flex_1().min_h(0).mr(-10).pr(10).overflow_y_scrollbar();
    // A fixed toolbar can take the entire tab in a small window.
    if (this.short || this.narrow) return log.when(Boolean(this.checkout), (el) => el.child(tools)).children(list);
    return v_flex().flex_1().min_h(0).pt(12).gap(6)
      .when(Boolean(this.checkout), (el) => el.child(tools))
      .child(log.children(list));
  }

  // The dialog's fixed height holds both tabs, so a switch never resizes it.
  render() {
    const t = /** @type {Theme} */ (theme());
    const { width, height } = overlaySize(this.openingSize);
    this.narrow = width < 410;
    this.short = height < 180;
    return dialogFrame("workbench-git", t, { tight: this.short || this.narrow }).on_key_down((e, cx) => this.onKey(e, cx))
      .when(!this.short, (el) => el.child(dialogTitle("Git settings and output", () => this.close(), t)))
      .child(h_flex().flex_none().child(viewTabs({ id: "rg-tabs", label: "Git", options: TABS, current: this.tab, choose: (tab, cx) => this.showTab(tab, cx), handle: this.handle }, t)))
      .child(v_flex().id("rg-panel").flex_1().min_h(0).role("tab_panel").accessibility_label(TABS.find(([id]) => id === this.tab)[1])
        .child(this.tab === "settings" ? this.settingsTab(t) : this.outputTab(t)));
  }
}
