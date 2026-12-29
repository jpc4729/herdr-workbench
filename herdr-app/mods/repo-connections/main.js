// The Connections panel: each MCP server once, with the accounts that have it, and the services that
// the repository of the shown terminal uses through a CLI. workbench-mcp.py reads the files and
// runs the tools. Only Check, which the user presses, connects to an MCP server.
import { View, div, svg } from "gpui-kit";
import { Button, InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, home, nextCommand, notify, run, settings, spaces, theme, window } from "herdr";
import { shownTerminal } from "../../shared/last-terminal.js";
import { Filter } from "../../shared/filter.js";
import { Lines } from "../../shared/lines.js";
import { Opening, panelShown } from "../../shared/panels.js";
import { tilde, workbenchRoot } from "../../shared/paths.js";
import { hostsWithoutLogo, serviceOf } from "./brands.js";
import { adding } from "./form.js";
import { accountName, actions, addsInTerminal, authOf, checkAbout, formError, grouped, groups, lastText, markOf, question, safeText, stateText } from "./model.js";
import { service } from "./page.js";
import { CLEAR, button, note, picture } from "./parts.js";
import { column, heads, legend, openAccounts, overview } from "./table.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Line } from "../../shared/lines.js" */
/** @import { Form } from "./form.js" */
/** @import { Account, Action, Connections, Group, Place, Server } from "./model.js" */
/** @import { Press, Theme } from "./parts.js" */
/** The last check of an account in a repository. `seen` is what the files said then, or "" until the next read. `from` has the version of each server when it began. @typedef {{ busy: boolean, states: Record<string, string>, error: string, at: number, seen: string, from?: Map<string, string> }} Check */
/** The accounts of the service CLIs of a repository. `asked` has the services that were asked. @typedef {{ at: number, busy: boolean, asked: string[], found: Record<string, { account: string, note: string }> }} Who */
/** The question that waits for an answer. @typedef {{ place: Place, action: Action }} Asking */

