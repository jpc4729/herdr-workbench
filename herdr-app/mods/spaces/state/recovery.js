// Which session each local agent has, so that Herdr can start it again after a restart and a close can keep it. One look
// is for all that changed, and one runs at a time.
import { checking, machines } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { sessionLabel } from "../../../shared/sessions/live/session-label.js";
import { TOOL_OF } from "../../../shared/tools.js";
import { labelSessions } from "../data/sessions.js";
import { warnToast } from "./toasts.js";

/** @import { Context } from "gpui-kit" */
/** @import { Followed, Found } from "../data/sessions.js" */
/** @import { Terminal } from "../model/sidebar.js" */
/** @import { Tracked } from "../model/closed.js" */

export const localReady = () => !checking() && machines().some((m) => m.name == null && m.layout === "ready");

const REPORTS = 2_000; // gather state changes and the rest of a restoring layout

/** The agents that only the label of their terminal shows: Grok, and one that Worktrunk started. A worker without a pane never starts again. @param {Map<string, Tracked>} tracked @param {Map<string, Terminal>} raw @returns {[string, Followed][]} */
const onlyLabeled = (tracked, raw) => [...raw.values()]
  .filter((t) => sessionLabel(t.labels) && !tracked.has(t.address) && !t.program?.shell && !t.machine && !t.parent && t.keep !== false)
  .map((t) => [t.address, { tool: TOOL_OF[t.program?.key], pid: t.foreground?.pid, created: t.created_ms, generation: `${t.foreground?.pid} ${t.turn}` }]);

export class Recovery {
  opened = Date.now();
  closed = false;
  /** What was last asked of each terminal. @type {Map<string, Followed>} */
  asked = new Map();
  /** What the next look asks. @type {Map<string, Followed>} */
  pending = new Map();
  looking = false;
  gathering = false;
  warned = false;

  /** @param {(batch: Map<string, Followed>, sessions: Map<string, Found | null>, cx: Context) => void} found gets what each look found */
  constructor(found) {
    this.found = found;
  }

  close() {
    this.closed = true;
  }

  /** Looks at the agents that changed, or at `all` of them. @param {Map<string, Tracked> | null} tracked @param {Map<string, Terminal>} raw @param {Context} cx @param {boolean} [all] */
  follow(tracked, raw, cx, all = false) {
    if (!tracked) return;
    for (const terminal of this.asked.keys()) if (!raw.has(terminal)) this.asked.delete(terminal);
    const restoring = this.asked.size > 0 && Date.now() - this.opened < REPORTS;
    let changed = false, urgent = all || (this.looking && this.pending.size > 0 && !this.gathering);
    for (const [terminal, s] of [...tracked, ...onlyLabeled(tracked, raw)]) {
      const last = this.asked.get(terminal);
      if (raw.get(terminal)?.state !== "live" || (!all && last?.generation === s.generation)) continue;
      // A new program can end soon, and a Claude can have another session after each change. Herdr restores terminals a
      // few at a time, so those can wait for the rest.
      urgent ||= last ? s.tool === "claude" || last.pid !== s.pid : !restoring || s.created >= this.opened;
      this.asked.set(terminal, s);
      this.pending.set(terminal, s);
      changed = true;
    }
    if (!this.pending.size) return;
    if (urgent) return this.look(cx);
    if (this.gathering || (!changed && this.warned)) return;
    if (!changed) return this.look(cx); // the connection is back, and a batch still waits
    this.gathering = true;
    cx.spawn(async (cx) => {
      await cx.sleep(REPORTS);
      this.look(cx);
    });
  }

  /** @param {Context} cx */
  look(cx) {
    this.gathering = false;
    if (this.looking) return;
    this.looking = true;
    cx.spawn(async (cx) => {
      try { await this.lookAtAll(cx); } finally { this.looking = false; }
    });
  }

  /** @param {Iterable<[string, Followed]>} batch */
  askAgain(batch) {
    this.pending = new Map([...batch, ...this.pending]); // what changed meanwhile counts
  }

  /** What changes during a look waits for the next one, where only its last state counts. @param {Context} cx */
  async lookAtAll(cx) {
    while (!this.closed && this.pending.size && !this.gathering && localReady()) {
      const batch = this.pending;
      this.pending = new Map();
      try {
        const sessions = await labelSessions(batch, (terminal) => this.closed || this.pending.has(terminal));
        if (this.closed) return;
        this.askAgain([...batch].filter(([terminal]) => sessions.get(terminal) === null));
        if (localReady()) this.found(batch, sessions, cx);
        this.warned = false;
      } catch (e) {
        if (this.closed) return;
        // Ask again with what changed meanwhile, or with the next look at all.
        const waiting = this.pending.size;
        this.askAgain(batch);
        if (!this.warned) warnToast("Cannot save sessions for recovery", errorText(e));
        this.warned = true;
        if (!waiting) return;
      }
    }
  }
}
