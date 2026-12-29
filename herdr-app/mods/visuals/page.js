// The pane that shows one whole page beside the terminal of its session. Each tab has at most one, and
// the next page comes in the same pane.
import { panes, run, spaces, window } from "herdr";
import { SessionData } from "../../shared/session.js";
import { keepTerminal, restoreTerminal, shownTerminal } from "../../shared/last-terminal.js";

/** @import { Scope } from "./sets.js" */

const MOD = "workbench-visuals";
const OPENING = 500; // ms until Herdr shows a new pane
const KEPT = "pages"; // in localStorage: what the pane of each tab shows, for the next start

/** The page that the pane of a tab must show next. All copies of this mod share it. @type {{ tab: string, at: string, scope: Scope } | null} */
let wanted = null;
let opening = { tab: "", at: 0 };

const activeTab = () => spaces().find((space) => space.active)?.tabs.find((tab) => tab.active)?.id;
/** @param {string | undefined} tab */
const paneOf = (tab) => panes().find((pane) => pane.mod === MOD && pane.tab === tab);

/** Show a page in the pane of the terminal's tab, or in a new one beside the terminal. @param {string} at the key of the page, or "" to keep the shown one @param {Scope} scope */
export function openPage(at, scope) {
  const beside = shownTerminal()?.pane, now = Date.now();
  if (!beside) return;
  const { tab } = beside, pane = paneOf(tab);
  if (tab !== activeTab()) run("pane.focus", { pane: beside.pane }); // not only its tab, which can show another terminal first
  keepTerminal(tab, beside.terminal);
  wanted = { tab, at, scope };
  if (pane) {
    run(`${MOD}.page`);
    run("pane.focus", { pane: pane.pane });
  } else if (opening.tab !== tab || now - opening.at >= OPENING) {
    opening = { tab, at: now };
    run("pane.split", { direction: "right", pane: beside.pane, mod: MOD, props: { part: "page" } });
  }
}

/** What this pane must show now, once. Call it in the pane. @returns {{ at: string, scope: Scope } | null} */
export function takePage() {
  if (!wanted || wanted.tab !== activeTab()) return null;
  const page = wanted;
  wanted = null;
  return page;
}

/** @returns {Record<string, { terminal: string, at: string, scope: Scope }>} */
function kept() {
  try { return JSON.parse(localStorage.getItem(KEPT) ?? "{}"); } catch { return {}; }
}

/** What the pane of the shown tab had before a restart, for the same terminal. */
export function restorePage() {
  const tab = activeTab(), page = kept()[tab];
  if (!page) return null;
  restoreTerminal(tab, page.terminal);
  return page;
}

/** Remember what the pane shows. @param {string} at @param {Scope} scope */
export function keepPage(at, scope) {
  const tab = activeTab(), terminal = shownTerminal()?.pane.terminal, pages = kept(), page = { terminal, at, scope };
  if (!terminal || JSON.stringify(pages[tab]) === JSON.stringify(page)) return;
  const open = new Set(spaces().flatMap(({ tabs }) => tabs.map(({ id }) => id)));
  localStorage.setItem(KEPT, JSON.stringify(Object.fromEntries([...Object.entries(pages).filter(([id]) => open.has(id)), [tab, page]])));
}

/** Whether the shown tab has such a pane, and no zoomed pane hides it. */
export function hasPage() {
  const pane = paneOf(activeTab());
  return Boolean(pane) && !panes().some((other) => other.tab === pane.tab && other.zoomed && other.pane !== pane.pane);
}

/** Whether a new pane takes the keyboard. One from before a restart leaves it to the focused pane. */
export const takesKeyboard = () => paneOf(activeTab())?.focused ?? true;

/** Whether the user can see it. */
export const pageShown = () => window()?.visible !== false && hasPage();

/** Without a name, the header of the pane has the name of the mod. */
export function namePane() {
  const pane = paneOf(activeTab());
  if (pane && !pane.name) run("pane.rename", { pane: pane.pane, name: "Page" });
  return Boolean(pane);
}

/** The session data for the pane, which is no panel of the layout. */
export class PageSession extends SessionData {
  /** @override */
  shown() {
    return pageShown();
  }
}
