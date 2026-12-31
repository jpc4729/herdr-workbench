// The file tree of one checkout: its open folders, what Git says of them, and when it reads them again.
// Most of it is from Herdr 0.1.21's files mod, under the Apache License 2.0 in LICENSE.
import { exec, machines, settings, window } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { location } from "../../../shared/sessions/live/last-terminal.js";
import { baseName } from "../../../shared/window/files/open.js";
import { panelShown } from "../../../shared/window/layout/panels.js";
import { topOf } from "../../../shared/git/checkout/facts.js";
import { pause, refreshDue, repoStatus, watchRepo } from "../../../shared/git/checkout/refresh.js";
import { compareEntries, sortKey, treeState } from "./status.js";
import { under, within } from "../work.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { Letter } from "../../../shared/git/checkout/letters.js" */
/** @import { Scan } from "../../../shared/git/checkout/refresh.js" */
/** @import { File } from "../view/menu.js" */
/** What a folder has on disk. `target`: the real path of a link to a file. @typedef {{ name: string, key: string, dir: boolean, repo?: boolean, target?: string }} Entry */
/**
 * One row, ready to draw. `real`: its file's real path. A row can stand for a folder and the only folder in it, as in
 * VS Code: `top` is the first one and `path` the last. `kind`: it is no file, but the project itself, a message or the
 * way to a first file. The path of a project is "", and those of the others start with a NUL, which no file can have.
 * `about` says more than the label of a message.
 * @typedef {{ key: string, tree: ProjectTree, kind?: "project" | Message, about?: string, depth: number, dir: boolean, repo: boolean, gone: boolean, top: string, path: string, real: string, label: string, state: State | "", open?: boolean, branch?: string, count?: number }} Row
 */
/** @typedef {"note" | "loading" | "failed" | "new"} Message */
/** A Git letter, or I for a name that Git ignores. @typedef {Letter | "I"} State */
/** @typedef {import("../../../shared/git/checkout/refresh.js").Visit & { visited?: boolean, lastStatus?: number, changed?: Set<string> }} Visit */
/** What a tree needs of the panel. `changed`: whether a redraw would show something new. @typedef {{ changed(): boolean }} Host */

/** Whether the row stands for this path. @param {Row} row @param {string} path */
export const holds = (row, path) => row.path === path || (row.dir && !row.kind && within(row.top, path) && within(path, row.path));
const PER_FOLDER = 500, REPOS = 20, SCANS = 4;
const TOTAL = 5000;
const CLOSED_EVERY = 60000; // how often a closed project looks for changes
const NOT_CONNECTED = "Not connected", NO_LIST = "Cannot list this folder";

// Prints the folder's real path, then a kind and a name for each entry: r is a
// folder with a repository and l a link to a file. The links' targets come last.
// macOS asks the person before a look inside the folders that `private` names.
const LIST = String.raw`
(cd "$1" 2>/dev/null && pwd -P)
printf "\0"
n=0
for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do
  [ -e "$p" ] || [ -L "$p" ] || continue
  name=${"${p##*/}"}
  [ "$name" = .git ] && continue
  case $p in "$HOME"/Desktop | "$HOME"/Documents | "$HOME"/Downloads | /Volumes/*) private=1 ;; *) private= ;; esac
  if [ -d "$p" ]; then
    kind=d
    [ ! "$private" ] && [ ! -L "$p" ] && [ -e "$p/.git" ] && kind=r
  elif [ -L "$p" ] && [ -f "$p" ]; then
    kind=l
    set -- "$@" "$p"
  else kind=f; fi
  printf "%s\0%s\0" "$kind" "$name"
  n=$((n + 1))
  [ "$n" -gt 500 ] && break
done
test -d "$1" || exit 1
shift
[ $# = 0 ] || { printf "\0"; realpath "$@" 2>/dev/null; }
exit 0`;

/**
 * `missing` says why the folder has no listing.
 * @param {string} path @param {string | null} on
 * @returns {Promise<{ entries: Entry[], real?: string, missing?: string }>}
 */
