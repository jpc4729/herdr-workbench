// What a run can read: the session of the shown terminal, if Sharpen can read it, the pane that has it later, and the repo of
// the shown folder.
import { agents, checking, panes } from "herdr";
import { location, shownTerminal } from "../window/last-terminal.js";
import { shownTarget, targetKey, targetOf } from "../sessions/live/target.js";
import { machineOf } from "../paths.js";
import { toolOf } from "../tools.js";
import { found, known, shortLabel } from "./model.js";
import { repoOf, sessionsOf } from "./programs.js";

/** @import { Context } from "gpui-kit" */
/** @import { Target } from "../sessions/live/target.js" */
/** @import { Found, FoundRepo, Repo, Session } from "./model.js" */
/** @import { Check } from "./programs.js" */
// A tool that starts can take a moment to write which session it has.
const RETRIES = 5, RETRY = 2000;
const SEEN = 200; // folders. Each `cd` adds one.

export class SessionSource {
  /** @param {Check} check */
  constructor(check) {
    this.check = check;
    this.key = "";
    /** The last look, and what the terminal showed then. An older one can answer later. @type {{ news: string } | null} */
    this.latest = null;
    this.found = found("none");
  }

  /** The session of the shown terminal. Call it in `render`: it looks again when something of the terminal changed. @param {Context} cx */
  now(cx) {
    const target = checking() ? null : shownTarget(), certain = known(target);
    if (certain) {
      this.reset();
      this.found = certain;
      return certain;
    }
    // A session at work can turn a spinner in its title. Else a new title is news, such as after /clear.
    const working = target.status === "working", key = targetKey(target);
    const news = JSON.stringify([key, working, agents().find((agent) => agent.address === target.terminal)?.since, working ? "" : target.title, target.name]);
    if (news === this.latest?.news) return this.found;
    // The old session stays on screen during a new look in the same terminal: Enter asks again.
    if (key !== this.key) this.found = found("looking");
    const latest = this.latest = { news };
    this.key = key;
    cx.spawn(async (cx) => {
      for (let tries = 0; ; tries++) {
        const seen = await this.look(target);
        if (this.latest !== latest) return;
        this.found = seen;
        cx.notify();
        if (seen.state !== "closed" || tries === RETRIES) return;
        await cx.sleep(RETRY);
        if (this.latest !== latest) return;
      }
    });
    return this.found;
  }

  /** @param {Target} target @returns {Promise<Found>} */
  async look(target) {
    try {
      const [is] = await sessionsOf([target]);
      if (!is) return found("closed", "Sharpen cannot tell which session this terminal has.");
      const { profile, id } = is, { readable, new: fresh, reason, last } = await this.check(profile, id);
      if (readable) return found("ready", "", { profile, id, name: shortLabel(target.name) }, last);
      return found(fresh ? "new" : "closed", reason);
    } catch {
      return found("closed", "Sharpen could not look for the session of this terminal.");
    }
  }

  /** Whether the shown terminal still has this session. /clear and /resume change it with no sign. @param {Session} session */
  async confirm(session) {
    const target = shownTarget();
    if (!target || known(target)) return false;
    const [is] = await sessionsOf([target]), after = shownTarget();
    return Boolean(is && is.id === session.id && is.profile === session.profile && after && targetKey(after) === targetKey(target));
  }

  /** Look again at the next `render`. */
  forget() {
    this.latest = null;
  }

  /** As `forget`, but the old session is gone too: the next `now` says "looking" until it has the answer. */
  reset() {
    this.key = "";
    this.latest = null;
  }
}

/** The repo of the shown terminal, or of the space with none. */
export class RepoSource {
  constructor() {
    /** The last look. An older one can answer later. @type {{ key: string } | null} */
    this.latest = null;
    /** @type {FoundRepo} */
    this.found = { state: "none", repo: null };
    /** The repos of the folders seen before, so a switch back shows no wait during the new look. @type {Map<string, Repo>} */
    this.seen = new Map();
  }

  /** Call it in `render`: it looks again when the folder changed. @param {Context} cx */
  now(cx) {
    if (checking()) return;
    const place = location(), pane = shownTerminal()?.pane, cwd = pane?.cwd || place.cwd || "";
    const on = machineOf(pane?.terminal ?? "") || place.on, key = `${on ?? ""}:${cwd}`;
    if (key === this.latest?.key) return;
    const latest = this.latest = { key }, known = this.seen.get(key);
    if (on || !cwd) this.found = { state: "none", repo: null }; // Sharpen reads only repos on this Mac
    else {
      this.found = known ? { state: "ready", repo: known } : { state: "looking", repo: null };
      cx.spawn(async (cx) => {
        const repo = await repoOf(cwd);
        if (this.latest !== latest) return;
        if (this.seen.size >= SEEN) this.seen.clear();
        if (repo) this.seen.set(key, repo);
        else this.seen.delete(key);
        this.found = repo ? { state: "ready", repo } : { state: "none", repo: null };
        cx.notify();
      });
    }
  }

  /** Look again at the next `render`, such as after `git init`. */
  forget() {
    this.latest = null;
  }

  /** As `forget`, but also without the repos seen before: the next `now` says "looking" until it has the answer. */
  reset() {
    this.latest = null;
    this.seen.clear();
  }
}

/** The pane that has this session now, else null. Its program can end during the look. @param {Session} session */
export async function paneOf(session) {
  const tool = toolOf(session.profile);
  const targets = panes().filter((p) => p.terminal && p.cwd).map((p) => targetOf(p, p.title)).filter((t) => t && !t.machine && t.live.tool === tool);
  if (!targets.length) return null;
  const at = (await sessionsOf(targets)).find((is) => is && is.id === session.id && is.profile === session.profile);
  const pane = at && panes().find((p) => p.terminal === at.target.terminal), now = pane && targetOf(pane, pane.title);
  return now && targetKey(now) === targetKey(at.target) ? pane.pane : null;
}
