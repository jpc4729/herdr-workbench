// What a run can read: the session of the shown terminal, if Sharpen can read
// it, the pane that has it later, and the repo of the shown folder. This only asks the helpers. It
// never types into a session, resumes it or forks it.
import { agents, appHome, checking, exec, panes } from "herdr";
import { location, shownTerminal } from "../sessions/live/last-terminal.js";
import { helperPath, repoLabel } from "../paths.js";
import { request } from "../sessions/request.js";
import { shownTarget, targetKey, targetOf } from "../sessions/live/target.js";

/** @import { Context } from "gpui-kit" */
/** @import { Target } from "../sessions/live/target.js" */
/** @import { Repo, Session } from "./model.js" */
/** `none`: no agent in the terminal. `new`: no reply yet. `closed`: Sharpen cannot read it, and `reason` says why. `last` is the last prompt of the session, because two sessions can have one name. It is only for the screen. @typedef {{ state: "none" | "looking" | "ready" | "new" | "closed", session: Session | null, reason: string, last: string }} Found */
/** What the helper says of a session. @typedef {(profile: string, id: string) => Promise<{ readable: boolean, reason: string, last: string }>} Check */

/** @param {string[]} args */
export async function helper(...args) {
  const r = await exec("python3", ["-I", helperPath(appHome(), "sharpen"), ...args], { timeout: 60_000 });
  if (r.code !== 0) throw Error(r.stderr.trim().split("\n").at(-1) || "The Sharpen helper failed.");
  return r.stdout;
}

/** @type {Check} */
export const checkSession = async (profile, id) => JSON.parse(await helper("session", profile, id));

/** The tools whose sessions session.py reads. */
const READS = ["claude", "codex"];
/** Programs that have sessions, also if Herdr does not say so. */
const AGENTS = [...READS, "agy", "antigravity", "grok"];
// A tool that starts can take a moment to write which session it has.
const RETRIES = 5, RETRY = 2000;
const NO_REPLY = "This session has no reply to continue yet.";

/** @param {Found["state"]} state @param {string} [reason] @param {Session | null} [session] @param {string} [last] @returns {Found} */
const found = (state, reason = "", session = null, last = "") => ({ state, session, reason, last });

/** A name that the helper takes, with no cut inside an emoji. @param {string} name */
const short = (name) => [...name.replace(/[\x00-\x1f]+/g, " ")].slice(0, 200).join("");

/** Which session each terminal has at this moment. @param {Target[]} targets */
async function identify(targets) {
  const { live } = await request("", { op: "identify", live: targets.map(({ terminal, live }) => ({ terminal, ...live })) });
  return targets.map((target, at) => {
    const { profile, id } = live?.[at] ?? {};
    return typeof profile === "string" && profile && typeof id === "string" && id ? { target, profile, id } : null;
  });
}

/** What the program alone tells. @param {Target | null} target @returns {Found | null} */
function known(target) {
  if (!target) return found("none");
  const { machine, program, agent, live: { tool } } = target;
  if (!agent && !AGENTS.includes(tool)) return found("none");
  if (!READS.includes(tool)) return found("closed", `Sharpen cannot read ${program} sessions, only those of Claude Code and Codex.`);
  if (machine) return found("closed", `This session is on ${machine}. Sharpen reads only sessions on this Mac.`);
  return null;
}

export class SessionSource {
  /** @param {Check} check */
  constructor(check) {
    this.check = check;
    this.key = this.news = "";
    this.found = found("none");
    this.closed = false; // the panel
  }

  /** The session of the shown terminal. Call it in `render`: it looks again when something of the terminal changed. @param {Context} cx */
  now(cx) {
    const target = checking() ? null : shownTarget(), certain = known(target);
    if (certain) {
      this.key = this.news = "";
      this.found = certain;
      return certain;
    }
    // A session at work can turn a spinner in its title. Else a new title is news, such as after /clear.
    const working = target.status === "working", key = targetKey(target);
    const news = JSON.stringify([key, working, agents().find((agent) => agent.address === target.terminal)?.since, working ? "" : target.title, target.name]);
    if (news === this.news) return this.found;
    // The old session stays on screen during a new look in the same terminal: Enter asks again.
    if (key !== this.key) this.found = found("looking");
    Object.assign(this, { key, news });
    cx.spawn(async (cx) => {
      for (let tries = 0; ; tries++) {
        const seen = await this.look(target);
        if (this.news !== news) return;
        this.found = seen;
        cx.notify();
        if (seen.state !== "closed" || tries === RETRIES) return;
        await cx.sleep(RETRY);
        if (this.closed || this.news !== news) return;
      }
    });
    return this.found;
  }