const TICK = 500;
const POLL = 10_000; // for changes of the files, as Sources does
const CHANGE_TIMEOUT = 200_000; // the helper stops a tool after 90 seconds, and reads the files around it
const FRESH = 600_000; // of a check, of the account of a service, and before a website is asked again
const WIDTH = 368; // of the panel, until the first measure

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
  const pane = shownTerminal()?.pane, on = pane ? pane.terminal.split("/").slice(0, -1)[0] : spaces().find(({ active }) => active)?.machine; // a new tab opens there
  return { folder: pane?.cwd ?? home(), machine: on ?? "" };
}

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
    /** The part of the list that shows more than its first items, or "". */
    this.expanded = "";
    /** @type {Asking | null} */
    this.asking = null;
    /** The change that runs, or "". */
    this.busy = "";
    /** Why the last change failed, and at which row. @type {{ id: string, text: string, at: number }} */
    this.failed = { id: "", text: "", at: 0 };
    /** By account and repository. @type {Map<string, Check>} */
    this.checks = new Map();
    /** What the last check said of each server. It stays after a change of the files, and only in memory. @type {Map<string, { at: number, text: string }>} */
    this.last = new Map();
    /** The accounts whose check runs or waits. @type {Set<string>} */
    this.queue = new Set();
    /** When a check asked a website for its icon. @type {Map<string, number>} */
    this.icons = new Map();
    /** The signed-in account of each service CLI, by repository. @type {Map<string, Who>} */
    this.signedIn = new Map();
    /** The answer for `folder`. @type {{ folder: string, at: number, found: Connections | null, error: string, groups?: Group[], keys?: Map<string, string> }} */
    this.result = { folder: "", at: 0, found: null, error: "" };
    /** When something made the answer old. A read that began before it does not count. */
    this.expired = 0;
    /** @type {Form | null} */
    this.form = null;
    /** The field of the form that has the keyboard. @type {"" | "name" | "address"} */
    this.typing = "";
    this.reading = this.closed = false;
    this.fields = { name: this.field("name", "Name, such as sentry"), address: this.field("address", "https://… or a command") };
    this.filter = new Filter({ name: "connections", lines: this.lines, back: (cx) => this.focus(cx) });
    if (checking()) return;
    cx.timer.every(TICK, (cx) => this.follow(cx));
    cx.spawn(async (cx) => {
      for (;;) if (await nextCommand() === "focus") this.focus(cx);
    });
  }

  /** @param {"name" | "address"} name @param {string} placeholder */
  field(name, placeholder) {
    const input = InputState.new({ placeholder });
    input.on("change", (_e, cx) => {
      if (this.form) this.form.error = { field: "", text: "" };
      cx.notify();
    });
    input.on("submit", (_e, cx) => this.submit(cx));
    input.on("focus", (_e, cx) => {
      this.typing = name;
      cx.notify();
    });
    input.on("blur", (_e, cx) => {
      if (this.typing === name) this.typing = "";
      cx.notify();
    });
    return input;
  }

  close() {
    this.closed = true;
    for (const part of [this.handle, this.lines, this.filter, this.fields.name, this.fields.address]) part.release();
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

  /** The files or the saved sign-ins can be different now, so the next tick reads them again. */
  expire() {
    this.result.at = 0;
    this.expired = Date.now();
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
      const old = this.result, moved = old.folder !== folder;
      // One failed read says nothing about the servers, so the last list of this folder stays below the error.
      this.result = { folder, at: began < this.expired ? 0 : Date.now(), found: found ?? (moved ? null : old.found), error };
      if (moved) this.leave();
      if (found) this.keepChecks(found, began);
      const changed = moved || JSON.stringify([old.found, old.error]) !== JSON.stringify([this.result.found, error]);
      if (changed) this.settle();
      else Object.assign(this.result, { groups: old.groups, keys: old.keys }); // a render has no time to build them for a long list
      if (changed) cx.notify();
      this.askWho(cx);
    });
  }

  /** Another folder shows, so nothing that was open stays open. */
  leave() {
    this.open = this.page = this.expanded = "";
    this.asking = this.form = null;
    this.failed = { id: "", text: "", at: 0 };
  }

  /** Close what is about a server or an account that the new answer does not have. */
  settle() {
    const all = this.groups(), { asking } = this;
    if (!all.some(({ key }) => key === this.page)) this.page = "";
    if (asking && !all.some(({ key, places }) => key === asking.place.id || places.some(({ id }) => id === asking.place.id))) this.asking = null;
    if (Date.now() - this.failed.at > TICK * 4) this.failed = { id: "", text: "", at: 0 }; // the files changed after that error
  }

  /** The account that the form begins with. */
  firstAccount() {
    const accounts = this.result.found?.accounts ?? [];
    return (accounts.find(({ add, error }) => !add && !error) ?? accounts[0])?.id ?? "";
  }

  /** Forget a check that is old, or from before a change of the files. @param {Connections} found @param {number} began when the read of it began */
  keepChecks(found, began) {
    const { repo, accounts } = found;
    // Those of other repositories too, so that they do not add up.
    for (const [key, { busy, at }] of this.checks) if (!busy && Date.now() - at > FRESH) this.checks.delete(key);
    for (const { id, servers } of accounts) {
      const key = this.checkKey(id), check = this.checks.get(key);
      if (!check || check.busy || began < check.at) continue; // a check can change the saved sign-in
      const uses = repo.files.flatMap((file) => file.servers.map((server) => [file.path, server.name, server.version, server.uses?.find(({ account }) => account === id)]));
      const now = JSON.stringify([servers, uses], (name, value) => name === "icon" || name === "link" ? undefined : value); // these can change with no change of the server
      check.seen ||= now;
      if (check.seen !== now) this.checks.delete(key);
      else if (check.from) {
        // The user can edit a file while the check runs.
        const versions = this.versions(id, found);
        for (const name of Object.keys(check.states)) if (check.from.get(name) !== versions.get(name)) delete check.states[name];
        check.from = undefined;
      }
    }
  }

  /** Ask each service CLI of the repository for its account. This starts no MCP server. @param {Context} cx */
  askWho(cx) {
    const repo = this.result.found?.repo;
    const last = this.signedIn.get(repo?.root ?? "");
    const asked = repo?.services.map(({ id }) => id) ?? [];
    if (!repo || !asked.length || last && (last.busy || Date.now() - last.at < FRESH && asked.every((id) => last.asked.includes(id)))) return;
    /** @type {Who} */
    const who = { at: Date.now(), busy: true, asked, found: last?.found ?? {} };
    this.signedIn.set(repo.root, who);
    cx.notify();
    cx.spawn(async (cx) => {
      try { who.found = await ask(["services", repo.root], 180_000); }
      catch { /* The rows say that the account is not known. */ }
      who.busy = false;
      if (!this.closed) cx.notify();
    });
  }

  /** Each service once. Herdr stops a render after 50 ms, so this and `checkKey` keep their result until the next read. */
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
    const check = { busy: true, states: this.checks.get(key)?.states ?? {}, error: "", at: Date.now(), seen: "", from: found ? this.versions(id, found) : undefined }; // what is known stays until the answer
    this.checks.set(key, check);
    if (found) this.getIcons(id, found, cx);
    cx.notify();
    try { check.states = await ask(["check", id, folder], CHANGE_TIMEOUT); }
    catch (e) { Object.assign(check, { states: {}, error: safeText(message(e)) }); }
    check.busy = false;
    check.at = Date.now();
    if (found) this.keepLast(id, found, check);
    this.expire();
    if (!this.closed) cx.notify();
  }

  /** Another address or option makes it another server. @param {string} account @param {string} root @param {Server} server */
  lastKey(account, root, { name, source, scope, target, version }) {
    return JSON.stringify([account, root, name, source, scope, target, version]);
  }

  /** The servers that an account has or loads from the repository. @param {string} id @param {Connections} found @returns {Server[]} */
  serversOf(id, { repo, accounts }) {
    const shared = repo.files.flatMap(({ servers }) => servers), uses = shared.flatMap((server) => (server.uses ?? []).filter(({ account }) => account === id).map((use) => ({ ...server, ...use })));
    return [...accounts.find((account) => account.id === id)?.servers ?? [], ...uses];
  }

  /** What the files say of each server name of an account. @param {string} id @param {Connections} found */
  versions(id, found) {
    return new Map([...grouped(this.serversOf(id, found), ({ name }) => name)].map(([name, same]) => [name, same.map(({ version }) => version).join()]));
  }

  /** Ask the websites of services without a logo here for their icon. Only a check does this, because the list contacts nobody. @param {string} id @param {Connections} found @param {Context} cx */
  getIcons(id, found, cx) {
    const now = Date.now(), hosts = hostsWithoutLogo(this.serversOf(id, found)).filter((host) => now - (this.icons.get(host) ?? 0) > FRESH);
    if (!hosts.length) return;
    for (const host of hosts) this.icons.set(host, now);
    cx.spawn(async (cx) => {
      try { await ask(["icons", ...hosts], CHANGE_TIMEOUT); }
      catch { return; } // The rows keep the plug.
      this.expire();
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
    this.failed = { id: "", text: "", at: 0 };
    const { id, account, server } = place, args = [account, this.result.folder, action.act, server.name, server.scope, server.source];
    const asked = this.asking?.place.id === id && this.asking.action.act === action.act;
    if (action.act === "login") this.inTerminal(`Sign in · ${server.name}`, args);
    else if (question(action.act, server, account) && !asked) {
      this.asking = { place, action };
      this.lines.choose(`no-${id}`); // the button that asked is gone, and Enter must not press another one
    }
    else {
      if (asked) this.chooseRow(id);
      this.change(id, args, cx);
    }
    cx.notify();
  }

  /** Close the question. @param {Context} cx */
  cancel(cx) {
    const { asking } = this;
    this.asking = null;
    if (asking) this.lines.choose(`${asking.action.act}-${asking.place.id}`);
    this.focus(cx);
  }

  /** The keys go to the line of a place, which stays while its buttons change. @param {string} id */
  chooseRow(id) {
    this.lines.choose(id === this.page ? `about-${id}` : id);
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

  /** The user signs in with the browser, and the tool can ask for more. A tab keeps this panel beside it. @param {string} name @param {string[]} args */
  inTerminal(name, args) {
    this.forget(args[0], args[3]); // a check from before the sign-in would hide its result
    run("tab.new", { name, folder: this.result.folder, argv: ["python3", "-I", helper(), "terminal", ...args] });
  }

  /** Whether the user sees the row or the form of a change. No read runs during a change, so the answer can be of another folder than the shown one. @param {string} id */
  onScreen(id) {
    const { folder, machine } = shownFolder();
    if (machine || folder !== this.result.folder) return false;
    if (window()?.visible === false || !panelShown("connections")) return false;
    const group = this.groups().find(({ key }) => key === this.page);
    return id === "add" ? Boolean(this.form) : !this.form && Boolean(group && (group.key === id || group.places.some((place) => place.id === id)));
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
      const seen = !this.closed && folder === this.result.folder && this.onScreen(id);
      if (error && !seen) notify({ level: "error", title: "Connections could not make the change", body: error });
      this.expire();
      if (this.closed) return;
      if (id === "add" && this.form) {
        if (error) this.form.error = { field: "", text: error };
        else {
          this.form = null; // also if the panel is hidden, or a second Add would say that the server exists
          if (seen && this.typing) this.focus(cx); // the field is gone, so the keys would go nowhere
          this.typing = "";
        }
      }
      else if (seen && error) this.failed = { id, text: error, at: Date.now() };
      this.follow(cx);
      cx.notify();
    });
  }

  /** @param {Context} cx @param {string} [account] @param {{ name: string, target: string } | null} [filled] */
  openForm(cx, account = "", filled = null) {
    if (this.busy) return;
    this.form = { account: account || this.firstAccount(), scope: "user", error: { field: "", text: "" }, filled: Boolean(filled) };
    this.asking = null;
    this.fields.name.set_value(filled?.name ?? "");
    this.fields.address.set_value(filled?.target ?? "");
    this.lines.choose("");
    cx.timer.after(0, () => this.fields.name.focus());
    cx.notify();
  }

  /** Show the page of a service. @param {string} key @param {Context} cx @param {string} [open] the account that shows its details */
  go(key, cx, open = "") {
    this.page = key;
    this.open = open;
    this.asking = null;
    this.failed = { id: "", text: "", at: 0 };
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
    if (shownFolder().folder !== this.result.folder || shownFolder().machine) return; // another terminal shows, so the form is not on screen
    const name = this.fields.name.value().trim(), target = this.fields.address.value().trim(), tool = toolOf(form.account);
    form.error = formError(name, target);
    if (form.error.field) this.fields[form.error.field].focus();
    else {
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

  // ---- What the views ask ---------------------------------------------------------

  /** The name of an account, such as “Codex · default”. @param {string} id */
  who(id) {
    const account = this.result.found?.accounts.find((account) => account.id === id);
    return account ? accountName(account) : id;
  }

  /** @param {string} account */
  toolOf(account) {
    return toolOf(account);
  }

  /** The name of an account beside the logo of its tool. @param {string} id */
  short(id) {
    return id.slice(toolOf(id).length + 1);
  }

  /** Several accounts in few words, such as “Codex · default, work; Grok · default”. @param {string[]} ids */
  names(ids) {
    const tools = [...new Set(ids.map(toolOf))];
    return tools.map((tool) => ids.filter((id) => toolOf(id) === tool).map((id, i) => i ? this.short(id) : this.who(id)).join(", ")).join("; ");
  }

  /** The Codex accounts that share a sign-in: those with the same name and whole address. @param {Place} place */
  sharers({ server: { name, link, uses } }) {
    const codex = this.result.found?.accounts.filter(({ tool }) => tool === "codex") ?? [];
    const same = codex.filter(({ id, servers }) => uses ? uses.some(({ account }) => account === id) : servers.some((server) => server.name === name && server.link === link));
    return same.length === codex.length ? "all Codex accounts" : same.map(({ id }) => this.short(id)).join(", ") || "Codex";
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
    const { name, file, under, places } = group, title = file ? `${name}, in ${file.file}` : under ? `${name}, ${under}` : name;
    return [title, ...places.length ? places.map((place) => this.line(group, place)) : ["No account loads it"]];
  }

  /** @param {Group} group @param {Place} place */
  line(group, place) {
    return `${[this.who(place.account), place.own].filter(Boolean).join(", ")}: ${this.said(place)}`;
  }

  /** The sign-in, if the server waits for it. One that does not connect has another problem. @param {Place} place */
  loginOf({ account, server }) {
    const checked = this.checked(account, server.name);
    if (!server.on || checked === "failed" || authOf(server, checked) !== "needed") return undefined;
    return actions(server, this.who(account), checked).find(({ act }) => act === "login");
  }

  /** @param {Place} place @param {Action} action @param {boolean} [main] @returns {Press} */
  act(place, action, main = false) {
    return { main, id: `${action.act}-${place.id}`, text: action.text, about: action.about, off: Boolean(this.busy), press: (cx) => this.press(place, action, cx) };
  }

  // ---- The panel -----------------------------------------------------------------

  /** @param {string} folder @param {string} machine @param {Group | undefined} group @param {Theme} t @returns {Line[]} */
  list(folder, machine, group, t) {
    const { found, error } = this.result;
    if (machine) return [note("remote", "Connections reads only this computer. This terminal runs on another one.", t)];
    if (folder !== this.result.folder) return [note("reading", "Reading…", t)];
    const failed = error ? [note("error", error, t, { wrong: true })] : [];
    if (!found) return [...failed, ...error.includes("Open Accounts") ? [openAccounts(t)] : []];
    return [...failed, ...this.form ? adding(this, this.form, found.accounts, t) : group ? service(this, group, found, t) : overview(this, found, t)];
  }

  /** @param {KeyEvent} event @param {Context} cx */
  keyPressed(event, cx) {
    const { key } = event;
    if (key === "escape" && this.asking) this.cancel(cx);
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

  /** @param {Group | undefined} group @param {boolean} here whether the list is of the shown folder @param {Theme} t */
  head(group, here, t) {
    const accounts = here ? this.result.found?.accounts ?? [] : [], ids = group && new Set(group.places.map(({ account }) => account));
    const able = accounts.filter((account) => (!ids || ids.has(account.id)) && this.canCheck(account)), busy = this.queue.size > 0;
    const runs = `Runs the check of ${group ? able.map(accountName).join(", ") : "each tool"}, for all servers of the account.`;
    /** @param {Context} cx */
    const press = (cx) => {
      if (!group) {
        this.signedIn.delete(this.result.found?.repo.root ?? ""); // the user can have signed in with another account
        this.askWho(cx);
      }
      this.checkAll(able, cx);
    };
    const check = {
      id: "check", text: busy ? "Checking…" : group ? "Check" : "Check all", off: busy || !able.length, press,
      about: able.length ? [runs, ...new Set(able.map(({ tool }) => checkAbout(tool)))].join("\n") : "Nothing here has a check.",
    };
    const line = h_flex().h(22).gap(6).items_center();
    if (!here || !this.form && !group) {
      const add = { id: "add", text: "Add…", about: "Add a server to an account", off: Boolean(this.busy) || !accounts.length, press: (/** @type {Context} */ cx) => this.openForm(cx) };
      return line.child(div().flex_1().min_w(0).truncate().font_medium().child("Connections")).when(here, (el) => el.child(this.filter.button(t)))
        .child(button(check, t)).child(button(add, t));
    }
    const toPage = Boolean(this.form && this.page), said = toPage ? "Back to the service (Esc)" : "Back to all connections (Esc)", title = this.form ? "Add a server" : group?.name ?? "";
    return line.child(Button.new("back").flex().flex_none().h(22).pl(4).pr(8).gap(3).items_center().rounded(5).text_size(12).bg(t.raised).cursor_pointer()
      .tooltip(said).accessibility_label(said).border_1().border_color(CLEAR).hover((s) => s.bg(t.hover)).focus((s) => s.border_color(t.accent))
      .on_click((_e, cx) => this.back(cx)).child(svg("mods/workspace-chrome/chevron-left.svg").size(12).flex_none()).child(toPage ? "Back" : "All"))
      .when(!this.form && Boolean(group), (el) => el.child(picture(/** @type {Group} */ (group), t)))
      .child(div().id("title").flex_1().min_w(0).truncate().font_medium().tooltip(title).child(title))
      .when(!this.form, (el) => el.child(button(check, t)));
  }

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = /** @type {Theme} */ (theme()), { folder, machine } = checking() ? { folder: "/", machine: "" } : shownFolder();
    this.opening.now(cx, (cx) => this.focus(cx));
    const { found } = this.result, here = Boolean(found) && !machine && folder === this.result.folder, all = here ? this.groups() : [];
    const group = this.form ? undefined : all.find(({ key }) => key === this.page), whole = here && !this.form && !group, place = tilde(folder, home());
    const accounts = found?.accounts ?? [], width = whole && all.length ? column(this.width, accounts) : 0;
    return v_flex().id("connections").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .accessibility_label("Connections").track_focus(this.handle).on_key_down((e, cx) => this.keyPressed(e, cx))
      .on_size_change(({ width }, cx) => {
        const now = Math.round(width / (Number(settings().zoom) || 1));
        if (now < 1 || now === this.width) return;
        this.width = now;
        cx.notify();
      })
      .child(v_flex().flex_none().pl(14).pr(10).pt(8).pb(5).gap(2).line_height("19px").child(this.head(group, here, t))
        .child(div().id("connections-place").truncate().text_size(12).text_color(t.muted).tooltip(place).child(group?.file?.file ?? place)))
      .when(whole && this.filter.open, (el) => el.child(this.filter.field(t)))
      .when(width > 0, (el) => el.child(heads(this, accounts, width, t)))
      .child(this.lines.draw("connections-list", this.list(folder, machine, group, t), !checking() && (this.filter.typing || this.handle.is_focused()), cx))
      .when(width > 0, (el) => el.child(legend(this, all, accounts, t)));
  }
}
