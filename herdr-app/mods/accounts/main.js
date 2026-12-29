// The Accounts dialog, over `workbench --list accounts`: the accounts of each tool
// with the usage that Workbench saved, of any age. model.js has its data. It shows
// cached limits at once, then refreshes the due accounts. Workbench isolates login,
// status and usage probes in each managed home.
// A removal goes on when the dialog closes, and holds a lock until its end, for
// which every other window waits.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Button, ScrollHandle, InputState, Input } from "gpui-base";
import { exec, run, props, closeOverlay, theme, home, appHome, knownAgents, checking, notify } from "herdr";
import { spacesIcon, tilde, workbenchPath, workbenchRoot } from "../../shared/paths.js";
import { overlaySize } from "../../shared/popup.js";
import { TOOLS, accounts, resetText } from "../../shared/accounts.js";
import {
  ACTIONS, STATUS_TEXT, withStatus, installedTools, sections, cursorRows, firstCursor, nearLimit, percentText,
  ageText, detailLine, shareNote, emptyNote, missingTip, rowLabel, historyLine, keyOf, removable, due, ageState,
  failTip, refreshTip, actionOf, statusArgv, loginStatus, loginSpace, connecting, newAccount, nameError, listedRow,
  removalFacts, removalText, choices, waitArgv,
} from "./model.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Account, Usage } from "../../shared/accounts.js" */
/** @import { Choice, CursorRow, KnownAgent, LoginStatus, LoginTarget, RemovalFacts, Section, ToolRow } from "./model.js" */
/** @typedef {Record<string, Color>} Theme */
/** @typedef {{tried: number | null, status: LoginStatus}} LoginCheck */
/** The Remove step of `a`: `facts` is null while Workbench reads them, and `at` is the chosen answer. @typedef {{a: Account, facts: RemovalFacts | null, error: string | null, at: number}} RemoveStep */

const CONNECTING = "workbench-accounts.connecting";

/** @param {unknown} error */
function errorMessage(error) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return String(message ?? error);
}

/** @param {unknown} error */
const lastLine = (error) => errorMessage(error).split("\n").pop();

// Workbench waits up to 22 seconds for its probes, the size of a large folder takes
// a while, and a removal gets the most that exec allows.
const [REFRESH_TIMEOUT, SHOW_TIMEOUT, REMOVE_TIMEOUT] = [60_000, 120_000, 600_000];

/** @param {number} timeout @param {string[]} args */
async function workbench(timeout, ...args) {
  const r = await exec(workbenchPath(appHome()), args, { timeout });
  if (r.code !== 0) throw new Error(r.stderr.trim().replace(/^workbench: /gm, "") || `Workbench exited with ${r.code}`);
  return r.stdout;
}

// The accounts from Workbench, also those that are not ready, after it probes the
// due ones with `refresh`.
async function listAccounts(refresh = false) {
  const ready = await workbench(REFRESH_TIMEOUT, "--list", "accounts", ...(refresh ? ["--refresh"] : []));
  return withStatus(accounts(ready), await workbench(REFRESH_TIMEOUT, "--list", "not-ready"));
}

// The widths of the usage columns, which the headings share.
const FIVE_HOUR = 52;
const WEEK = 64;
const UPDATED = 44;

/** @param {string} name */
const icon = (name) => svg(`mods/workspace-chrome/${name}.svg`).flex_none();
// A second line that is empty keeps its height, so both lines of every cell stay in line.
/** @param {string} text */
const line2 = (text) => text || "\u00a0";

// The tool's logo, as the Start mod draws it: a one-color glyph or a picture.
/** @param {KnownAgent | undefined} agent @param {Theme} t */
function logo(agent, t) {
  if (!agent?.icon) return div().w(14).flex_none();
  return agent.tint ? svg(agent.icon).size(14).flex_none().text_color(t.muted) : image(agent.icon).w(14).h(14).flex_none();
}

