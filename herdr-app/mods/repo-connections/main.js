// The Connections panel: the MCP servers of each account and of the repository of the shown
// terminal, and the services that the repository uses through a CLI. workbench-mcp.py reads
// the files and runs the tools. Only Check, which the user presses, connects to a server.
import { View, div } from "gpui-kit";
import { Button, Input, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, notify, run, theme, window } from "herdr";
import { shownTerminal } from "../../shared/last-terminal.js";
import { Lines } from "../../shared/lines.js";
import { openFile } from "../../shared/open.js";
import { Opening, panelShown } from "../../shared/panels.js";
import { tilde, workbenchRoot } from "../../shared/paths.js";
import { actions, addsInTerminal, checkAbout, count, formError, owner, question, reasons, scopes, stateText, wantsUser } from "./model.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Line, Stop } from "../../shared/lines.js" */
/** @import { Account, Action, Connections, RepoFile, Server, Service, Use } from "./model.js" */
/** @typedef {Record<string, Color>} Theme */
/** The last check of an account in a repository. `seen` is what the files said then, or "" until the next read. @typedef {{ busy: boolean, states: Record<string, string>, error: string, at: number, seen: string }} Check */
/** A server as one account has it, and where its row is. @typedef {{ id: string, account: string, server: Server }} Place */
/** The question that waits for an answer. @typedef {{ place: Place, action: Action }} Asking */

const TICK = 500;
const POLL = 10_000; // for changes of the files, as Sources does
const CHANGE_TIMEOUT = 200_000; // the helper stops a tool after 90 seconds, and reads the files around it
const WHO_FRESH = 600_000; // also for a check

/** @param {unknown} error */
const message = (error) => error instanceof Error ? error.message : String(error);

const helper = () => `${workbenchRoot(appHome())}/bin/workbench-mcp.py`;

/** @param {string[]} args @param {number} [timeout] */
async function ask(args, timeout = 30_000) {
  const r = await exec("python3", ["-I", helper(), ...args], { timeout });
  if (r.code !== 0) throw Error(r.stderr.trim().split("\n").at(-1) || "Workbench could not read the connections.");
  return JSON.parse(r.stdout);
}

/** The folder of the shown terminal, and the other computer that it is on. */
function shownFolder() {
  const pane = shownTerminal()?.pane;
  return { folder: pane?.cwd ?? home(), machine: pane?.terminal.includes("/") ? pane.terminal.split("/")[0] : "" };
}

/** @param {string} id @param {string} text @param {string} said @param {Theme} t @param {{ off?: boolean, chosen?: boolean }} [more] */
const button = (id, text, said, t, { off = false, chosen = false } = {}) => Button.new(id).disabled(off).flex().flex_none().items_center().h(22).px(8).rounded(5).text_size(12)
  .bg(t.raised).text_color(off ? t.dim : t.foreground).border_1().border_color(chosen ? t.accent : "#00000000").tooltip(said).accessibility_label(said).focus((s) => s.border_color(t.accent))
  .when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))).child(text);

