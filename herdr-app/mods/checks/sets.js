// What the saved claims say, and which of them the panel shows. claims.py of the
// ship-check skill writes them, and its `--help` describes them. But each program
// of this user can write in that folder, so `readSet` checks all of a set once,
// and the rest of the mod can trust it.
import { changedAfter, changedDuring, compare } from "../../shared/checks.js";
import { savedSets } from "../../shared/saved-sets.js";
import { counted } from "./ui.js";

/** @import { Change as Edit, Tree, Work } from "../../shared/checks.js" */
/** @import { Shown } from "../../shared/session.js" */
/** Who saved a set, and where. All but the session is null outside Git, and `branch` for a detached HEAD. @typedef {{ session: { tool: string, profile: string, id: string }, repo: string | null, checkout: string | null, branch: string | null, commit: string | null }} Owner */
/** `image` and `thumb` are names in the folder of the set, or null if the file is gone. `source` is the path that the agent gave. @typedef {{ when: "after" | "before", at: number, image: string | null, thumb: string | null, width: number, height: number, source: string | null }} Picture */
/** How old evidence is. `edit` is what changed after it. If that is null, `known` says if the record can tell, and `edited` if the session changed something before it. `during` is a file that a command with more parts changed, or "". @typedef {{ edit: Edit | null, during: string, known: boolean, edited: boolean }} Age */
/** `exit` is null if the run was stopped or elsewhere, or if the shell hid it (`masked`). `folder` is where it ran, or null if nobody can tell, and `here` says if that is in the checkout of the set. A set of an older helper has no `here`. @typedef {{ step: string, agent: string, folder: string | null, here: boolean | null, at: number, end: number | null, exit: number | null, masked: boolean }} Run */
/** With the place of a picture, a command or no evidence. `run` is null if the record has no finished run. @typedef {{ place: number, text: string, visual: number | null, command: string | null, run: Run | null }} Claim */
/** One that the panel shows. `picture` is null if the set has no such picture, and `age` with no evidence. `ran` says if the command ran in the checkout, and is "" if nobody can tell. @typedef {Claim & { set: string, own: boolean, picture: Picture | null, age: Age | null, ran: "here" | "elsewhere" | "" }} ShownClaim */
/** `owner` is null if nobody can tell whose it is. `panel`: an older version made it for the user, with no claims. `pictures` has null for what is no picture or damaged, and `lost` counts the damaged claims. @typedef {{ id: string, owner: Owner | null, problem: "" | "damaged" | "format", panel: boolean, pictures: (Picture | null)[], claims: Claim[], lost: number }} Saved */
/** The claims of the last save of the session, and those of `others` on the branch. `why` says why the panel can have none. @typedef {{ claims: ShownClaim[], others: ShownClaim[], problems: string[], why: string }} Said */

const FORMAT = 1;
const VISUALS = 12, CLAIMS = 12;
const NAME = 40, CLAIM = 160, COMMAND = 20_000;
const LONG = 4096; // an ID, a branch or a path
const PIXELS = 1600;

/** No path, and no hidden file. */
const PICTURE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const COMMIT = /^[0-9a-f]{40,64}$/;
const CONTROL = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;

// ---- The check of a set ----------------------------------------------------

const damaged = () => Error("damaged");
/** @template T @param {() => T} check @returns {T | null} */
function attempt(check) {
  try { return check(); } catch { return null; }
}
/** Those that pass the check. @template T @param {unknown[]} values @param {(value: unknown, place: number) => T} check */
const intact = (values, check) => values.map((value, i) => attempt(() => check(value, i + 1))).filter((value) => value !== null);
/** @param {unknown} value @returns {Record<string, unknown>} */
function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw damaged();
  return /** @type {Record<string, unknown>} */ (value);
}
/** @param {unknown} value @param {number} limit @param {RegExp} [allowed] control characters that it can have */
function text(value, limit, allowed) {
  // A character has at most two units, so a huge text is not split.
  if (typeof value !== "string" || !value || value.length > 2 * limit || [...value].length > limit) throw damaged();
  if (CONTROL.test(allowed ? value.replace(allowed, "") : value)) throw damaged();
  return value;
}
/** @param {unknown} value @param {RegExp} pattern */
function matching(value, pattern) {
  if (typeof value !== "string" || !pattern.test(value)) throw damaged();
  return value;
}
/** @param {unknown} value */
const path = (value) => matching(text(value, LONG), /^\//);
/** @template {string} T @param {unknown} value @param {T[]} all */
function oneOf(value, all) {
  const found = all.find((one) => one === value);
  if (found === undefined) throw damaged();
  return found;
}
/** @param {unknown} value @param {number} [least] @param {number} [most] */
function integer(value, least = 0, most = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < least || value > most) throw damaged();
  return value;
}
/** @template T @param {unknown} value @param {(value: unknown) => T} check */
const orNull = (value, check) => value === null || value === undefined ? null : check(value);
/** @param {unknown} value @param {number} limit @returns {unknown[]} */
function list(value, limit) {
  if (!Array.isArray(value) || value.length > limit) throw damaged();
  return value;
}

