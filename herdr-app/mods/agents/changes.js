// Since when each agent has its state, for the order by priority. From agents.js of Herdr's mods/sheet-side, see main.js.
import { storedObject } from "./stored.js";

/** @import { AgentInfo, Status } from "herdr" */
/** @typedef {{ s?: Status, status?: Status, at: number, since?: number }} Change */

const PREFIX = "agents.changed.", OLD = "agents.changed";
const RETENTION = 30 * 86400000;

/** @param {string} address @returns {Change | null} */
function saved(address) {
  const entry = storedObject(PREFIX + address);
  return Number.isFinite(entry.at) ? entry : null;
}

// Split the old record once. A restart partway through must keep newer writes.
/** @param {boolean} persist @returns {Map<string, Change>} */
function load(persist) {
  /** @type {Record<string, Change>} */
  const old = storedObject(OLD);
  const entries = Object.entries(old).filter(([, entry]) => Number.isFinite(entry?.at));
  if (!persist) return new Map(entries);
  for (const [address, entry] of entries) if (!saved(address)) localStorage.setItem(PREFIX + address, JSON.stringify(entry));
  if (entries.length) localStorage.removeItem(OLD);
  return new Map();
}

export class ChangeTimes {
  /** @param {boolean} persist @param {(known: (address: string) => boolean) => void} pruned runs after old times went away */
  constructor(persist, pruned) {
    this.persist = persist;
    this.pruned = pruned;
    this.times = load(persist);
    this.nextExpiry = 0;
  }

  /** When the state of a tracked agent last changed. @param {string} address */
  at(address) {
    return this.times.get(address).at;
  }

  /** @param {AgentInfo[]} list @param {number} now */
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const status = a.status === "done" ? "idle" : a.status;
      const previous = this.times.get(a.address);
      if ((previous?.s ?? previous?.status) === status && previous?.since === a.since) continue;
      // Another window may already have timed this transition, or seen a
      // later report from the same terminal while this window was hidden.
      const current = saved(a.address);
      const unchanged = (current?.s ?? current?.status) === status;
      if (current && (current.at > now || (unchanged && (a.since == null || a.since === current.since)) ||
        (a.since != null && current.since != null && a.since < current.since))) {
        this.times.set(a.address, current);
        continue;
      }
      // Done and idle share priority. Keep the first change time, but
      // remember the newest report so a delayed window cannot undo it.
      const entry = { s: status, at: unchanged ? current.at : now, since: a.since };
      if (this.persist) localStorage.setItem(PREFIX + a.address, JSON.stringify(entry));
      this.times.set(a.address, entry);
      dirty = true;
    }
    if (!dirty || !this.persist) return;
    const addresses = new Set(list.map((a) => a.address));
    for (const [address, entry] of this.times) {
      if (addresses.has(address)) continue;
      this.times.delete(address);
      this.nextExpiry = Math.min(this.nextExpiry, entry.at + RETENTION);
    }
    if (now > this.nextExpiry) this.expire(addresses, now);
  }

  // Only scan history when an absent agent could be due. Recheck the shared
  // store before dropping its fold, even if this window has never seen it.
  /** @param {Set<string>} addresses @param {number} now */
  expire(addresses, now) {
    this.nextExpiry = now + RETENTION;
    const expired = [];
    const count = localStorage.length;
    for (let i = 0; i < count; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      const address = key.slice(PREFIX.length);
      if (addresses.has(address)) continue;
      const entry = saved(address);
      if (!entry || now > entry.at + RETENTION) expired.push(key);
      else this.nextExpiry = Math.min(this.nextExpiry, entry.at + RETENTION);
    }
    for (const key of expired) localStorage.removeItem(key);
    this.pruned((address) => addresses.has(address) || Boolean(saved(address)));
  }
}
