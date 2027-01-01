// Discover the sidebar's repositories, places, sessions and child terminals.

import { projects } from "../../../shared/paths.js";
import { emptySummary, liveKids, liveTree, reports, tally, topStatus } from "../../../shared/sessions/live/agents.js";
import { addSpaceRoot, checkoutName, hasAgent, placeOf, sessionName } from "../../../shared/sessions/live/place.js";
import { hitState } from "../../../shared/status.js";
import { hiddenTitle } from "./places.js";

/** @import { PaneInfo, Program, SpaceInfo, Status } from "herdr" */
/** @import { Helper, Mark, Summary } from "../../../shared/sessions/live/agents.js" */
/** @import { Workers } from "../../../shared/sessions/live/runs.js" */
/** @import { Repo } from "../../../shared/projects/model.js" */
/** @typedef {import("../../../shared/sessions/live/agents.js").Terminal & {created_ms?: number}} Terminal */
/** @typedef {{path: string, machine: string}} Location */
/** `placeKey` is the same for all sessions of a checkout or folder. @typedef {{state: "blocked" | "running" | "completed" | "idle", checkout: string, placeKey: string, tool: string, account: string | null, pid: number | null, since: number | null, ageText: string | null, reason: string | null}} SessionReport */
/** `live` is the terminal's own title, also when a given name hides it. `mark` says what a coordinator does about its worker, and `failed` that a worker ended with an error. @typedef {{terminal: string, pane: string, tab: string, space: string, title: string, live?: string, cwd: string, program: Program, status: Status | null, selected: boolean, detail?: string, mark?: Mark | null, failed?: boolean, session?: SessionReport}} LiveRow */
/** @typedef {LiveRow & {key: string, branch: string, root: string}} Session */
/** @typedef {Session & {id: string, kids: Kid[], kidStatus: Status | null, place?: never}} Entry */
/** @typedef {LiveRow & {depth: number, lines: string[], machine: string, workbench: string | null, exited: boolean, place?: Location, key?: never, id?: never, kids?: never}} Kid */
/** @typedef {Entry | Kid} Row */
/** @typedef {Summary & {id: string, key: string, label: string, path: string, selected: boolean}} Container */
/** @typedef {Container & {name: string, places: Place[]}} Group */
/** @typedef {Container & {machine: string, branch: string, entries: Entry[]}} Place */
/** @typedef {{group: Group, place?: never} | {place: Place, group?: never}} Item */
/** @typedef {ReturnType<typeof build>} Sidebar */

/** @param {Record<string, number>} totals */
const nonzero = (totals) => Object.entries(totals).filter(([, n]) => n > 0);

/** @param {Helper} child @param {Map<string, string>} spaceOf @returns {Kid} */
function kidRow({ terminal: k, pane, title, workbench, status, lines, exited }, spaceOf) {
  return {
    terminal: k.address, pane: pane?.pane ?? null, tab: pane?.tab ?? null, space: pane ? spaceOf.get(pane.tab) ?? null : null,
    cwd: pane?.cwd || k.cwd, machine: k.machine,
    title, workbench, status, program: pane?.program ?? k.program ?? null, depth: lines.length - 1, selected: false, lines, exited,
  };
}

// Null for a row that is no open agent.
/** @param {Row} row @param {Terminal} terminal @returns {SessionReport["state"] | null} */
function sessionState(row, terminal) {
  if (("exited" in row && row.exited) || row.program?.shell || terminal?.program?.shell || (terminal && terminal.state !== "live")) return null;
  // Nobody knows the program of some sub-agents, but a known one, such as a server, is no agent.
  if (!row.status && !row.program?.agent && (row.program || row.kids)) return null;
  return hitState(row.status);
}

// Keep shells with live children so another agent in the same space cannot hide them.
// With neither, use the first terminal or the space itself as the click target.
/** @param {SpaceInfo} s @param {PaneInfo[]} own @param {Set<string>} roots @param {string} home
 * @param {(address: string) => boolean} hasKids @returns {Session[]} */
function entriesOf(s, own, roots, home, hasKids) {
  const sessions = own.filter((p) => p.terminal && (hasAgent(p) || hasKids(p.terminal)));
  const first = own.find((p) => p.terminal) ?? null;
  const root = addSpaceRoot(s, first, roots, home);
  return (sessions.length ? sessions : [first]).map((p) => ({
    key: p?.pane ?? s.id,
    space: s.id,
    tab: p?.tab ?? null,
    pane: p?.pane ?? null,
    terminal: p?.terminal ?? null,
    ...(p ? sessionName(p, [s], own) : { title: s.name, live: "" }),
    status: p?.status ?? null,
    program: p?.program ?? null,
    root: p === first ? root : null,
    selected: false,
    cwd: p?.cwd || s.folder || null,
    branch: p ? p.branch ?? null : s.branch ?? null,
  }));
}

