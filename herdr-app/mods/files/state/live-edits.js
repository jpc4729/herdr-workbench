// "Changing now" at the top of the Explorer: the files that the working agents on this computer edited in the last
// minutes, and which ones two sessions edit at the same time. Git says that a file changed, but only the record of a
// session says who changed it.
import { agents, panes, spaces, terminals, window } from "herdr";
import { ago } from "../../../shared/time.js";
import { panelShown } from "../../../shared/window/layout/panels.js";
import { childTitle, clean, rowName } from "../../../shared/sessions/live/place.js";
import { askWork } from "../../../shared/sessions/request.js";

/** @import { Context } from "gpui-kit" */
/** @import { Program } from "herdr" */
/** @import { Terminal } from "../../../shared/sessions/live/agents.js" */
/** @import { Edited, Unknown, Work } from "../../../shared/sessions/record.js" */
/** A session at work. `id` is that of its process, and `since` is when its terminal started. @typedef {{ id: string, name: string, program: Program, since: number, live: { tool: string, pid: number, cwd: string } }} Session */
/** `by`: the sessions that edited it, the last one first. @typedef {{ path: string, checkout: string | null, last: number, by: { session: Session, id: string, last: number }[] }} LiveFile */

const TOOLS = ["claude", "codex"]; // the reader knows the records of these
const RECENT = 5 * 60_000; // how long after an edit a file counts as changing
const LOOK = 2000, EVERY = 10_000; // between two looks at the sessions, and between two reads of their records
export const SHOWN = 3; // how many show first

/** @returns {Session[]} */
function working() {
  const all = panes(), known = agents(), running = /** @type {Terminal[]} */ (terminals()), places = spaces();
  return running.flatMap((t) => {
    const { address, foreground } = t, pane = all.find((p) => p.terminal === address), agent = known.find((a) => a.address === address);
    const program = pane?.program ?? agent?.program ?? t.program, status = pane ? pane.status : agent?.status ?? t.status;
    if (t.state !== "live" || t.machine || address.includes("/") || status !== "working" || !TOOLS.includes(program?.key) || !foreground?.pid) return [];
    return [{
      id: `${address} ${foreground.pid}`, program, since: t.created_ms ?? 0, name: clean(pane ? rowName(pane, places, all, running) : childTitle(t)) || program.name,
      live: { tool: program.key, pid: foreground.pid, cwd: pane?.cwd || t.cwd || "" },
    }];
  });
}

export class LiveEdits {
  constructor() {
    /** @type {Session[]} */
    this.sessions = [];
    /** The last answer for each of them. @type {Map<string, { id: string, files: Edited[] }>} */
    this.answers = new Map();
    /** The files of the last render, for the rows of the tree. @type {Map<string, LiveFile>} */
    this.byPath = new Map();
    /** What the last render showed, and when. @type {{ files: LiveFile[], now: number }} */
    this.drawn = { files: [], now: 0 };
    /** Whether the person asked for all of them. */
    this.all = false;
    this.reading = false;
    this.lookAt = 0;
    this.readAt = 0;
  }

  /** The files that change now: the ones with several sessions first, then the newest. @param {number} now @returns {LiveFile[]} */
  files(now) {
    /** @type {Map<string, LiveFile>} */
    const found = new Map();
    for (const session of this.sessions) {
      const { id, files } = this.answers.get(session.id) ?? { id: "", files: [] };
      for (const { path, checkout, last } of files) {
        // The record of a fork starts with the edits of its original, from before its own terminal.
        if (last <= now - RECENT || last < session.since) continue;
        const file = found.get(path) ?? { path, checkout, last, by: [] };
        // Two terminals can show one session.
        if (!file.by.some((one) => one.id === id)) file.by.push({ session, id, last });
        file.last = Math.max(file.last, last);
        found.set(path, file);
      }
    }
    for (const { by } of found.values()) by.sort((a, b) => b.last - a.last);
    return [...found.values()].sort((a, b) => Number(b.by.length > 1) - Number(a.by.length > 1) || b.last - a.last);
  }

  /** Reads what is due. The Explorer calls this on a timer, also while it is hidden. @param {Context} cx */
  refresh(cx) {
    const now = Date.now();
    if (now < this.lookAt || window()?.visible === false) return;
    this.lookAt = now + LOOK;
    this.sessions = working();
    for (const id of this.answers.keys()) if (!this.sessions.some((session) => session.id === id)) this.answers.delete(id);
    this.redraw(cx);
    // panelShown() reads the whole layout, so call it last and seldom.
    if (this.reading || now < this.readAt || !this.sessions.length || !panelShown("files")) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        for (const session of this.sessions) {
          await this.read(session);
          if (window()?.visible === false || !panelShown("files")) break;
        }
      }
      finally {
        const end = Date.now();
        this.readAt = end + Math.max(EVERY, 5 * (end - now)); // rest after a slow read
        this.reading = false;
      }
      this.redraw(cx);
    });
  }

  /** @param {Session} session */
  async read({ id, live }) {
    /** @type {Work | Unknown} */
    let work;
    try { work = await askWork("", { live }); }
    catch { return; } // the last answer stays until the next read
    if (work.status === "ok") this.answers.set(id, { id: work.session.id, files: work.files });
    else this.answers.delete(id);
  }

  /** Each redraw draws the whole window, and most reads find nothing new. @param {Pick<Context, "notify">} cx */
  redraw(cx) {
    const now = Date.now();
    if (this.look(this.files(now), now) !== this.look(this.drawn.files, this.drawn.now)) cx.notify();
  }

  /** All that a render shows of the files. @param {LiveFile[]} files @param {number} now */
  look(files, now) {
    return JSON.stringify(files.map(({ path, by }) => [path, ...by.map(({ session, last }) => [session.name, session.program.key, ago(last, now)])]));
  }

  /** The files for a draw, which the rows of the tree find in `byPath`. */
  show() {
    const now = Date.now(), files = this.files(now);
    this.drawn = { files, now };
    this.byPath = new Map(files.map((file) => [file.path, file]));
    if (files.length <= SHOWN) this.all = false;
    return this.drawn;
  }

  /** Shows all of them, or only the first ones again. @param {Context} cx */
  toggle(cx) {
    this.all = !this.all;
    cx.notify();
  }
}
