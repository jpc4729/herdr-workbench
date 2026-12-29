// Which tabs were shown and closed, for Ctrl+Tab, Back, Forward and Reopen.
// It knows no UI and imports no Herdr module, so that node can test it.

/** @import { PaneInfo, SpaceInfo } from "herdr" */
/** @typedef {{ kind: "file", path: string, on: string | null } | { kind: "shell", folder: string | null } | { kind: "agent", tool: string, title: string }} What */
/** @typedef {What & { tab: string, space: string, index: number, name: string | null, terminal: string | null, machine: string | null, time?: number }} Closed */

const TRAIL = 50;
const CLOSED = 20;
// Ctrl+Tab again within this time goes on to an older tab. Herdr does not tell
// a mod when the person releases Ctrl.
const CYCLE = 1200;

export class TabHistory {
  /** Shown tabs, the latest first. @type {string[]} */
  recent = [];
  /** @type {string[]} */
  trail = [];
  at = -1;
  /** @type {Closed[]} */
  closed = [];
  /** @type {Map<string, Closed> | null} */
  open = null;
  /** @type {{ order: string[], at: number, time: number } | null} */
  cycling = null;
  /** The names that each tab got from what it shows, or null for a tab of a terminal. @type {Map<string, string[] | null>} */
  names = new Map();

  /**
   * Call it with each change of the tabs.
   * @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @param {(pane: PaneInfo) => What | null} what null for a tab that cannot come back
   * @param {string[]} [replaced] the tabs that gave their place to another one, which is no close
   */
  see(spaces, panes, what, replaced = []) {
    /** @type {Map<string, Closed>} */
    const now = new Map();
    for (const space of spaces) {
      for (const tab of space.tabs) {
        const lead = panes.find((p) => p.tab === tab.id && p.program?.agent) ?? panes.find((p) => p.tab === tab.id);
        const kind = lead && what(lead);
        // Just after a start or a split, a tab can have no pane for a moment.
        const entry = kind ? { ...kind, tab: tab.id, space: space.id, index: tab.index, name: tab.named ? tab.name : null, terminal: lead.terminal, machine: space.machine ?? null } : this.open?.get(tab.id);
        now.set(tab.id, entry ?? null);
      }
    }
    if (this.open) {
      // A tab that is there again was not closed: its list can be empty for a moment. So the limit comes before the new ones.
      this.closed = this.closed.filter((entry) => !now.has(entry.tab)).slice(-CLOSED);
      // The tabs of another machine that goes offline leave with their space, and they are not closed.
      const there = new Set(spaces.map((s) => s.id));
      for (const [id, entry] of this.open) if (entry && !now.has(id) && !replaced.includes(id) && (there.has(entry.space) || !entry.machine)) this.closed.push({ ...entry, time: Date.now() });
    }
    this.open = now;
    const shown = spaces.find((s) => s.active)?.tabs.find((t) => t.active)?.id;
    if (shown) this.visit(shown);
  }

  /**
   * The tabs that still have the name of a file, a diff or a note whose pane closed, and now have only terminals.
   * A tab that began with a terminal never loses its name: a person can give it the name of a file.
   * @param {SpaceInfo[]} spaces @param {PaneInfo[]} panes @param {(pane: PaneInfo, space: string) => string[]} namesOf the names that a tab gets from this pane
   */
  leftNames(spaces, panes, namesOf) {
    const before = this.names, left = [];
    this.names = new Map();
    for (const space of spaces) for (const tab of space.tabs) {
      const inTab = panes.filter((p) => p.tab === tab.id);
      let names = before.get(tab.id);
      if (inTab.length && inTab.every((p) => p.terminal)) {
        if (tab.named && names?.includes(tab.name)) left.push(tab.id);
        names = null;
      } else if (inTab.length && names !== null) {
        names = names || !inTab[0].terminal ? [...new Set([...names ?? [], ...inTab.flatMap((p) => namesOf(p, space.id))])] : null;
      }
      if (names !== undefined) this.names.set(tab.id, names);
    }
    return left;
  }

  /** @param {string} tab */
  visit(tab) {
    if (tab !== this.trail[this.at]) {
      this.trail.splice(this.at + 1, Infinity, tab);
      if (this.trail.length > TRAIL) this.trail.shift();
      this.at = this.trail.length - 1;
    }
    if (this.cycling?.order[this.cycling.at] === tab) return; // it counts once the person stays
    if (this.cycling) this.front(this.cycling.order[this.cycling.at]);
    this.cycling = null;
    this.front(tab);
  }

  /** @param {string} tab */
  front(tab) {
    if (this.recent[0] === tab) return;
    this.recent = [tab, ...this.recent.filter((id) => id !== tab && this.open?.has(id))];
  }

  /** The tabs in this order: the latest shown first, then the others by place. @param {string[]} tabs */
  latest(tabs) {
    return [...this.recent.filter((id) => tabs.includes(id)), ...tabs.filter((id) => !this.recent.includes(id))];
  }

  /** The tab for Ctrl+Tab (1) or Ctrl+Shift+Tab (-1). @param {string[]} tabs @param {number} step @param {number} now */
  cycle(tabs, step, now) {
    const old = this.cycling;
    if (old && now - old.time > CYCLE) {
      this.cycling = null;
      this.front(old.order[old.at]);
    }
    const order = this.cycling?.order.filter((id) => tabs.includes(id)) ?? this.latest(tabs);
    if (order.length < 2) return null;
    const from = this.cycling ? Math.max(0, order.indexOf(this.cycling.order[this.cycling.at])) : 0;
    this.cycling = { order, at: (from + step + order.length) % order.length, time: now };
    return order[this.cycling.at];
  }

  /** The tab before (-1) or after (1) the shown one, or null. @param {number} step */
  go(step) {
    let at = this.at + step;
    while (this.trail[at] && (!this.open?.has(this.trail[at]) || this.trail[at] === this.trail[this.at])) at += step;
    if (!this.trail[at]) return null;
    this.at = at;
    return this.trail[at];
  }

  /** The tab that closed last and that can come back. @param {(terminal: string) => boolean} lives whether its terminal still runs, as after a move to another tab */
  reopen(lives) {
    for (;;) {
      const entry = this.closed.pop();
      if (!entry) return null;
      if (!this.open?.has(entry.tab) && !(entry.terminal && lives(entry.terminal))) return entry;
    }
  }
}
