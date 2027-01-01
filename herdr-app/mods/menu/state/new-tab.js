// Where a new tab opens, and the ways to start an agent in it.
import { appHome, panes, run, spaces } from "herdr";
import { shownTerminal } from "../../../shared/window/last-terminal.js";
import { baseName, srcRepo } from "../../../shared/paths.js";
import { TOOL_OF, accountName } from "../../../shared/tools.js";
import { openAccounts } from "../../../shared/window/accounts.js";
import { openStart } from "../../../shared/window/start.js";
import { projectAccounts } from "../../../shared/sessions/accounts.js";
import { startCommand } from "../../../shared/sessions/command.js";
import { listChoices } from "../../../shared/sessions/profiles.js";
import { inGit } from "../data/git.js";

/** @import { Context } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { KnownAgent } from "../../../shared/tools.js" */
/** @import { ProjectAccounts, Startable } from "../../../shared/sessions/accounts.js" */
/** A way to start an agent. `project` says if the project uses its account, and `out` if that is not logged in. @typedef {{ id: string, name: string, run: () => void, about?: string, project?: boolean, out?: boolean }} Choice */

/** The managed tool of an agent. @param {KnownAgent} agent */
const toolOf = ({ key, run }) => TOOL_OF[key] ?? TOOL_OF[run?.[0]?.split("/").at(-1)];

export class NewTab {
  /** Without it, an agent asks for the account in Start. @type {{ accounts: Startable[], project: ProjectAccounts } | null} */
  list = null;

  /** @param {Context} cx */
  constructor(cx) {
    this.space = spaces().find((space) => space.active);
    /** "" is this computer. */
    this.machine = this.space?.machine ?? "";
    const tab = this.space?.tabs?.find((tab) => tab.active)?.id, places = panes().filter((pane) => pane.cwd);
    /** An agent starts in its folder. The project of the same folder gives the account. @type {PaneInfo | undefined} */
    this.pane = places.find((pane) => pane.focused) ?? places.find((pane) => pane.tab === tab);
    /** A file or a diff has no folder of its own. The worktrees and Start then take that of the last terminal of the space. */
    const place = this.place = this.pane ?? shownTerminal()?.pane;
    /** Whether the worktrees of a repository can show. */
    this.inRepo = Boolean(place && (place.branch || srcRepo(place.cwd, appHome())));
    cx.spawn(async (cx) => {
      // Herdr names no branch for a detached HEAD, so only Git knows.
      if (!place?.cwd || this.inRepo || !await inGit(place.cwd, this.machine || null)) return;
      this.inRepo = true;
      cx.notify();
    });
    const folder = this.pane?.cwd;
    if (!this.machine && folder) cx.spawn(async (cx) => {
      const read = await listChoices(folder).catch(/** @returns {null} */ () => null);
      if (!read) return;
      this.list = { accounts: read.rows, project: projectAccounts(read.project, read.problem) };
      cx.notify();
    });
  }

  /** The ways to start an installed agent: one for each account, with that of the project first. @param {KnownAgent} agent @returns {Choice[]} */
  choicesOf(agent) {
    const tool = toolOf(agent);
    if (!tool) return [{ id: agent.key, name: agent.name, run: () => this.start(agent.run) }];
    // The accounts of another computer are those of its own Workbench, which this menu cannot list. So the command of the agent starts there.
    if (this.machine) return [{ id: agent.key, name: agent.name, run: () => this.start(agent.run, this.pane?.cwd) }];
    const { accounts = [], project } = this.list ?? {};
    // Before the list arrives, this asks for the account and never starts the tool with a personal home.
    const pick = { id: agent.key, name: `${agent.name}…`, about: "Choose the account", run: () => this.chooseAccount() };
    const all = accounts.filter((a) => a.tool === tool).map(({ id, state }) => {
      const out = state === "out", choice = { id, name: accountName(tool, id), project: project.ready.includes(id), out };
      return out ? { ...choice, about: `${id}. Not logged in, so this opens Accounts`, run: () => { openAccounts(); } }
        : { ...choice, about: id, run: () => this.start(startCommand(id), this.pane?.cwd) };
    });
    if (!all.length) return [pick];
    const own = all.filter((choice) => choice.project);
    // Start says why the account of the project cannot start, and waits for a choice before another one does.
    if (project.problem) return [...own, pick];
    // The first one takes the place of `pick`, so it keeps the highlight.
    const [first, ...rest] = [...own, ...all.filter((choice) => !choice.project)];
    return [{ ...first, id: agent.key }, ...rest];
  }

  /** In a new tab. @param {string[]} argv @param {string} [folder] */
  start(argv, folder) {
    run("tab.new", { space: this.space?.id, argv, ...(folder ? { folder } : {}) });
  }

  /** Without a terminal in the space, Start also asks for the folder. Only the sidebar can give it what the other steps need. */
  chooseAccount() {
    const { place, space } = this;
    if (place?.cwd) openStart({ folder: place.cwd, label: place.branch || baseName(place.cwd), space: space?.id });
    else run("workbench-spaces.new");
  }
}
