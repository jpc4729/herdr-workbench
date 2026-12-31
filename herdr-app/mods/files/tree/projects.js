// The projects of the Explorer: those of Spaces and all other repos of the user, which checkout of each one shows, which
// tree is open, and when Git reads the closed ones.
import { appHome, checking, exec, window } from "herdr";
import { location } from "../../../shared/sessions/live/last-terminal.js";
import { workbenchPath } from "../../../shared/paths.js";
import { baseName } from "../../../shared/window/files/open.js";
import { panelShown } from "../../../shared/window/layout/panels.js";
import { projectList } from "../../../shared/window/layout/views.js";
import { ProjectTree } from "./project.js";
import { within } from "../work.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { Project } from "../../../shared/window/layout/views.js" */
/** @import { Host, Row } from "./project.js" */
/** @typedef {Project["places"][number]} Place */
/** A project with the checkout that shows. @typedef {Project & { place: Place, tree: ProjectTree }} Shown */
/** A checkout with a path in it. `root`: how its folder starts the path. @typedef {{ project: string, place: Place, tree: ProjectTree, root: string }} Found */

const RECENT = 8; // closed checkouts whose expanded folders survive a return
const SCANS = 2, UNSEEN = 2000; // the closed projects that Git reads at a time, and the wait before the next look at a hidden view
const REPOS_EVERY = 60000; // how often it looks for new and deleted repos

/** @param {{ path: string, on: string | null }} place */
const placeKey = ({ path, on }) => JSON.stringify([on, path]);
/** @param {string} project @param {{ path: string, on: string | null }} place */
const treeKey = (project, place) => JSON.stringify([project, place.on, place.path]);
/** @param {Place} place */
export const branchOf = ({ branch, label }) => branch || label || "";
/** The repos of `workbench --list repos` as projects. Two with the same name also say their owner. @param {string} tsv @returns {Project[]} */
function reposOf(tsv) {
  const rows = tsv.split("\n").map((line) => line.split("\t")).filter(([key, name, path]) => key && name && path);
  return rows.map(([key, name, path]) => ({
    key, name: rows.some((row) => row[1] === name && row[0] !== key) ? key : name,
    places: [{ path, on: /** @type {null} */ (null), branch: /** @type {null} */ (null), label: baseName(path) }],
  }));
}

export class Projects {
  /** The projects in the order of Spaces, then the other repos. @type {Shown[]} */
  list = [];
  /** All repos of the user, also those in Spaces. @type {Project[]} */
  repos = [];
  reposAt = 0; // when their last read ended, 0 for never
  readingRepos = false;
  /** The tree of each checkout, which keeps its open folders. @type {Map<string, ProjectTree>} */
  trees = new Map();
  /** The checkout that the person chose for a project. @type {Map<string, string>} */
  chosen = new Map();
  /** The key of the project with the focused terminal. @type {string} */
  current = "";
  /** The key of the checkout there. @type {string} */
  at = "";
  /** The person chose another checkout than that of the focused terminal, which has not moved since. */
  override = false;
  /** The project that opened by itself, until the person opens or closes something in it. */
  auto = "";
  /** The project to scroll to in the next frame. @type {string} */
  goTo = "";
  scans = 0;
  hiddenUntil = 0;

  /** @param {Host} host */
  constructor(host) {
    this.host = host;
  }

  /** @param {string} project @param {{ path: string, on: string | null }} place */
  treeOf(project, place) {
    const key = treeKey(project, place), tree = this.trees.get(key) ?? new ProjectTree(this.host, project, place.path, place.on);
    this.trees.set(key, tree);
    return tree;
  }

  /** Keep the expanded folders of the last few trees for Back. @param {ProjectTree} tree */
  putAway(tree) {
    tree.stop();
    const key = treeKey(tree.project, tree);
    this.trees.delete(key);
    this.trees.set(key, tree);
  }

