// The sessions that the user checked in Spaces or Sessions, and what needs their IDs: a copy, and a new session from them.
import { notify } from "herdr";
import { errorText } from "../../../../shared/errors.js";
import { sessionsIn } from "../../../../shared/sessions/fork.js";
import { TOOL_OF } from "../../../../shared/tools.js";
import { copyText } from "../../../../shared/window/copy.js";
import { total } from "../../../../shared/words.js";
import { warnToast } from "../../state/toasts.js";

/** @import { Context } from "gpui-kit" */
/** @import { Entry } from "../../model/sidebar.js" */
/** @import { Start } from "../../state/host.js" */

export class Picked {
  /** In the order in which the user checked them. @type {Set<string>} */
  terminals = new Set();
  /** The rows of the last draw, for a range. @type {string[]} */
  drawn = [];
  /** @type {string | null} */
  last = null;

  /** @param {string[]} terminals of the rows that show now */
  drew(terminals) {
    this.drawn = terminals;
  }

  /** Checks or clears a session, and with `through` also those from the last one to it. @param {string} terminal @param {boolean} through */
  toggle(terminal, through) {
    const on = !this.terminals.has(terminal), from = through ? this.drawn.indexOf(this.last) : -1, to = this.drawn.indexOf(terminal);
    const some = from < 0 || to < 0 ? [terminal] : from < to ? this.drawn.slice(from, to + 1) : this.drawn.slice(to, from + 1).reverse();
    for (const t of some) {
      if (on) this.terminals.add(t);
      else this.terminals.delete(t);
    }
    this.last = terminal;
  }

  clear() {
    this.terminals.clear();
    this.last = null;
  }

  /** The checked sessions that are still open. The others are no longer checked. @param {Entry[]} open @returns {Entry[]} */
  among(open) {
    const found = new Map(open.map((e) => [e.terminal, e]));
    for (const t of this.terminals) if (!found.has(t)) this.terminals.delete(t);
    return [...this.terminals].map((t) => found.get(t));
  }
}

/** The checked sessions with their IDs, and with `start` only those with a folder. It says which ones it leaves out. @param {Entry[]} picked @param {string} failed @param {boolean} [start] */
async function known(picked, failed, start = false) {
  try {
    const agents = picked.filter((e) => TOOL_OF[e.program?.key]);
    const found = (agents.length ? await sessionsIn(agents.map((e) => e.terminal)) : []).map((s) => (start && !s?.folder ? null : s));
    const left = picked.filter((e) => !found[agents.indexOf(e)]).map((e) => e.title);
    if (left.length === picked.length) throw new Error("Workbench cannot tell which sessions these are. A new one has an ID only after its first message.");
    if (left.length) warnToast(`Left out ${total(left.length, "session")}`, `Workbench cannot tell the ID${start ? " or the folder" : ""} of: ${left.join(", ")}`);
    return found.filter(Boolean);
  } catch (e) {
    notify({ title: failed, body: errorText(e), level: "error" });
    return [];
  }
}

/** @param {Entry[]} picked @param {Context} cx */
export async function copyIds(picked, cx) {
  const ids = (await known(picked, "Cannot copy the session IDs")).map(({ id }) => id);
  if (!ids.length) return;
  copyText(cx, total(ids.length, "session ID"), ids.join("\n"));
}

/** Opens the popup that starts a new session from these, in the folder of the first one. @param {Entry[]} picked @param {(props: Start) => void} open */
export async function combine(picked, open) {
  const from = await known(picked, "Cannot start from these sessions", true);
  if (from.length) open({ step: "combine", folder: from[0].folder, session: { title: total(from.length, "session"), profile: from[0].profile, from } });
}
