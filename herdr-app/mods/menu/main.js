// @ts-nocheck: Herdr ships this file without types.
// The menu of the tab row's + button. A clone of Herdr 0.1.21's new-menu mod,
// under the Apache License 2.0 in LICENSE, with an "Open file…" row,
// Workbench accounts for managed agents with the account of the project first, and ↑, ↓ and Enter.
import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { theme, spaces, panes, appHome, exec, knownAgents, run, openOverlay, closeOverlay, props, shared, setShared } from "herdr";
import { accounts, projectAccounts, TOOLS } from "../../shared/accounts.js";
import { managedId, spacesIcon, workbenchPath } from "../../shared/paths.js";
import { shortcut } from "../../shared/shortcut.js";

// Shared with new-menu: the last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";
const launcher = machine => machine ? "workbench" : workbenchPath(appHome());

// `project` has the accounts of the project of `folder`, where they start.
function agentChoices(agent, machine, list, project, folder) {
  const command = agent.run?.[0]?.split("/").at(-1);
  const managed = TOOLS.find(({ tool }) => tool === agent.key || tool === command || (tool === "agy" && agent.key === "antigravity"));
  if (!managed || !agent.installed) return [agent];
  const run = [launcher(machine), "--here"];
  const matches = list.filter(a => a.tool === managed.tool && managedId(a.tool, a.id));
  // Before the list arrives, open the picker instead of starting a provider
  // with a personal home. Keep machine-specific account names out of shared().
  const pick = { ...agent, name: agent.name + "…", run, folder };
  if (!matches.length) return [pick];
  const start = ({ id }) => ({ ...agent, key: id, name: agent.name + " · " + id.slice(managed.tool.length + 1), project: project.ready.includes(id), run: [...run, "--start", id], folder });
  const own = matches.filter(a => project.ready.includes(a.id)).map(start);
  // The picker says why the account of the project cannot start, and asks before another one does.
  if (project.problem) return [...own, pick];
  return [...own, ...matches.filter(a => !project.ready.includes(a.id)).map(start)];
}

export default class NewMenu extends View {
  init(_props, cx) {
    const machine = spaces().find(s => s.active)?.machine;
    const where = machine ?? "";
    this.machine = where;
    this.accounts = [];
    this.project = { ready: [], problem: null };
    // Read the project of one folder and start in the same one. tab.new has no documented default.
    const tab = spaces().find(s => s.active)?.tabs?.find(t => t.active)?.id, places = panes().filter(p => p.cwd);
    this.folder = (places.find(p => p.focused) ?? places.find(p => p.tab === tab))?.cwd;
    this.agents = shared(KNOWN)?.[where] ?? [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.at = "terminal"; // the row that Enter runs
    this.scroll = ScrollHandle.new();
    cx.spawn(async cx => {
      const list = kind => exec(launcher(machine), ["--list", kind], { on: machine ?? null, ...(this.folder ? { cwd: this.folder } : {}) });
      try {
        const [result, project] = await Promise.all([list("accounts"), list("project-accounts")]);
        if (result.code === 0) {
          this.project = this.folder ? projectAccounts(project) : { ready: [], problem: "No folder" };
          this.accounts = accounts(result.stdout);
        }
      } catch { /* The picker still works if the list is unavailable. */ }
      cx.notify();
    });
    cx.spawn(async cx => {
      try {
        this.agents = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
      }
      catch { this.failed = true; }
      cx.notify();
    });
  }
  row(id, icon, name, action, hint = "", enabled = true) {
    const t = theme();
    const start = () => { closeOverlay(props().overlay); action(); };
    if (enabled) this.items.push({ id, start });
    return h_flex().id(id).h(24).px(9).gap(10).rounded(4).items_center().flex_none()
      .text_color(enabled ? t.foreground : t.dim).when(enabled && id === this.at, el => el.bg(t.selected)).when(enabled, el => el.hover(s => s.bg(t.selected)))
      .on_click(() => { if (enabled) start(); })
      .child(icon).child(div().flex_1().min_w(0).truncate().child(name)).child(div().flex_none().text_size(12).text_color(id === this.at ? t.foreground : t.dim).child(hint));
  }
  render() {
    const t = theme();
    this.items = []; // the rows that can run, in their order: row() adds each
    const space = spaces().find(s => s.active);
    const startAgent = agent => run("tab.new", { space: space?.id, argv: agent.run, ...(agent.folder ? { folder: agent.folder } : {}) });
    const installed = (space?.machine ?? "") === this.machine
      ? this.agents.filter(a => a.installed).flatMap(a => agentChoices(a, this.machine, this.accounts, this.project, this.folder)) : [];
    const choices = this.failed ? installed : [...installed, ...this.agents.filter(a => !a.installed).slice(0, 2)];
    // The height of what is around the agents, and the most that fits in the popup, which has 445 in workbench-tabs.
    return v_flex().min_h(0).w_full().h(Math.min(424, 173 + Math.max(1, choices.length + (this.failed ? 1 : 0)) * 24)).bg(t.popover).p(5).text_size(13)
      .id("new-menu").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const at = this.items.findIndex(item => item.id === this.at), last = this.items.length - 1;
        const to = { down: at < last ? at + 1 : 0, up: at > 0 ? at - 1 : last, home: 0, end: last }[e.key];
        if (to !== undefined) {
          this.at = this.items[to].id;
          const agent = choices.findIndex(a => a.key === this.at);
          if (agent >= 0) this.scroll.scroll_to_item(agent);
          cx.stop_propagation();
          cx.notify();
          return;
        }
        if (e.key === "enter") {
          if (!e.is_held) this.items[at]?.start();
          return;
        }
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : null;
        if (!agent) return;
        closeOverlay(props().overlay);
        startAgent(agent);
      })
      .child(this.row("terminal", svg("icons/shell.svg").size(14), "Terminal", () => run("tab.new", { space: space?.id }), shortcut("tab.new")))
      // The tab row asks for the file: this menu's own tasks stop when it closes.
      .child(this.row("open-file", svg("mods/files/file.svg").size(14), "Open file…", () => run("workbench-tabs.open-file")))
      .child(div().px(9).pt(8).pb(4).text_size(12).text_color(t.dim).child("Start an agent"))
      .child(v_flex().id("agents").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .children(choices.map((a, i) => this.row(a.key, a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14), a.name,
          () => startAgent(a), a.installed ? [a.project && "This project", i < 9 && String(i + 1)].filter(Boolean).join(" · ") : "not installed", a.installed)))
        .when(this.failed || this.agents.length === 0, el => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? "Could not check installed agents" : "Checking installed agents…"))))
      .child(div().h(1).mx(4).my(5).bg(t.border))
      .child(this.row("space", div().w(14).child("+"), "New space", () => run("space.new"), shortcut("space.new")))
      .child(this.row("worktree", svg(spacesIcon("git-branch-plus")).size(14), "New worktree…", () => openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: { space: space?.id, folder: panes().find(p => p.focused)?.cwd, action: "new" } }), "", Boolean(space)))
      .child(this.row("worktree-open", svg("mods/workspace-chrome/branch.svg").size(14), "Open worktree\u2026", () => openOverlay({ mod: "worktree", kind: "dialog", width: 560, height: 480, props: { space: space?.id, folder: panes().find(p => p.focused)?.cwd, action: "open" } }), "", Boolean(space)));
  }
}