  /** Follows Spaces and the focused terminal: the projects, their checkouts and the one that opens by itself. It reads nothing. */
  sync() {
    const { cwd, on } = location(), list = projectList().filter(({ places }) => places.length);
    const inSpaces = new Set(list.map(({ key }) => key));
    list.push(...this.repos.filter(({ key }) => !inSpaces.has(key)));
    /** @type {{ key: string, place: Place } | null} */
    let here = null;
    for (const { key, places } of cwd ? list : []) for (const place of places) {
      if (place.on === on && within(place.path, cwd) && !(here?.place.path.length >= place.path.length)) here = { key, place };
    }
    if (cwd && !here) {
      const place = { path: cwd, on, branch: /** @type {null} */ (null), label: "" };
      here = { key: `folder ${placeKey(place)}`, place };
      list.push({ key: here.key, name: cwd.split(/[\\/]/).pop() || cwd, places: [place] });
    }
    const at = here ? placeKey(here.place) : "";
    if (at !== this.at) this.override = false;
    this.at = at;
    const before = new Map(this.list.map(({ key, tree }) => [key, tree]));
    this.list = list.map((project) => {
      const { key, places } = project, mine = here?.key === key ? here.place : null;
      const chosen = places.find((place) => placeKey(place) === this.chosen.get(key));
      const place = (this.override ? chosen ?? mine : mine ?? chosen) ?? places[0], tree = this.treeOf(key, place), old = before.get(key);
      before.delete(key);
      if (old && old !== tree) {
        if (old.open) tree.start();
        this.putAway(old);
      }
      return { ...project, place, tree };
    });
    for (const [key, tree] of before) {
      this.putAway(tree);
      this.chosen.delete(key);
    }
    if (this.trees.size > this.list.length + RECENT) {
      const current = new Set(this.list.map(({ tree }) => tree));
      for (const [key, tree] of this.trees) {
        if (!current.has(tree)) this.trees.delete(key);
        if (this.trees.size <= current.size + RECENT) break;
      }
    }
    this.arrive(here?.key ?? "");
  }

  /** The project of the focused terminal opens, and the one before closes if it opened the same way. @param {string} key */
  arrive(key) {
    if (key === this.current) return;
    this.get(this.auto)?.tree.stop();
    this.auto = "";
    this.current = this.goTo = key;
    const tree = this.here();
    if (!tree || tree.open) return;
    tree.start();
    this.auto = key;
  }

  /** @param {string} key */
  get(key) {
    return this.list.find((project) => project.key === key);
  }

  /** The tree of the project with the focused terminal. */
  here() {
    return this.get(this.current)?.tree;
  }

  /** The person opened or closed something in this project, so it does not close by itself. @param {string} project */
  keep(project) {
    if (this.auto === project) this.auto = "";
  }

  /** What a draw needs first. It comes with the draw, also in a window that is not active. @param {Context} cx */
  readFirst(cx) {
    this.sync();
    for (const { tree } of this.list) tree.readFirst(cx);
    if (!this.reposAt && panelShown("files")) this.readRepos(cx);
    this.tick(cx);
  }

  /** Reads what is due. @param {Context} cx */
  tick(cx) {
    if (checking()) return;
    for (const { tree } of this.list) if (tree.open) tree.refreshIfDue(cx);
    this.scanClosed(cx);
  }

  /** Finds all repos. After a failure, the last list stays. @param {Context} cx */
  readRepos(cx) {
    if (checking() || this.readingRepos) return;
    this.readingRepos = true;
    cx.spawn(async (cx) => {
      const r = await exec(workbenchPath(appHome()), ["--list", "repos"]).catch(/** @returns {null} */ () => null);
      this.readingRepos = false;
      this.reposAt = Date.now();
      if (r?.code !== 0) return;
      const repos = reposOf(r.stdout);
      if (JSON.stringify(repos) === JSON.stringify(this.repos)) return;
      this.repos = repos;
      cx.notify();
    });
  }