export default class Accounts extends View {
  /** @type {ReturnType<typeof overlaySize> | undefined} */
  openingSize;
  /** @type {number | null} */
  shown;

  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.list = null; // the accounts, once Workbench gives them
    this.failed = null;
    this.installed = null; // the tools knownAgents reports installed, once it answers
    /** @type {KnownAgent[]} */
    this.agents = [];
    /** @type {number} */
    this.at = 0;
    this.refreshing = null; // the keys of the accounts that a refresh probes
    /** @type {Set<string>} */
    this.refreshed = new Set(); // the keys of the accounts that an ended refresh probed
    this.refreshError = null; // { keys, reason } of a refresh that Workbench failed
    /** @type {Map<string, LoginCheck>} */
    this.logins = new Map(); // key -> { tried, status } for the last probe
    this.connectingKey = null; // the account of a login started from the dialog
    this.connected = null; // its key, once its tool says it is logged in
    this.moved = false; // the user moved the cursor
    this.connectTool = null; // the tool of the name step, while it shows
    this.nameMessage = null; // why the typed name cannot connect
    this.existing = null; // the account whose row the typed name has
    /** @type {RemoveStep | null} */
    this.step = null;
    /** @type {Set<string>} */
    this.removing = new Set(); // the keys of the accounts whose removal runs
    /** @type {Set<string>} */
    this.open = new Set(); // the tools whose kept history is open
    this.hovered = null; // the key of the row under the pointer
    this.probed = Promise.resolve(); // ends with the last refresh
    this.nameFocused = true;
    // One input per tool, each with its own placeholder.
    /** @type {Record<string, InputState>} */
    this.names = {};
    for (const { tool, connect } of TOOLS.filter((t) => t.connect)) {
      const input = InputState.new({ placeholder: connect.placeholder });
      input.on("change", (_e, cx) => this.nameChanged(cx));
      input.on("submit", (_e, cx) => this.submitName(cx));
      input.on("focus", (_e, cx) => { this.nameFocused = true; cx.notify(); });
      input.on("blur", (_e, cx) => { this.nameFocused = false; cx.notify(); });
      this.names[tool] = input;
    }
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (checking()) return;
    // The dialog takes the keyboard after it opens, as the shipped dialogs do.
    cx.timer.after(600, () => this.focus());
    // Ages and the Refresh button go by the clock, and a try that fails while
    // the dialog is open gets its login check.
    cx.timer.every(30_000, (cx) => {
      this.checkLogins(cx);
      cx.notify();
    });
    cx.spawn(async (cx) => {
      try {
        this.agents = await knownAgents();
        this.installed = installedTools(this.agents);
      } catch {
        this.agents = [];
      }
      // An installed tool's section can come before the cursor's row.
      if (this.list) this.placeCursor();
      cx.notify();
    });
    cx.spawn(async (cx) => {
      await this.load(cx);
      this.findConnecting();
      await this.awaitRemovals(cx);
      this.checkLogins(cx);
      this.refresh(cx);
    });
  }

  /** @param {Context} cx */
  async load(cx) {
    try {
      this.list = await listAccounts();
      this.failed = null;
      this.placeCursor();
    } catch (e) {
      this.failed = lastLine(e);
    }
    cx.notify();
  }

  // Shows a removal that an earlier dialog started as running until it ends.
  // One that stopped holds no lock, so its wait ends at once.
  /** @param {Context} cx */
  async awaitRemovals(cx) {
    const stopped = this.list?.filter((a) => a.status === "removing") ?? [];
    if (!stopped.length) return;
    for (const a of stopped) this.removing.add(keyOf(a));
    await Promise.allSettled(stopped.map((a) => {
      const [command, ...args] = waitArgv(a.id, workbenchRoot(appHome()));
      return exec(command, args, { timeout: REMOVE_TIMEOUT });
    }));
    await this.load(cx);
    for (const a of stopped) this.removing.delete(keyOf(a));
    cx.notify();
  }

  // The account of the saved login, while it is recent; an old entry goes.
  findConnecting() {
    if (!this.list) return;
    const entry = localStorage.getItem(CONNECTING);
    const a = connecting(entry, this.list, Date.now() / 1000);
    this.connectingKey = a ? keyOf(a) : null;
    if (entry && !a) localStorage.removeItem(CONNECTING);
  }

  /** @param {CursorRow} a */
  loginOf(a) {
    const check = this.logins.get(keyOf(a));
    return check && check.tried === a.tried ? check.status : null;
  }

  // Until the user moves it, the cursor is on the connected account, else on
  // the first that needs action.
  placeCursor() {
    const current = this.moved && this.rows?.[this.at];
    const rows = this.cursorList();
    const selected = current ? keyOf(current) : this.connected;
    const at = rows.findIndex((a) => keyOf(a) === selected);
    this.at = at >= 0 ? at : firstCursor(rows, (a) => this.loginOf(a));
    this.rows = rows;
  }

  // Asks the tool of each account whose last try failed, and of the account of
  // a login started here, whether it is logged in, once each.
  /** @param {Context} cx */
  checkLogins(cx) {
    // A tool that starts now would have the account open during a removal.
    if (!this.list || this.step || this.removing.size) return;
    const now = Date.now() / 1000;
    for (const a of this.list) {
      const key = keyOf(a);
      if (a.status || a.state === "out" || a.state === "unreadable") continue;
      const previous = this.logins.get(key);
      if (previous && (key === this.connectingKey || previous.tried === a.tried)) continue;
      if (key !== this.connectingKey && this.refreshState(a, now) !== "failed") continue;
      /** @type {LoginCheck} */
      const check = { tried: a.tried, status: null };
      this.logins.set(key, check);
      cx.spawn(async (cx) => {
        const [command, ...args] = statusArgv(a, workbenchPath(appHome()));
        /** @type {LoginStatus} */
        let login = null;
        try {
          login = loginStatus((await exec(command, args)).code);
        } catch {
          login = null;
        }
        if (this.logins.get(key) !== check) return;
        check.status = login;
        if (key === this.connectingKey) {
          this.connectingKey = null;
          if (login === "ok") {
            this.connected = key;
            localStorage.removeItem(CONNECTING);
          }
        }
        this.placeCursor();
        cx.notify();
      });
    }
  }

  // Opens a space that logs `a` in with Workbench, and closes the dialog.
  /** @param {LoginTarget} a */
  logIn(a) {
    if (a.id) localStorage.setItem(CONNECTING, JSON.stringify({ tool: a.tool, id: a.id, at: Date.now() / 1000 }));
    this.close();
    const appDir = appHome();
    run("space.new", loginSpace(a, workbenchPath(appDir), workbenchRoot(appDir), appDir));
  }

  // The rows the cursor moves through, as render shows them.
  cursorList() {
    return cursorRows(sections(this.list, this.installed), this.open);
  }

  // The keyboard goes to the name step's input while it shows, else to the list.
  focus() {
    const input = this.names[this.connectTool];
    if (input) {
      input.focus();
      return;
    }
    for (const other of Object.values(this.names)) other.blur();
    this.handle.focus();
  }

  // The name step of a new account of `tool`, from its connect row.
  /** @param {string} tool */
  openConnect(tool) {
    if (!this.names[tool]) {
      this.logIn({ tool, connect: true });
      return;
    }
    this.connectTool = tool;
    this.moved = true;
    this.names[tool].set_value("");
    this.nameChanged();
    this.focus();
  }

  // Back to the list, on the row of the account of the step, or that the typed
  // name has, else on the connect row.
  back() {
    const account = this.step?.a ?? this.existing;
    const key = account ? keyOf(account) : `${this.connectTool}/connect`;
    const at = this.cursorList().findIndex((a) => keyOf(a) === key);
    if (at >= 0) this.at = at;
    this.connectTool = this.step = null;
    this.nameChanged();
    this.focus();
  }

  // An edit clears the message.
  /** @param {Context} [cx] */
  nameChanged(cx = null) {
    this.nameMessage = null;
    this.existing = null;
    cx?.notify();
  }

  // The account that the typed name has in the list, else null.
  /** @param {string} name */
  typedRow(name) {
    return name ? listedRow(newAccount(this.connectTool, name), this.list) : null;
  }

  // Enter in the name step: a valid name that has no row makes the account and logs
  // in. The name of a removed account connects it again.
  /** @param {Context} cx */
  submitName(cx) {
    const tool = this.connectTool;
    const name = this.names[tool]?.value().trim() ?? "";
    if (!name) return;
    this.nameMessage = nameError(name);
    if (!this.nameMessage) {
      const a = this.typedRow(name);
      if (!a || a.status === "removed") {
        this.logIn(a ?? newAccount(tool, name));
        return;
      }
      this.existing = a;
      this.nameMessage = `${a.id} already exists. Press Esc to go to its row.`;
    }
    cx.notify();
  }

  // The row's action: a login in a terminal, or the end of a removal.
  /** @param {Account} a @param {Context} cx */
  activate(a, cx) {
    if (this.removing.has(keyOf(a))) return;
    const action = actionOf(a, this.loginOf(a));
    if (action === "finish") this.openRemove(a, cx);
    else if (action) this.logIn(a);
  }

  // The Remove step of `a`. It has no answers until Workbench has read the account.
  /** @param {Account} a @param {Context} cx */
  openRemove(a, cx) {
    if (this.removing.has(keyOf(a))) return;
    /** @type {RemoveStep} */
    const step = { a, facts: null, error: null, at: 0 };
    this.step = step;
    this.moved = true;
    this.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      // A probe of the account would show as a program that has it open.
      if (this.refreshing?.has(keyOf(a))) await this.probed;
      if (this.step !== step) return;
      try {
        step.facts = removalFacts(await workbench(SHOW_TIMEOUT, "--remove-account", a.id, "--show"));
      } catch (e) {
        step.error = errorMessage(e);
        // Another window or a terminal can have removed it.
        await this.load(cx);
      }
      cx.notify();
    });
  }

  // Runs the choice `act` of the step, once.
  /** @param {RemoveStep} step @param {Choice["act"]} act @param {Context} cx */
  choose(step, act, cx) {
    const { a } = step, key = keyOf(a), account = a.id;
    if (act === "cancel") {
      this.back();
      cx.notify();
      return;
    }
    if (act === "again") {
      this.openRemove(a, cx);
      return;
    }
    if (this.removing.has(key)) return;
    this.removing.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let error = null;
      try {
        await workbench(REMOVE_TIMEOUT, "--remove-account", account, ...(act === "finish" ? [] : ["--history", act]));
      } catch (e) {
        error = errorMessage(e);
      }
      await this.load(cx);
      this.removing.delete(key);
      if (error && this.step === step) [step.error, step.at] = [error, 0];
      else if (error) notify({ level: "error", title: `Couldn't remove ${account}`, body: error });
      else {
        const linked = step.facts.answers.includes("unlink"), kept = act === "keep" || (act === "finish" && step.facts.answers.includes("keep"));
        if (kept && !linked) this.open.add(a.tool);
        if (this.step === step) this.back();
        const body = linked ? "Its login and history did not change." : step.facts.logsOut ? `Its history is ${kept ? "kept" : "in the Trash"}.` : "Its folder is in the Trash. Nothing was logged out.";
        notify({ level: "success", title: `${account} is removed`, body });
      }
      cx.notify();
    });
  }

  // Probes the due accounts, if any and no refresh or removal runs, and keeps the
  // cursor on its account.
  /** @param {Context} cx */
  refresh(cx) {
    if (!this.list || this.refreshing || this.step || this.removing.size) return;
    const now = Date.now() / 1000;
    const keys = new Set(this.list.filter((a) => due(a, now)).map(keyOf));
    if (!keys.size) return;
    this.refreshing = keys;
    this.refreshError = null;
    cx.notify();
    this.probed = new Promise((ended) => cx.spawn(async (cx) => {
      try {
        this.list = await listAccounts(true);
      } catch (e) {
        this.refreshError = { keys, reason: lastLine(e) };
      }
      this.refreshing = null;
      this.refreshed = keys;
      this.placeCursor();
      ended();
      cx.notify();
      this.checkLogins(cx);
    }));
  }

  close() {
    closeOverlay(props().overlay);
  }

  // The tool's entry among the agents the app knows, as in the Start mod: claude
  // and codex by key, agy by the command that starts it.
  /** @param {string} tool */
  agent(tool) {
    return this.agents.find((a) => a.key === tool || a.run?.[0] === tool);
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const { key } = e, count = this.rows?.length ?? 0;
    // A button that has the keyboard takes its own Enter.
    const pressed = !e.is_held && this.handle.is_focused();
    if (key === "escape") {
      if (this.connectTool || this.step) this.back();
      else this.close();
    }
    // The input takes the keys of the name step, and its Enter submits.
    else if (this.connectTool) return;
    else if (this.step) {
      const list = this.stepChoices(this.step);
      const move = key === "down" || e.keystroke === "tab" ? 1 : key === "up" || e.keystroke === "shift-tab" ? -1 : 0;
      if (key === "enter") {
        if (pressed && list.length) this.choose(this.step, list[this.step.at].act, cx);
      }
      else if (move && list.length) {
        this.step.at = (this.step.at + move + list.length) % list.length;
        this.handle.focus();
      }
      else return;
    }
    else if (e.keystroke === "ctrl-r") {
      if (!e.is_held) this.refresh(cx);
    }
    else if ((key === "down" || key === "up") && count) {
      [this.at, this.moved] = [(this.at + (key === "down" ? 1 : count - 1)) % count, true];
      this.handle.focus();
    }
    else if (["enter", "backspace", "delete"].includes(key) && count) {
      const a = this.rows[this.at];
      if (!pressed) return;
      if ("row" in a) {
        if (key === "enter") this.press(a);
      }
      else if (key === "enter") this.activate(a, cx);
      else if (removable(a) || a.status === "removing") this.openRemove(a, cx);
    }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // Enter or a click on a tool's connect row or its Kept history line.
  /** @param {ToolRow} row */
  press({ tool, row }) {
    if (row === "connect") this.openConnect(tool);
    else if (!this.open.delete(tool)) this.open.add(tool);
  }

  // The choices of the step, none while its removal runs.
  /** @param {RemoveStep} step */
  stepChoices(step) {
    return this.removing.has(keyOf(step.a)) ? [] : choices(step.facts, step.error);
  }

  // A usage cell: the percent used, in the blocked color from 90%, over when
  // the window resets, with `tip` on a pointer.
  /**
   * @param {string} id @param {Usage} w @param {"5h" | "week"} period
   * @param {Theme} t @param {number} now @param {string | null} [tip]
   */
  usageCell(id, w, period, t, now, tip = null) {
    const width = period === "5h" ? FIVE_HOUR : WEEK;
    const label = this.narrow ? `${period} ` : "";
    return v_flex().id(id).w(width).flex_none().items_end().gap(2)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(div().text_size(12).text_color(w.used == null ? t.dim : nearLimit(w.used) ? t.blocked : t.muted).child(label + percentText(w.used)))
      .child(div().text_size(11).text_color(t.dim).child(line2(resetText(w.resets, now))));
  }

  // A cell with nothing in it, as the usage of agy's account, whose pools have it.
  /** @param {number} width */
  blank(width) {
    return div().w(width).flex_none();
  }

  // `row` as the list's option `i`, which a click selects.
  /** @param {Element} row @param {CursorRow} a @param {number} i @param {string} label @param {Theme} t */
  option(row, a, i, label, t) {
    return row.id(`acc-${keyOf(a)}`).flex_none().px(10).rounded(8).cursor_pointer()
      .role("list_box_option").aria_selected(i === this.at).accessibility_label(label)
      .when(i === this.at, (el) => el.bg(t.selected).aria_active_descendant())
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        [this.at, this.moved] = [i, true];
        this.handle.focus();
        if ("row" in a) this.press(a);
        cx.notify();
      });
  }

  // The logo, the name and the second line of an account's row, with `end` at
  // the right of them.
  /** @param {Account} a @param {string} detail @param {Theme} t @param {Element | null} [end] */
  identity(a, detail, t, end = null) {
    const key = keyOf(a), tip = a.status === "removed" ? detail : a.state === "out" || a.state === "unreadable" ? null : a.account || null;
    return h_flex().h(44).flex_none().gap(10).items_center()
      .child(logo(this.agent(a.tool), t))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().id(`acc-name-${key}`).truncate().text_size(13).text_color(t.foreground)
          .when(Boolean(a.home), (el) => el.tooltip(tilde(a.home, home())))
          .child(a.id))
        .child(div().id(`acc-detail-${key}`).truncate().text_size(11.5).text_color(a.state === "unreadable" ? t.blocked : t.dim)
          .when(Boolean(tip), (el) => el.tooltip(tip))
          .child(detail)))
      .when(Boolean(end), (el) => el.child(end));
  }

  // A small button of the row of `a`, which does not select the row.
  /** @param {string} id @param {string} text @param {string} label @param {Theme} t @param {(cx: Context) => void} onClick */
  rowButton(id, text, label, t, onClick) {
    return Button.new(id).h(26).px(10).flex().flex_none().items_center().rounded(7).border_1().border_color(t.input).bg(t.raised)
      .text_size(12).font_medium().text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent))
      .accessibility_label(label)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        onClick(cx);
      })
      .child(text);
  }

  /** @param {Account} a @param {Theme} t */
  removeButton(a, t) {
    const kept = a.status === "removed", text = kept ? "Delete history" : "Remove", label = `${kept ? "Delete the history of" : text} ${a.id}`;
    return this.rowButton(`acc-remove-${keyOf(a)}`, text, label, t, (cx) => this.openRemove(a, cx)).tooltip(`${label} (Delete)`);
  }

  /** @param {Account} a @param {number} i @param {string} name @param {Theme} t @param {number} now */
  row(a, i, name, t, now) {
    const key = keyOf(a);
    const pooled = a.pools.length > 0;
    const remove = (i === this.at || key === this.hovered) && removable(a) && !this.removing.has(key) ? this.removeButton(a, t) : null;
    const identity = this.identity(a, detailLine(a, home(), this.loginResult(a)), t, remove);
    const age = v_flex().w(UPDATED).flex_none().items_end().gap(2).child(this.ageCell(a, key, t, now)).child(line2(""));
    const usage = h_flex().flex_none().gap(10)
      .child(pooled ? this.blank(FIVE_HOUR) : this.usageCell(`acc-5h-${key}`, a.fiveHour, "5h", t, now, missingTip(a, a.fiveHour)))
      .child(pooled ? this.blank(WEEK) : this.usageCell(`acc-week-${key}`, a.week, "week", t, now, missingTip(a, a.week)));
    const row = this.narrow
      ? v_flex().child(identity.child(age)).when(!pooled, (el) => el.child(usage.justify_end().pb(6)))
      : h_flex().h(44).gap(10).items_center().child(identity.flex_1().min_w(0)).child(usage).child(age);
    return this.option(row, a, i, this.label(a, name, now), t)
      .on_hover((over, cx) => {
        if (over) this.hovered = key;
        else if (this.hovered === key) this.hovered = null;
        cx.notify();
      });
  }

  // A removed account whose history is kept.
  /** @param {Account} a @param {number} i @param {string} name @param {Theme} t @param {number} now */
  keptRow(a, i, name, t, now) {
    const [text, says] = ACTIONS.reconnect;
    const actions = this.removing.has(keyOf(a)) ? this.progress("Removing…", t) : h_flex().flex_none().gap(6)
      .child(this.rowButton(`acc-login-${keyOf(a)}`, text, `${says} ${a.id}`, t, () => this.logIn(a)))
      .child(this.removeButton(a, t));
    const identity = this.identity(a, historyLine({ email: a.account, sessions: a.sessions }), t, this.narrow ? null : actions);
    return this.option(this.narrow ? v_flex().child(identity).child(actions.justify_end().pb(6)) : identity, a, i, this.label(a, name, now), t);
  }

  // How old the usage is: a spinner while a refresh probes it, an x when the
  // last try saved nothing, a clock past 15 minutes.
  /** @param {Account} a @param {number} now */
  refreshState(a, now) {
    const key = keyOf(a);
    if (this.refreshing?.has(key)) return "refreshing";
    if (this.refreshError?.keys.has(key)) return "failed";
    return ageState(a, now, this.refreshed.has(key));
  }

  /** @param {Account} a @param {string} key @param {Theme} t @param {number} now */
  ageCell(a, key, t, now) {
    const state = this.refreshState(a, now);
    const cell = h_flex().id(`acc-age-${key}`).gap(3).items_center().text_size(11).text_color(t.dim);
    if (state === "refreshing") return cell.accessibility_label("Refreshing").child(icon("spinner").size(12).text_color(t.working).spin(900));
    const age = ageText(a.saved, now);
    if (state === "failed") {
      return cell.text_color(t.blocked).tooltip(failTip(a, now, this.refreshError?.keys.has(key) ? this.refreshError.reason : undefined))
        .child(icon("x").size(11)).child(age);
    }
    return cell.when(state === "stale", (el) => el.child(icon("clock").size(11))).child(age);
  }

  /** @param {Account} a */
  loginResult(a) {
    return keyOf(a) === this.connected ? "connected" : this.loginOf(a);
  }

  /** @param {Account} a @param {string} name @param {number} now */
  label(a, name, now) {
    const says = rowLabel(a, name, now, home(), { refresh: this.refreshState(a, now), login: this.loginResult(a) });
    return this.removing.has(keyOf(a)) ? `${says} Removing.` : says;
  }

  // The line under a row with its action, such as Log in or Retry, its removal
  // that runs, or the account that a login here has just connected.
  /** @param {Account} a @param {Theme} t */
  actionLine(a, t) {
    const line = h_flex().flex_none().px(34).pb(6).gap(10).items_center().text_size(12);
    const key = keyOf(a);
    if (this.removing.has(key)) return line.child(this.progress("Removing…", t));
    if (key === this.connected) {
      return line.gap(5).text_color(t.ansi2).child(icon("circle-check").size(13)).child("Connected");
    }
    const action = actionOf(a, this.loginOf(a));
    if (!action) return null;
    const [text, says] = ACTIONS[action];
    const problem = this.loginOf(a) === "expired" && action === "relogin" ? "Login expired." : STATUS_TEXT[a.status];
    return line
      .when(Boolean(problem), (el) => el.child(div().text_color(t.foreground).child(problem)))
      .child(this.rowButton(`acc-login-${key}`, text, `${says} ${a.id}`, t, (cx) => this.activate(a, cx)));
  }

  /** @param {string} text @param {Theme} t */
  progress(text, t) {
    return h_flex().role("status").accessibility_label(text).gap(6).items_center().text_color(t.muted)
      .child(icon("spinner").size(13).text_color(t.working).spin(900)).child(text);
  }

  // One of agy's pools: a line under its account that the cursor skips.
  /** @param {Account["pools"][number]} p @param {string} key @param {Theme} t @param {number} now */
  pool(p, key, t, now) {
    const label = div().min_w(0).truncate().text_size(12).text_color(t.muted).child(p.label);
    const row = h_flex().h(36).flex_none().pr(10).gap(10).items_center()
      .when(!this.narrow, (el) => el.pl(34).child(label.flex_1()))
      .child(this.usageCell(`acc-5h-${key}-${p.label}`, p.fiveHour, "5h", t, now))
      .child(this.usageCell(`acc-week-${key}-${p.label}`, p.week, "week", t, now));
    return this.narrow ? v_flex().flex_none().child(label.pl(10)).child(row.justify_end()) : row.child(this.blank(UPDATED));
  }

  /** @param {Section} s @param {Theme} t */
  heading(s, t) {
    const row = h_flex().flex_none().pt(16).pb(6).px(10).gap(10).items_center().text_size(11.5).font_medium().text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().child(s.name));
    if (this.narrow) return row.child("updated");
    return row
      .child(div().w(FIVE_HOUR).flex_none().text_right().child("5h"))
      .child(div().w(WEEK).flex_none().text_right().child("week"))
      .child(div().w(UPDATED).flex_none().text_right().child("updated"));
  }

  // The list's children: each section's heading, its accounts with their
  // pools and notes, or what it waits for. Gives the child that the cursor's
  // row is, to scroll to.
  /** @param {Section[]} shown @param {Theme} t @param {number} now */
  body(shown, t, now) {
    /** @param {string} text */
    const note = (text, color = t.muted) => div().flex_none().px(10).py(8).text_size(12.5).text_color(color).child(text);
    /** @param {string} text */
    const message = (text) => div().flex_none().px(34).pb(6).text_size(12).text_color(t.foreground).child(text);
    if (this.failed) return { children: [note(`Couldn't load accounts: ${this.failed}`, t.foreground)], cursorAt: -1 };
    if (!shown.length) return { children: [note(this.list ? "No Claude Code, Codex, Antigravity or Grok is installed." : "Loading accounts…")], cursorAt: -1 };
    const children = [];
    let i = 0, cursorAt = -1;
    for (const s of shown) {
      children.push(this.heading(s, t));
      if (!s.accounts) children.push(note("Loading accounts…"));
      for (const a of s.accounts ?? []) {
        // An account is one list item, so scrolling to the cursor shows its
        // name, its pools and its action line together.
        if (i === this.at) cursorAt = children.length;
        const action = this.actionLine(a, t);
        // flex_none like every other list child: a shrunk account would make
        // the scroll range too short and cut the last one off.
        children.push(v_flex().flex_none().children([
          this.row(a, i++, s.name, t, now),
          ...a.pools.map((p) => this.pool(p, keyOf(a), t, now)),
          ...(action ? [action] : []),
        ]));
        const shares = shareNote(a);
        if (shares) children.push(message(shares));
      }
      const empty = emptyNote(s);
      if (empty) children.push(note(empty));
      if (s.accounts) {
        if (i === this.at) cursorAt = children.length;
        children.push(this.toolRow({ tool: s.tool, row: "connect" }, i++, "plus", `Connect a ${s.name} account…`, t));
      }
      if (!s.kept.length) continue;
      const open = this.open.has(s.tool), text = `Kept history (${s.kept.length})`;
      if (i === this.at) cursorAt = children.length;
      children.push(this.toolRow({ tool: s.tool, row: "kept" }, i++, open ? "chevron-down" : "chevron-right", text, t, `${s.name}, ${text}, ${open ? "open" : "closed"}`));
      for (const a of open ? s.kept : []) {
        if (i === this.at) cursorAt = children.length;
        children.push(this.keptRow(a, i++, s.name, t, now));
      }
    }
    return { children, cursorAt };
  }

  // A line of a tool that Enter or a click runs: its connect row, or the one that
  // opens and closes its kept history.
  /** @param {ToolRow} row @param {number} i @param {string} glyph @param {string} text @param {Theme} t */
  toolRow(row, i, glyph, text, t, label = text) {
    return this.option(h_flex().h(31).gap(10).items_center(), row, i, label, t)
      .child(icon(glyph).size(14).text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(text));
  }

  // The title of a step, and the way back.
  /** @param {string} text @param {Theme} t */
  stepTitle(text, t) {
    return h_flex().items_center().gap(8)
      .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(text))
      .child(this.pill("acc-back", "Esc", "Back to the accounts", (cx) => {
        this.back();
        cx.notify();
      }, t));
  }

  // The Remove step: the account, what stands in the way or the question, and
  // the choices.
  /** @param {RemoveStep} step @param {Theme} t */
  removeStep(step, t) {
    const { a, facts, error } = step, account = a.id, running = this.removing.has(keyOf(a));
    const list = this.stepChoices(step);
    const text = error ?? (facts && removalText(facts, account));
    const known = facts ? historyLine(facts) : a.account;
    const waits = running ? `Removing ${account}…` : this.refreshing?.has(keyOf(a)) ? "Waiting for the usage refresh to end…" : "Checking the account…";
    return [
      this.stepTitle(`${a.status === "removed" ? "Delete the history of" : "Remove"} ${account}`, t),
      h_flex().pt(12).gap(8).items_center().text_size(12.8).text_color(t.muted)
        .child(logo(this.agent(a.tool), t)).child(div().flex_1().min_w(0).truncate().child(known || "No saved email")),
      ...(a.status === "removed" || !facts?.logsOut ? [] : [div().pt(6).text_size(12).text_color(t.muted).child("A removal logs the account out on this computer.")]),
      ...(list.length ? [
        div().pt(14).text_size(13).line_height("19px").role(error || facts.users ? "alert" : "status").accessibility_label(text).child(text),
        v_flex().pt(10).gap(6).role("list_box").accessibility_label("Answers").children(list.map((choice, i) => this.choice(step, choice, i, t))),
      ] : [h_flex().pt(14).text_size(13).child(this.progress(waits, t))]),
      ...(running ? [div().pt(8).text_size(12).text_color(t.muted).child("You can close this window. The removal goes on.")] : []),
    ];
  }

  /** @param {RemoveStep} step @param {Choice} choice @param {number} i @param {Theme} t */
  choice(step, { act, label, hint }, i, t) {
    const chosen = i === step.at;
    return v_flex().id(`acc-choice-${act}`).flex_none().px(12).py(8).gap(2).rounded(8).border_1().cursor_pointer()
      .border_color(chosen ? t.accent : t.input).bg(chosen ? t.selected : t.raised)
      .role("list_box_option").aria_selected(chosen).accessibility_label(hint ? `${label}. ${hint}.` : label)
      .when(chosen, (el) => el.aria_active_descendant())
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.choose(step, act, cx))
      .child(h_flex().gap(6).items_center().text_size(13).font_medium().text_color(t.foreground)
        .when(act === "delete", (el) => el.child(svg(spacesIcon("trash-2")).size(13).flex_none().text_color(t.blocked)))
        .child(label))
      .when(Boolean(hint), (el) => el.child(div().text_size(11.5).text_color(chosen ? t.foreground : t.muted).child(hint)));
  }

  // The name step: the new account's name, its full ID or why it cannot have
  // the name, and Log in, or Reconnect for the name of a removed account.
  /** @param {Theme} t */
  nameStep(t) {
    const tool = TOOLS.find((s) => s.tool === this.connectTool);
    const input = this.names[tool.tool];
    const typed = input.value().trim();
    const failed = Boolean(this.nameMessage);
    const account = newAccount(tool.tool, typed || tool.connect.placeholder).id;
    const known = this.typedRow(typed), kept = known?.status === "removed" ? known : null;
    const [action, says] = kept ? ACTIONS.reconnect : ACTIONS.login;
    const help = this.nameMessage ?? (kept
      ? `${account} has kept history: ${historyLine({ email: kept.account, sessions: kept.sessions })}. Reconnect brings it back.`
      : `Full name: ${account}.`);
    return [
      this.stepTitle(`Connect a ${tool.name} account`, t),
      div().pt(12).text_size(12.8).line_height("19px").text_color(t.muted)
        .child("Herdr sets up the account and opens a terminal. Log in there with your browser."),
      h_flex().pt(16).gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).h(36).px(10).gap(8).items_center().rounded(9).border_1().bg(t.background)
          .border_color(failed ? t.blocked : this.nameFocused ? t.accent : t.input)
          .child(logo(this.agent(tool.tool), t))
          .child(Input.new(input).flex_1().h_full().text_size(13).text_color(t.foreground)
            .accessibility_label(`Name of the new ${tool.name} account`)))
        .child(Button.new("acc-connect-login").h(36).px(14).flex().items_center().rounded(9).text_size(12.5).font_medium()
          .disabled(!typed)
          .when(Boolean(typed), (el) => el.bg(t.solid).text_color(t.solid_foreground).cursor_pointer())
          .when(!typed, (el) => el.bg(t.hover).text_color(t.dim))
          .accessibility_label(`${says} ${account}`).on_click((_e, cx) => this.submitName(cx))
          .child(action)),
      div().pt(6).px(2).text_size(11.5).line_height("16px").text_color(failed ? t.foreground : t.muted)
        .role(failed ? "alert" : "status").accessibility_label(help).child(help),
    ];
  }

  // A small button of the header, as the shipped dialogs' Esc. A disabled one
  // keeps its dim label on hover.
  /** @param {string} id @param {string} text @param {string} label @param {(cx: Context) => void} onClick @param {Theme} t */
  pill(id, text, label, onClick, t, disabled = false) {
    return Button.new(id).px(6).py(2).rounded(5).text_size(11).text_color(t.dim)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .focus((s) => s.bg(t.hover))
      .accessibility_label(label).on_click((_e, cx) => onClick(cx))
      .child(text);
  }

  // The list of accounts with its header.
  /** @param {Theme} t */
  accountList(t) {
    const now = Date.now() / 1000;
    const shown = sections(this.list, this.installed);
    this.rows = cursorRows(shown, this.open);
    this.at = Math.max(0, Math.min(this.at, this.rows.length - 1));
    const { children, cursorAt } = this.body(shown, t, now);
    // Bring the cursor's row into view when it moves.
    if (cursorAt >= 0 && cursorAt !== this.shown) this.scroll.scroll_to_item(cursorAt);
    this.shown = cursorAt;
    const anyDue = Boolean(this.list && !this.refreshing && this.list.some((a) => due(a, now)));
    const refreshLabel = this.refreshing ? "Refreshing…" : refreshTip(this.list ?? [], now);
    return [
      h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child("Accounts"))
        .child(this.pill("acc-refresh", "Refresh", `Refresh. ${refreshLabel}`, (cx) => this.refresh(cx), t, !anyDue)
          .tooltip(refreshLabel))
        .child(this.pill("acc-esc", "Esc", "Close", () => this.close(), t)),
      ...(this.short ? [] : [div().pt(12).text_size(12.8).line_height("19px").text_color(t.muted)
        .child("Your accounts and their limits. Usage refreshes when you open this, at most every 5 minutes per account.")]),
      // A scrollbar list scrolls only in a bounded box: the dialog's fixed height.
      v_flex().id("acc-list").flex_1().min_h(0).mt(8).pr(10).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        .role("list_box").accessibility_label("Accounts")
        .children(children),
    ];
  }

  render() {
    const t = /** @type {Theme} */ (theme());
    const size = overlaySize(this.openingSize);
    this.openingSize ??= size;
    const narrow = size.width < 390, short = size.height < 260;
    // Reflow can move the selected row even when its index stays the same.
    const aside = Boolean(this.connectTool || this.step);
    if (aside || narrow !== this.narrow || short !== this.short) this.shown = null;
    this.narrow = narrow;
    this.short = short;
    return v_flex().id("workbench-accounts").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .size_full().min_h(0).p(this.short || this.narrow ? 6 : 18).bg(t.popover).text_color(t.foreground)
      .when(aside, (el) => el.overflow_y_scrollbar())
      .children(this.step ? this.removeStep(this.step, t) : this.connectTool ? this.nameStep(t) : this.accountList(t));
  }
}
