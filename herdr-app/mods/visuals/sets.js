// What the saved sets say, and which of them the panel shows. visuals.py of the
// demo skill writes them, and its `--help` describes them. But each program
// of this user can write in that folder, so `readSet` checks all of a set once,
// and the rest of the mod can trust it.
import { changedAfter, changedDuring, clock, compare, reasonOf } from "../../shared/checks.js";

/** @import { Change as Edit, File, Tree, Unknown, Work } from "../../shared/checks.js" */
/** @import { Counted } from "../../shared/parts.js" */
/** @import { StepRecord } from "./record.js" */
/** @import { Shown } from "../../shared/session.js" */
/** Who saved a set, and where. All but the session is null outside Git, and `branch` for a detached HEAD. @typedef {{ session: { tool: string, profile: string, id: string }, repo: string | null, checkout: string | null, branch: string | null, commit: string | null }} Owner */
/** @typedef {"new" | "changed" | "unchanged"} Change */
/** `column` is 1 to 3 and `row` 1 to 4. `fields` is empty but for a table. @typedef {{ name: string, state: Change, column: number, row: number, file: string | null, fields: { name: string, state: Change }[] }} Box */
/** Between the boxes with these names. @typedef {{ from: string, to: string, label: string | null }} Arrow */
/** `place` is what a claim calls it, from 1, `key` is its own in all sets, and `files` are absolute. @typedef {{ key: string, set: string, owner: Owner, place: number, when: "after" | "before", label: string, caption: string, at: number, files: string[] }} Common */
/** `image` and `thumb` are names in the folder of the set, or null if the file is gone. `source` is the path that the agent gave. @typedef {Common & { kind: "picture", image: string | null, thumb: string | null, width: number, height: number, source: string | null }} Picture */
/** @typedef {Common & { kind: "flow" | "table", boxes: Box[], arrows: Arrow[] }} Diagram */
/** How old evidence is. `edit` is what changed after it. If that is null, `known` says if the record can tell, and `edited` if the session changed something before it. `during` is a file that a command with more parts changed, or "". @typedef {{ edit: Edit | null, during: string, known: boolean, edited: boolean }} Age */
/** The HTML file of a page, and pictures of it, because Herdr cannot draw CSS. `look` is the theme, and the sizes are in pixels, two for each point. @typedef {{ image: string | null, width: number, height: number, look: "light" | "dark" }} PageView */
/** `page` is null if the HTML file is gone, and `text` has the words of the page. @typedef {Common & { kind: "page", page: string | null, text: string, views: PageView[] }} Page */
/** @typedef {Picture | Diagram | Page} SavedVisual */
/** One that the panel shows. @typedef {SavedVisual & { age: Age }} Visual */
/** `exit` is null if the run was stopped or elsewhere, or if the shell hid it (`masked`). `folder` is where it ran, or null if nobody can tell, and `here` says if that is in the checkout of the set. A set of an older helper has no `here`. @typedef {{ step: string, agent: string, folder: string | null, here: boolean | null, at: number, end: number | null, exit: number | null, masked: boolean }} Run */
/** With the place of a picture, a command or no evidence. `run` is null if the record has no finished run. @typedef {{ place: number, text: string, visual: number | null, command: string | null, run: Run | null }} Claim */
/** One that the panel shows. `own`: the shown session made it. `picture` is null if the set has no such visual, and `age` with no run. `ran` says if the command ran in the checkout, and is "" if nobody can tell. @typedef {Claim & { set: string, own: boolean, picture: Visual | null, age: Age | null, ran: "here" | "elsewhere" | "" }} ShownClaim */
/** `owner` is null if nobody can tell whose it is. `panel`: the user made it in this panel. `lost` counts the visuals and claims that are damaged. @typedef {{ id: string, owner: Owner | null, problem: "" | "damaged" | "format", panel: boolean, visuals: SavedVisual[], claims: Claim[], lost: { visuals: number, claims: number } }} Saved */
/** @typedef {"session" | "pr"} Scope */
/** `why` says why there are no visuals, and `make` if the session could make some. `problems` are of whole sets, and `notes` also of visuals. `rest` are the changed files of this session in no visual. @typedef {{ sets: Saved[], visuals: Visual[], claims: ShownClaim[], problems: string[], notes: string[], why: string, make: boolean, rest: File[] }} Look */
/** What main.js gives to each tab. `record` is null before the first reply. @typedef {{ shown: Shown, scope: Scope, look: Look, record: StepRecord | null }} Model */