export default class ConnectionsPanel extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.opening = new Opening("connections");
    /** @type {Map<string, boolean>} */
    this.folds = new Map();
    /** The row that shows its details. */
    this.open = "";
    /** @type {Asking | null} */
    this.asking = null;
    /** The change that runs, or "". */
    this.busy = "";
    /** Why the last change failed, and at which row. @type {{ id: string, text: string }} */
    this.failed = { id: "", text: "" };
    /** By account and repository. @type {Map<string, Check>} */
    this.checks = new Map();
    /** The signed-in account of each service CLI, by repository. @type {Map<string, { at: number, busy: boolean, found: Record<string, { account: string, note: string }> }>} */
    this.who = new Map();
    /** The answer for `folder`. @type {{ folder: string, at: number, found: Connections | null, error: string }} */
    this.result = { folder: "", at: 0, found: null, error: "" };
    /** The form that adds a server. @type {{ account: string, scope: string, error: string } | null} */
    this.form = null;
    this.reading = this.closed = this.typing = false;
    this.name = this.field("Name, such as sentry");
    this.address = this.field("https://… or a command");
    if (checking()) return;
    cx.timer.every(TICK, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focus(cx);
    });
  }

  /** @param {string} placeholder */
  field(placeholder) {
    const input = InputState.new({ placeholder });
    input.on("change", (_e, cx) => { if (this.form) this.form.error = ""; cx.notify(); });
    input.on("submit", (_e, cx) => this.submit(cx));
    input.on("focus", () => { this.typing = true; });
    input.on("blur", () => { this.typing = false; });
    return input;
  }

  close() {
    this.closed = true;
    this.handle.release();
    this.lines.release();
  }

  /** @param {Context} cx */
  focus(cx) {
    this.handle.focus();
    cx.notify();
  }

  // ---- Reads -------------------------------------------------------------------

  /** Read again if the folder changed or the answer is old. @param {Context} cx */
  follow(cx) {
    if (this.reading || this.busy || window()?.visible === false || !panelShown("connections")) return;
    const { folder, machine } = shownFolder();
    if (machine || folder === this.result.folder && Date.now() - this.result.at < POLL) return;
    this.read(folder, cx);
  }

  /** @param {string} folder @param {Context} cx */
  read(folder, cx) {
    this.reading = true;
    cx.spawn(async (cx) => {
      /** @type {Connections | null} */
      let found = null;
      let error = "";
      try { found = await ask(["list", folder]); }
      catch (e) { error = message(e); }
      this.reading = false;
      if (this.closed) return;
      const old = this.result;
      this.result = { folder, at: Date.now(), found, error };
      if (old.folder !== folder) {
        this.open = "";
        this.asking = this.form = null;
        this.failed = { id: "", text: "" };
      }
      if (found) this.keepChecks(found);
      if (old.folder !== folder || JSON.stringify([old.found, old.error]) !== JSON.stringify([found, error])) cx.notify();
      this.askWho(cx);
    });
  }

  /** Forget a check that is old, or from before a change of the files. @param {Connections} found */
  keepChecks({ repo, accounts }) {
    for (const { id, servers } of accounts) {
      const key = this.checkKey(id), check = this.checks.get(key);
      if (!check || check.busy) continue;
      const uses = repo.files.flatMap((file) => file.servers.map((server) => [file.path, server.name, server.target, server.uses?.find(({ account }) => account === id)]));
      const now = JSON.stringify([servers, uses]);
      check.seen ||= now;
      if (check.seen !== now || Date.now() - check.at > WHO_FRESH) this.checks.delete(key);
    }
  }

  /** Ask each service CLI of the repository for its account. This starts no MCP server. @param {Context} cx */
  askWho(cx) {
    const repo = this.result.found?.repo;
    const last = this.who.get(repo?.root ?? "");
    if (!repo?.services.length || last && (last.busy || Date.now() - last.at < WHO_FRESH)) return;
    const who = { at: Date.now(), busy: true, found: last?.found ?? {} };
    this.who.set(repo.root, who);
    cx.notify();
    cx.spawn(async (cx) => {
      try { who.found = await ask(["services", repo.root], 180_000); }
      catch { /* The rows say that the account is not known. */ }
      who.busy = false;
      if (!this.closed) cx.notify();
    });
  }

  /** @param {string} account */
  checkKey(account) {
    return JSON.stringify([account, this.result.found?.repo.root]);
  }

  /** @param {string} account @param {string} name */
  checked(account, name) {
    return this.checks.get(this.checkKey(account))?.states[name];
  }

  /** @param {Account} account @param {Context} cx */
  check({ id }, cx) {
    const key = this.checkKey(id);
    if (this.checks.get(key)?.busy) return;
    /** @type {Check} */
    const check = { busy: true, states: {}, error: "", at: Date.now(), seen: "" };
    this.checks.set(key, check);
    cx.notify();
    cx.spawn(async (cx) => {
      try { check.states = await ask(["check", id, this.result.folder], CHANGE_TIMEOUT); }
      catch (e) { check.error = message(e); }
      check.busy = false;
      check.at = Date.now();
      this.result.at = 0;
      if (!this.closed) cx.notify();
    });
  }

  // ---- Changes -----------------------------------------------------------------

  /** @param {Place} place @param {Action} action @param {Context} cx */
  press(place, action, cx) {
    if (this.busy) return;
    this.failed = { id: "", text: "" };
    const { account, server } = place, args = [account, this.result.folder, action.act, server.name, server.scope, server.source];
    if (action.act === "login") this.inTerminal(`Sign in · ${server.name}`, args);
    else if (question(action.act, server, account) && !(this.asking?.place.id === place.id && this.asking.action.act === action.act)) this.asking = { place, action };
    else this.change(place.id, args, cx);
    cx.notify();
  }

  /** The user signs in with the browser, and the tool can ask for more. @param {string} name @param {string[]} args */
  inTerminal(name, args) {
    // A check from before the sign-in would hide its result.
    this.checks.delete(this.checkKey(args[0]));
    run("space.new", { name, folder: this.result.folder, machine: "", argv: ["python3", "-I", helper(), "terminal", ...args] });
  }

  /** @param {string} id the row of the change @param {string[]} args @param {Context} cx */
  change(id, args, cx) {
    const { folder } = this.result;
    this.busy = id;
    this.asking = null;
    cx.spawn(async (cx) => {
      let error = "";
      try { await ask(["change", ...args], CHANGE_TIMEOUT); }
      catch (e) { error = message(e); }
      this.busy = "";
      if (this.closed || folder !== this.result.folder) {
        this.result.at = 0;
        if (!this.closed) cx.notify();
        if (error) notify({ level: "error", title: "Connections could not make the change", body: error });
        return;
      }
      this.failed = { id: error && id, text: error };
      if (!error) {
        this.checks.delete(this.checkKey(args[0]));
        if (this.form && id === `add-${this.form.account}`) this.form = null;
      }
      else if (this.form && id === `add-${this.form.account}`) this.form.error = error;
      this.result.at = 0;
      this.follow(cx);
      cx.notify();
    });
  }

  /** @param {Account} account @param {Context} cx */
  openForm({ id }, cx) {
    this.form = this.form?.account === id ? null : { account: id, scope: "user", error: "" };
    if (this.form) {
      this.name.set_value("");
      this.address.set_value("");
      cx.timer.after(0, () => this.name.focus());
    }
    cx.notify();
  }

  /** @param {Context} cx */
  submit(cx) {
    const { form } = this;
    if (!form || this.busy) return;
    const name = this.name.value().trim(), target = this.address.value().trim(), tool = form.account.split("-", 1)[0];
    form.error = formError(name, target);
    if (!form.error) {
      const args = [form.account, this.result.folder, "add", name, form.scope, target];
      if (addsInTerminal(tool, target)) {
        this.inTerminal(`Add · ${name}`, args);
        this.form = null;
      }
      else this.change(`add-${form.account}`, args, cx);
    }
    cx.notify();
  }

  // ---- The list ----------------------------------------------------------------

  /** @param {string} id @param {string} text @param {Theme} t @param {{ wrong?: boolean, inset?: number }} [more] @returns {Line} */
  note(id, text, t, { wrong = false, inset = 14 } = {}) {
    return { stops: [{ id }], draw: (chosen) => div().id(id).flex_none().pl(inset).pr(14).py(5).text_size(12).line_height("17px").text_color(wrong ? t.ansi1 : t.muted)
      .role(wrong ? "alert" : "status").accessibility_label(text).when(chosen === id, (el) => el.bg(t.selected)).child(text) };
  }

  /** @param {string} id @param {string} name @param {string} place @param {string} total @param {Theme} t @returns {Line} */
  header(id, name, place, total, t) {
    const stop = `group-${id}`, folded = Boolean(this.folds.get(id));
    /** @param {Context} cx */
    const press = (cx) => { this.folds.set(id, !folded); cx.notify(); };
    return { stops: [{ id: stop, press }], draw: (chosen) => Button.new(stop).flex().flex_none().w_full().px(14).pt(12).pb(4).gap(8).items_center().cursor_pointer()
      .tooltip(place).accessibility_label(`${name}, ${place}, ${total}, ${folded ? "folded" : "open"}`)
      .hover((s) => s.text_color(t.foreground)).focus((s) => s.bg(t.selected)).when(chosen === stop, (el) => el.bg(t.selected)).on_click((_e, cx) => press(cx))
      .child(div().flex_none().font_medium().child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(place))
      .child(div().flex_none().text_size(12).text_color(t.muted).child(`${total} · ${folded ? "Show" : "Hide"}`)) };
  }

  /** Buttons in one line, which wraps in a narrow panel. @param {{ id: string, text: string, about: string, off?: boolean, press: (cx: Context) => void }[]} list @param {Theme} t @param {{ before?: string, inset?: number }} [more] @returns {Line} */
  buttons(list, t, { before = "", inset = 14 } = {}) {
    return {
      stops: list.map(({ id, off, press }) => ({ id, press: off ? undefined : press })),
      draw: (chosen) => h_flex().flex_none().flex_wrap().pl(inset).pr(14).py(4).gap(6).items_center().text_size(12)
        .when(Boolean(before), (el) => el.child(div().min_w(0).text_color(t.foreground).child(before)))
        .children(list.map(({ id, text, about, off, press }) => button(id, text, about, t, { off, chosen: chosen === id }).on_click((_e, cx) => press(cx)))),
    };
  }

  /** The row of a server. A press shows or hides its details. @param {string} id @param {Server} server @param {string} state @param {boolean} wants @param {Theme} t @returns {Line} */
  row(id, server, state, wants, t) {
    const shown = this.open === id, under = [server.target, server.where].filter(Boolean).join(" · ");
    /** @param {Context} cx */
    const press = (cx) => {
      this.open = shown ? "" : id;
      this.asking = null;
      cx.notify();
    };
    return { stops: [{ id, press }], draw: (chosen) => Button.new(id).flex().flex_none().w_full().px(14).py(4).gap(8).items_center().cursor_pointer()
      .accessibility_label(`${server.name}. ${state}. ${under}. ${shown ? "Open" : "Closed"}`).tooltip(`${under}\n${server.shown}`)
      .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).when(shown || chosen === id, (el) => el.bg(t.selected)).on_click((_e, cx) => press(cx))
      .child(v_flex().flex_1().min_w(0).line_height("18px")
        .child(div().truncate().text_color(server.on ? t.foreground : t.dim).child(server.name))
        .child(div().truncate().text_size(12).line_height("16px").text_color(t.muted).child(under)))
      .child(div().flex_none().max_w("50%").truncate().text_size(12).text_color(wants ? t.blocked : t.muted).child(state)) };
  }

  /** The changes of a server for one account, or the question about one. @param {Place} place @param {Theme} t @param {Action[]} list @param {string} [before] @returns {Line[]} */
  changes(place, t, list, before = "") {
    const { asking } = this, { id, account, server } = place, inset = 26;
    const failed = this.failed.id === id ? [this.note(`failed-${id}`, this.failed.text, t, { wrong: true, inset })] : [];
    if (this.busy === id) return [this.note(`busy-${id}`, "Changing…", t, { inset })];
    if (asking?.place.id === id) {
      const { action } = asking, said = question(action.act, server, account);
      return [this.buttons([
        { id: `yes-${id}`, text: action.text, about: said, press: (cx) => this.press(place, action, cx) },
        { id: `no-${id}`, text: "Cancel", about: "Change nothing", press: (cx) => { this.asking = null; cx.notify(); } },
      ], t, { before: said, inset })];
    }
    if (!list.length && !before) return failed;
    return [...failed, this.buttons(list.map((action) => ({ id: `${action.act}-${id}`, text: action.text, about: action.about, off: Boolean(this.busy), press: (cx) => this.press(place, action, cx) })), t, { before, inset })];
  }

  /** Where the server is, and what can change it. @param {string} id @param {Server} server @param {boolean} opens @param {Theme} t @returns {Line[]} */
  source(id, server, opens, t) {
    const path = server.managed || (opens ? server.source : "");
    /** @param {Context} cx */
    const open = (cx) => { cx.spawn((cx) => openFile({ path }, cx)); };
    const told = `Defined in ${server.shown}${server.managed ? `, from ${tilde(server.managed, home())}` : ""}`;
    // The file of an account can have keys in it, so the panel gives only its name.
    return path ? [this.buttons([{ id: `open-${id}`, text: server.managed ? "Open source" : "Open file", about: path, press: open }], t, { before: told, inset: 26 })] : [this.note(`open-${id}`, told, t, { inset: 26 })];
  }

  /** @param {Account} account @param {Theme} t @returns {Line[]} */
  account(account, t) {
    const { id, name, servers, shown } = account, folded = this.folds.get(id), check = this.checks.get(this.checkKey(id)), about = checkAbout(account.tool);
    const head = this.header(id, `${name} · ${id.slice(account.tool.length + 1)}`, shown, account.error ? "Not read" : count(servers.length), t);
    if (folded) return [head];
    if (account.error) return [head, this.note(`error-${id}`, account.error, t, { wrong: true })];
    const rows = servers.flatMap((server, i) => {
      const row = `server-${id}-${i}-${server.name}`, checked = this.checked(id, server.name), place = { id: row, account: id, server };
      const line = this.row(row, server, stateText(server, checked), wantsUser(server, checked), t);
      if (this.open !== row) return [line];
      return [line, ...this.source(row, server, false, t), ...this.changes(place, t, actions(server, id, checked)), ...reasons(server, [server.why]).map((why, n) => this.note(`why-${row}-${n}`, why, t, { inset: 26 }))];
    });
    const tools = this.buttons([
      ...about ? [{ id: `check-${id}`, text: check?.busy ? "Checking…" : "Check", about, off: Boolean(check?.busy) || !servers.length && !this.result.found?.repo.files.length, press: (/** @type {Context} */ cx) => this.check(account, cx) }] : [],
      ...account.add ? [] : [{ id: `add-${id}`, text: this.form?.account === id ? "Cancel" : "Add a server…", about: `Add a server to ${id}`, off: Boolean(this.busy), press: (/** @type {Context} */ cx) => this.openForm(account, cx) }],
    ], t);
    return [
      head, tools,
      ...about ? [] : [this.note(`nocheck-${id}`, "Antigravity has no command that checks a connection. See /mcp in a session.", t)],
      ...account.add ? [this.note(`noadd-${id}`, account.add, t)] : [],
      ...check?.error ? [this.note(`checkerror-${id}`, check.error, t, { wrong: true })] : [],
      ...this.form?.account === id ? [this.formLine(account, t)] : [],
      ...rows, ...servers.length ? [] : [this.note(`empty-${id}`, "No servers.", t)],
    ];
  }

  /** @param {Account} account @param {Theme} t @returns {Line} */
  formLine({ id, tool }, t) {
    const { form } = this, choices = scopes(tool), busy = this.busy === `add-${id}`;
    /** @param {InputState} input @param {string} label */
    const field = (input, label) => h_flex().h(28).px(8).items_center().rounded(6).border_1().border_color(form.error ? t.blocked : t.input).bg(t.background)
      .child(Input.new(input).flex_1().h_full().text_size(12.5).text_color(t.foreground).accessibility_label(label));
    const help = form.error || (addsInTerminal(tool, this.address.value().trim()) ? "Codex adds it in a terminal, because it can sign in at once." : "Do not put a key here. If the server needs one, add it to the file after this.");
    return { stops: [{ id: `form-${id}`, press: () => this.name.focus() }], draw: () => v_flex().id(`form-${id}`).flex_none().mx(14).my(4).p(10).gap(8).rounded(8).bg(t.raised)
      .child(field(this.name, "Name of the new server")).child(field(this.address, "Address or command of the new server"))
      .when(choices.length > 1, (el) => el.child(h_flex().flex_wrap().gap(4).children(choices.map(({ scope, text, about }) => button(`scope-${scope}`, text, about, t, { chosen: scope === form.scope })
        .selected(scope === form.scope).on_click((_e, cx) => { form.scope = scope; cx.notify(); })))))
      .child(div().text_size(12).line_height("16px").text_color(form.error ? t.foreground : t.muted).role(form.error ? "alert" : "status").accessibility_label(help).child(help))
      .child(h_flex().justify_end().child(button("form-add", busy ? "Adding…" : "Add", "Add the server", t, { off: Boolean(this.busy) }).bg(t.selected).on_click((_e, cx) => this.submit(cx)))) };
  }

  /** A server of a file in the repository, with one line for each account that loads the file. @param {string} id @param {RepoFile} file @param {Server} server @param {Account[]} accounts @param {Theme} t @returns {Line[]} */
  shared(id, file, server, accounts, t) {
    const uses = server.uses ?? [], here = { ...server, where: file.file };
    /** @param {Use} use @returns {Server} */
    const as = (use) => ({ ...here, ...use, why: { ...server.why, ...use.why, remove: "No" } });
    const states = uses.map((use) => stateText(use, this.checked(use.account, server.name)));
    const state = new Set(states).size > 1 ? `${uses.filter(({ on }) => on).length} of ${uses.length} accounts` : states[0] ?? "No account loads it";
    const line = this.row(id, { ...here, on: uses.some(({ on }) => on) }, state, uses.some((use) => wantsUser(use, this.checked(use.account, server.name))), t);
    if (this.open !== id) return [line];
    const each = uses.flatMap((use) => {
      const checked = this.checked(use.account, server.name), mine = as(use);
      return this.changes({ id: `${id}-${use.account}`, account: use.account, server: mine }, t, actions(mine, use.account, checked), `${use.account}: ${stateText(use, checked)}`);
    });
    const remover = owner(file.tool, accounts), can = remover ? actions({ ...here, remote: false, why: { ...server.why, switch: "No" } }, remover) : [];
    const whys = [server.why, ...uses.map(({ why }) => why)];
    return [line, ...this.source(id, server, true, t), ...each, ...this.changes({ id, account: remover, server: here }, t, can),
      ...reasons(server, whys).map((why, n) => this.note(`why-${id}-${n}`, why, t, { inset: 26 }))];
  }

  /** @param {Connections} found @param {Theme} t @returns {Line[]} */
  repository({ repo, accounts }, t) {
    const total = repo.files.reduce((sum, { servers }) => sum + servers.length, 0), head = this.header("repo", repo.git ? "This repository" : "This folder", repo.shown, count(total), t);
    if (this.folds.get("repo")) return [head];
    return [head,
      ...repo.files.flatMap((file, i) => file.error ? [this.note(`file-${i}`, `${file.file}: ${file.error}`, t, { wrong: true })]
        : file.servers.flatMap((server, n) => this.shared(`repo-${i}-${n}-${server.name}`, file, server, accounts, t))),
      ...total ? [] : [this.note("repo-empty", "No servers in the files of this repository.", t)]];
  }

  /** @param {Service[]} services @param {Theme} t @returns {Line[]} */
  services(services, t) {
    if (!services.length) return [];
    const asked = this.who.get(this.result.found?.repo.root ?? "");
    const head = this.header("services", "Services", "Read only, from the CLI of each one", `${services.length}`, t);
    if (this.folds.get("services")) return [head];
    return [head, ...services.map(({ id, name, project, source, shown, note }, i) => {
      const stop = `service-${i}`, who = asked?.found[id], account = who ? who.account || who.note : asked?.busy ? "Checking…" : "Account not known";
      const under = [project || note || "No project in this file", shown].join(" · ");
      return /** @type {Line} */ ({ stops: [{ id: stop }], draw: (chosen) => h_flex().id(stop).role("list_item").flex_none().px(14).py(4).gap(8).items_center().when(chosen === stop, (el) => el.bg(t.selected))
        .accessibility_label(`${name}. ${under}. ${account}`).tooltip(tilde(source, home()))
        .child(v_flex().flex_1().min_w(0).line_height("18px").child(div().truncate().child(name)).child(div().truncate().text_size(12).line_height("16px").text_color(t.muted).child(under)))
        .child(div().flex_none().max_w("50%").truncate().text_size(12).text_color(t.muted).child(account)) });
    })];
  }

  /** @param {string} folder @param {string} machine @param {Theme} t @returns {Line[]} */
  list(folder, machine, t) {
    const { found, error } = this.result;
    if (machine) return [this.note("remote", "Connections reads only this computer. This terminal runs on another one.", t)];
    if (folder !== this.result.folder) return [this.note("reading", "Reading…", t)];
    const failed = error ? [this.note("error", error, t, { wrong: true })] : [];
    if (!found) return failed;
    const none = found.accounts.length ? [] : [this.note("no-accounts", "No account is connected. Open Accounts to connect one.", t)];
    return [...failed, ...this.repository(found, t), ...this.services(found.repo.services, t), ...found.accounts.flatMap((account) => this.account(account, t)), ...none];
  }

  /** @param {{ key: string }} event @param {Context} cx */
  keyPressed({ key }, cx) {
    if (key === "escape" && (this.form || this.asking)) {
      this.form = this.asking = null;
      this.focus(cx);
    }
    else if (this.typing) return; // the keys belong to the field
    else if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
    else if (!this.lines.key(key, this.handle.is_focused(), cx)) return;
    cx.stop_propagation();
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { folder, machine } = checking() ? { folder: "/", machine: "" } : shownFolder();
    this.opening.now(cx, (cx) => this.focus(cx));
    const place = folder === home() ? "~" : tilde(folder, home());
    return v_flex().id("connections").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .accessibility_label("Connections").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .child(v_flex().flex_none().px(14).pt(10).pb(5).line_height("19px")
        .child(div().font_medium().child("Connections"))
        .child(div().id("connections-place").truncate().text_size(12).text_color(t.muted).tooltip(place).child(place)))
      .child(this.lines.draw("connections-list", this.list(folder, machine, t), !checking() && this.handle.is_focused(), cx));
  }
}
