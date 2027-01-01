// The right panels: which ones there are, how they open and close, and which
// ones each space has open. The stack shows one of its panels at a time. A
// block beside the stack shows together with the others. The layout says which
// is which, so a new panel needs only its block there and one line in PANELS.
import { checking, layout, run, setShared, shared } from "herdr";
import { ICON } from "../../ui/icon.js";
import { blockShown, findNode } from "./tree.js";

/** @import { Context } from "gpui-kit" */
/** @import { LayoutNode } from "./tree.js" */
/** `top`: its button is in the top bar, and only if the shared list has the panel. The other buttons always show, in the rail. `setup`: it shows what sessions load, not the work of one, so its button is in the lower group. @typedef {{ id: string, name: string, icon: string, top?: boolean, setup?: boolean }} Panel */

/** In the order of their buttons. @type {Panel[]} */
export const PANELS = [
  { id: "changes", name: "Git", icon: "mods/workbench-tabs/changes.svg", top: true },
  { id: "checks", name: "Checks", icon: "mods/workbench-checks/checks.svg" },
  { id: "sharpen", name: "Sharpen", icon: ICON.sharpen },
  { id: "sources", name: "Rules & skills", icon: ICON.rules, setup: true },
  { id: "connections", name: "Connections", icon: "mods/workbench-connections/plug.svg", setup: true },
];

const COLUMN = "panel", STACK = "panel-body";
const ENABLED = "workspace.panels"; // Herdr's own key, which its tab row reads too
const FRESH = 5000; // an older opening is from before a restart

const OLD = ["notes", "visuals", "files"];
/** The panels that can open. An older version saved some that are no panels now. @returns {unknown[]} */
export function enabledPanels() {
  const saved = shared(ENABLED);
  const list = Array.isArray(saved) ? saved.filter((id) => !OLD.includes(id)) : PANELS.map((p) => p.id);
  return [...new Set([...list, ...PANELS.filter((p) => !p.top).map((p) => p.id)])];
}

/** Save the list of panels that can open, with these ones too. @param {string[]} [more] */
export function enablePanels(more = []) {
  const ids = [...new Set([...enabledPanels(), ...more])];
  if (`${ids}` !== `${shared(ENABLED)}`) setShared(ENABLED, ids);
}

/** @param {unknown} root @returns {LayoutNode[]} the stack and the blocks beside it */
const parts = (root) => findNode(root, COLUMN)?.children ?? [];

/** All panels that the layout has. @param {unknown} root */
export const placedPanels = (root) => parts(root).flatMap((node) => node.id === STACK ? (node.children ?? []).map((child) => child.id) : [node.id]);

/** The open panels, in the order of the layout. @param {unknown} [root] */
export function openPanels(root = layout()) {
  if (findNode(root, COLUMN)?.hidden) return [];
  return parts(root).filter((node) => !node.hidden).map((node) => node.id === STACK ? node.active : node.id);
}

/** Whether the block of the panel is on screen, wherever the layout has it. @param {string} id */
export function panelShown(id) {
  const root = layout();
  return !findNode(root, id) || blockShown(root, id);
}

/** @param {LayoutNode} node @param {boolean} on */
function setShown(node, on) {
  if (Boolean(node.hidden) === on) run(on ? "layout.show" : "layout.hide", { id: node.id });
}

/** Open exactly these panels, or none. The first one of the stack wins. With none, only the column hides, so what is in it matters only while it shows. @param {unknown[]} ids @param {unknown} [root] */
export function showPanels(ids, root = layout()) {
  const column = findNode(root, COLUMN), nodes = parts(root), stack = nodes.find((node) => node.id === STACK);
  const active = ids.find((id) => stack?.children?.some((child) => child.id === id));
  /** @param {LayoutNode} node */
  const on = (node) => node === stack ? active !== undefined : ids.includes(node.id);
  if (!nodes.some(on)) {
    if (column) setShown(column, false);
    return;
  }
  if (active !== undefined && stack.active !== active) run("layout.select", { stack: STACK, child: active });
  for (const node of nodes) setShown(node, on(node));
  setShown(column, true);
}

/** @param {string} id */
const openedKey = (id) => `workbench-${id}.opened`;

/** Gives the keyboard to a panel when the user opens it. A panel that only appears, at a start or in another space, leaves the keyboard where it is. */
export class Opening {
  /** @param {string} id */
  constructor(id) {
    this.key = openedKey(id);
    /** The last opening that this saw. @type {unknown} */
    this.at = undefined;
  }

  /** Call in `render`. For a new opening it returns true, and runs `take` after the frame: nothing can take the keyboard during `render`. @param {Context} cx @param {(cx: Context) => void} take */
  now(cx, take) {
    const at = shared(this.key);
    if (at === this.at || checking()) return false;
    this.at = at;
    if (Date.now() - Number(at) >= FRESH) return false;
    cx.timer.after(0, take);
    return true;
  }
}

/** Open a panel for the user. It takes the place of another one only in the stack. @param {string} id */
export function openPanel(id) {
  const root = layout();
  setShared(openedKey(id), Date.now());
  showPanels([id, ...openPanels(root)], root);
}

/** @param {string} id */
export function togglePanel(id) {
  const root = layout(), open = openPanels(root);
  if (open.includes(id)) showPanels(open.filter((other) => other !== id), root);
  else openPanel(id);
}
