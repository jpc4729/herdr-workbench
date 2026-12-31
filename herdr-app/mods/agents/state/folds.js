// Which groups are folded, and which agents hide their sub-agents. From agents.js of Herdr's mods/sheet-side, see main.js.
import { layoutOptions } from "herdr";
import { storedObject } from "./stored.js";

const KIDS = "helpers.folded", IDLE_OPEN = "idle.open", IDLE = "status-idle";

// Agent address -> whether its sub-agents hide, as the user last chose.
/** @returns {Record<string, boolean>} */
const choices = () => storedObject(KIDS);
/** @param {Record<string, boolean>} next */
const save = (next) => localStorage.setItem(KIDS, JSON.stringify(next));

export class Folds {
  /** The folded groups, until the window closes. @type {Set<string>} */
  shut = new Set();

  /** @param {boolean} persist */
  constructor(persist) {
    this.persist = persist;
    this.idleOpen = localStorage.getItem(IDLE_OPEN) === "true";
  }

  /** Idle agents hide until the user unfolds them. @param {string} id of the group */
  groupOpen(id) {
    return id === IDLE ? this.idleOpen : !this.shut.has(id);
  }

  /** @param {string} id @param {boolean} open */
  setGroup(id, open) {
    if (id === IDLE) {
      this.idleOpen = open;
      if (this.persist) localStorage.setItem(IDLE_OPEN, String(open));
    } else if (open) this.shut.delete(id);
    else this.shut.add(id);
  }

  /** Tells for each agent if its sub-agents hide, with one read for a whole draw. Until the user chooses, the option of the layout decides. @returns {(address: string) => boolean} */
  kidsFolded() {
    /** @type {Record<string, boolean>} */
    let chosen;
    /** @type {boolean} */
    let otherwise;
    return (address) => (chosen ??= choices())[address] ?? (otherwise ??= layoutOptions().helpers === "folded");
  }

  /** @param {string} address @param {boolean} folded */
  setKids(address, folded) {
    save({ ...choices(), [address]: folded });
  }

  /** Forgets the choices for agents that nobody knows any more. @param {(address: string) => boolean} known */
  prune(known) {
    const all = choices(), kept = Object.entries(all).filter(([address]) => known(address));
    if (kept.length !== Object.keys(all).length) save(Object.fromEntries(kept));
  }
}