/** @param {Record<string, unknown>} data @returns {Owner} */
function ownerOf({ session, repo, checkout, branch, commit }) {
  const { tool, profile, id } = object(session);
  return {
    session: { tool: text(tool, NAME), profile: text(profile, LONG), id: text(id, LONG) },
    repo: orNull(repo, path), checkout: orNull(checkout, path),
    branch: orNull(branch, (value) => text(value, LONG)), commit: orNull(commit, (value) => matching(value, COMMIT)),
  };
}

/** @param {unknown} value @param {string[]} names the files in the folder @returns {Picture} */
function pictureOf(value, names) {
  const data = object(value);
  oneOf(data.kind, ["picture"]);
  /** @param {unknown} value */
  const file = (value) => {
    const name = matching(value, PICTURE);
    return names.includes(name) ? name : null;
  };
  return {
    when: oneOf(data.when, /** @type {Picture["when"][]} */ (["after", "before"])), at: integer(data.at), image: file(data.image), thumb: file(data.thumb),
    width: integer(data.width, 1, PIXELS), height: integer(data.height, 1, PIXELS), source: orNull(data.source, path),
  };
}

/** @param {unknown} value */
function flag(value) {
  if (typeof value !== "boolean") throw damaged();
  return value;
}

/** @param {unknown} value @param {number} place @param {number} visuals @returns {Claim} */
function claimOf(value, place, visuals) {
  const data = object(value);
  const visual = orNull(data.visual, (value) => integer(value, 1, visuals)), command = orNull(data.command, (value) => text(value, COMMAND, /[\n\t]/g));
  if (visual !== null && command !== null) throw damaged();
  const run = orNull(data.run, (value) => {
    const { step, agent, folder, here, at, end, exit, masked } = object(value);
    return { step: text(step, LONG), agent: agent === "" ? "" : text(agent, LONG), folder: orNull(folder, path), here: orNull(here, flag), at: integer(at), end: orNull(end, (value) => integer(value)), exit: orNull(exit, (value) => integer(value, -(2 ** 31), 2 ** 32)), masked: flag(masked) };
  });
  return { place, text: text(data.text, CLAIM), visual, command, run };
}

/** One set. What is damaged is left out, and hides nothing else. Its other visuals are of an older version, and no claim has one. @param {string} id the name of its folder @param {string} json @param {string[]} names the files in the folder @returns {Saved} */
export function readSet(id, json, names) {
  const data = attempt(() => object(JSON.parse(json))) ?? {}, owner = attempt(() => ownerOf(data));
  /** @type {Saved} */
  const saved = { id, owner, problem: "damaged", panel: data.by === "panel", pictures: [], claims: [], lost: 0 };
  if (Number.isSafeInteger(data.schema) && data.schema !== FORMAT) return { ...saved, problem: "format" };
  const visuals = attempt(() => list(data.visuals, VISUALS)), claims = attempt(() => list(data.claims, CLAIMS));
  if (data.schema !== FORMAT || !owner || !visuals || !claims) return saved;
  saved.problem = "";
  saved.pictures = visuals.map((value) => attempt(() => pictureOf(value, names)));
  saved.claims = intact(claims, (value, place) => claimOf(value, place, visuals.length));
  saved.lost = claims.length - saved.claims.length;
  return saved;
}

export const SavedSets = savedSets("session-visuals", readSet);