async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) return { entries: /** @type {Entry[]} */ ([]), missing: r.stderr || NO_LIST };
    /** @type {{ name: string, dir: boolean }[]} */
    const entries = [JSON.parse(r.stdout || "[]")].flat();
    return { entries: entries.map((entry) => ({ ...entry, key: sortKey(entry.name) })) };
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  /** @type {import("herdr").ExecResult} */
  let r;
  try { r = await exec("sh", ["-c", LIST, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) return { entries: /** @type {Entry[]} */ ([]), missing: r.stderr || NO_LIST };
  const fields = r.stdout.split("\0");
  /** @type {Entry[]} */
  const entries = [], links = [];
  let i = 1;
  for (; fields[i]; i += 2) {
    const kind = fields[i], name = fields[i + 1];
    entries.push({ name, key: sortKey(name), dir: kind === "d" || kind === "r", repo: kind === "r" });
    if (kind === "l") links.push(entries.at(-1));
  }
  const targets = (fields[i + 1] ?? "").split("\n");
  // A line break in a target makes the lines ambiguous.
  if (targets.length === links.length + 1) links.forEach((link, i) => { link.target = targets[i]; });
  return { entries, real: fields[0].replace(/\n$/, "") };
}

export class ProjectTree {
  /** @param {Host} host @param {string} project its key @param {string} path @param {string | null} on */
  constructor(host, project, path, on) {
    this.host = host;
    this.project = project;
    this.path = path;
    this.on = on;
    /** The stay in the open tree, or null while it is closed. @type {Visit | null} */
    this.context = null;
    this.loading = false;
    /** The open folders. A closed tree keeps them. @type {Set<string>} */
    this.folders = new Set();
    /** The strongest letter in it and the number of changed files, also while it is closed. @type {Letter | ""} */
    this.letter = "";
    this.count = 0;
    /** The real path of its folder, as far as it is known. */
    this.real = path;
    /** Whether the folder is there, so that no menu makes it again. Null before the first look. @type {boolean | null} */
    this.there = null;
    this.scanning = false;
    this.scannedAt = 0;
    this.clear();
  }

  clear() {
    /** @type {Map<string, Entry[]>} */
    this.entries = new Map();
    /** Real paths of the listed folders. @type {Map<string, string>} */
    this.reals = new Map();
    /** Folders with more entries than listed. @type {Set<string>} */
    this.cut = new Set();
    /** @type {Set<string>} */
    this.pending = new Set();
    this.git = treeState([], "");
    /** The scanned repositories. @type {string[]} */
    this.roots = [];
    /** Says which of them have no letters, because Git failed there. @type {{ label: string, about: string } | null} */
    this.unread = null;
    /** Real paths of the listed names that Git ignores. @type {Set<string>} */
    this.ignored = new Set();
    /** The rows of each folder, kept until its listing or Git changes. @type {Map<string, Row[]>} */
    this.children = new Map();
    /** @type {string | null} */
    this.error = null;
    this.limited = false;
  }

  get open() {
    return this.context !== null;
  }

  /** Opens the tree. The next look at what is due reads it. */
  start() {
    if (this.context) return;
    this.clear();
    this.loading = false;
    this.hiddenUntil = 0;
    this.context = { on: this.on, dirtyAt: 0, pollAt: 0 };
  }

  /** Closes the tree, and ends its watch. */
  stop() {
    if (!this.context) return;
    this.context.watch?.cancel();
    if (this.context.lastStatus) this.scannedAt = this.context.lastStatus;
    this.context = null;
    this.loading = false;
    this.clear();
  }

  /** The first list comes with the draw that needs it, also in a window that is not active. @param {Context} cx */
  readFirst(cx) {
    if (this.context && !this.context.visited && panelShown("files")) this.refresh(cx);
  }

  /** @param {Context} cx */
  refreshIfDue(cx) {
    if (refreshDue(this, "files")) this.refresh(cx);
  }

  /** @param {string} root @param {Visit} context @param {Context} cx */
  watch(root, context, cx) {
    watchRepo(this, root, context, cx, paths => {
      // Keep the repositories, not the paths: an inactive window can miss thousands.
      const changed = this.roots.filter(root => paths.some(path => within(root, path) || within(path, root)));
      context.changed = new Set([...context.changed ?? [], ...changed]);
    });
  }

  /** @param {Visit} context */
  current(context) {
    return this.context === context;
  }

  /** @param {string} path @param {Visit} context */
  async loadFolder(path, context) {
    const { path: root, on } = this;
    const { entries, real, missing } = await directory(path ? under(root, path) : root, on).catch((e) => { throw on ? Error(NOT_CONNECTED) : e; });
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    this.children.delete(path);
    if (missing) {
      if (!path) throw new Error(missing);
      // An open folder that is gone stays open: Git can still name its deleted files.
      this.entries.delete(path); this.reals.delete(path); this.cut.delete(path);
      return;
    }
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort(compareEntries));
    if (!path) Object.assign(this, { there: true, real: real || root });
    if (real) this.reals.set(path, real);
    else this.reals.delete(path);
    const cut = entries.length > PER_FOLDER || used + entries.length > TOTAL;
    if (cut) this.limited = true;
    this.cut[cut ? "add" : "delete"](path);
  }

  /**
   * The real paths of the names in `folders` that Git ignores.
   * @param {string[]} roots @param {string[]} folders @param {string | null} on
   */
  async findIgnored(roots, folders, on) {
    const listed = folders.flatMap(folder => {
      const real = this.reals.get(folder);
      return real ? [{ real, entries: this.entries.get(folder) ?? [] }] : [];
    });
    // Git refuses a path inside another repository.
    const inner = [...this.reals].flatMap(([folder, real]) => (this.entries.get(folder) ?? []).filter(entry => entry.repo).map(entry => under(real, entry.name)));
    const found = await Promise.all(roots.map(async root => {
      const others = inner.filter(repo => repo !== root && within(root, repo));
      // Relative and with composed accents, as Git compares them with the root and the rules.
      const top = root === "/" ? "" : root;
      const names = listed.filter(({ real }) => within(root, real) && !others.some(repo => within(repo, real)))
        .flatMap(({ real, entries }) => entries.map(entry => `.${under(real, entry.name).slice(top.length)}`.normalize("NFC")));
      if (!names.length) return [];
      const r = await exec("sh", ["-c", `printf '%s\\0' "$@" | git -c core.fsmonitor=false check-ignore -z --stdin`, "files", ...names], { cwd: root, on }).catch(/** @returns {null} */ () => null);
      return r?.stdout.split("\0").filter(Boolean).map(name => top.normalize("NFC") + name.slice(1)) ?? [];
    }));
    return found.flat();
  }

  // Above the repositories: the ones in the loaded folders, open ones first.
  nestedRepos() {
    /** @type {string[]} */
    const open = [];
    /** @type {string[]} */
    const closed = [];
    for (const [folder, entries] of this.entries) for (const entry of entries) if (entry.repo) {
      const path = folder ? `${folder}/${entry.name}` : entry.name;
      (this.folders.has(path) ? open : closed).push(under(this.reals.get(folder) ?? under(this.path, folder), entry.name));
    }
    return [...open, ...closed].slice(0, REPOS);
  }

  /** @param {Context} cx */
  refresh(cx) {
    const { context, path: cwd, on } = this;
    if (!context || this.loading) return;
    const visiting = !context.visited, now = Date.now();
    context.visited = true;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    let { changed } = context;
    context.changed = undefined;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await topOf(cwd, on, Boolean(context.dirtyAt)).catch(/** @returns {null} */ () => null);
        if (!this.current(context)) return;
        const inside = top?.code === 0;
        context.retry = !inside && top?.code !== 128; // Git returns 128 outside a repository.
        const roots = inside ? [top.stdout.replace(/\r?\n$/, "")] : this.nestedRepos();
        this.roots = roots; // a change during the scans counts too
        // Many repositories can take long: show the names first.
        if (visiting && !inside) cx.notify();
        // Nested repositories take any scan of the last 10 seconds, unless a file in them changed.
        /** @type {(Scan | null)[]} */
        const results = [];
        const queue = roots.entries();
        const workers = Array.from({ length: SCANS }, async () => {
          for (const [i, root] of queue) {
            const after = inside || changed?.has(root) ? request.after : 0;
            results[i] = await repoStatus(root, on, { ...request, after }, cx, () => this.context === context);
          }
        });
        const [ignored] = await Promise.all([this.findIgnored(roots, ["", ...this.folders], on), ...workers]);
        if (results.includes(null) || !this.current(context)) return;
        changed = undefined;
        this.ignored = new Set(ignored);
        let covered = dirtyAtListing;
        if (inside) {
          const [{ started, pollAt, watchAt }] = results;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
        } else {
          context.watchAt = Date.now();
          context.pollAt = Math.max(context.pollAt, ...results.map(scan => scan.pollAt));
        }
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.git = treeState(roots.map((root, i) => ({ root, status: results[i].status?.code === 0 ? results[i].status.stdout : "" })), this.reals.get("") ?? cwd);
        this.letter = this.git.letter;
        this.count = this.git.count;
        this.unread = this.unreadNote(roots.filter((_, i) => results[i].status?.code !== 0), inside);
        this.children.clear();
        this.error = null;
      } catch (e) { if (this.current(context)) this.failed(e); }
      finally {
        // A refresh that stopped early leaves its changed repositories to the next one.
        if (changed) context.changed = new Set([...changed, ...context.changed ?? []]);
        if (this.context === context) { this.loading = false; pause(context); }
        if (this.host.changed()) cx.notify();
      }
    });
  }

  /** A label for a narrow row, and all of it. @param {string[]} failed the repositories whose status failed @param {boolean} inside the tree is in the only one */
  unreadNote([first, ...more], inside) {
    if (!first) return null;
    const where = inside ? "" : ` in ${baseName(first).replace(/[\r\n\t]/g, " ")}${more.length ? ` and ${more.length} more` : ""}`;
    return { label: `Git status failed${where}`, about: `Git status failed${where}. ${inside ? "Changes do not show here." : more.length ? "Their changes do not show." : "Its changes do not show."}` };
  }

  /** @param {unknown} e */
  failed(e) {
    this.error = errorMessage(e);
    this.there = false;
  }

  /** Whether a closed tree must look for changes. Nothing reads one on another machine. @param {number} now */
  scanDue(now) {
    return !this.on && !this.context && !this.scanning && now >= this.scannedAt + CLOSED_EVERY;
  }

  /** Only the letter and the count of a closed tree: no listing and no watch. @param {AsyncContext} cx */
  async scan(cx) {
    const closed = () => !this.context;
    this.scanning = true;
    try {
      const top = await exec("git", ["rev-parse", "--show-toplevel", "--show-prefix"], { cwd: this.path }).catch(/** @returns {null} */ () => null);
      if (!closed()) return;
      this.there = top !== null; // Git cannot start in a folder that is gone
      const [, root, prefix] = (top?.code === 0 && /^(.*?)\r?\n(.*?)\/?\r?\n$/s.exec(top.stdout)) || [];
      /** @type {Scan | null} */
      let scan = null;
      if (root) {
        scan = await repoStatus(root, null, { after: 0, visiting: false, urgent: false, allowInactive: false }, cx, closed);
        if (!scan || !closed()) return; // the window went to the background: it is still due
        this.real = prefix ? under(root, prefix) : root;
      }
      const { letter, count } = treeState(scan?.status?.code === 0 ? [{ root, status: scan.status.stdout }] : [], this.real);
      this.letter = letter;
      this.count = count;
      this.scannedAt = Date.now();
    } finally {
      this.scanning = false;
      if (this.host.changed()) cx.notify();
    }
  }

  /** @param {string} path @param {Context} cx */
  toggle(path, cx) {
    if (this.folders.has(path)) this.fold(path);
    else {
      const { context } = this;
      cx.spawn(async cx => {
        try { await this.unfold(path, context, cx); }
        catch (e) { if (this.current(context)) this.failed(e); }
        finally { cx.notify(); }
      });
    }
    cx.notify();
  }

  /** Closes a folder and the ones in it, or all. @param {string} [path] */
  fold(path) {
    for (const folder of [...this.folders]) if (path === undefined || within(path, folder)) {
      this.folders.delete(folder);
      this.entries.delete(folder);
      this.reals.delete(folder);
      this.children.delete(folder);
    }
  }

  /** Opens a folder. If it has only a folder, that one opens too. @param {string} path @param {Visit} context @param {AsyncContext} cx */
  async unfold(path, context, cx) {
    const { pending } = this;
    this.folders.add(path);
    while (pending.has(path)) await cx.sleep(20); // another task lists it
    if (!this.current(context) || !this.folders.has(path) || this.entries.has(path)) return;
    pending.add(path);
    try {
      /** @type {string[]} */
      const opened = [], seen = new Set();
      for (let next = path; next;) {
        await this.loadFolder(next, context);
        opened.push(next);
        const real = this.reals.get(next), entries = this.entries.get(next), [only] = entries ?? [];
        // A link can lead back to a folder above it.
        if (!this.current(context) || !this.folders.has(next) || !real || seen.has(real)) break;
        seen.add(real);
        next = entries.length === 1 && only.dir && !only.repo && !this.cut.has(next) ? `${next}/${only.name}` : "";
        if (next) this.folders.add(next);
      }
      if (!this.current(context)) return;
      cx.notify();
      for (const real of await this.findIgnored(this.roots, opened, context.on)) this.ignored.add(real);
      for (const folder of opened) this.children.delete(folder);
      // Color the repositories in it now, not at the next poll. A refresh that runs now can miss this folder.
      if (this.loading || opened.some(folder => this.entries.get(folder)?.some(entry => entry.repo))) context.catchUp = true;
    } finally { pending.delete(path); }
  }

  /** Opens the folders above a path. `fresh`: list them again. @param {string} path @param {AsyncContext} cx @param {boolean} fresh @returns {Promise<boolean>} whether the tree is still open */
  async openTo(path, cx, fresh) {
    const { context } = this, names = path.split("/");
    if (fresh) await this.loadFolder("", context);
    for (let i = 1; i < names.length && this.current(context); i++) {
      const folder = names.slice(0, i).join("/"), known = this.entries.has(folder);
      await this.unfold(folder, context, cx);
      if (fresh && known) await this.loadFolder(folder, context);
    }
    return Boolean(context && this.current(context));
  }

  /** The rows in one folder: what is on disk and what Git says was deleted. @param {string} path @param {string} real @param {boolean} gone @param {number} depth @returns {Row[]} */
  rowsIn(path, real, gone, depth) {
    const kept = this.children.get(path);
    if (kept && (!kept.length || kept[0].depth === depth)) return kept;
    const entries = this.entries.get(path);
    if (!entries && !gone) return []; // still loading
    // Git's names have composed accents. The disk can have others.
    const place = real.normalize("NFC"), names = new Set(entries?.map(entry => entry.name.normalize("NFC")));
    // In a cut listing, a name that is not listed can still exist.
    const deleted = this.cut.has(path) ? [] : [...this.git.gone.get(place) ?? []].filter(([name]) => !names.has(name));
    /** @type {(Entry & { gone: boolean })[]} */
    const all = [...(entries ?? []).map(entry => ({ ...entry, gone: false })), ...deleted.map(([name, dir]) => ({ name, key: sortKey(name), dir, gone: true }))];
    if (deleted.length) all.sort(compareEntries);
    const rows = all.map(/** @returns {Row} */ ({ name, dir, repo = false, gone, target }) => ({
      key: this.keyOf(path ? `${path}/${name}` : name), tree: this, depth, dir, repo, gone,
      top: path ? `${path}/${name}` : name,
      path: path ? `${path}/${name}` : name,
      real: target ?? under(real, name),
      label: name.replace(/[\r\n\t]/g, " "),
      state: this.git.letters.get(under(place, name.normalize("NFC"))) ?? (gone ? "D" : this.ignored.has(under(place, name.normalize("NFC"))) ? "I" : ""),
    }));
    this.children.set(path, rows);
    return rows;
  }

  /** @param {Row} row @returns {File} */
  fileOf({ path, dir, gone, real }) {
    const { on, path: cwd } = this, { space } = location(), slash = path.lastIndexOf("/");
    // `real` follows a link, and a rename or the Trash takes the link itself.
    const parent = this.reals.get(path.slice(0, Math.max(0, slash))), place = parent ? under(parent, path.slice(slash + 1)) : real;
    const root = this.roots.filter(root => within(root, place) && root !== place).sort((a, b) => b.length - a.length)[0];
    return { path: under(cwd, path), place, relative: root ? place.slice(under(root, "").length) : path, dir, gone, on, space };
  }

  /** The folder of the tree. @returns {File} */
  rootFile() {
    const { on, path: cwd } = this, { space } = location();
    return { path: cwd, place: this.real, relative: "", dir: true, gone: on ? Boolean(this.error) : this.there === false, root: true, on, space };
  }

  /** Waits for the first list of a tree that just opened. @param {Visit} context @param {AsyncContext} cx */
  async listed(context, cx) {
    for (let i = 0; i < 250 && this.current(context) && !this.entries.has("") && !this.error; i++) await cx.sleep(20);
  }

  /** Adds the rows of a folder and of the open folders in it. @param {string} prefix @param {string} real @param {boolean} gone @param {number} depth @param {Row[]} out */
  tree(prefix, real, gone, depth, out) {
    for (let row of this.rowsIn(prefix, real, gone, depth)) {
      if (out.length >= TOTAL) break;
      // As in VS Code, an open folder with only a folder in it shares its row.
      while (row.dir && this.folders.has(row.path) && !this.cut.has(row.path)) {
        const inside = this.rowsIn(row.path, this.reals.get(row.path) ?? row.real, row.gone, depth + 1), [only] = inside;
        if (inside.length !== 1 || !only.dir || only.repo || only.gone !== row.gone) break;
        row = { ...only, depth, top: row.top, label: `${row.label}/${only.label}` };
      }
      out.push(row);
      if (row.dir && depth < 40 && this.folders.has(row.path)) this.tree(row.path, this.reals.get(row.path) ?? row.real, row.gone, depth + 1, out);
    }
    return out;
  }

  /** The key of a row, which no row of another project has. @param {string} path */
  keyOf(path) {
    return `${JSON.stringify(this.project)}\n${path}`;
  }

  /** @param {Message} kind @param {string} label @param {string} [about] @returns {Row} */
  extraRow(kind, label, about) {
    const path = `\0${label}`;
    return { key: this.keyOf(path), tree: this, kind, depth: 1, dir: false, repo: false, gone: false, top: path, path, real: "", label, about, state: "" };
  }

  /** Why the tree has no rows yet, or no new ones. @returns {Row[]} */
  problem() {
    if (this.on && machines().some(({ name, layout }) => name === this.on && layout === "unavailable")) return [this.extraRow("note", NOT_CONNECTED)];
    if (!this.error) return this.entries.has("") ? [] : [this.extraRow("loading", "Loading files…")];
    if (this.error === NOT_CONNECTED) return [this.extraRow("note", NOT_CONNECTED)];
    return [this.extraRow("failed", NO_LIST, this.error === NO_LIST ? NO_LIST : `${NO_LIST}. ${this.error}`)];
  }

  /** The rows below the project: what is in its folder, and with `notes` what the person must know of it. @param {boolean} notes @returns {Row[]} */
  rows(notes) {
    if (!this.context) return [];
    const rows = this.tree("", this.reals.get("") ?? this.path, false, 1, []);
    if (!notes) return rows;
    const problem = this.problem(), unread = this.unread ? [this.extraRow("failed", this.unread.label, this.unread.about)] : [];
    const empty = rows.length || problem.length ? [] : [this.on ? this.extraRow("note", "No files") : this.extraRow("new", "New file…")];
    const limit = this.limited || rows.length >= TOTAL ? [this.extraRow("note", "File list limited to 500 entries per folder and 5,000 total")] : [];
    return [...problem, ...unread, ...rows, ...empty, ...limit];
  }
}