  /** What no open tree reads: the list of repos, and the closed projects. @param {Context} cx */
  scanClosed(cx) {
    const now = Date.now();
    if (now < this.hiddenUntil || window()?.active === false) return;
    const due = this.list.filter(({ tree }) => tree.scanDue(now)).slice(0, SCANS - this.scans);
    const list = !this.readingRepos && now >= this.reposAt + REPOS_EVERY;
    if (!due.length && !list) return;
    // panelShown() reads the whole layout, so call it last and seldom.
    if (!panelShown("files")) {
      this.hiddenUntil = now + UNSEEN;
      return;
    }
    if (list) this.readRepos(cx);
    for (const { tree } of due) {
      this.scans++;
      cx.spawn(async (cx) => {
        try { await tree.scan(cx); }
        finally {
          this.scans--;
          this.scanClosed(cx);
        }
      });
    }
  }

  /** Opens or closes a project. @param {string} key @param {Context} cx */
  toggle(key, cx) {
    const { tree } = this.get(key);
    this.keep(key);
    if (tree.open) tree.stop();
    else {
      tree.start();
      tree.refreshIfDue(cx);
    }
    cx.notify();
  }

  /** Shows a checkout of a project, and opens it if the project is open. @param {{ project: string, path: string, on: string | null }} choice @param {Context} cx */
  choose({ project, path, on }, cx) {
    this.keep(project);
    this.chosen.set(project, placeKey({ path, on }));
    if (project === this.current) this.override = true;
    this.sync();
    this.tick(cx);
    cx.notify();
  }

  /** Closes all folders and all projects. */
  foldAll() {
    this.auto = "";
    for (const tree of this.trees.values()) {
      tree.fold();
      tree.stop();
    }
  }

  /** The checkout with this path, also one that does not show. @param {string} path @param {string | null} on @returns {Found | null} */
  find(path, on) {
    /** @type {Omit<Found, "tree"> | null} */
    let best = null;
    for (const { key, places } of this.list) for (const place of places) if (place.on === on) {
      const tree = this.trees.get(treeKey(key, place));
      for (const root of [place.path, tree?.real]) if (root && within(root, path) && !(best?.root.length >= root.length)) best = { project: key, place, root };
    }
    return best && { ...best, tree: this.treeOf(best.project, best.place) };
  }

  /** The name of the project that has a file on this computer, or "". @param {string} path */
  nameAt(path) {
    return this.get(this.find(path, null)?.project)?.name ?? "";
  }

  /** Where a folder is, as “shop-api/src”, or "" outside all projects. @param {string} path @param {string | null} on */
  placeName(path, on) {
    const found = this.find(path, on);
    return found ? this.get(found.project).name + path.slice(found.root.length) : "";
  }

  /** Shows and opens the checkout of a tree, and waits for its first list. @param {ProjectTree} tree @param {AsyncContext} cx */
  async open(tree, cx) {
    const { project, path, on } = tree;
    this.keep(project);
    if (this.get(project)?.tree !== tree) this.choose({ project, path, on }, cx);
    tree.start();
    tree.refreshIfDue(cx);
    await tree.listed(tree.context, cx);
  }

  /** The projects, each with its tree below. @param {boolean} notes whether the messages show too @returns {Row[]} */
  rows(notes) {
    return this.list.flatMap(({ name, place, tree }) => {
      const branch = branchOf(place);
      /** @type {Row} */
      const row = {
        key: tree.keyOf(""), tree, kind: "project", depth: 0, dir: true, repo: false, gone: false, top: "", path: "", real: tree.path,
        label: name.replace(/[\r\n\t]/g, " "), state: tree.letter, open: tree.open, branch: branch === name && !place.branch ? "" : branch, count: tree.count,
      };
      return [row, ...tree.rows(notes)];
    });
  }
}