  /** @param {Target} target @returns {Promise<Found>} */
  async look(target) {
    try {
      const [is] = await identify([target]);
      if (!is) return found("closed", "Sharpen cannot tell which session this terminal has.");
      const { profile, id } = is, { readable, reason, last } = await this.check(profile, id);
      if (readable) return found("ready", "", { profile, id, name: short(target.name) }, last);
      return found(reason === NO_REPLY ? "new" : "closed", reason);
    } catch {
      return found("closed", "Sharpen could not look for the session of this terminal.");
    }
  }

  /** Whether the shown terminal still has this session. /clear and /resume change it with no sign. @param {Session} session */
  async confirm(session) {
    const target = shownTarget();
    if (!target || known(target)) return false;
    const [is] = await identify([target]), after = shownTarget();
    return Boolean(is && is.id === session.id && is.profile === session.profile && after && targetKey(after) === targetKey(target));
  }

  /** Look again at the next `render`. */
  forget() {
    this.news = "";
  }

  /** As `forget`, but the old session is gone too: the next `now` says "looking" until it has the answer. */
  reset() {
    this.key = this.news = "";
  }
}

/** @typedef {{ state: "none" | "looking" | "ready", repo: Repo | null }} FoundRepo */

/** The repo of the shown terminal, or of the space with none. */
export class RepoSource {
  constructor() {
    this.key = "";
    /** @type {FoundRepo} */
    this.found = { state: "none", repo: null };
    /** The repos of the folders seen before, so a switch back shows no wait during the new look. @type {Map<string, Repo>} */
    this.seen = new Map();
  }

  /** Call it in `render`: it looks again when the folder changed. @param {Context} cx */
  now(cx) {
    if (checking()) return;
    const place = location(), pane = shownTerminal()?.pane, cwd = pane?.cwd || place.cwd || "";
    const on = pane?.terminal.includes("/") ? pane.terminal.split("/")[0] : place.on, key = `${on ?? ""}:${cwd}`;
    if (key === this.key) return;
    this.key = key;
    const known = this.seen.get(key);
    if (on || !cwd) this.found = { state: "none", repo: null }; // Sharpen reads only repos on this Mac
    else {
      this.found = known ? { state: "ready", repo: known } : { state: "looking", repo: null };
      cx.spawn(async (cx) => {
        const repo = await this.look(cwd);
        if (repo) this.seen.set(key, repo);
        else this.seen.delete(key);
        if (this.key !== key) return;
        this.found = repo ? { state: "ready", repo } : { state: "none", repo: null };
        cx.notify();
      });
    }
  }

  /** @param {string} cwd @returns {Promise<Repo | null>} */
  async look(cwd) {
    try {
      const r = await exec("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], { timeout: 10_000 });
      const [root, path] = r.stdout.trim().split("\n");
      return r.code === 0 && root && path ? { path, root, name: short(repoLabel(root, path, appHome())) } : null;
    } catch {
      return null;
    }
  }

  /** Look again at the next `render`, such as after `git init`. */
  forget() {
    this.key = "";
  }

  /** As `forget`, but also without the repos seen before: the next `now` says "looking" until it has the answer. */
  reset() {
    this.key = "";
    this.seen.clear();
  }
}

/** What a run gets beside the text: the session if there is one, else the repo. @typedef {{ session?: Session | null, repo?: Repo | null }} Reads */

/** What the next run gets beside the text: the session if Sharpen can read it, else the repo, else nothing. `without` is the ID of a session that the user left out. `reason`: why it is not the session of the terminal. @param {Found} session @param {FoundRepo} repo @returns {Reads & { looking: boolean, reason: string }} */
export function readsOf({ state, session, reason }, repo, without = "") {
  const left = Boolean(session) && session.id === without;
  // The prompt of a session belongs to a repo too, so wait for it.
  return { session: left ? null : session, repo: repo.repo, looking: state === "looking" || repo.state === "looking", reason: state === "new" || state === "closed" ? reason : "" };
}

/** What a run gets, in full. @param {Reads} reads */
export const contentOf = ({ session, repo }) => session ? `the session “${session.name}”` : repo ? `the instructions, README and file names of ${repo.name}` : "";

/** The pane that has this session now, else null. @param {Session} session */
export async function paneOf(session) {
  const tool = session.profile.split("-")[0];
  const targets = panes().filter((p) => p.terminal && p.cwd).map((p) => targetOf(p, p.title)).filter((t) => t && !t.machine && t.live.tool === tool);
  if (!targets.length) return null;
  const at = (await identify(targets)).find((is) => is && is.id === session.id && is.profile === session.profile);
  return panes().find((p) => at && p.terminal === at.target.terminal)?.pane ?? null;
}