// ---- What the panel shows --------------------------------------------------

/** @param {Saved[]} sets the shown ones @param {Saved[]} all */
function problemsOf(sets, all) {
  const lost = sets.reduce((sum, set) => sum + set.lost, 0);
  /** @param {Saved["problem"]} kind */
  const count = (kind) => sets.filter(({ problem }) => problem === kind).length;
  const formats = count("format"), broken = count("damaged");
  // It could be a newer save of what is shown.
  const strays = all.filter(({ id, owner }) => !owner && id > (sets[0]?.id ?? "")).length;
  return [
    ...broken ? [`${counted(broken, "saved set")} of this session cannot be read, because the list is damaged.`] : [],
    ...formats ? [`${counted(formats, "saved set")} of this session has a format that this panel does not know.`] : [],
    ...strays ? [`${counted(strays, "saved set")} of an unknown session cannot be read.`] : [],
    ...lost ? [`${counted(lost, "claim")} cannot be shown, because the list is damaged.`] : [],
  ];
}

/** @param {Owner} owner @param {Work} work */
const isOwn = ({ session }, work) => session.tool === work.session.tool && session.profile === work.session.profile && session.id === work.session.id;

/** Compares evidence with what the shown session changed, by the rule of Checks. A later edit makes it old, whoever saved it. But only the record of the session that saved it can tell that there was none. @param {Work} work @param {Tree | null} tree @param {ReturnType<typeof compare> | null} found */
const agesOf = (work, tree, found) => (/** @type {{ id: string | null, start: number, text?: string }} */ { id, start, text = "" }, /** @type {Owner} */ owner) => {
  const edits = work.checkouts.find(({ path }) => path !== null && path === owner.checkout);
  // For another checkout, the record has the edits but not what commands changed.
  const compared = found?.known && owner.checkout === tree.root, traces = compared ? found.traces : [];
  return { edit: changedAfter({ id, start }, edits, traces), during: id === null ? "" : changedDuring({ id, text }, traces), known: compared && isOwn(owner, work), edited: Boolean(edits || traces.length) };
};

/** Where the command of a claim ran. The reader looked at the disk when the set was saved. @param {Run | null} run @returns {ShownClaim["ran"]} */
const placeOf = (run) => !run?.folder || run.here === null ? "" : run.here ? "here" : "elsewhere";

/** The sets that a session shows: the last one that can be read. A newer one that cannot gives a note. @param {Saved[]} own the newest first */
function lastOf(own) {
  const last = own.findIndex(({ problem }) => !problem);
  return last < 0 ? own : own.slice(0, last + 1);
}

/** What the sets say for a session that was read. @param {{ sets: Saved[] | null, failed: boolean }} saved the newest first, or null before the first read @param {Pick<Shown, "target" | "work" | "tree">} shown @returns {Said} */
export function saidOf({ sets: all, failed }, { target, work, tree }) {
  const why = target?.machine ? "Only for sessions on this Mac" : all ? "" : "Reading…";
  if (why || work?.status !== "ok") return { claims: [], others: [], problems: [], why };
  const agents = all.filter(({ panel }) => !panel), branch = tree?.repo && tree.ref ? tree.ref.slice("refs/heads/".length) : null;
  const sets = lastOf(agents.filter(({ owner }) => owner && isOwn(owner, work)));
  const others = agents.filter(({ owner }) => owner && branch !== null && !isOwn(owner, work) && owner.repo === tree.repo && owner.branch === branch);
  const ageOf = agesOf(work, tree, tree && compare(work, tree));
  /** @param {Saved} set @returns {ShownClaim[]} */
  const claimsOf = ({ id, owner, claims, pictures }) => claims.map((claim) => {
    const { visual, run, command } = claim, picture = pictures[visual - 1] ?? null;
    const age = picture ? ageOf({ id: null, start: picture.at }, owner) : run && ageOf({ id: run.step, start: run.at, text: command }, owner);
    return { ...claim, set: id, own: isOwn(owner, work), picture, age, ran: placeOf(run) };
  });
  return { claims: sets.flatMap(claimsOf), others: others.flatMap(claimsOf), problems: failed ? ["The panel cannot read the folder of the saved claims."] : problemsOf(sets, agents), why: "" };
}