// The sidebar's items in list order: { group } for a repo, { place } for any other
// place. `sp`, `ps` and `ts` are the app's spaces, panes and terminals; `home`
// is the local home folder, with no trailing slash. Each agent session goes by
// its own live folder, not by its space. A place has `entries`, its rows, each
// with `kids`, its sub-agents; `status`, the most urgent of theirs; `key`,
// unique to the place, which the UI folds it by; `path`, where its new sessions
// start on `machine` ("" for this computer), null for none; and `selected` when
// the shown session is in it. A group's `path` is its main or master checkout,
// else its first. A pinned repo without sessions uses the path of its pin and
// has no places, so it contributes no open checkout or session. `workers` adds
// what herd.py knows, with a row for each exited worker. `accountOf` gives the account of a
// terminal when its tool has several. Git checks leave both out.
/** @param {SpaceInfo[]} sp @param {PaneInfo[]} ps @param {Terminal[]} ts @param {string} home @param {string} appDir @param {Iterable<string>} [saved] @param {Pick<Repo, "key" | "path">[]} [pins] @param {import("herdr").AgentInfo[]} [agents] @param {Workers} [workers] @param {(t: Terminal | undefined) => string | null} [accountOf] */
export function build(sp, ps, ts, home, appDir, saved = [], pins = [], agents = [], workers, accountOf = () => null) {
  const src = projects(appDir);
  /** @type {Map<string, string>} */
  const spaceOf = new Map();
  /** @type {Map<string, SpaceInfo>} */
  const byId = new Map();
  /** @type {Map<string, PaneInfo[]>} */
  const mine = new Map();
  /** @type {Map<string, PaneInfo>} */
  const paneOf = new Map();
  for (const s of sp) {
    byId.set(s.id, s);
    mine.set(s.id, []);
    for (const tab of s.tabs ?? []) spaceOf.set(tab.id, s.id);
  }
  for (const p of ps) {
    mine.get(spaceOf.get(p.tab))?.push(p);
    if (p.terminal) paneOf.set(p.terminal, p);
  }
  /** @type {Set<string>} */
  const roots = new Set();
  const folders = { src, home, roots };
  const { nested, kidsOf, hasKids } = liveTree([...paneOf.keys()], ts, paneOf, workers);
  const entries = sp.flatMap((s) => entriesOf(s, mine.get(s.id), roots, home, hasKids));
  const report = reports(agents, ts, workers);
  // A child can be the only session in its repository. Count each owner once.
  /** @type {Map<string, Set<string>>} */
  const reposByName = new Map();
  /** @param {string} key @param {string} name */
  const noteRepo = (key, name) => {
    if (!reposByName.has(name)) reposByName.set(name, new Set());
    reposByName.get(name).add(key);
  };
  /** @param {string} key @param {string} name */
  const repoLabel = (key, name) => reposByName.get(name)?.size > 1 ? key : name;
  /** @param {Row} row @param {Session} parent @param {ReturnType<typeof placeOf>} at */
  const describe = (row, parent, at) => {
    const space = byId.get(row.space) ?? byId.get(parent.space);
    const pane = paneOf.get(row.terminal);
    const { app, ageText, reason, terminal, since, mark, failed, detail, lines } = report(row.terminal, row.status, !row.pane);
    const branch = "branch" in row ? row.branch : pane?.branch;
    // `lines` has the folder of an exited worker.
    const where = "exited" in row && row.exited ? [] : [row.place?.machine ?? space.machine, row.cwd || (row.place ? row.place.path : parent.cwd || space.name), branch];
    const tool = row.program?.name || pane?.app || app;
    const account = accountOf(terminal);
    const workbench = "workbench" in row ? row.workbench : null;
    row.mark = mark;
    row.failed = failed;
    row.detail = [[row.title, hiddenTitle(row), workbench, tool, account, ...where, detail].filter(Boolean).join(" · "), ...lines].join("\n");
    const state = sessionState(row, terminal);
    if (!state) return;
    if (row.place?.path && at.repo) noteRepo(at.repo, at.name);
    row.session = {
      state, tool, account, pid: terminal?.foreground?.pid ?? null, since, ageText, reason: reason ?? null, placeKey: at.machine ? `${at.machine}:${at.path ?? at.label}` : at.key,
      get checkout() {
        if (row.place && !row.place.path) return row.place.machine || "Local";
        return checkoutName(at, branch, repoLabel(at.repo, at.name));
      },
    };
  };
  // A kept child can have a pane without an agent status or a session row.
  const active = sp.find((s) => s.active);
  const tab = active?.tabs?.find((x) => x.active)?.id;
  /** @type {Row} */
  let first = null;
  /** @type {Row} */
  let focused = null;
  /** @param {Row} row */
  const consider = (row) => {
    if (row.space !== active?.id || focused) return;
    const pane = paneOf.get(row.terminal);
    if (row.pane && pane?.tab !== tab) return;
    first ??= row;
    if (pane?.focused) focused = row;
  };
  /** @type {Map<string, Item[]>} */
  const machines = new Map();
  /** @type {Map<string, Group>} */
  const groups = new Map();
  /** @type {Map<string, Place>} */
  const places = new Map();
  /** @param {string} machine */
  const itemsOf = (machine) => {
    if (!machines.has(machine)) machines.set(machine, []);
    return machines.get(machine);
  };
  /** @param {string} key @param {string} name @param {string} [path] */
  const addGroup = (key, name, path) => {
    /** @type {Group} */
    const group = { id: `repo-${key}`, key, name, label: name, path, places: [], ...emptySummary(), selected: false };
    groups.set(key, group);
    itemsOf("").push({ group });
    noteRepo(key, name);
    return group;
  };
  for (const entry of entries) {
    if (nested.has(entry.terminal)) continue;
    const kids = kidsOf(entry.terminal).map((k) => kidRow(k, spaceOf));
    const e = { ...entry, id: `session-${entry.key}`, kids, kidStatus: topStatus(kids) };
    const at = placeOf(e, byId.get(e.space), folders);
    describe(e, e, at);
    consider(e);
    // kidsOf walks depth first. A worker can inherit only its direct parent's checkout.
    const checkouts = [at];
    for (const k of e.kids) {
      consider(k);
      // A kept worker can run in another checkout or on another machine.
      const space = byId.get(k.space);
      let checkout = checkouts[k.depth];
      if (space) {
        checkout = placeOf({ cwd: k.cwd || space.folder }, space, folders);
        k.place = checkout;
      } else {
        const machine = k.machine === undefined ? checkout.machine : k.machine ?? "";
        if (k.cwd || machine !== checkout.machine) {
          k.place = { path: k.cwd ?? null, machine };
          checkout = placeOf(k, { id: k.terminal, name: k.cwd || machine, machine }, folders);
        } else if (checkout !== at) k.place = checkout;
      }
      checkouts[k.depth + 1] = checkout;
      describe(k, e, checkout);
    }
    let place = places.get(at.key);
    if (!place) {
      place = {
        id: `place-${at.key}`, key: at.key, label: at.label, branch: null, path: at.path, machine: at.machine,
        entries: [], ...emptySummary(), selected: false,
      };
      places.set(at.key, place);
      if (at.repo) (groups.get(at.repo) ?? addGroup(at.repo, at.name)).places.push(place);
      else itemsOf(at.machine).push({ place });
    }
    place.branch ??= e.branch;
    place.entries.push(e);
  }
  const rank = new Map(Array.from(saved, (id, i) => [id, i]));
  for (const { key, path } of pins) {
    if (groups.has(key)) continue;
    addGroup(key, key.split("/")[1], path);
  }
  const shown = focused ?? first;
  if (shown) shown.selected = true;
  // Each sibling list stays together in the map. New rows follow in first-seen order.
  /** @type {Map<string, string[]>} */
  const siblings = new Map();
  /** @template T @param {T[]} list @param {(x: T) => {id: string}} row */
  const arrange = (list, row) => {
    /** @param {T} x */
    const index = (x) => rank.get(row(x).id) ?? rank.size;
    if (rank.size) list.sort((a, b) => index(a) - index(b));
    const ids = list.map((x) => row(x).id);
    for (const id of ids) siblings.set(id, ids);
  };
  for (const list of machines.values()) arrange(list, (x) => x.group ?? x.place);
  for (const x of places.values()) arrange(x.entries, (e) => e);
  for (const g of groups.values()) {
    arrange(g.places, (x) => x);
    g.label = repoLabel(g.key, g.name);
    if (g.places.length) g.path = (g.places.find((x) => x.label === "main" || x.label === "master") ?? g.places[0]).path;
  }
  const items = [...machines.values()].flat();
  return { items, siblings, shown, active: active?.id, byId, ...summarize(items, byId) };
}

