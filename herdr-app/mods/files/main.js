// The Files panel: a lazy file tree of the focused pane's folder that looks
// like VS Code's explorer. A clone of Herdr 0.1.21's files mod, under the
// Apache License 2.0 in LICENSE. Its preview is gone: a file opens in its own tab.
import { View, div, svg } from "gpui-kit";
import { Button, Scrollbar, VirtualListScrollHandle, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { checking, exec, nextCommand, notify, openOverlay, panes, props, run, setShared, settings, shared, spaces, theme, window } from "herdr";
import { PINNED, ask } from "../../shared/close.js";
import { Filter } from "../../shared/filter.js";
import { RING, giveKeyboardBack } from "../../shared/focus.js";
import { fileIcon } from "../../shared/icons.js";
import { location } from "../../shared/last-terminal.js";
import { LETTER_COLORS } from "../../shared/git-letters.js";
import { DIRTY, EDITOR, baseName, errorMessage, fileKey, keyPath, openFile, replaceTab } from "../../shared/open.js";
import { spacesIcon } from "../../shared/paths.js";
import { popupSize } from "../../shared/popup.js";
import { MENU_WIDTH, PopupMenu, menuHeight } from "../../shared/popup-menu.js";
import { pause, refreshDue, repoStatus, watchRepo } from "../../shared/refresh.js";
import { reveal } from "../../shared/reveal.js";
import { fileItems, folderOf } from "./menu.js";
import { NameDialog, askName } from "./name.js";
import { hasEdits, trash, under, within } from "./work.js";
import { compareEntries, sortKey, treeState } from "./tree.js";

/** @import { AsyncContext, Color, Context, Element, FocusHandle, KeyEvent, MouseMoveEvent } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @import { Scan } from "../../shared/refresh.js" */
/** @import { Letter } from "../../shared/git-letters.js" */
/** @import { File } from "./menu.js" */
/** @import { Made } from "./name.js" */
/** What a folder has on disk. `target`: the real path of a link to a file. @typedef {{ name: string, key: string, dir: boolean, repo?: boolean, target?: string }} Entry */
/** One row, ready to draw. `real`: its file's real path. A row can stand for a folder and the only folder in it, as in VS Code: `top` is the first one and `path` the last. @typedef {{ depth: number, dir: boolean, repo: boolean, gone: boolean, top: string, path: string, real: string, label: string, state: State | "" }} Row */
/** A Git letter, or I for a name that Git ignores. @typedef {Letter | "I"} State */
/** @typedef {import("../../shared/refresh.js").Visit & { key: string, cwd: string, space?: string, lastStatus?: number, changed?: Set<string> }} Visit */

/** Whether the row stands for this path. @param {Row} row @param {string} path */
const holds = (row, path) => within(row.top, path) && within(path, row.path);
const PER_FOLDER = 500, TOTAL = 5000, REPOS = 20, SCANS = 4;
const ROW = 22, INDENT = 8, BOX = 16, GAP = 6;
const INSET = 4; // from the panel's edge to a row
const ACTION = 20; // the button of the row under the pointer
const CONTROL = /[\x00-\x1f\x7f]/; // Herdr refuses to drag such a path

// VS Code's Dark 2026 and Light 2026 themes.
/** @typedef {{ text: Color, hover: Color, selected: Color, selectedText: Color, guide: Color } & Record<State, Color>} Look */
/** @type {Look} */
const DARK = { text: "#bfbfbf", hover: "#FFFFFF14", selected: "#2C2D2E", selectedText: "#ededed", guide: "#58585866", ...LETTER_COLORS.dark, I: "#8C8C8C" };
/** @type {Look} */
const LIGHT = { text: "#202020", hover: "#00000014", selected: "#DADADA99", selectedText: "#202020", guide: "#a9a9a966", ...LETTER_COLORS.light, I: "#8E8E90" };

/** @type {Record<State, string>} */
const FILE_STATE = { M: "Modified", A: "Added", U: "Untracked", D: "Deleted", "!": "Conflicted", I: "Ignored by Git" };
/** @type {Record<State, string>} */
const FOLDER_STATE = { ...FILE_STATE, M: "Contains modified files", A: "Contains added files", U: "Contains untracked files", "!": "Contains conflicts" };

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
    if (r.code !== 0) return { entries: /** @type {Entry[]} */ ([]), missing: r.stderr || "Cannot list this folder" };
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
  if (r.code !== 0) return { entries: /** @type {Entry[]} */ ([]), missing: r.stderr || "Cannot list this folder" };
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

export default class RepoFiles extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** The open folders of each place. @type {Map<string, Set<string>>} */
    this.saved = new Map();
    /** @type {Visit | null} */
    this.context = null;
    this.scroll = VirtualListScrollHandle.new();
    /** The rows of the last render. @type {Row[]} */
    this.rows = [];
    /** Its texts. @type {string[]} */
    this.drawn = [];
    /** The path of the row that the keyboard is on. */
    this.cursor = "";
    /** The path of the row under the pointer. @type {string | null} */
    this.hovered = null;
    this.keyboard = false; // the keyboard moved last, not the pointer: only then its row has a ring
    /** @type {FocusHandle | null} */
    this.focus = null;
    /** Whether the panel had the keyboard when its last popup opened, until the "focus" that Herdr sends after it. @type {boolean | null} */
    this.overlayKeys = null;
    /** What the last press of the pointer asks of a click. */
    this.press = { beside: false, preview: true };
    /** Whether the pointer pressed the button that the next click is for. */
    this.pointer = false;
    this.clear();
    if (props()?.menu) {
      this.menu = new PopupMenu(cx, () => fileItems(props().menu));
      return;
    }
    if (props()?.ask) {
      this.dialog = new NameDialog();
      return;
    }
    this.filter = new Filter({
      name: "files", back: () => this.focus?.focus(),
      lines: {
        choose: () => this.chooseFound(),
        /** @param {string} _key @param {boolean} _focused @param {Context} cx */
        key: (_key, _focused, cx) => { const row = this.rows[this.cursorRow()]; if (row) this.activate(row, cx); return true; },
      },
    });
    if (checking()) return;
    this.focus = cx.focus_handle();
    this.refresh(cx);
    cx.spawn(async cx => {
      for (;;) {
        this.command(await nextCommand(), cx);
      }
    });
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  clear() {
    /** @type {Map<string, Entry[]>} */
    this.entries = new Map();
    /** Real paths of the listed folders. @type {Map<string, string>} */
    this.reals = new Map();
    /** Folders with more entries than listed. @type {Set<string>} */
    this.cut = new Set();
    /** @type {Set<string>} */
    this.folders = new Set();
    /** @type {Set<string>} */
    this.pending = new Set();
    this.git = treeState([], "");
    /** The scanned repositories. @type {string[]} */
    this.roots = [];
    /** Says which of them have no letters, because Git failed there. */
    this.unread = "";
    /** Real paths of the listed names that Git ignores. @type {Set<string>} */
    this.ignored = new Set();
    /** The rows of each folder, kept until its listing or Git changes. @type {Map<string, Row[]>} */
    this.children = new Map();
  }

  close() {
    this.filter?.release();
    this.dialog?.input.release();
  }

  key() {
    const { cwd, on, space } = location();
    return JSON.stringify({ cwd, on, space });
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
    return this.context === context && this.key() === context.key;
  }

  /** @param {string} path @param {Visit} context */
  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const { entries, real, missing } = await directory(path ? under(root, path) : root, on);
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
      (this.folders.has(path) ? open : closed).push(under(this.reals.get(folder) ?? under(this.context.cwd, folder), entry.name));
    }
    return [...open, ...closed].slice(0, REPOS);
  }

  /** @param {Context} cx */
  refresh(cx) {
    const { cwd, on, space } = location(), next = this.key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, this.folders);
        this.context.watch?.pending?.cancel();
      }
      this.context = { key: next, cwd, on, space, dirtyAt: 0 }; this.clear();
      this.folders = new Set(this.saved.get(next));
      this.error = null; this.limited = false;
      this.loading = false;
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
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
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(/** @returns {null} */ () => null);
        if (!this.current(context)) return;
        const inside = top?.code === 0;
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
        this.unread = this.unreadNote(roots.filter((_, i) => results[i].status?.code !== 0), inside);
        this.children.clear();
        this.error = null;
      } catch (e) { if (this.current(context)) this.error = errorMessage(e); }
      finally {
        // A refresh that stopped early leaves its changed repositories to the next one.
        if (changed) context.changed = new Set([...changed, ...context.changed ?? []]);
        if (this.context === context) { this.loading = false; pause(context); }
        if (this.changed()) cx.notify();
      }
    });
  }

  /** @param {string[]} failed the repositories whose status failed @param {boolean} inside the panel is in the only one */
  unreadNote([first, ...more], inside) {
    if (!first) return "";
    if (inside) return "Git status failed. Changes do not show here.";
    const name = baseName(first).replace(/[\r\n\t]/g, " ");
    return more.length ? `Git status failed in ${name} and ${more.length} more. Their changes do not show.` : `Git status failed in ${name}. Its changes do not show.`;
  }

  // Each redraw draws the whole window, and most refreshes find nothing new.
  changed() {
    const rows = this.visibleRows();
    return this.texts(rows).some((text, i) => text !== this.drawn[i]) || rows.length !== this.rows.length || rows.some((row, i) => {
      const old = this.rows[i];
      return row.path !== old.path || row.state !== old.state || row.dir !== old.dir || row.gone !== old.gone || row.real !== old.real || row.label !== old.label;
    });
  }

  /** @param {string} path @param {Context} cx */
  toggle(path, cx) {
    if (this.folders.has(path)) this.fold(path);
    else {
      const { context } = this;
      cx.spawn(async cx => {
        try { await this.unfold(path, context, cx); }
        catch (e) { if (this.current(context)) this.error = errorMessage(e); }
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
      depth, dir, repo, gone,
      top: path ? `${path}/${name}` : name,
      path: path ? `${path}/${name}` : name,
      real: target ?? under(real, name),
      label: name.replace(/[\r\n\t]/g, " "),
      state: this.git.letters.get(under(place, name.normalize("NFC"))) ?? (gone ? "D" : this.ignored.has(under(place, name.normalize("NFC"))) ? "I" : ""),
    }));
    this.children.set(path, rows);
    return rows;
  }

  // The real path of the file in the active tab, if it is on this panel's machine.
  shownFile() {
    const tab = spaces().find(s => s.active)?.tabs.find(t => t.active);
    const editors = panes().filter(p => p.mod === EDITOR && p.name && p.tab === tab?.id);
    const name = (editors.find(p => p.focused) ?? editors[0])?.name;
    if (!name) return null;
    const path = keyPath(name);
    return name === fileKey(path, this.context.on) ? path : null;
  }

  /** The place of a file in the active tab, or -1. @param {string | null} [shown] */
  shownRow(shown = this.shownFile()) {
    return shown ? this.rows.findIndex(row => !row.dir && row.real === shown) : -1;
  }

  // The place of the row that the keyboard is on. If that row is gone, the
  // folder that held it, else the shown file, else the first row.
  cursorRow() {
    for (let path = this.cursor; path; path = path.slice(0, Math.max(0, path.lastIndexOf("/")))) {
      const at = this.rows.findIndex(row => holds(row, path));
      if (at >= 0) return at;
    }
    return Math.max(0, this.shownRow());
  }

  /** @param {number} at @param {Context} cx */
  moveTo(at, cx) {
    this.keyboard = true;
    this.hovered = null; // the rows can scroll away from the pointer
    if (this.rows[at]) {
      this.cursor = this.rows[at].path;
      this.scroll.scroll_to_item(at); // only as far as needed
    }
    cx.notify();
  }

  // Pane navigation gave this panel the keyboard.
  /** @param {Context} cx */
  takeKeyboard(cx) {
    const shown = this.shownRow();
    this.focus.focus();
    this.moveTo(shown >= 0 ? shown : this.cursorRow(), cx);
  }

  /** @param {string} command a name, and for a row of the menu a colon and its JSON @param {AsyncContext} cx */
  command(command, cx) {
    const [, name, arg = "null"] = /^([a-z-]+)(?::(.*))?$/s.exec(command) ?? [];
    /** @type {Record<string, (arg: any, cx: AsyncContext) => unknown>} */
    const commands = {
      "focus": (_arg, cx) => this.focusCommand(cx),
      "reveal": (_arg, cx) => this.revealShown(cx),
      "collapse-all": (_arg, cx) => this.foldAll(cx),
      "new-file": (/** @type {File} */ file) => this.askName("file", file),
      "new-folder": (/** @type {File} */ file) => this.askName("folder", file),
      "rename": (/** @type {File} */ file) => this.askName("rename", file),
      "made": (/** @type {Made} */ made, cx) => this.made(made, cx),
      "copy-path": (/** @type {File} */ { path }, cx) => this.copy(path, cx),
      "copy-relative-path": (/** @type {File} */ { relative }, cx) => this.copy(relative, cx),
      "reveal-in-finder": (/** @type {File} */ file) => reveal(file.path, folderOf(file)),
      "trash": (/** @type {File} */ file) => this.askTrash(file),
      "trash-now": (/** @type {File} */ file) => trash(file),
    };
    if (!name || !Object.hasOwn(commands, name)) return;
    // Each one in its own task: a slow one stops no later command.
    cx.spawn(async cx => {
      try { await commands[name](JSON.parse(arg), cx); }
      catch (e) { notify({ level: "error", title: "That did not work", body: errorMessage(e) }); }
    });
  }

  // Pane navigation gave this panel the keyboard, or its popup closed. After a
  // popup that the pointer opened, the keyboard stays where it was.
  /** @param {Context} cx */
  focusCommand(cx) {
    const had = this.overlayKeys;
    this.overlayKeys = null;
    if (had === false) return;
    if (!had) return this.takeKeyboard(cx);
    this.focus.focus();
    this.moveTo(this.cursorRow(), cx);
  }

  /** @param {Row} row @returns {File} */
  fileOf({ path, dir, gone, real }) {
    const { cwd, on, space } = this.context, slash = path.lastIndexOf("/");
    // `real` follows a link, and a rename or the Trash takes the link itself.
    const parent = this.reals.get(path.slice(0, Math.max(0, slash))), place = parent ? under(parent, path.slice(slash + 1)) : real;
    const root = this.roots.filter(root => within(root, place) && root !== place).sort((a, b) => b.length - a.length)[0];
    return { path: under(cwd, path), place, relative: root ? place.slice(under(root, "").length) : path, dir, gone, on, space };
  }

  /** The folder of the panel. @returns {File} */
  rootFile() {
    const { cwd, on, space } = this.context;
    return { path: cwd, place: this.reals.get("") ?? cwd, relative: "", dir: true, gone: false, root: true, on, space };
  }

  /** Whether the folder of the panel is there, so that its menu cannot make it again. */
  hasList() {
    return this.entries.has("") && !this.error;
  }

  /** A click on a button, which can come from the keyboard too. */
  byKeyboard() {
    const { pointer } = this;
    this.pointer = false;
    return !pointer;
  }

  /** @param {File} file @param {boolean} keys whether the keyboard asks for it */
  openMenu(file, keys) {
    this.overlayKeys = keys;
    openOverlay({ mod: "workbench-files", kind: "popup", ...popupSize(MENU_WIDTH, menuHeight(fileItems(file))), props: { menu: file } });
  }

  /** @param {import("./work.js").Kind} kind @param {File} file @param {boolean} [keys] as for openMenu */
  askName(kind, file, keys = this.focus.is_focused()) {
    // Unsaved edits belong to the path of their file.
    if (kind === "rename" && hasEdits(file)) {
      notify({ level: "warning", title: `“${baseName(file.path)}” has unsaved edits`, body: "Save them, then rename it.", timeout: 5000 });
      return;
    }
    this.overlayKeys = keys;
    askName(kind, file);
  }

  /** @param {File} file */
  askTrash(file) {
    this.overlayKeys = this.focus.is_focused();
    ask({
      title: `Move “${baseName(file.path)}” to the Trash?`, verb: "Move to Trash",
      detail: file.dir ? "This takes the folder and all that is in it. You can put it back from the Trash." : "You can put it back from the Trash.",
      ends: hasEdits(file) ? [{ line: file.dir ? "A file in it has unsaved edits" : "It has unsaved edits", busy: true, terminal: "" }] : [],
      command: { name: `workbench-files.trash-now:${JSON.stringify(file)}` },
    });
  }

  /** @param {Made} made @param {AsyncContext} cx */
  async made({ kind, file, to }, cx) {
    const { on, space, place } = file;
    const old = kind === "rename" && to !== file.path ? panes().filter(p => p.mod === EDITOR && p.name && within(place, keyPath(p.name)) && p.name === fileKey(keyPath(p.name), on)) : [];
    if (this.context.cwd && !this.context.on && within(this.context.cwd, to)) await this.reveal(to.slice(under(this.context.cwd, "").length), cx, true);
    if (kind === "file") await openFile({ path: to, on, space }, cx);
    if (old.length) await this.follow(old, place, under(place.slice(0, place.lastIndexOf("/")), baseName(to)), cx);
  }

  /**
   * Opens the files of a renamed file or folder under the new name. An old tab closes only when the new one
   * is there and the person typed nothing in it since. The new one then takes its place and its pin,
   * and shows only if the old one does: the person can be in another tab, and type there.
   * @param {PaneInfo[]} old @param {string} from @param {string} to @param {AsyncContext} cx
   */
  async follow(old, from, to, cx) {
    for (const { pane, name, tab } of old) {
      const open = () => panes().some(p => p.pane === pane); // the person can close it at any time
      if (!open()) continue;
      const path = to + keyPath(name).slice(from.length), space = spaces().find(s => s.tabs.some(t => t.id === tab));
      await openFile({ path, space: space?.id, quiet: true }, cx);
      const next = panes().find(p => p.mod === EDITOR && p.name === fileKey(path))?.tab;
      if (!next || !open() || /** @type {Record<string, boolean>} */ (shared(DIRTY))?.[name]) continue;
      if (panes().every(p => p.tab !== tab || p.pane === pane)) {
        const { [tab]: pin, ...pins } = /** @type {Record<string, boolean>} */ (shared(PINNED)) ?? {};
        if (pin) setShared(PINNED, { ...pins, [next]: true });
        replaceTab(tab);
        run("tab.move", { id: next, index: spaces().flatMap(s => s.tabs).find(t => t.id === tab).index });
        if (spaces().find(s => s.active)?.tabs.some(t => t.active && t.id === tab)) run("tab.select", { id: next });
      }
      run("pane.close", { pane });
    }
  }

  /** @param {string} text @param {AsyncContext} cx */
  copy(text, cx) {
    cx.write_to_clipboard(text);
    notify({ title: "Path copied", body: text, level: "success", timeout: 2500 });
  }

  /** @param {Context} cx */
  foldAll(cx) {
    this.fold();
    this.scroll.scroll_to_item(0);
    cx.notify();
  }

  /** Shows the file of the active tab in the tree. The keyboard stays where it is. @param {AsyncContext} cx @returns {Promise<void>} */
  async revealShown(cx) {
    const { context } = this, file = this.shownFile();
    if (!file) return void notify({ title: "No open file to show in Files", body: "Go to the tab of a file first.", timeout: 4000 });
    await this.listed(context, cx);
    if (!this.current(context)) return;
    this.rows = this.allRows();
    const at = this.shownRow(file), top = this.reals.get("") ?? context.cwd;
    // Below a link, only an open row says where the file is.
    const path = at >= 0 ? this.rows[at].path : top && within(top, file) ? file.slice(under(top, "").length) : "";
    if (!path) return void notify({ title: "This file is not in the folder of Files", body: context.cwd ?? "", timeout: 4000 });
    if (!await this.reveal(path, cx) && this.current(context)) notify({ title: "Files does not list this file", body: "Its folder has too many entries, or it is no longer there.", timeout: 4000 });
  }

  /** Waits for the first list of a panel that just opened. @param {Visit} context @param {AsyncContext} cx */
  async listed(context, cx) {
    for (let i = 0; i < 250 && this.current(context) && !this.entries.has("") && !this.error; i++) await cx.sleep(20);
  }

  /** Opens the folders above a path and goes to its row. `fresh`: list them again. @param {string} path @param {AsyncContext} cx @param {boolean} [fresh] @returns {Promise<boolean>} whether it has a row */
  async reveal(path, cx, fresh = false) {
    const { context, filter } = this, names = path.split("/");
    // The filter could hide the row.
    if (filter.typing) filter.hide(cx);
    else if (filter.open) {
      filter.open = false;
      filter.input.set_value("");
    }
    if (fresh) await this.loadFolder("", context);
    for (let i = 1; i < names.length && this.current(context); i++) {
      const folder = names.slice(0, i).join("/"), known = this.entries.has(folder);
      await this.unfold(folder, context, cx);
      if (fresh && known) await this.loadFolder(folder, context);
    }
    if (!this.current(context)) return false;
    this.rows = this.visibleRows();
    const at = this.rows.findIndex(row => holds(row, path));
    if (at >= 0) {
      this.cursor = this.rows[at].path;
      this.scroll.scroll_to_item(at, "center");
    }
    cx.notify();
    return at >= 0;
  }

  // The words of the filter changed: go to the first row that has them.
  chooseFound() {
    if (!this.filter.query()) return;
    this.rows = this.visibleRows();
    const at = this.rows.findIndex(row => this.filter.matches(row.label));
    this.keyboard = true;
    this.cursor = this.rows[at]?.path ?? "";
    if (at >= 0) this.scroll.scroll_to_item(at);
  }

  hasKeyboard() {
    return Boolean(this.focus?.is_focused() || this.filter.typing);
  }

  /** The keys of the list, and of the filter's field. @param {KeyEvent} e @param {Context} cx */
  anyKey(e, cx) {
    this.overlayKeys = null;
    const used = this.filter.key(e, Boolean(this.focus?.is_focused()), cx);
    if (used === "done") cx.stop_propagation();
    else if (!used) this.keyPressed(e, cx);
  }

  // As in VS Code: ← folds or goes to the folder above, → unfolds or goes in.
  // Enter opens a file to stay, and Space opens a preview.
  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { rows } = this, at = this.cursorRow(), row = rows[at];
    if (["menu", "shift-f10"].includes(e.keystroke) && (row || this.hasList())) {
      this.keyboard = true;
      this.openMenu(row ? this.fileOf(row) : this.rootFile(), true);
      cx.stop_propagation();
      return this.moveTo(at, cx);
    }
    if (!row) return;
    const open = row.dir && this.folders.has(row.path);
    const page = Math.max(1, Math.floor(this.scroll.viewport_size().height / ROW) - 1);
    let next = at;
    switch (e.keystroke) {
      case "up": next = Math.max(0, at - 1); break;
      case "down": next = Math.min(rows.length - 1, at + 1); break;
      case "pageup": next = Math.max(0, at - page); break;
      case "pagedown": next = Math.min(rows.length - 1, at + page); break;
      case "home": next = 0; break;
      case "end": next = rows.length - 1; break;
      case "left":
        if (open) this.toggle(row.path, cx);
        else if (row.depth) next = rows.findLastIndex(({ depth }, i) => i < at && depth < row.depth);
        break;
      case "right":
        if (row.dir && !open) this.toggle(row.path, cx);
        else if (rows[at + 1]?.depth > row.depth) next++;
        break;
      case "enter": if (!e.is_held) this.activate(row, cx); break;
      case "space": if (!e.is_held) this.activate(row, cx, { preview: true }); break;
      case "cmd-enter": case "ctrl-enter": if (!e.is_held && !row.dir) this.activate(row, cx, { beside: true }); break;
      default: return;
    }
    cx.stop_propagation(); // else the list scrolls too
    this.moveTo(next, cx);
  }

  // A click leaves the keyboard in the terminal, as in Spaces. GPUI moves it
  // to the panel, so give it back once the press is over.
  /** @param {Context} cx */
  pointerPressed(cx) {
    this.keyboard = false;
    cx.timer.after(0, () => { if (this.focus?.is_focused()) giveKeyboardBack(); });
  }

  // Herdr does not say when the keyboard leaves, and then the ring must go.
  /** @param {Context} cx */
  watchRing(cx) {
    if (this.watching) return;
    this.watching = true;
    cx.timer.after(80, cx => {
      this.watching = false;
      if (this.keyboard && this.hasKeyboard()) this.watchRing(cx);
      else cx.notify();
    });
  }

  /** @param {Row} row @param {Context} cx @param {{ preview?: boolean, beside?: boolean }} [look] */
  activate({ dir, gone, path }, cx, look = {}) {
    const { cwd, on, space } = this.context;
    if (dir) this.toggle(path, cx);
    else if (!gone) cx.spawn(cx => openFile({ path: under(cwd, path), on, space, ...look }, cx));
  }

  // The list draws only the rows on screen, and takes the clicks for them.
  /** @param {Row} row @param {Look} look @param {boolean} selected @param {boolean} current @param {Color | null} ring */
  row({ depth, dir, gone, path, label, state }, look, selected, current, ring) {
    const text = selected ? look.selectedText : look.text, color = state ? look[state] : text;
    const open = this.folders.has(path), icon = dir ? null : fileIcon(baseName(path), look === DARK);
    const full = under(this.context.cwd, path);
    const about = [path.replace(/[\r\n\t]/g, " "), state && (dir ? FOLDER_STATE : FILE_STATE)[state]].filter(Boolean).join(" · ");
    return div().relative().w_full().h(ROW).px(INSET)
      .child(h_flex().id(`file-${path}`).role("tree_item").aria_level(depth + 1).aria_selected(selected).accessibility_label(dir ? `${about}, ${open ? "open" : "closed"}` : about).tooltip(about)
        .when(current, el => el.aria_active_descendant())
        .size_full().rounded(4).border_1().border_color((current && ring) || "#00000000").pl(INDENT + depth * INDENT - RING).pr((path === this.hovered ? ACTION + 6 : 8) - RING).items_center()
        .when(selected, el => el.bg(look.selected))
        .when(!selected, el => el.hover(s => s.bg(look.hover)))
        .when(dir || !gone, el => el.cursor_pointer())
        .when(!gone && !CONTROL.test(full), el => el.drag_paths([full], { on: this.context.on }))
        .child(dir
          ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(BOX).ml(3).mr(-3).flex_none().text_color(text)
          // The glyph is 1.5 times the text and hangs 1 px over each side of its box.
          : svg(icon.path).size(BOX + 2).mx(-1).flex_none().text_color(icon.color))
        .child(div().flex_1().min_w(0).ml(GAP).truncate().text_color(color).when(gone, el => el.line_through()).child(label))
        .when(Boolean(state) && state !== "I", el => el.child(dir
          ? div().size(6).ml(GAP).flex_none().rounded(3).opacity(0.4).bg(color)
          : div().ml(GAP).flex_none().text_size(11).font_semibold().text_color(color).child(state))))
      // One guide line for each open folder above.
      .children(Array.from({ length: depth }, (_, i) => div().absolute().left(INSET + BOX + i * INDENT).top(0).w(1).h(ROW).bg(look.guide)));
  }

  // A row of a virtual list cannot have a handler, so the button of the row under the pointer is drawn over the list, as in Changes.
  /** @param {MouseMoveEvent} e @param {Context} cx */
  pointerMoved({ local_position: at, bounds }, cx) {
    const zoom = Number(settings().zoom) || 1, over = at && bounds && at.x >= 0 && at.y >= 0 && at.x < bounds.width && at.y < bounds.height;
    const hovered = over ? this.rows[Math.floor((at.y / zoom + this.scroll.offset().y) / ROW)]?.path ?? null : null;
    if (hovered === this.hovered) return;
    this.hovered = hovered;
    cx.notify();
  }

  /** The menu of a right-click, for a click on the row under the pointer. @param {Record<string, Color>} t @returns {Element | null} */
  rowButton(t) {
    const at = this.rows.findIndex(row => row.path === this.hovered), row = this.rows[at];
    if (!row) return null;
    const said = `Actions for ${baseName(row.path).replace(CONTROL, " ")}`;
    // Shift F10 opens the same menu, so Tab need not stop at a button that comes and goes.
    return Button.new("files-row-menu").tab_stop(false).absolute().right(INSET + 2).top(at * ROW + (ROW - ACTION) / 2 - this.scroll.offset().y).flex().items_center().justify_center().size(ACTION).rounded(5)
      .cursor_pointer().text_color(t.foreground).tooltip(said).accessibility_label(said).hover(s => s.bg(t.hover)).focus(s => s.bg(t.selected))
      .on_mouse_down("left", (_e, cx) => { this.pointer = true; this.pointerPressed(cx); cx.stop_propagation(); }) // the row below must not get the click
      .on_click(() => {
        this.cursor = row.path;
        this.openMenu(this.fileOf(row), this.byKeyboard());
      }).child(svg(spacesIcon("ellipsis")).size(13).flex_none());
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

  allRows() {
    return this.tree("", this.reals.get("") ?? this.context.cwd, false, 0, []);
  }

  /** The rows that the filter leaves: each match and the folders above it. */
  visibleRows() {
    const rows = this.allRows();
    if (!this.filter.query()) return rows;
    let above = 0;
    return rows.reverse().filter(row => {
      const keep = row.depth < above || this.filter.matches(row.label);
      if (keep) above = row.depth;
      return keep;
    }).reverse();
  }

  /** The folder's name, the message below the rows and the notes on the limit and on Git. @param {Row[]} rows */
  texts(rows) {
    const root = this.context.cwd, nothing = this.filter.query() ? `${this.filter.nothing()} It looks only in open folders.` : "No files";
    return [
      root?.split(/[\\/]/).pop() ?? "",
      this.error || (rows.length ? "" : this.loading ? "Loading files…" : root ? nothing : "No folder"),
      this.limited || rows.length >= TOTAL ? "File list limited to 500 entries per folder and 5,000 total" : "",
      this.unread,
    ];
  }

  /** What the tree shows without rows. It has the ring of the keyboard, and the way to a first file. @param {string} message @param {Record<string, Color>} t @param {Color | null} ring */
  emptyList(message, t, ring) {
    return v_flex().size_full().p(8 - RING).gap(8).items_start().rounded(4).border_1().border_color(ring ?? "#00000000").text_size(12).text_color(t.dim).child(message)
      .when(!this.context.on && !this.filter.query(), el => el.child(Button.new("files-new").flex().flex_none().items_center().h(26).px(10).rounded(6).border_1().border_color(t.border)
        .text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover)).focus(s => s.border_color(t.accent)).accessibility_label("New file…")
        .on_mouse_down("left", () => { this.pointer = true; })
        .on_click(() => this.askName("file", this.rootFile(), this.byKeyboard())).child("New file…")));
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.menu) return this.menu.render();
    if (this.dialog) return this.dialog.render();
    if (this.key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = /** @type {Record<string, Color>} */ (theme());
    const bare = props()?.bare === true;
    const rows = this.rows = this.visibleRows(), [name, message, limit, unread] = this.drawn = this.texts(rows);
    const look = settings().dark ? DARK : LIGHT, shown = this.shownFile(), current = this.cursorRow();
    const ring = this.keyboard && this.hasKeyboard() ? t.accent : null;
    if (ring) this.watchRing(cx);
    const listed = this.hasList(), empty = !rows.length && listed, action = this.rowButton(t);
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(12)
      // After a press that ended outside its button, a key such as Tab comes before the next click from the keyboard.
      .on_key_up(() => { this.pointer = false; })
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child(name))
        .child(h_flex().flex_none().gap(2)
          .when(listed, el => el.child(Button.new("files-menu").flex().flex_none().items_center().justify_center().size(22).rounded(5).cursor_pointer().text_color(t.muted)
            .tooltip("Folder actions").accessibility_label("Folder actions").hover(s => s.bg(t.hover)).focus(s => s.bg(t.selected))
            .on_mouse_down("left", () => { this.pointer = true; })
            .on_click(() => this.openMenu(this.rootFile(), this.byKeyboard())).child(svg(spacesIcon("ellipsis")).size(13).flex_none())))
          .child(Button.new("files-fold").flex().flex_none().items_center().justify_center().size(22).rounded(5).cursor_pointer().text_color(t.muted)
            .tooltip("Close all folders").accessibility_label("Close all folders").hover(s => s.bg(t.hover)).focus(s => s.bg(t.selected))
            .on_click((_e, cx) => this.foldAll(cx)).child(svg("mods/workspace-chrome/minus.svg").size(13).flex_none()))
          .child(this.filter.button(t))))
      .when(this.filter.open, el => el.child(div().id("files-filter").flex_none().pt(bare ? 0 : 8).on_key_down((e, cx) => this.anyKey(e, cx)).child(this.filter.field(t))))
      .when(rows.length > 0 || empty, el => el.child(div().id("files-tree").role("tree").accessibility_label("Files. Shift F10 opens the menu of a row").relative().flex_1().min_h(0).overflow_hidden()
        .when(Boolean(this.focus), el => el.track_focus(this.focus)).tab_index(0)
        .on_key_down((e, cx) => this.anyKey(e, cx))
        .on_window_mouse_move((e, cx) => this.pointerMoved(e, cx))
        .on_scroll_wheel((_e, cx) => { if (this.hovered !== null) { this.hovered = null; cx.notify(); } })
        // The key down for Tab into this panel went to the previous view.
        .on_key_up((e, cx) => { if (e.keystroke === "tab" || e.keystroke === "shift-tab") this.moveTo(this.cursorRow(), cx); })
        .on_mouse_down("left", (e, cx) => {
          this.overlayKeys = null;
          // As in VS Code, a double-click keeps the file open and Option opens it to the side.
          this.press = { beside: Boolean(e.modifiers?.alt), preview: !(e.click_count > 1) };
          this.pointerPressed(cx);
        })
        .on_mouse_down("right", (_e, cx) => {
          this.pointerPressed(cx);
          if (empty) this.openMenu(this.rootFile(), false);
        })
        .when(empty, el => el.child(this.emptyList(message, t, ring)))
        .when(!empty, el => el.child(v_virtual_list("files-rows", rows.length, ROW, i => rows[i].path, ({ start, end }) =>
          rows.slice(start, end).map((row, i) => this.row(row, look, !row.dir && row.real === shown, start + i === current, ring)))
          .size_full().track_scroll(this.scroll)
          .on_item_click((path, cx) => {
            const row = this.rows.find(row => row.path === path);
            if (!row) return;
            this.cursor = path;
            this.activate(row, cx, this.press);
          })
          .on_item_secondary_click(path => {
            const row = this.rows.find(row => row.path === path);
            if (!row) return;
            this.cursor = path;
            this.openMenu(this.fileOf(row), false);
          })))
        .when(Boolean(action) && !empty, el => el.child(action))
        .child(Scrollbar.vertical("files-rows").viewport_from_layout().absolute().inset_0())))
      .when(Boolean(message) && !empty, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(message)))
      .when(Boolean(limit), el => el.child(div().flex_none().p(8).text_size(11).text_color(t.dim).child(limit)))
      .when(Boolean(unread), el => el.child(div().flex_none().p(8).text_size(11).text_color(t.muted).child(unread)));
  }
}
