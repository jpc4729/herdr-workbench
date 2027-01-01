// The rows of the sidebar, from what Herdr has now, and the one that shows.
import { agents, appHome, home, machines, panes, run, spaces, terminals } from "herdr";
import { readyRows } from "../../../shared/sessions/live/agents.js";
import { workers } from "../../../shared/sessions/live/runs.js";
import { build } from "../model/sidebar.js";
import { rowOrder } from "./order.js";

/** @import { Row, Terminal } from "../model/sidebar.js" */
/** @import { Repo } from "../../../shared/projects/model.js" */
/** @typedef {ReturnType<typeof sidebar>} State */

// Herdr exposes core terminal records without declaring their hc fields.
export const terminalList = () => /** @type {Terminal[]} */ (terminals());

// Git checks use every terminal, including those temporarily hidden from the sidebar.
/** @param {Pick<Repo, "key" | "path">[]} [pins] */
export const allRows = (pins) => build(spaces(), panes(), terminalList(), home(), appHome(), rowOrder(), pins);

/** @param {Pick<Repo, "key" | "path">[]} [pins] @param {Parameters<typeof build>[9]} [accountOf] */
export function sidebar(pins, accountOf) {
  const sp = spaces(), ready = readyRows(machines(), sp, panes(), terminalList(), agents());
  const view = build(ready.spaces, ready.panes, ready.terminals, home(), appHome(), rowOrder(), pins, ready.agents, workers(), accountOf);
  // Herdr still counts offline spaces in space.move and Ctrl-number shortcuts.
  if (sp.length !== view.order.length) {
    const visible = view.order.values();
    view.order = sp.map((s) => view.byId.has(s.id) ? visible.next().value : s.id);
  }
  return { ...view, offline: ready.offline, terminals: ready.terminals, reports: ready.agents };
}

// Shows a session or sub-agent row (a session row has `kids`). pane.focus also
// shows the pane's space and tab; a session with no pane shows its space, and a
// sub-agent with none shows over the tab, as in the shipped agents mod.
/** @param {Row} x */
export function show(x) {
  if (x.pane) return run("pane.focus", { pane: x.pane });
  return x.kids ? run("space.select", { id: x.space }) : run("terminal.peek", { terminal: x.terminal });
}
