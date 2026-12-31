// The menu of the + button in the row of tabs: a terminal, a file, an agent with one of its accounts, a space or a
// worktree. From Herdr 0.1.21's new-menu mod, under the Apache License 2.0 in LICENSE.
import { View, image } from "gpui-kit";
import { appHome, exec, knownAgents, panes, run, setShared, shared, spaces } from "herdr";
import { accounts, projectAccounts } from "../../shared/sessions/accounts.js";
import { shownTerminal } from "../../shared/sessions/live/last-terminal.js";
import { managedId, srcRepo, workbenchPath } from "../../shared/paths.js";
import { TOOLS, accountName } from "../../shared/tools.js";
import { ICON } from "../../shared/ui/icon.js";
import { MARK } from "../../shared/ui/look.js";
import { PopupMenu } from "../../shared/ui/layout/menu.js";

/** @import { Context } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { Account } from "../../shared/sessions/accounts.js" */
/** @import { Group, Item } from "../../shared/ui/layout/menu.js" */
/** @typedef {Awaited<ReturnType<typeof knownAgents>>[number]} Agent */
/** What starts an agent: its command, and an account with whether the project uses it. `folder` is where its project was read. @typedef {{ agent: Agent, id: string, name: string, argv: string[], about?: string, project?: boolean, out?: boolean, folder?: string }} Choice */

// Shared with Herdr's own menu: the last agents of each computer, which show at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";
/** @type {ReturnType<typeof projectAccounts>} */
const NO_PROJECT = { ready: [], problem: null };
const MISSING = 2; // how many agents show that are not installed
const DIGITS = 9;

/** The managed tool of an agent. @param {Agent} agent */
function toolOf({ key, run }) {
  const command = run?.[0]?.split("/").at(-1);
  return TOOLS.find(({ tool }) => tool === key || tool === command || (tool === "agy" && key === "antigravity"))?.tool;
}