const FORMAT = 1;
const VISUALS = 6, FILES = 20, BOXES = 12, FIELDS = 8, ARROWS = 16, CLAIMS = 12;
const LABEL = 24, NAME = 40, ARROW_LABEL = 30, CAPTION = 120, CLAIM = 160, COMMAND = 20_000;
const LONG = 4096; // an ID, a branch or a path
const PIXELS = 1600;
const VIEWS = 40, PAGE_PIXELS = 6_000, WORDS = 200_000; // of a page

/** The folder of a set. A higher name is newer. */
export const SET = /^\d{13}-[0-9a-f]{16}$/;
/** No path, and no hidden file. */
const PICTURE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const PAGE = /^[1-6]\.html$/;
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
/** @param {unknown[]} values */
function unique(values) {
  if (new Set(values).size < values.length) throw damaged();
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

/** @param {unknown} value */
function field(value) {
  const { name, state } = object(value);
  return { name: text(name, NAME), state: oneOf(state, /** @type {Change[]} */ (["new", "changed", "unchanged"])) };
}

/** @param {Record<string, unknown>} data */
function diagram(data) {
  const boxes = list(data.boxes, BOXES).map((value) => {
    const box = object(value);
    return { ...field(box), column: integer(box.column, 1, 3), row: integer(box.row, 1, 4), file: orNull(box.file, path), fields: list(box.fields ?? [], FIELDS).map(field) };
  });
  const names = boxes.map(({ name }) => name);
  if (!boxes.length) throw damaged();
  unique(names);
  unique(boxes.map(({ column, row }) => `${column}/${row}`));
  const arrows = list(data.arrows, ARROWS).map((value) => {
    const { from, to, label } = object(value);
    const arrow = { from: oneOf(from, names), to: oneOf(to, names), label: orNull(label, (value) => text(value, ARROW_LABEL)) };
    unique([arrow.from, arrow.to]);
    return arrow;
  });
  return { boxes, arrows };
}

/** @param {unknown} value @param {{ id: string, owner: Owner, place: number }} of @param {string[]} names the files in the folder @returns {SavedVisual} */
function visualOf(value, { id, owner, place }, names) {
  const data = object(value), kind = oneOf(data.kind, /** @type {SavedVisual["kind"][]} */ (["picture", "page", "flow", "table"]));
  const common = {
    key: `${id}/${place}`, set: id, owner, place, when: oneOf(data.when, /** @type {Common["when"][]} */ (["after", "before"])),
    label: text(data.label, LABEL), caption: text(data.caption, CAPTION), at: integer(data.at), files: list(data.files, FILES).map(path),
  };
  if (kind === "flow" || kind === "table") return { ...common, kind, ...diagram(data) };
  /** @param {unknown} value */
  const file = (value, allowed = PICTURE) => {
    const name = matching(value, allowed);
    return names.includes(name) ? name : null;
  };
  if (kind === "page") {
    const views = list(data.views, VIEWS).map((value) => {
      const { image, width, height, look } = object(value);
      return { image: file(image), width: integer(width, 1, PAGE_PIXELS), height: integer(height, 1, PAGE_PIXELS), look: oneOf(look, /** @type {PageView["look"][]} */ (["light", "dark"])) };
    });
    if (!views.length) throw damaged();
    return { ...common, kind, page: file(data.page, PAGE), text: text(data.text, WORDS, /\n/g), views };
  }
  return { ...common, kind, image: file(data.image), thumb: file(data.thumb), width: integer(data.width, 1, PIXELS), height: integer(data.height, 1, PIXELS), source: orNull(data.source, path) };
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

/** One set. What is damaged is left out, and hides nothing else. @param {string} id the name of its folder, which matches SET @param {string} json @param {string[]} names the files in the folder @returns {Saved} */
export function readSet(id, json, names) {
  const data = attempt(() => object(JSON.parse(json))) ?? {}, owner = attempt(() => ownerOf(data));
  /** @type {Saved} */
  const saved = { id, owner, problem: "damaged", panel: data.by === "panel", visuals: [], claims: [], lost: { visuals: 0, claims: 0 } };
  if (Number.isSafeInteger(data.schema) && data.schema !== FORMAT) return { ...saved, problem: "format" };
  const visuals = attempt(() => list(data.visuals, VISUALS)), claims = attempt(() => list(data.claims, CLAIMS));
  if (data.schema !== FORMAT || !owner || !visuals || !claims) return saved;
  saved.problem = "";
  saved.visuals = intact(visuals, (value, place) => visualOf(value, { id, owner, place }, names));
  saved.claims = intact(claims, (value, place) => claimOf(value, place, visuals.length));
  saved.lost = { visuals: visuals.length - saved.visuals.length, claims: claims.length - saved.claims.length };
  return saved;
}

// ---- What the panel shows --------------------------------------------------

/** @param {number} count @param {string} one */
export const counted = (count, one) => `${count} ${count === 1 ? one : `${one}s`}`;

/** Why there is no session to show, or "". @param {Pick<Shown, "target" | "work">} shown */
export function unread({ target, work }) {
  if (!target) return "The terminal of this space has no agent. Visuals shows a Claude Code or Codex session.";
  if (!work) return "Reading the session…";
  return work.status === "ok" ? "" : reasonOf(work);
}

/** Why this scope can have no visuals, or "". @param {Pick<Shown, "target" | "work" | "tree">} shown @param {Scope} scope */
function closed({ target, work, tree }, scope) {
  if (target?.machine) return `This session runs on ${target.machine}. Visuals shows only what a session on this computer saved.`;
  const why = unread({ target, work });
  if (why) return why;
  if (scope === "session") return "";
  if (!tree) return "The panel cannot read a Git checkout here.";
  return tree.repo && tree.ref ? "" : "This checkout has no branch with a commit, so it can have no PR.";
}

/** What a damaged list hides in the shown sets. @param {Saved[]} sets @param {"visuals" | "claims"} what */
export function lostNotes(sets, what) {
  const lost = sets.reduce((sum, set) => sum + set.lost[what], 0);
  return lost ? [`${counted(lost, what.slice(0, -1))} cannot be shown, because the list is damaged.`] : [];
}

/** @param {Saved[]} sets the shown ones @param {Saved[]} all */
function problemsOf(sets, all) {
  const formats = sets.filter(({ problem }) => problem === "format").length;
  const broken = sets.filter(({ problem }) => problem === "damaged").length;
  // It could be a newer save of what is shown.
  const strays = all.filter(({ id, owner }) => !owner && id > (sets[0]?.id ?? "")).length;
  return [
    ...broken ? [`${counted(broken, "saved set")} of this work cannot be read, because the list is damaged.`] : [],
    ...formats ? [`${counted(formats, "saved set")} of this work has a format that this panel does not know.`] : [],
    ...strays ? [`${counted(strays, "saved set")} of an unknown session cannot be read.`] : [],
  ];
}

/** @param {string} path absolute @param {Owner} owner */
const inCheckout = (path, { checkout }) => checkout && path.startsWith(`${checkout}/`) ? path.slice(checkout.length + 1) : path;

/** @param {Owner} owner @param {Work} work */
export const isOwn = ({ session }, work) => session.tool === work.session.tool && session.profile === work.session.profile && session.id === work.session.id;

/** Compares evidence with what the shown session changed, by the rule of Checks. A later edit makes it old, whoever saved it. But only the record of the session that saved it can tell that there was none. @param {Work} work @param {Tree | null} tree @param {ReturnType<typeof compare> | null} found */
const agesOf = (work, tree, found) => (/** @type {{ id: string | null, start: number, text?: string }} */ { id, start, text = "" }, /** @type {Owner} */ owner) => {
  const edits = work.checkouts.find(({ path }) => path !== null && path === owner.checkout);
  // For another checkout, the record has the edits but not what commands changed.
  const compared = found?.known && owner.checkout === tree.root, traces = compared ? found.traces : [];
  return { edit: changedAfter({ id, start }, edits, traces), during: id === null ? "" : changedDuring({ id, text }, traces), known: compared && isOwn(owner, work), edited: Boolean(edits || traces.length) };
};

/** Where the command of a claim ran. The reader looked at the disk when the set was saved. @param {Run | null} run @returns {ShownClaim["ran"]} */
const placeOf = (run) => !run?.folder || run.here === null ? "" : run.here ? "here" : "elsewhere";

/** Whether a session shows this set: the last one that its agent saved, and the last one of its panel. A newer one that cannot be read gives a note. @param {Saved} set @param {Saved[]} own the newest first */
const isLast = (set, own) => !own.slice(0, own.indexOf(set)).some(({ panel, problem }) => panel === set.panel && !problem);

/** @param {{ sets: Saved[] | null, failed: boolean }} saved the newest first, or null before the first read @param {Pick<Shown, "target" | "work" | "tree">} shown @param {Scope} scope @returns {Look} */
export function look({ sets: all, failed }, shown, scope) {
  const { work, tree } = shown, why = closed(shown, scope) || (all ? "" : "Reading the visuals…");
  if (why || work?.status !== "ok") return { sets: [], visuals: [], claims: [], problems: [], notes: [], why, make: false, rest: [] };
  const branch = tree?.ref?.slice("refs/heads/".length);
  const own = all.filter(({ owner }) => owner && (scope === "pr" ? owner.repo === tree.repo && owner.branch === branch : isOwn(owner, work)));
  const sets = scope === "pr" ? own : own.filter((set) => isLast(set, own));
  const found = tree && compare(work, tree), ageOf = agesOf(work, tree, found);
  const aged = sets.map((set) => ({ set, visuals: set.visuals.map((visual) => ({ ...visual, age: ageOf({ id: null, start: visual.at }, set.owner) })) }));
  const visuals = aged.flatMap(({ visuals }) => visuals), claims = aged.flatMap(({ set: { id, owner, claims }, visuals }) => claims.map((claim) => ({
    ...claim, set: id, own: isOwn(owner, work), picture: visuals.find(({ place }) => place === claim.visual) ?? null, age: claim.run && ageOf({ id: claim.run.step, start: claim.run.at, text: claim.command }, owner),
    ran: placeOf(claim.run),
  })));
  const changed = found ? found.files.filter(({ source }) => source === "session" || source === "unknown") : [];
  const seen = new Set(visuals.flatMap((visual) => visual.files.map((path) => inCheckout(path, visual.owner))));
  const problems = failed ? ["The panel cannot read the folder of the saved visuals."] : problemsOf(sets, all);
  return {
    sets, visuals, claims, problems, notes: [...problems, ...lostNotes(sets, "visuals")], make: !visuals.length, rest: changed.filter(({ path }) => !seen.has(path)),
    why: visuals.length ? "" : sets.some(({ problem, lost }) => problem || lost.visuals) ? "The saved visuals cannot be shown." : scope === "pr" ? "No session has saved visuals of this branch." : "This session has no visuals yet.",
  };
}

/** The files of a visual, with the lines that changed since the session started. @param {Visual} visual @param {Tree | null} tree @returns {Counted[]} */
export function filesOf({ files, owner }, tree) {
  const changed = new Map(tree?.files.map((file) => [file.path, file]));
  return files.map((file) => {
    const path = inCheckout(file, owner), { added = null, removed = null } = changed.get(path) ?? {};
    return { path, added, removed };
  });
}

/** The same visual before or after the change. @param {Visual[]} visuals @param {Visual} visual */
export const otherOf = (visuals, visual) => visuals.find(({ set, label, when }) => set === visual.set && label === visual.label && when !== visual.when);

const KINDS = { picture: "Screenshot", page: "Page", flow: "Flow diagram", table: "Table diagram" };
/** @param {Visual} visual */
export const titleOf = ({ when, label }) => `${when === "after" ? "After" : "Before"}, ${label}`;

/** What a visual is and how old. @param {Visual} visual @param {Work | Unknown | null} work @param {number} now */
export function aboutOf({ kind, when, at, owner, age }, work, now) {
  const other = work?.status === "ok" && !isOwn(owner, work) ? ", from another session" : "";
  if (when === "before") return `${KINDS[kind]}, before the change${other}`;
  return `${KINDS[kind]}${age.edit ? ", older than the last edit" : age.known && age.edited ? ", after the last edit" : ` at ${clock(at, now)}`}${other}`;
}
