// What the helpers of Workbench and the disk say of the live sessions.
import { exists } from "fs/promises";
import { appHome, exec, hc, terminals } from "herdr";
import { workbenchRoot } from "../../../shared/paths.js";
import { SESSION_LABEL, sessionLabel } from "../../../shared/sessions/live/session-label.js";
import { askAccounts } from "../../../shared/sessions/profiles.js";
import { request } from "../../../shared/sessions/request.js";

/** @import { Session } from "../../../shared/sessions/request.js" */
/** What a look needs of an agent. Its generation changes if it can have another session now. @typedef {{ tool: string, pid: number, created: number, generation: symbol | string }} Followed */
/** A session and its account, with the process that has it. @typedef {{ terminal: string, profile: string, id: string, pid: number, created_ms: number }} Found */

/**
 * Writes on each of these terminals which session it has now. Its start after a loss needs no more. Gives the sessions by
 * terminal, and null for one that `changed` since the question, has another program in front or got a label from another
 * window: that answer can be about the session before.
 * @param {Map<string, Followed>} batch @param {(terminal: string) => boolean} changed @returns {Promise<Map<string, Found | null>>}
 */
export async function labelSessions(batch, changed) {
  if (!await exists(`${workbenchRoot(appHome())}/accounts`)) return new Map(); // only accounts have sessions
  // A label stays when its agent ends, and goes when another terminal has that session. So ask also for those.
  const asked = terminals().filter((t) => t.state === "live" && !t.machine && (batch.has(t.address) || (t.program?.shell && sessionLabel(t.labels)))).map((t) => ({
    terminal: t.address, tool: batch.get(t.address)?.tool, pid: t.foreground?.pid, cwd: t.foreground?.cwd ?? t.cwd, created_ms: t.created_ms, label: sessionLabel(t.labels),
  }));
  const { live } = await request("", { op: "identify", live: asked }), sessions = new Map();
  for (const [i, found] of live.entries()) {
    const { terminal, label, profile } = found, { pid, label: old } = asked[i], now = terminals().find((t) => t.address === terminal);
    const late = changed(terminal) || (now && (now.foreground?.pid !== pid || sessionLabel(now.labels) !== old));
    if (!late && label !== old) await hc(["label", terminal, `${SESSION_LABEL}=${label}`]);
    if (late || profile) sessions.set(terminal, late ? null : found);
  }
  return sessions;
}

/** The saved sessions of these that no program uses any more, by key. @param {Iterable<string>} keys @returns {Promise<Map<string, Session>>} */
export async function endedSessions(keys) {
  await request("", { op: "refresh", stage: "main" }); // what a session wrote at its end
  const { rows } = await request("", { op: "ended", keys: [...keys] });
  return new Map(rows.map(/** @param {Session & { key: string }} row */ (row) => [row.key, row]));
}

/** By process: the account that started it, from the record that Workbench keeps. @param {number[]} pids @returns {Promise<Record<string, { account: string }>>} */
export const accountsOf = async (pids) => (await askAccounts(["started", ...new Set(pids.map(String))])).value;

/** The folders that are gone. @param {string[]} folders */
export async function missingOf(folders) {
  const r = await exec("zsh", ["-fc", 'for d; do [[ -d $d ]] || print -r -- "$d"; done', "zsh", ...folders]);
  return new Set(r.stdout.split("\n").filter(Boolean));
}
