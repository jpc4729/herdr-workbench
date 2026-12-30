// The right panels: which ones there are, how they open and close, and which
// ones each space has open. The stack shows one of its panels at a time. A
// block beside the stack shows together with the others. The layout says which
// is which, so a new panel needs only its block there and one line in PANELS.
import { checking, layout, run, setShared, shared } from "herdr";
import { findNode } from "./layout.js";

/** @import { Context } from "gpui-kit" */
/** @import { LayoutNode } from "./layout.js" */
/** `top`: its button is in the top bar, and only if the shared list has the panel. The other buttons always show, in the rail. `setup`: it shows what sessions load, not the work of one, so its button is in the lower group. @typedef {{ id: string, name: string, icon: string, top?: boolean, setup?: boolean }} Panel */

/** In the order of their buttons. @type {Panel[]} */
export const PANELS = [
  { id: "files", name: "Files", icon: "mods/files/file.svg", top: true },
  { id: "changes", name: "Changes", icon: "mods/workbench-tabs/changes.svg", top: true },
  { id: "checks", name: "Checks", icon: "mods/workbench-checks/checks.svg" },
  { id: "sharpen", name: "Sharpen", icon: "mods/workbench-sharpen/pencil.svg" },
  { id: "sources", name: "Rules & skills", icon: "mods/workbench-sources/layers.svg", setup: true },
  { id: "connections", name: "Connections", icon: "mods/workbench-connections/plug.svg", setup: true },
];

const COLUMN = "panel", STACK = "panel-body";
const ENABLED = "workspace.panels"; // Herdr's own key, which its tab row reads too
const STORED = "panels";
const FRESH = 5000; // an older opening is from before a restart

/** The panels that can open. An older version saved "notes" and "visuals", which are no panels now. @returns {unknown[]} */
export function enabledPanels() {
  const saved = shared(ENABLED);
  const list = Array.isArray(saved) ? saved.filter((id) => id !== "notes" && id !== "visuals") : PANELS.map((p) => p.id);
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
const placedPanels = (root) => parts(root).flatMap((node) => node.id === STACK ? (node.children ?? []).map((child) => child.id) : [node.id]);

/** The open panels, in the order of the layout. @param {unknown} [root] */
export function openPanels(root = layout()) {
  if (findNode(root, COLUMN)?.hidden) return [];
  return parts(root).filter((node) => !node.hidden).map((node) => node.id === STACK ? node.active : node.id);
}

/** Whether the panel is on screen. Another layout can have it outside the right column, where it always is. @param {string} id */
export function panelShown(id) {
  const root = layout();
  return !placedPanels(root).includes(id) || openPanels(root).includes(id);
}

/** @param {LayoutNode} node @param {boolean} on */
function setShown(node, on) {
  if (Boolean(node.hidden) === on) run(on ? "layout.show" : "layout.hide", { id: node.id });
}

/** Open exactly these panels. The first one of the stack wins. With none, only the column hides, so what is in it matters only while it shows. @param {unknown} root @param {unknown[]} ids */
function setPanels(root, ids) {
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
  setPanels(root, [id, ...openPanels(root)]);
}

/** Open exactly these panels, or none. @param {unknown[]} ids */
export const showPanels = (ids) => setPanels(layout(), ids);

/** @param {string} id */
export function togglePanel(id) {
  const root = layout(), open = openPanels(root);
  if (open.includes(id)) setPanels(root, open.filter((other) => other !== id));
  else openPanel(id);
}

/** @param {unknown[]} a @param {unknown[]} b */
const same = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

/** @returns {Record<string, unknown>} */
function readStored() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORED) ?? "{}");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) return stored;
  } catch {}
  return {};
}

/** Gives each space back its own open panels. One view per window keeps this, and calls `sync` in each render. */
export class PanelMemory {
  /** @type {string | undefined} */
  space = undefined;
  /** The panels that this opened and that the layout does not show yet. @type {unknown[] | null} */
  pending = null;

  /** @param {unknown} root @param {unknown[]} want @param {Context} cx */
  restore(root, want, cx) {
    this.pending = want;
    // The commands and a reset can both land before the next paint.
    cx.timer.after(1000, (cx) => {
      if (this.pending !== want) return;
      this.pending = null;
      cx.notify();
    });
    setPanels(root, want);
  }

  /**
   * Only a space switch restores panels. The first space follows the layout,
   * and each later change of the layout is the user's new choice.
   * @param {string | undefined} space @param {unknown} root @param {Context} cx
   */
  sync(space, root, cx) {
    if (!space || !findNode(root, COLUMN)) return;
    const placed = placedPanels(root), enabled = enabledPanels(), now = openPanels(root);
    const all = readStored(), saved = all[space];
    // An older version saved one ID, or null for none.
    const stored = Array.isArray(saved) ? saved : typeof saved === "string" ? [saved] : [];
    if (space !== this.space) {
      const switching = this.space !== undefined;
      this.space = space;
      this.pending = null;
      const want = placed.filter((id) => stored.includes(id) && enabled.includes(id));
      if (switching && !same(want, now)) return this.restore(root, want, cx);
    }
    if (this.pending && !same(this.pending, now)) return;
    this.pending = null;
    // A saved layout can name a panel that a newer one does not have.
    const known = now.filter((id) => placed.includes(id));
    if (known.length < now.length) return this.restore(root, known, cx);
    // Keep choices for panels available in a different composition.
    if (!same(stored, now) && (now.length || stored.every((id) => enabled.includes(id)))) {
      localStorage.setItem(STORED, JSON.stringify({ ...all, [space]: now }));
    }
  }
}
