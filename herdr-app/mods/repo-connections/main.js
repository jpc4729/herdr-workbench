// The Connections panel: each MCP server once, with the accounts that have it, and the services that
// the repository of the shown terminal uses through a CLI. workbench-mcp.py reads the files and
// runs the tools. Only Check, which the user presses, connects to a server.
import { View, div, svg } from "gpui-kit";
import { Button, Input, InputState, Switch, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, notify, run, settings, theme, window } from "herdr";
import { shownTerminal } from "../../shared/last-terminal.js";
import { clock } from "../../shared/checks.js";
import { Filter } from "../../shared/filter.js";
import { Lines } from "../../shared/lines.js";
import { openFile } from "../../shared/open.js";
import { Opening, panelShown } from "../../shared/panels.js";
import { tilde, workbenchRoot } from "../../shared/paths.js";
import { hostsWithoutLogo, logo, serviceOf, toolBrand } from "./brands.js";
import { accountName, actions, addsInTerminal, authOf, checkAbout, draft, formError, groups, labels, lastText, markOf, owner, question, reasons, runs, safeText, scopes, split, stateText, wantsUser } from "./model.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line, Stop } from "../../shared/lines.js" */
/** @import { Account, Action, Connections, Group, Mark, Place, Server, Service } from "./model.js" */
/** @typedef {Record<string, Color>} Theme */
/** The last check of an account in a repository. `seen` is what the files said then, or "" until the next read. @typedef {{ busy: boolean, states: Record<string, string>, error: string, at: number, seen: string }} Check */
/** A button. `main` is the next step, `on` the choice of a group, and `brand` a logo before the text. @typedef {{ id: string, text: string, about: string, off?: boolean, on?: boolean, main?: boolean, brand?: string, press: (cx: Context) => void }} Press */
/** The form that adds a server. `filled` says that it comes from the page of a service. @typedef {{ account: string, scope: string, error: string, filled: boolean }} Form */
/** The question that waits for an answer. @typedef {{ place: Place, action: Action }} Asking */

const TICK = 500;
const POLL = 10_000; // for changes of the files, as Sources does
const CHANGE_TIMEOUT = 200_000; // the helper stops a tool after 90 seconds, and reads the files around it
const WHO_FRESH = 600_000; // also for a check
const INSET = 38; // of the details of an account, below its name
const SWITCH = 36; // the px of a switch with its border
const ROW = 26; // the px of a service in the table
const COL = 24; // the px of an account in the table
const NAME = 120; // the least room for the name of a service
const WIDTH = 368; // of the panel, until the first measure
const MOST = 3; // of the services that need the user, before “more”

/** The sign-in, if the server waits for it. One that does not connect has another problem. @param {Server} server @param {string} account @param {string} [checked] */
const loginOf = (server, account, checked) => server.on && checked !== "failed" && authOf(server, checked) === "needed" ? actions(server, account, checked).find(({ act }) => act === "login") : undefined;

/** @param {string} account */
const toolOf = (account) => account.split("-", 1)[0];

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

/** @param {Press} item @param {Theme} t @param {string} [chosen] the stop of the keys */
const button = ({ id, text, about, off = false, on = false, main = false, brand = "", press }, t, chosen = "") => Button.new(id).disabled(off).selected(on).flex().flex_none().items_center().h(22).px(8).gap(5).rounded(5).text_size(12)
  .bg(on || main ? t.selected : t.raised).text_color(off ? t.dim : t.foreground).border_1().border_color(chosen === id || on ? t.accent : "#00000000").tooltip(about).accessibility_label(about).focus((s) => s.border_color(t.accent))
  .when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => press(cx))).when(Boolean(brand), (el) => el.child(logo(brand, t))).child(text);

/** A mark of the table. Each has its own form, because color alone says nothing to some users. @param {Mark | "unread"} mark @param {Theme} t @param {number} [many] servers of one account */
function sign(mark, t, many = 1) {
  if (mark === "wants") return h_flex().size(14).flex_none().rounded(7).items_center().justify_center().bg(t.blocked).text_size(10).line_height("14px").font_semibold().text_color("#FFFFFF").child("!");
  if (mark === "unread") return div().flex_none().text_size(11).text_color(t.muted).child("?");
  if (mark === "none") return div().w(6).h(1).flex_none().bg(t.border);
  if (many > 1) return div().flex_none().text_size(11).font_medium().text_color(mark === "off" ? t.dim : t.foreground).child(`${many}`);
  if (mark === "ok") return svg("mods/workspace-chrome/check.svg").size(12).flex_none().text_color(t.ansi2);
  return div().size(8).flex_none().rounded(4).when(mark === "on", (el) => el.bg(t.muted)).when(mark === "off", (el) => el.border_1().border_color(t.muted));
}

/** @param {Theme} t */
const warning = (t) => h_flex().h(17).flex_none().items_center().child(sign("wants", t));

/** The state of a service that needs the user. Red text would be hard to read on a dark panel. @param {string} state @param {Theme} t */
const warned = (state, t) => h_flex().flex_none().gap(5).items_center().text_size(12).line_height("16px").text_color(t.foreground).child(sign("wants", t)).child(state);

