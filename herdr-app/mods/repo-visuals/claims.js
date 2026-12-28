// The rules of the Proof tab: what evidence each claim has, in words, and which
// claims come first. A state never says that a claim is true, because the agent
// chose the evidence. The times and exit codes are from the session record.
import { changeText, clock, duringText, short } from "../repo-checks/checks.js";
import { counted, lostNotes } from "./sets.js";

/** @import { Look, Scope, ShownClaim, Visual } from "./sets.js" */
/** `attached` is evidence from after the last edit, `undated` some that can be older, and `strange` some that can be of another checkout. @typedef {"failed" | "none" | "old" | "stopped" | "hidden" | "strange" | "undated" | "attached"} State */
/** What the panel shows for a claim. `status` says the state in words. `visual` is null if there is none to open, `step` is of the shown session or "", and `command` is on one line. `block` says why nobody can ask the shown session. @typedef {{ key: string, set: string, place: number, text: string, state: State, status: string, details: string[], visual: Visual | null, step: string, command: string, ask: boolean, block: string }} Proof */
/** `why` says why there are no claims. @typedef {{ claims: Proof[], summary: string, notes: string[], why: string }} Proofs */

/** The order of the claims, and how the summary counts each state. @type {Map<State, string>} */
const STATES = new Map([
  ["failed", "failed"], ["none", "without evidence"], ["old", "old"], ["stopped", "stopped"], ["hidden", "with a hidden result"], ["strange", "from an unknown folder"], ["undated", "with evidence of unknown age"], ["attached", "with evidence"],
]);
const ORDER = [...STATES.keys()];
const OTHER = "Another session made this claim, so ask there.";

/** The state and its words, without the age of the evidence. `at` is when it started. @param {ShownClaim} claim @param {number} now @returns {{ state: State, status: string, at?: number }} */
function evidence({ visual, picture, command, run, ran }, now) {
  if (visual !== null) {
    if (!picture) return { state: "none", status: "No evidence. The list of the pictures is damaged." };
    if (picture.kind !== "picture") return { state: "none", status: "No evidence. A diagram shows only what the agent says." };
    if (!picture.image) return { state: "none", status: "No evidence. The file of the picture is missing." };
    if (picture.when === "before") return { state: "old", status: `Screenshot at ${clock(picture.at, now)}, from before the change` };
    return { state: "attached", status: `Screenshot at ${clock(picture.at, now)}` };
  }
  if (command === null) return { state: "none", status: "No evidence" };
  if (!run) return { state: "none", status: "No evidence. The session record has no finished run of this command." };
  if (ran === "elsewhere") return { state: "none", status: "No evidence. The command ran outside of this checkout." };
  const at = clock(run.end ?? run.at, now);
  if (run.masked) return { state: "hidden", status: `Result hidden at ${at}`, at: run.at };
  if (run.exit === null) return { state: "stopped", status: `Stopped at ${at}, with no result`, at: run.at };
  return run.exit ? { state: "failed", status: `Failed with exit code ${run.exit} at ${at}`, at: run.at } : { state: "attached", status: `Exit code 0 at ${at}`, at: run.at };
}

/** @param {ShownClaim} claim @param {number} now @returns {Proof} */
function proofOf(claim, now) {
  const { set, place, text, own, picture, command, run } = claim, { state, status, at } = evidence(claim, now);
  /** @type {Proof} */
  const proof = {
    key: `${set}/${place}`, set, place, text, state, status, details: [],
    visual: picture?.kind === "picture" && !picture.image ? null : picture, step: own && run ? run.step : "", command: command === null ? "" : short(command), ask: true, block: own ? "" : OTHER,
  };
  if (state === "none") return proof;
  const { edit, during, known, edited } = picture?.age ?? claim.age, strange = Boolean(run) && !claim.ran;
  if (strange) proof.details.push("Nobody can tell which folder the command ran in.");
  if (edit) proof.details.unshift(`${at === undefined ? "" : `The run started at ${clock(at, now)}. `}${changeText(edit, now)}`);
  if (state !== "attached") return proof;
  if (edit) return { ...proof, state: "old", status: `${status}, older than the last ${edit.path === null ? "edit" : "change"}` };
  if (strange) return { ...proof, state: "strange", status: `${status}, in an unknown folder` };
  if (during) return { ...proof, state: "undated", status: `${status}, but a file changed during the command`, details: [duringText(during, "the check")] };
  if (!known) return { ...proof, state: "undated", status: `${status}. The last edit is unknown.` };
  return { ...proof, status: `${status}, ${edited ? "after the last edit" : "with no edits in this session"}`, ask: false };
}

/** @param {Look} look @param {Scope} scope @param {number} now @returns {Proofs} */
export function proofs({ sets, claims: shown, problems, why, make }, scope, now) {
  const claims = shown.map((claim) => proofOf(claim, now)).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const counts = [...ORDER].reverse().flatMap((state) => {
    const count = claims.filter((claim) => claim.state === state).length;
    return count ? [`${count} ${STATES.get(state)}`] : [];
  });
  const none = sets.some(({ problem, lost }) => problem || lost.claims) ? "The saved claims cannot be shown." : scope === "pr" ? "No session has saved claims of this branch." : "This session has no claims yet.";
  return {
    claims, summary: `${counted(claims.length, "claim")}: ${counts.join(", ")}`, notes: [...problems, ...lostNotes(sets, "claims")],
    // With nothing to make, the panel cannot show this session or branch at all.
    why: claims.length ? "" : why && !make ? why : none,
  };
}
