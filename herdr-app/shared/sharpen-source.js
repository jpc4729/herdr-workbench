// What a run can read: the session of the shown terminal, if Sharpen can read
// it, the pane that has it later, and the repo of the shown folder. This only asks the helpers. It
// never types into a session, resumes it or forks it.
import { agents, appHome, checking, exec, panes } from "herdr";
import { location, shownTerminal } from "./last-terminal.js";
import { helperPath, repoLabel } from "./paths.js";
import { request } from "./search.js";
import { shownTarget, targetKey, targetOf } from "./target.js";

/** @import { Context } from "gpui-kit" */
/** @import { Target } from "./target.js" */
/** @import { Mode, Repo, Session } from "./sharpen-model.js" */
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
export const NO_REPLY = "This session has no reply to continue yet.";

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

/** @typedef {{ state: "none" | "looking" | "ready", repo: Repo | null, reason: string }} FoundRepo */

/** The repo of the shown terminal, the same one that Session reads, or of the space with none. */
export class RepoSource {
  constructor() {
    this.key = "";
    /** @type {FoundRepo} */
    this.found = { state: "none", repo: null, reason: "" };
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
    if (on) this.found = { state: "none", repo: null, reason: `This folder is on ${on}. Sharpen reads only repos on this Mac.` };
    else if (!cwd) this.found = { state: "none", repo: null, reason: "This space has no folder." };
    else {
      this.found = known ? { state: "ready", repo: known, reason: "" } : { state: "looking", repo: null, reason: "Looking for the repo of this folder…" };
      cx.spawn(async (cx) => {
        const repo = await this.look(cwd);
        if (repo) this.seen.set(key, repo);
        else this.seen.delete(key);
        if (this.key !== key) return;
        this.found = repo ? { state: "ready", repo, reason: "" } : { state: "none", repo: null, reason: "This folder is not in a Git repo." };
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

// The panel and “Sharpen what I typed” are two mods, and both use the scope that the user chose in the panel.
/** The chosen scope of each terminal, or of a space with none. @type {Map<string, Mode>} */
const modes = (/** @type {any} */ (globalThis))[Symbol.for("workbench-sharpen.modes")] ??= new Map();
const modePlace = () => shownTerminal()?.pane.terminal ?? location().space ?? "";

/** The scope that the user chose for the shown terminal, if any. */
export const chosenMode = () => modes.get(modePlace());
/** @param {Mode} mode */
export function chooseMode(mode) {
  modes.set(modePlace(), mode);
}

/** The scope of the next run: the chosen one, else Session if Sharpen can read it, else Repo, or Global outside a repo. @param {Found} session @param {FoundRepo} repo @returns {Mode} */
export function modeOf({ state }, repo) {
  return chosenMode() ?? (state === "ready" || state === "looking" ? "session" : repo.state === "none" ? "global" : "repo");
}

/** Why a run cannot read what this scope needs, or "". @param {Mode} mode @param {Found} session @param {FoundRepo} repo */
export function blockedMode(mode, { state, reason }, repo) {
  if (mode === "global") return "";
  // The prompt of a session belongs to a repo too, so wait for it.
  if (repo.state === "looking" || mode === "repo") return repo.reason;
  return { none: "This terminal has no session.", looking: "Looking for the session of this terminal…", ready: "", new: reason, closed: reason }[state];
}

/** The pane that has this session now, else null. @param {Session} session */
export async function paneOf(session) {
  const tool = session.profile.split("-")[0];
  const targets = panes().filter((p) => p.terminal && p.cwd).map((p) => targetOf(p, p.title)).filter((t) => t && !t.machine && t.live.tool === tool);
  if (!targets.length) return null;
  const at = (await identify(targets)).find((is) => is && is.id === session.id && is.profile === session.profile);
  return panes().find((p) => at && p.terminal === at.target.terminal)?.pane ?? null;
}