export default class ConnectionsPanel extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.lines = new Lines();
    this.opening = new Opening("connections");
    /** Of the panel. @type {number} */
    this.width = WIDTH;
    /** The service whose page shows, or "". */
    this.page = "";
    /** The account of the page that shows its details. @type {string} */
    this.open = "";
    /** Whether all services that need the user show. */
    this.more = false;
    /** @type {Asking | null} */
    this.asking = null;
    /** The change that runs, or "". */
    this.busy = "";
    /** Why the last change failed, and at which row. @type {{ id: string, text: string }} */
    this.failed = { id: "", text: "" };
    /** By account and repository. @type {Map<string, Check>} */
    this.checks = new Map();
    /** What the last check said of each server. It stays after a change of the files, and only in memory. @type {Map<string, { at: number, text: string }>} */
    this.last = new Map();
    /** The accounts whose check runs or waits. @type {Set<string>} */
    this.queue = new Set();
    /** The signed-in account of each service CLI, by repository. @type {Map<string, { at: number, busy: boolean, found: Record<string, { account: string, note: string }> }>} */
    this.signedIn = new Map();
    /** The answer for `folder`. @type {{ folder: string, at: number, found: Connections | null, error: string, groups?: Group[], keys?: Map<string, string> }} */
    this.result = { folder: "", at: 0, found: null, error: "" };
    /** @type {Form | null} */
    this.form = null;
    this.reading = this.closed = this.typing = false;
    this.name = this.field("Name, such as sentry");
    this.address = this.field("https://… or a command");
    this.filter = new Filter({ name: "connections", lines: this.lines, back: (cx) => this.focus(cx) });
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
    this.filter.release();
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
    const began = Date.now();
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
        this.open = this.page = "";
        this.asking = this.form = null;
        this.failed = { id: "", text: "" };
      }
      if (found) this.keepChecks(found, began);
      if (found && !this.groups().some(({ key }) => key === this.page)) this.page = "";
      if (old.folder !== folder || JSON.stringify([old.found, old.error]) !== JSON.stringify([found, error])) cx.notify();
      this.askWho(cx);
    });
  }

  /** Forget a check that is old, or from before a change of the files. @param {Connections} found @param {number} began when the read of it began */
  keepChecks({ repo, accounts }, began) {
    for (const { id, servers } of accounts) {
      const key = this.checkKey(id), check = this.checks.get(key);
      if (!check || check.busy || began < check.at) continue; // a check can change the saved sign-in
      const uses = repo.files.flatMap((file) => file.servers.map((server) => [file.path, server.name, server.target, server.uses?.find(({ account }) => account === id)]));
      const now = JSON.stringify([servers, uses], (name, value) => name === "icon" || name === "link" ? undefined : value); // these can change with no change of the server
      check.seen ||= now;
      if (check.seen !== now || Date.now() - check.at > WHO_FRESH) this.checks.delete(key);
    }
  }

  /** Ask each service CLI of the repository for its account. This starts no MCP server. @param {Context} cx */
  askWho(cx) {
    const repo = this.result.found?.repo;
    const last = this.signedIn.get(repo?.root ?? "");
    if (!repo?.services.length || last && (last.busy || Date.now() - last.at < WHO_FRESH)) return;
    const who = { at: Date.now(), busy: true, found: last?.found ?? {} };
    this.signedIn.set(repo.root, who);
    cx.notify();
    cx.spawn(async (cx) => {
      try { who.found = await ask(["services", repo.root], 180_000); }
      catch { /* The rows say that the account is not known. */ }
      who.busy = false;
      if (!this.closed) cx.notify();
    });
  }

  /** Each service once. The app stops a render after 50 ms, so this and `checkKey` keep their result until the next read. */
  groups() {
    const { result } = this;
    return result.groups ??= result.found ? groups(result.found, serviceOf) : [];
  }

  /** @param {string} account */
  checkKey(account) {
    const keys = this.result.keys ??= new Map(), key = keys.get(account) ?? JSON.stringify([account, this.result.found?.repo.root]);
    keys.set(account, key);
    return key;
  }

  /** @param {string} account @param {string} name */
  checked(account, name) {
    return this.checks.get(this.checkKey(account))?.states[name];
  }

  /** Whether the tool has a check, and the account a server for it. @param {Account} account */
  canCheck({ tool, servers, error }) {
    return !error && Boolean(checkAbout(tool)) && (servers.length > 0 || Boolean(this.result.found?.repo.files.length));
  }

  /** The tools work at the same time, but the accounts of one tool one by one, because they can share sign-ins. @param {Account[]} accounts @param {Context} cx */
  checkAll(accounts, cx) {
    const { folder } = this.result, waiting = accounts.filter(({ id }) => !this.queue.has(id));
    for (const { id } of waiting) this.queue.add(id);
    for (const tool of new Set(waiting.map((account) => account.tool))) {
      cx.spawn(async (cx) => {
        for (const account of waiting.filter((account) => account.tool === tool)) {
          if (!this.closed && folder === this.result.folder) await this.check(account, cx);
          this.queue.delete(account.id);
        }
        if (!this.closed) cx.notify();
      });
    }
    cx.notify();
  }

  /** @param {Account} account @param {Context} cx */
  async check({ id }, cx) {
    const key = this.checkKey(id), { found, folder } = this.result;
    /** @type {Check} */
    const check = { busy: true, states: {}, error: "", at: Date.now(), seen: "" };
    this.checks.set(key, check);
    if (found) this.getIcons(id, found, cx);
    cx.notify();
    try { check.states = await ask(["check", id, folder], CHANGE_TIMEOUT); }
    catch (e) { check.error = safeText(message(e)); }
    check.busy = false;
    check.at = Date.now();
    if (found) this.keepLast(id, found, check);
    this.result.at = 0;
    if (!this.closed) cx.notify();
  }

  /** @param {string} account @param {string} root @param {Pick<Server, "name" | "source">} server */
  lastKey(account, root, { name, source }) {
    return JSON.stringify([account, root, name, source]);
  }

  /** The servers that an account has or loads from the repository. @param {string} id @param {Connections} found @returns {Server[]} */
  serversOf(id, { repo, accounts }) {
    const uses = repo.files.flatMap(({ servers }) => servers.flatMap((server) => (server.uses ?? []).filter(({ account }) => account === id).map((use) => ({ ...server, ...use }))));
    return [...accounts.find((account) => account.id === id)?.servers ?? [], ...uses];
  }

  /** Ask the websites of services without a logo here for their icon. Only a check does this, because the list contacts nobody. @param {string} id @param {Connections} found @param {Context} cx */
  getIcons(id, found, cx) {
    const hosts = hostsWithoutLogo(this.serversOf(id, found));
    if (!hosts.length) return;
    cx.spawn(async (cx) => {
      try { await ask(["icons", ...hosts], CHANGE_TIMEOUT); }
      catch { return; } // The rows keep the plug.
      this.result.at = 0;
      if (!this.closed) cx.notify();
    });
  }

  /** @param {string} id of the account @param {Connections} found the servers when the check began @param {Check} check */
  keepLast(id, found, { states, error, at }) {
    const { repo } = found;
    for (const server of this.serversOf(id, found)) {
      this.last.set(this.lastKey(id, repo.root, server), { at, text: lastText(server, states[server.name], error) });
    }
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

  /**
   * Forget the checks of an account from before a change, also in other repositories, because a sign-in counts in each.
   * The accounts of Codex share a sign-in with the same name and address, so of the others only this server is not known.
   * @param {string} account @param {string} name of the server
   */
  forget(account, name) {
    /** @param {string} id */
    const link = (id) => this.result.found?.accounts.find((one) => one.id === id)?.servers.find((server) => server.name === name)?.link;
    const mine = link(account);
    for (const [key, check] of this.checks) {
      const [other] = JSON.parse(key), its = link(other);
      const shares = toolOf(account) === "codex" && toolOf(other) === "codex" && (mine === undefined || its === undefined || mine === its);
      if (other === account || shares && check.busy) this.checks.delete(key);
      else if (shares) delete check.states[name];
    }
  }

  /** The user signs in with the browser, and the tool can ask for more. @param {string} name @param {string[]} args */
  inTerminal(name, args) {
    this.forget(args[0], args[3]); // a check from before the sign-in would hide its result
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
      this.forget(args[0], args[3]);
      if (this.closed || folder !== this.result.folder) {
        this.result.at = 0;
        if (!this.closed) cx.notify();
        if (error) notify({ level: "error", title: "Connections could not make the change", body: error });
        return;
      }
      this.failed = { id: error && id, text: error };
      if (!error && id === "add") {
        this.form = null;
        if (this.typing) this.focus(cx); // the field is gone, so the keys would go nowhere
        this.typing = false;
      }
      else if (this.form && id === "add") this.form.error = error;
      this.result.at = 0;
      this.follow(cx);
      cx.notify();
    });
  }

  /** @param {Context} cx @param {string} [account] @param {{ name: string, target: string } | null} [filled] */
  openForm(cx, account = "", filled = null) {
    const accounts = this.result.found?.accounts ?? [], first = accounts.find(({ add, error }) => !add && !error) ?? accounts[0];
    this.form = { account: account || (first?.id ?? ""), scope: "user", error: "", filled: Boolean(filled) };
    this.asking = null;
    this.name.set_value(filled?.name ?? "");
    this.address.set_value(filled?.target ?? "");
    this.lines.choose("");
    cx.timer.after(0, () => this.name.focus());
    cx.notify();
  }

  /** Show the page of a service. @param {string} key @param {Context} cx @param {string} [open] the account that shows its details */
  go(key, cx, open = "") {
    this.page = key;
    this.open = open;
    this.asking = null;
    this.lines.choose("");
    this.focus(cx);
  }

  /** From the form to the page or the list, and from the page to its line in the list. @param {Context} cx */
  back(cx) {
    if (this.form) this.form = null;
    else {
      this.lines.choose(`row-${this.page}`);
      this.page = "";
    }
    this.asking = null;
    this.focus(cx);
  }

  /** @param {Context} cx */
  submit(cx) {
    const { form } = this;
    const account = this.result.found?.accounts.find(({ id }) => id === form?.account);
    if (!form || this.busy || !account || account.error || account.add) return; // Enter in a field also comes here
    const name = this.name.value().trim(), target = this.address.value().trim(), tool = toolOf(form.account);
    form.error = formError(name, target);
    if (!form.error) {
      const args = [form.account, this.result.folder, "add", name, form.scope, target];
      if (addsInTerminal(tool, target)) {
        this.inTerminal(`Add · ${name}`, args);
        this.form = null;
        this.focus(cx);
      }
      else this.change("add", args, cx);
    }
    cx.notify();
  }

  // ---- The parts of a line -------------------------------------------------------

  /** @param {string} id @param {string} text @param {Theme} t @param {{ wrong?: boolean, inset?: number }} [more] @returns {Line} */
  note(id, text, t, { wrong = false, inset = 14 } = {}) {
    return { stops: [{ id }], draw: (chosen) => h_flex().id(id).flex_none().items_start().pl(inset).pr(14).py(5).gap(6).text_size(12).line_height("17px").text_color(wrong ? t.foreground : t.muted)
      .role(wrong ? "alert" : "status").accessibility_label(text).when(chosen === id, (el) => el.bg(t.selected)).when(wrong, (el) => el.child(warning(t))).child(div().flex_1().min_w(0).child(text)) };
  }

  /** @param {string} text @param {Theme} t @param {{ brand?: string, end?: string }} [more] @returns {Line} */
  caption(text, t, { brand = "", end = "" } = {}) {
    return { draw: () => h_flex().flex_none().px(14).pt(12).pb(4).gap(6).items_center().text_size(12).text_color(t.muted)
      .when(Boolean(brand), (el) => el.child(logo(brand, t))).child(div().flex_1().min_w(0).truncate().child(text)).child(div().flex_none().child(end)) };
  }

  /** Buttons in one line, which wraps in a narrow panel. @param {Press[]} list @param {Theme} t @param {{ before?: string, inset?: number, wide?: boolean }} [more] `wide` puts the buttons below the text @returns {Line} */
  buttons(list, t, { before = "", inset = 14, wide = false } = {}) {
    return {
      stops: list.map(({ id, off, press }) => ({ id, press: off ? undefined : press })),
      draw: (chosen) => h_flex().flex_none().flex_wrap().pl(inset).pr(14).py(4).gap(6).items_center().text_size(12)
        .when(Boolean(before), (el) => el.child(div().min_w(0).when(wide, (el) => el.w_full()).text_color(wide ? t.foreground : t.muted).child(before)))
        .children(list.map((item) => button(item, t, chosen))),
    };
  }

  /** The name of an account, such as “Codex · default”. @param {string} id */
  who(id) {
    const account = this.result.found?.accounts.find((account) => account.id === id);
    return account ? accountName(account) : id;
  }

  /** Several accounts in few words, such as “Codex · default, work; Grok · default”. @param {string[]} ids */
  names(ids) {
    return [...new Set(ids.map(toolOf))].map((tool) => ids.filter((id) => toolOf(id) === tool).map((id, i) => i ? id.slice(tool.length + 1) : this.who(id)).join(", ")).join("; ");
  }

  /** @param {Place} place */
  said({ account, server }) {
    return stateText(server, this.checked(account, server.name));
  }

  /** What an account has of a service, in one mark. @param {Place[]} places */
  mark(places) {
    return markOf(places.map(({ account, server }) => ({ server, checked: this.checked(account, server.name) })));
  }

  /** What a screen reader and the tooltip say of a service. @param {Group} group */
  about(group) {
    const { name, file, under, places } = group;
    return [file ? `${name}, in ${file.file}` : under ? `${name}, ${under}` : name, ...places.length ? places.map((place) => this.line(group, place)) : ["No account loads it"]];
  }

  /** @param {Group} group @param {Place} place */
  line(group, place) {
    return `${[this.who(place.account), place.own].filter(Boolean).join(", ")}: ${this.said(place)}`;
  }

  // ---- The table and the tiles ---------------------------------------------------

  /** Whether each account has its own column. A narrow panel has only the total. @param {Account[]} accounts */
  columns(accounts) {
    return this.width - 24 - accounts.length * COL >= NAME;
  }

  /** The services that need the user come first. @param {Group[]} list @param {Theme} t @returns {Line[]} */
  needs(list, t) {
    const all = list.flatMap((group) => {
      const places = group.places.filter(({ account, server }) => wantsUser(server, this.checked(account, server.name)));
      if (!places.length) return [];
      const { id, account, server } = places[0], states = new Set(places.map((place) => this.said(place))), state = states.size > 1 ? "Needs you" : [...states][0];
      // One sign-in counts for all accounts of Codex with this name and address. For other accounts, the page has a button for each.
      const one = places.every((place) => place === places[0] || place.server.shared && place.server.name === server.name && place.server.link === server.link);
      const many = new Set(places.map((place) => place.account)).size;
      const whose = [many > 1 && !one ? `${many} accounts` : server.shared ? "all Codex accounts" : account.slice(toolOf(account).length + 1), one && places[0].own, group.under].filter(Boolean).join(" · ");
      const login = one && loginOf(server, this.who(account), this.checked(account, server.name));
      const go = (/** @type {Context} */ cx) => this.go(group.key, cx, id);
      return [{ id: `need-${group.key}`, group, state, whose, last: !login, brand: one || many === 1 ? toolBrand(toolOf(account)) : "", go, about: [group.name, ...places.map((place) => this.line(group, place))],
        button: login ? this.act(places[0], login, true) : { id: `more-${id}`, main: true, text: "Details", about: `Show what to do for ${group.name}`, press: go } }];
    }).sort((a, b) => Number(a.last) - Number(b.last));
    if (!all.length) return [];
    const shown = this.more || all.length <= MOST + 1 ? all : all.slice(0, MOST), rest = all.length - shown.length;
    /** @type {Press[]} */
    const more = all.length <= MOST + 1 ? [] : [{ id: "need-more", text: rest ? `${rest} more` : "Show fewer", about: rest ? `Show ${rest} more that need you` : "Show only the first ones", press: (cx) => { this.more = !this.more; cx.notify(); } }];
    return [{
      stops: [...shown.flatMap(({ id, go, button: { id: other, off, press } }) => [{ id, press: go }, { id: other, press: off ? undefined : press }]), ...more],
      draw: (chosen) => v_flex().id("needs").flex_none().mx(8).mt(2).mb(4).p(3).rounded(8).bg(t.raised).role("group").accessibility_label(`${all.length} need you`)
        .children(shown.map(({ id, group, state, whose, brand, go, about, button: action }) => h_flex().h(28).pr(3).gap(6).items_center()
          .child(Button.new(id).flex().flex_1().min_w(0).h(26).px(5).gap(8).items_center().rounded(5).cursor_pointer().tooltip(about.join("\n")).accessibility_label(`${about.join(". ")}.`)
            .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).when(chosen === id, (el) => el.bg(t.selected)).on_click((_e, cx) => go(cx))
            .child(this.picture(group, t)).child(div().min_w(0).truncate().child(group.name))
            .child(h_flex().flex_1().min_w(0).gap(4).items_center().when(Boolean(brand), (el) => el.child(logo(brand, t))).child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(whose)))
            .child(warned(state, t)))
          .child(button(action, t, chosen))))
        .when(more.length > 0, (el) => el.child(h_flex().h(28).px(3).child(button(more[0], t, chosen)))),
    }];
  }

  /** @param {Group} group @param {Theme} t */
  picture({ brand, places, server }, t) {
    return logo(brand, t, server?.icon || places.find((place) => place.server.icon)?.server.icon);
  }

  /** The names of the columns. A click filters the list by the account. @param {Account[]} accounts @param {Theme} t @returns {Line} */
  heads(accounts, t) {
    const names = labels(accounts), query = this.filter.query();
    return { draw: () => h_flex().flex_none().pl(14).pr(10).pt(4).pb(2).items_end().text_color(t.muted)
      .child(div().flex_1().min_w(0).pb(2).truncate().text_size(12).child("Service"))
      .children(accounts.map(({ id, tool, shown }) => {
        const busy = this.queue.has(id), only = query === id, about = `${this.who(id)}, ${shown}${busy ? ". Checking…" : ""}. ${only ? "Shows only its services. Click to show all" : "Click to show only its services"}.`;
        return Button.new(`head-${id}`).selected(only).flex().flex_col().w(COL).flex_none().items_center().gap(2).py(2).rounded(5).cursor_pointer().tooltip(about).accessibility_label(about)
          .when(only, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => only ? this.filter.hide(cx) : this.filter.show(cx, id))
          .child(logo(toolBrand(tool), t)).child(div().text_size(9).line_height("11px").child(busy ? "…" : names.get(id) ?? ""));
      })) };
  }

  /** @param {Group} group @param {Account[]} accounts @param {boolean} columns @param {Theme} t @returns {Line} */
  row(group, accounts, columns, t) {
    const id = `row-${group.key}`, about = this.about(group), all = this.mark(group.places), on = new Set(group.places.filter(({ account, server }) => runs(server, this.checked(account, server.name))).map(({ account }) => account)).size;
    /** @param {Context} cx */
    const press = (cx) => this.go(group.key, cx);
    return { stops: [{ id, press }], draw: (chosen) => Button.new(id).flex().flex_none().w_full().h(ROW).pl(14).pr(10).items_center().cursor_pointer().tooltip(about.join("\n")).accessibility_label(`${about.join(". ")}.`)
      .hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).when(chosen === id, (el) => el.bg(t.selected)).on_click((_e, cx) => press(cx))
      .child(h_flex().flex_1().min_w(0).pr(6).gap(8).items_center().child(this.picture(group, t)).child(div().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(group.name))
        .when(Boolean(group.under), (el) => el.child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(group.under))))
      .when(columns, (el) => el.children(accounts.map((account) => {
        const mine = group.places.filter((place) => place.account === account.id);
        return h_flex().w(COL).flex_none().justify_center().child(sign(account.error ? "unread" : this.mark(mine), t, mine.length));
      })))
      .when(!columns, (el) => el.child(h_flex().flex_none().gap(6).items_center().text_size(12).text_color(t.muted).when(all === "wants", (el) => el.child(sign("wants", t))).child(`On in ${on} of ${accounts.length}`))) };
  }

  /** The services that only one account has. @param {Account} account @param {Group[]} list @param {Theme} t @returns {Line[]} */
  tiles(account, list, t) {
    const items = list.map((group) => ({ group, id: `row-${group.key}`, mark: this.mark(group.places), about: this.about(group), press: (/** @type {Context} */ cx) => this.go(group.key, cx) }));
    return [this.caption(`Only in ${accountName(account)}`, t, { brand: toolBrand(account.tool), end: `${list.length}` }), {
      stops: items.map(({ id, press }) => ({ id, press })),
      draw: (chosen) => h_flex().flex_none().flex_wrap().px(14).pb(2).gap(5).children(items.map(({ group, id, mark, about, press }) => Button.new(id).flex().flex_none().max_w("100%").h(26).px(7).gap(6).items_center().rounded(6)
        .bg(t.raised).border_1().border_color(chosen === id ? t.accent : "#00000000").cursor_pointer().text_size(12).tooltip(about.join("\n")).accessibility_label(`${about.join(". ")}.`)
        .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent)).on_click((_e, cx) => press(cx))
        .child(this.picture(group, t)).child(div().min_w(0).truncate().text_color(mark === "off" ? t.muted : t.foreground).child(group.name))
        .when(Boolean(group.under), (el) => el.child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(group.under)))
        .when(mark !== "on" || group.places.length > 1, (el) => el.child(sign(mark, t, group.places.length))))),
    }];
  }

  /** The services that the repository uses through a CLI. @param {Service[]} services @param {Theme} t @returns {Line[]} */
  services(services, t) {
    const asked = this.signedIn.get(this.result.found?.repo.root ?? ""), fits = services.filter(({ id, name, project, shown, note }) => this.filter.matches("Services", name, project, shown, note, asked?.found[id]?.account));
    if (!fits.length) return [];
    return [this.caption("Used here through a CLI", t, { end: "Read only" }), ...fits.map((service) => {
      const { id, name, project, source, shown, note } = service, stop = `cli-${services.indexOf(service)}`, who = asked?.found[id], account = who ? who.account || who.note : asked?.busy ? "Checking…" : "Account not known";
      const under = project || note || "No project in this file", about = [name, under, shown, account];
      return /** @type {Line} */ ({ stops: [{ id: stop }], draw: (chosen) => h_flex().id(stop).role("list_item").flex_none().h(ROW).px(14).gap(8).items_center().when(chosen === stop, (el) => el.bg(t.selected))
        .accessibility_label(about.join(". ")).tooltip([...about.slice(0, 2), tilde(source, home()), account].join("\n"))
        .child(logo(id, t)).child(div().flex_none().child(name)).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(under))
        .child(div().flex_none().max_w("50%").truncate().text_size(12).text_color(t.muted).child(account)) });
    })];
  }

  /** Whether the filter shows a service. The name of an account finds only this one, not also one with a longer name. @param {Group} group @param {Account} [only] */
  fits({ name, file, places }, only) {
    if (only) return places.some(({ account }) => account === only.id);
    return this.filter.matches(name, file?.file, ...places.flatMap((place) => {
      const { account, server } = place;
      return [account, this.who(account), this.said(place), server.name, server.target, server.where, server.shown, server.note];
    }));
  }

  /** @param {Connections} found @param {Theme} t @returns {Line[]} */
  overview({ repo, accounts }, t) {
    const filtered = Boolean(this.filter.query()), all = this.groups(), columns = this.columns(accounts), only = accounts.find(({ id }) => id === this.filter.query());
    const { table, tiles } = filtered ? { table: all.filter((group) => this.fits(group, only)), tiles: [] } : split(all, accounts);
    const cli = this.services(repo.services, t), rows = table.map((group) => this.row(group, accounts, columns, t));
    if (filtered) return rows.length || cli.length ? [...rows.length && columns ? [this.heads(accounts, t)] : [], ...rows, ...cli]
      : [...columns && only ? [this.heads(accounts, t)] : [], only ? this.note("nothing", only.error ? `${accountName(only)}: ${only.error}` : `${accountName(only)} has no server.`, t, { wrong: Boolean(only.error) }) : this.note("nothing", this.filter.nothing(), t)];
    return [
      ...this.needs(all, t),
      ...repo.files.flatMap((file, i) => file.error ? [this.note(`file-${i}`, `${file.file}: ${file.error}`, t, { wrong: true })] : []),
      ...accounts.flatMap((account) => [...account.error ? [this.note(`error-${account.id}`, `${accountName(account)}: ${account.error}`, t, { wrong: true })] : [], ...this.unchecked(account, t)]),
      ...rows.length && columns ? [this.heads(accounts, t)] : [], ...rows, ...tiles.flatMap(({ account, list }) => this.tiles(account, list, t)), ...cli,
      ...accounts.length ? all.length ? [] : [this.note("empty", "No servers yet. Choose Add… to add one.", t)] : [this.note("no-accounts", "No account is connected. Open Accounts to connect one.", t)],
    ];
  }

  /** Why the last check of an account failed. @param {Account} account @param {Theme} t @returns {Line[]} */
  unchecked(account, t) {
    const failed = this.checks.get(this.checkKey(account.id))?.error;
    return failed ? [this.note(`checkerror-${account.id}`, `The check of ${accountName(account)} failed: ${failed}`, t, { wrong: true })] : [];
  }

  /** What the marks of the table say. @param {Group[]} list @param {Theme} t */
  legend(list, t) {
    const cells = list.flatMap(({ places }) => [...new Set(places.map(({ account }) => account))].map((id) => places.filter(({ account }) => account === id))), marks = cells.map((mine) => this.mark(mine));
    /** @param {Element} el @param {string} text */
    const item = (el, text) => h_flex().gap(5).items_center().child(el).child(text);
    return h_flex().id("legend").flex_none().flex_wrap().px(14).py(8).gap_x(14).gap_y(4).text_size(11).text_color(t.muted)
      .child(item(sign("on", t), "On")).when(marks.includes("ok"), (el) => el.child(item(sign("ok", t), "Connects"))).child(item(sign("off", t), "Off")).child(item(sign("wants", t), "Needs you"))
      .when(cells.some((mine, i) => mine.length > 1 && marks[i] !== "wants"), (el) => el.child(item(sign("on", t, 2), "Added twice"))).child(item(sign("none", t), "Not added"));
  }

  // ---- The page of one service ---------------------------------------------------

  /** The open question, the running change or the error of a place, then its other changes. @param {Place} place @param {Theme} t @param {Action[]} list @param {number} [inset] @returns {Line[]} */
  changes(place, t, list, inset = INSET) {
    const { asking } = this, { id, account, server } = place;
    if (this.busy === id) return [this.note(`busy-${id}`, "Changing…", t, { inset })];
    const failed = this.failed.id === id ? [this.note(`failed-${id}`, this.failed.text, t, { wrong: true, inset })] : [];
    if (asking?.place.id === id) {
      const { action } = asking, said = question(action.act, server, this.who(account));
      return [...failed, this.buttons([
        { id: `yes-${id}`, text: action.text, about: said, press: (cx) => this.press(place, action, cx) },
        { id: `no-${id}`, text: "Cancel", about: "Change nothing", press: (cx) => { this.asking = null; cx.notify(); } },
      ], t, { before: said, inset, wide: true })];
    }
    return list.length ? [...failed, this.buttons(list.map((action) => this.act(place, action)), t, { inset })] : failed;
  }

  /** @param {Place} place @param {Action} action @param {boolean} [main] @returns {Press} */
  act(place, action, main = false) {
    return { main, id: `${action.act}-${place.id}`, text: action.text, about: action.about, off: Boolean(this.busy), press: (cx) => this.press(place, action, cx) };
  }

  /** Where a server is. @param {string} id @param {Server} server @param {Theme} t @param {{ opens?: boolean, inset?: number, more?: Press[] }} [how] @returns {Line} */
  source(id, server, t, { opens = false, inset = INSET, more = [] } = {}) {
    const path = server.managed || (opens ? server.source : "");
    const told = `Defined in ${server.shown}${server.managed ? `, from ${tilde(server.managed, home())}` : ""}`;
    // The file of an account can have keys in it, so the panel gives only its name.
    return path ? this.buttons([{ id: `open-${id}`, text: server.managed ? "Open source" : "Open file", about: path, press: (cx) => { cx.spawn((cx) => openFile({ path }, cx)); } }, ...more], t, { before: told, inset })
      : more.length ? this.buttons(more, t, { before: told, inset }) : this.note(`open-${id}`, told, t, { inset });
  }

  /** One account that has the service, with what it can do here. @param {Place} place @param {{ alone: boolean, own: string, file: boolean, slot: boolean }} how `own` is the name of the server, if the page does not say it @param {Theme} t @returns {Line[]} */
  place(place, { alone, own, file, slot }, t) {
    const { id, account, server } = place, checked = this.checked(account, server.name), wants = wantsUser(server, checked), open = /** @type {boolean} */ (alone || this.open === id);
    const name = this.who(account), list = actions(server, name, checked), first = loginOf(server, name, checked), turn = list.find(({ act }) => act === "on" || act === "off"), rest = list.filter((action) => action.act !== first?.act && action !== turn && !(file && action.act === "remove"));
    const state = this.said(place), login = first && this.act(place, first, true), off = Boolean(this.busy);
    /** @param {Context} cx */
    const toggle = (cx) => {
      this.open = open ? "" : id;
      this.asking = null;
      cx.notify();
    };
    /** @param {Context} cx */
    const flip = (cx) => { if (turn) this.press(place, turn, cx); };
    const last = this.last.get(this.lastKey(account, this.result.found?.repo.root ?? "", server));
    const words = v_flex().flex_1().min_w(0).line_height("17px").child(h_flex().flex_wrap().gap_x(6).child(div().flex_none().max_w("100%").truncate().child(name)).when(Boolean(own), (el) => el.child(div().flex_none().max_w("100%").truncate().text_size(12).text_color(t.muted).child(own))))
      .child(wants ? warned(state, t) : div().truncate().text_size(12).line_height("16px").text_color(t.muted).child(state));
    return [{
      stops: [{ id, press: alone ? undefined : toggle }, ...login ? [{ id: login.id, press: off ? undefined : login.press }] : [], ...turn ? [{ id: `${turn.act}-${id}`, press: off ? undefined : flip }] : []],
      draw: (chosen) => h_flex().flex_none().min_h(42).pl(8).pr(14).gap(8).items_center()
        .child((alone ? h_flex().id(id).role("list_item") : Button.new(id).flex().items_center().cursor_pointer().hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => toggle(cx)))
          .flex_1().min_w(0).px(6).py(4).gap(8).rounded(6).when(chosen === id, (el) => el.bg(t.selected)).accessibility_label(`${name}${own ? `, ${own}` : ""}. ${state}${alone ? "" : `. ${open ? "Open" : "Closed"}`}`).tooltip(`${server.target}\n${server.where}`)
          .child(logo(toolBrand(toolOf(account)), t)).child(words).when(!alone, (el) => el.child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.muted))))
        .when(Boolean(login), (el) => el.child(button(/** @type {Press} */ (login), t, chosen)))
        .when(slot && !turn, (el) => el.child(div().w(SWITCH).flex_none()))
        .when(Boolean(turn), (el) => {
          const { act, about } = /** @type {Action} */ (turn), key = `${act}-${id}`;
          // A switch shows no tooltip of its own.
          return el.child(h_flex().id(`about-${key}`).flex_none().tooltip(about).child(Switch.new(key).checked(server.on).disabled(off).flex().flex_none().w(SWITCH).p(3).rounded(12).border_1().border_color(chosen === key ? t.accent : "#00000000").accessibility_label(`${server.name} in ${name}`)
            .when(!off, (el) => el.cursor_pointer()).on_change((_on, cx) => flip(cx))
            .child(div().w(28).h(16).p(2).flex().rounded(8).bg(server.on ? off ? t.dim : t.accent : t.hover).when(server.on, (el) => el.justify_end()).child(div().size(12).rounded(6).bg(server.on ? t.accent_foreground : t.muted)))));
        }),
    },
    ...open ? [
      ...file ? [] : [this.note(`about-${id}`, `${server.target} · ${server.where}`, t, { inset: INSET }), this.source(id, server, t)],
      ...last ? [this.note(`last-${id}`, `Last check, ${clock(last.at, Date.now())}: ${last.text}`, t, { inset: INSET })] : [],
    ] : [], ...this.changes(place, t, open ? rest : [])];
  }

  /** Each reason why a change is not possible, once, with the accounts that it is for. @param {Place[]} places @param {Theme} t @param {string[]} [whole] the reasons that are for each account @returns {Line[]} */
  limits(places, t, whole = []) {
    /** @type {Map<string, Set<string>>} */
    const said = new Map(), { found } = this.result;
    /** @param {string} why @param {string} account */
    const say = (why, account) => { said.set(why, (said.get(why) ?? new Set()).add(account)); };
    for (const { account, server } of places) {
      for (const why of reasons(server, [server.why])) if (!whole.includes(why)) say(why, account);
      // Grok keeps one list of the names that are off.
      if (toolOf(account) === "grok" && !server.why.switch && found && this.serversOf(account, found).filter(({ name }) => name === server.name).length > 1) say(`Grok turns all servers with the name ${server.name} on or off together.`, account);
      if (!checkAbout(toolOf(account))) say("Antigravity has no command that checks a connection. See /mcp in a session.", account);
    }
    const all = [...new Set(places.map(({ account }) => account))];
    /** The accounts, if the reason is not for all of them and does not name the tool itself. @param {string} why @param {string[]} mine */
    const whose = (why, mine) => mine.length === all.length || all.every((id) => mine.includes(id) || toolOf(id) !== toolOf(mine[0])) && why.includes(this.who(mine[0]).split(" · ")[0]) ? "" : this.names(mine);
    const lines = [...whole, ...[...said].map(([why, accounts]) => [whose(why, [...accounts]), why].filter(Boolean).join(": "))];
    return lines.length ? [this.caption("Good to know", t), ...lines.map((why, i) => this.note(`why-${i}`, why, t))] : [];
  }

  /** @param {Group} group @param {Connections} found @param {Theme} t @returns {Line[]} */
  service(group, { accounts }, t) {
    const { key, file, server, places } = group, others = accounts.filter(({ id, error }) => !error && !places.some(({ account }) => account === id)), names = this.names(others.map(({ id }) => id));
    const failed = accounts.filter(({ id }) => places.some(({ account }) => account === id)).flatMap((account) => this.unchecked(account, t));
    const lines = [...failed, ...places.flatMap((place) => this.place(place, { alone: places.length === 1 && !file, own: place.own ?? "", file: Boolean(file), slot: places.some(({ server }) => !server.why.switch) }, t))];
    if (file && server) {
      const remover = owner(file.tool, accounts), can = remover ? actions({ ...server, remote: false, why: { ...server.why, switch: "No" } }, this.who(remover)) : [];
      const place = { id: key, account: remover, server: { ...server, where: file.file } }, idle = this.busy !== key && this.asking?.place.id !== key;
      return [this.note(`about-${key}`, `${server.name} · ${server.target}`, t), this.source(key, server, t, { opens: true, inset: 14, more: idle ? can.map((action) => this.act(place, action)) : [] }), ...this.changes(place, t, [], 14), ...lines,
        ...others.length ? [this.note("others", `Not loaded by ${names}.`, t)] : [],
        ...this.limits(places, t, reasons(server, [server.why]))];
    }
    const filled = draft(group);
    return [...lines, ...!others.length ? [] : filled ? [this.caption("Not added", t), ...others.map((account) => this.spare(account, filled, t))] : [this.note("others", `Not in ${names}.`, t)], ...this.limits(places, t)];
  }

  /** An account without the service. @param {Account} account @param {{ name: string, target: string }} filled @param {Theme} t @returns {Line} */
  spare(account, filled, t) {
    const name = accountName(account), add = { id: `add-${account.id}`, text: "Add…", about: `Add it to ${name}`, off: Boolean(this.busy), press: (/** @type {Context} */ cx) => this.openForm(cx, account.id, filled) };
    return { stops: [{ id: add.id, press: account.add ? undefined : add.press }], draw: (chosen) => h_flex().flex_none().min_h(32).px(14).py(3).gap(8).items_center().child(logo(toolBrand(account.tool), t))
      .child(v_flex().flex_1().min_w(0).child(div().truncate().child(name)).when(Boolean(account.add), (el) => el.child(div().text_size(12).line_height("16px").text_color(t.muted).child(account.add))))
      .when(!account.add, (el) => el.child(button(add, t, chosen))) };
  }

  // ---- The form ------------------------------------------------------------------

  /** @param {Form} form @param {Account[]} accounts @param {Theme} t @returns {Line[]} */
  adding(form, accounts, t) {
    const account = accounts.find(({ id }) => id === form.account);
    if (!account) return [this.note("no-accounts", "No account is connected. Open Accounts to connect one.", t)];
    const { tool } = account, target = this.address.value().trim(), choices = scopes(tool), busy = this.busy === "add", blocked = account.error || account.add;
    /** @param {string} id @param {InputState} input @param {string} label @returns {Line} */
    const field = (id, input, label) => ({ stops: [{ id, press: () => input.focus() }], draw: (chosen) => h_flex().id(id).flex_none().h(28).mx(14).my(2).px(8).items_center().rounded(6).border_1().border_color(form.error ? t.blocked : chosen === id ? t.accent : t.input).bg(t.background)
      .child(Input.new(input).flex_1().h_full().text_size(12.5).text_color(t.foreground).accessibility_label(label)) });
    const help = form.error || blocked || [form.filled ? "The panel leaves out the parts that can have a key, so this can be incomplete." : "", addsInTerminal(tool, target) ? "Codex adds it in a terminal, because it can sign in at once." : "Do not put a key here. If the server needs one, add it to the file after this."].filter(Boolean).join(" ");
    return [
      this.caption("Account", t),
      this.buttons(accounts.map((item) => ({ id: `to-${item.id}`, text: accountName(item), brand: toolBrand(item.tool), about: `Add it to ${accountName(item)}`, on: item.id === form.account, press: (cx) => { Object.assign(form, { account: item.id, scope: "user", error: "" }); cx.notify(); } })), t),
      this.caption("Name", t), field("form-name", this.name, "Name of the new server"),
      this.caption("Address or command", t), field("form-address", this.address, "Address or command of the new server"),
      ...choices.length > 1 ? [this.caption("Where it counts", t), this.buttons(choices.map(({ scope, text, about }) => ({ id: `scope-${scope}`, text, about, on: scope === form.scope, press: (cx) => { form.scope = scope; cx.notify(); } })), t)] : [],
      this.note("form-help", help, t, { wrong: Boolean(form.error || blocked) }),
      this.buttons([{ id: "form-add", main: true, text: busy ? "Adding…" : "Add", about: `Add the server to ${accountName(account)}`, off: Boolean(this.busy || blocked), press: (cx) => this.submit(cx) }, { id: "form-cancel", text: "Cancel", about: "Add nothing (Esc)", press: (cx) => this.back(cx) }], t),
    ];
  }

  // ---- The panel -----------------------------------------------------------------

  /** @param {string} folder @param {string} machine @param {Group | undefined} group @param {Theme} t @returns {Line[]} */
  list(folder, machine, group, t) {
    const { found, error } = this.result;
    if (machine) return [this.note("remote", "Connections reads only this computer. This terminal runs on another one.", t)];
    if (folder !== this.result.folder) return [this.note("reading", "Reading…", t)];
    const failed = error ? [this.note("error", error, t, { wrong: true })] : [];
    if (!found) return failed;
    return [...failed, ...this.form ? this.adding(this.form, found.accounts, t) : group ? this.service(group, found, t) : this.overview(found, t)];
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event;
    if (key === "escape" && this.asking) {
      this.asking = null;
      this.focus(cx);
    }
    else if (key === "escape" && (this.form || this.page)) this.back(cx);
    else if (this.typing) return; // the keys belong to the field
    else {
      const used = this.form || this.page ? "" : this.filter.key(event, this.handle.is_focused(), cx);
      if (used === "text" || !used && !this.listKey(key, cx)) return;
    }
    cx.stop_propagation();
  }

  /** @param {string} key @param {Context} cx */
  listKey(key, cx) {
    if (key === "pageup" || key === "pagedown") this.lines.page(key === "pageup" ? -1 : 1, cx);
    // The tiles and the buttons are also beside each other.
    else return !(this.filter.typing && (key === "left" || key === "right")) && this.lines.key({ left: "up", right: "down" }[key] ?? key, this.handle.is_focused(), cx);
    return true;
  }

  /** @param {Group | undefined} group @param {Theme} t */
  head(group, t) {
    const accounts = this.result.found?.accounts ?? [], ids = group && new Set(group.places.map(({ account }) => account)), able = accounts.filter((account) => (!ids || ids.has(account.id)) && this.canCheck(account)), busy = this.queue.size > 0;
    const check = { id: "check", text: busy ? "Checking…" : group ? "Check" : "Check all", off: busy || !able.length, press: (/** @type {Context} */ cx) => this.checkAll(able, cx),
      about: able.length ? `Runs the check of ${group ? able.map(accountName).join(", ") : "each tool"}, for all servers of the account.\n${[...new Set(able.map(({ tool }) => checkAbout(tool)))].join("\n")}` : "Nothing here has a check." };
    const line = h_flex().h(22).gap(6).items_center();
    if (!this.form && !group) return line.child(div().flex_1().min_w(0).truncate().font_medium().child("Connections")).child(this.filter.button(t)).child(button(check, t))
      .child(button({ id: "add", text: "Add…", about: "Add a server to an account", off: Boolean(this.busy) || !accounts.length, press: (cx) => this.openForm(cx) }, t));
    const said = "Back to all connections (Esc)";
    return line.child(Button.new("back").flex().flex_none().h(22).pl(4).pr(8).gap(3).items_center().rounded(5).text_size(12).bg(t.raised).cursor_pointer().tooltip(said).accessibility_label(said).border_1().border_color("#00000000")
      .hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent)).on_click((_e, cx) => this.back(cx)).child(svg("mods/workspace-chrome/chevron-left.svg").size(12).flex_none()).child("All"))
      .when(!this.form && Boolean(group), (el) => el.child(this.picture(/** @type {Group} */ (group), t)))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(this.form ? "Add a server" : group?.name ?? ""))
      .when(!this.form, (el) => el.child(button(check, t)));
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { folder, machine } = checking() ? { folder: "/", machine: "" } : shownFolder();
    this.opening.now(cx, (cx) => this.focus(cx));
    const place = tilde(folder, home()), { found } = this.result, here = Boolean(found) && !machine && folder === this.result.folder, groups = here ? this.groups() : [], group = this.form ? undefined : groups.find(({ key }) => key === this.page), whole = here && !this.form && !group;
    return v_flex().id("connections").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .accessibility_label("Connections").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .on_size_change(({ width }, cx) => {
        const now = Math.round(width / (Number(settings().zoom) || 1));
        if (now < 1 || now === this.width) return;
        this.width = now;
        cx.notify();
      })
      .child(v_flex().flex_none().pl(14).pr(10).pt(8).pb(5).gap(2).line_height("19px").child(this.head(here ? group : undefined, t))
        .child(div().id("connections-place").truncate().text_size(12).text_color(t.muted).tooltip(place).child(group?.file?.file ?? place)))
      .when(whole && this.filter.open, (el) => el.child(this.filter.field(t)))
      .child(this.lines.draw("connections-list", this.list(folder, machine, here ? group : undefined, t), !checking() && (this.filter.typing || this.handle.is_focused()), cx))
      .when(whole && groups.length > 0 && this.columns(found?.accounts ?? []), (el) => el.child(this.legend(groups, t)));
  }
}