// One pass in display order gives the folded summaries, the popup's open
// folders, space order and waiting rows. Only sessions count towards a fold.
/** @param {Item[]} items @param {Map<string, SpaceInfo>} byId */
function summarize(items, byId) {
  /** @type {Set<string>} */
  const visible = new Set();
  /** @type {Row[]} */
  const rows = [];
  /** @type {string[]} */
  const open = [];
  /** @type {Record<string, number>} */
  const waiting = { blocked: 0, done: 0 };
  /** @param {Row} row @param {Place} place @param {Group} group */
  const visit = (row, place, group) => {
    rows.push(row);
    if (row.space != null && (byId.get(row.space).machine ?? "") === place.machine) visible.add(row.space);
    if (Object.hasOwn(waiting, row.status)) waiting[row.status]++;
    tally(place, row.status, !row.kids);
    if (group) tally(group, row.status, !row.kids);
    place.selected ||= row.selected;
  };
  for (const { group, place } of items) {
    for (const x of group?.places ?? [place]) {
      if (x.path && !x.machine) open.push(x.path);
      for (const e of x.entries) {
        visit(e, x, group);
        for (const k of liveKids(e.kids)) visit(k, x, group);
      }
      if (group) group.selected ||= x.selected;
    }
  }
  // A worker under a parent on another machine keeps its native space position.
  const ordered = visible.values();
  const order = Array.from(byId.keys(), (id) => visible.has(id) ? ordered.next().value : id);
  return { rows, open, order, waiting: nonzero(waiting) };
}