export default class NewMenu extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.space = spaces().find((space) => space.active);
    /** "" is this computer. */
    this.machine = this.space?.machine ?? "";
    this.launcher = this.machine ? "workbench" : workbenchPath(appHome());
    const tab = this.space?.tabs?.find((tab) => tab.active)?.id, places = panes().filter((pane) => pane.cwd);
    /** An agent starts in its folder. The project of the same folder gives the account. @type {PaneInfo | undefined} */
    this.pane = places.find((pane) => pane.focused) ?? places.find((pane) => pane.tab === tab);
    /** @type {Account[]} */
    this.accounts = [];
    this.project = NO_PROJECT;
    /** @type {Agent[]} */
    this.agents = /** @type {Record<string, Agent[]>} */ (shared(KNOWN))?.[this.machine] ?? [];
    this.menu = new PopupMenu(cx, () => this.groups());
    // A file or a diff has no folder of its own. The sidebar then takes the repository of the last terminal.
    const place = this.pane ?? shownTerminal()?.pane;
    /** Whether the worktrees of a repository can show. */
    this.inRepo = Boolean(place && (place.branch || srcRepo(place.cwd, appHome())));
    if (place?.cwd && !this.inRepo) cx.spawn((cx) => this.findRepo(place.cwd, cx));
    cx.spawn((cx) => this.readAccounts(cx));
    this.findAgents(cx);
  }

  /** Herdr names no branch for a detached HEAD, so only Git knows. @param {string} cwd @param {Context} cx */
  async findRepo(cwd, cx) {
    const read = await exec("git", ["rev-parse", "--git-dir"], { cwd, on: this.machine || null }).catch(/** @returns {null} */ () => null);
    if (read?.code !== 0) return;
    this.inRepo = true;
    cx.notify();
  }

  /** @param {Context} cx */
  async readAccounts(cx) {
    const folder = this.pane?.cwd;
    /** @param {string} kind */
    const list = (kind) => exec(this.launcher, ["--list", kind], { on: this.machine || null, ...(folder ? { cwd: folder } : {}) });
    try {
      const [result, project] = await Promise.all([list("accounts"), list("project-accounts")]);
      if (result.code === 0) {
        this.project = folder ? projectAccounts(project) : { ready: [], problem: "No folder" };
        this.accounts = accounts(result.stdout);
      }
    } catch { /* Without the list, an agent opens the picker. */ }
    cx.notify();
  }

  /** @param {Context} cx */
  findAgents(cx) {
    /** @type {"checking" | "done" | "failed"} */
    this.check = "checking";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.agents = await knownAgents({ on: this.space?.machine });
        setShared(KNOWN, { .../** @type {Record<string, Agent[]>} */ (shared(KNOWN)), [this.machine]: this.agents });
        this.check = "done";
      } catch { this.check = "failed"; }
      cx.notify();
    });
  }

  /** The ways to start an installed agent: one for each account, with that of the project first. @param {Agent} agent @returns {Choice[]} */
  choicesOf(agent) {
    const { launcher, project, pane } = this, tool = toolOf(agent);
    if (!tool) return [{ agent, id: agent.key, name: agent.name, argv: agent.run }];
    // Before the list arrives, this opens the picker and never the tool with a personal home.
    const pick = { agent, id: agent.key, name: `${agent.name}…`, argv: [launcher, "--here"], about: "Choose the account", folder: pane?.cwd };
    const all = this.accounts.filter((a) => a.tool === tool && managedId(a.tool, a.id)).map((a) => {
      const out = a.state === "out", mine = project.ready.includes(a.id);
      // An account without a login cannot work at once, and the picker offers the others too.
      return { ...pick, id: a.id, name: accountName(tool, a.id), argv: out ? pick.argv : [...pick.argv, "--start", a.id], about: out ? `${a.id}. Not logged in, so this opens the list of accounts` : a.id, project: mine, out };
    });
    if (!all.length) return [pick];
    const own = all.filter((choice) => choice.project);
    // The picker says why the account of the project cannot start, and asks before another one does.
    return project.problem ? [...own, pick] : [...own, ...all.filter((choice) => !choice.project)];
  }

  /** @param {Choice} choice @param {number} at @returns {Item} */
  agentItem({ agent, id, name, argv, about, project, out, folder }, at) {
    const digit = at < DIGITS ? `${at + 1}` : "";
    return {
      id, label: name, icon: agent.tint ? agent.icon : image(agent.icon).size(MARK).flex_none(), about, digit,
      hint: [project && "This project", out && "Not logged in", digit].filter(Boolean).join(" · "),
      run: () => { run("tab.new", { space: this.space?.id, argv, ...(folder ? { folder } : {}) }); },
    };
  }

  /** @returns {Group} */
  agentGroup() {
    const installed = this.agents.filter((agent) => agent.installed).flatMap((agent) => this.choicesOf(agent)).map((choice, at) => this.agentItem(choice, at));
    const heading = { heading: "Start an agent" };
    if (this.check === "failed") return [heading, ...installed, { heading: "Cannot check which agents are installed" }, { label: "Try again", icon: ICON.refresh, stays: true, run: (cx) => this.findAgents(cx) }];
    if (!this.agents.length) return [heading, { heading: this.check === "done" ? "No agent is installed" : "Checking which agents are installed…" }];
    const missing = this.agents.filter((agent) => !agent.installed).slice(0, MISSING);
    return [heading, ...installed, ...missing.map((agent) => ({ ...this.agentItem({ agent, id: agent.key, name: agent.name, argv: [] }, DIGITS), hint: "Not installed", off: `Install ${agent.name} to use it here` }))];
  }

  /** @returns {Group[]} */
  groups() {
    const { space } = this;
    /** @param {string} label @param {string} icon @param {string} command @param {Record<string, unknown>} [args] @returns {Item} */
    const item = (label, icon, command, args) => ({ label, icon, keys: command, run: () => { run(command, args); } });
    const worktree = { off: this.inRepo ? "" : "The folder of this tab is in no Git repository" };
    return [
      // The row of tabs asks for the file: the tasks of this menu stop when it closes.
      [item("New terminal", ICON.terminal, "tab.new", { space: space?.id }), item("Open file…", ICON.file, "workbench-tabs.open-file")],
      this.agentGroup(),
      [item("New space", ICON.add, "space.new"), { ...item("New worktree…", ICON.newWorktree, "workbench-spaces.new-worktree"), ...worktree }, { ...item("Open worktree…", ICON.checkout, "workbench-spaces.open-worktree"), ...worktree }],
    ];
  }

  render() {
    return this.menu.render();
  }
}
