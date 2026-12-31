// The Git panel, whose ID is still `changes`: from Herdr 0.1.21's changes mod, under the Apache License
// 2.0 in LICENSE. A file's tab keeps the last terminal's folder, so a commit
// goes to the repository of that folder, and the letters are those of the Explorer.
// shared/git/checkout/refresh.js has the Git scan, the folder watch and the refresh times, which
// both panels share. A refresh redraws only for a visible change, and the list
// of files draws only the rows on screen. The groups, the buttons and the
// menu of a row, the keyboard, the questions, the history, the tab for a diff, the
// branch, its pull request and the notice of an old list are not Herdr's. git/commands.js has what runs in Git.
// This view has the state of the panel, its keys and its commands. The other modules draw its parts.
import { View } from "gpui-kit";
import { ScrollHandle, VirtualListScrollHandle, v_flex } from "gpui-base";
import { checking, exec, nextCommand, openOverlay, props, settings, theme } from "herdr";
import { copyText } from "../../shared/window/copy.js";
import { errorMessage } from "../../shared/errors.js";
import { pause, refreshDue } from "../../shared/git/checkout/refresh.js";
import { location as place, shownTerminal } from "../../shared/sessions/live/last-terminal.js";
import { Dropdown } from "../../shared/ui/controls/dropdown.js";
import { giveKeyboardBack, RingWatch } from "../../shared/ui/lists/focus.js";
import { PANEL_ROW, TEXT } from "../../shared/ui/look.js";
import { PopupMenu, menuSize } from "../../shared/ui/layout/menu.js";
import { baseName } from "../../shared/window/files/open.js";
import { MOD, agentsIn, flat } from "./ask.js";
import { DiffTab, openDiff } from "./diff/tab.js";
import { COMMIT, CommitForm, FIELD_KEYS } from "./view/form.js";
import { stage, stageAll, unstage, unstageAll } from "./git/commands.js";
import { HEADER, History, MORE, commitStop } from "./view/history.js";
import { FileList } from "./view/list.js";
import { fileItems } from "./view/menu.js";
import { actionNote, agentsNote, lastLine } from "./view/notes.js";
import { branchPart, emptyPart, failurePart, filesPart, titleRow } from "./view/parts.js";
import { Preview } from "./diff/preview.js";
import { PullRequest } from "./view/pull.js";
import { Questions, quoted } from "./questions.js";
import { readCheckout } from "./git/read.js";
import { backRow, repoList } from "./git/repos.js";
import { askSidebar } from "./sidebar.js";
import { Writes, failureNote } from "./git/writes.js";

/** @import { Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Conflict, GitOp } from "../../shared/git/menu.js" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Branch } from "./view/branch.js" */
/** @import { Target } from "./diff/tab.js" */
/** @import { At, Commit } from "./git/commands.js" */
/** @import { File as MenuFile } from "./view/menu.js" */
/** @import { Repo } from "./git/repos.js" */
/** @import { Changed, File } from "./git/status.js" */
/** @import { Step } from "./git/writes.js" */
/** `above` is the folder of the terminal, if the user opened a repository below it. @typedef {{ cwd: string | null, on: string | null, above?: string, name?: string }} Location */
/** One stay in a folder. `taken`: the rows that go to the other group. @typedef {import("../../shared/git/checkout/refresh.js").Visit & { key: string, taken: Set<string>, lastStatus?: number, filesOnly?: boolean, staged?: string | null, reload?: boolean }} Visit */
/** What the panel draws of the data that a refresh can change. @typedef {ReturnType<Changes["look"]>} Look */


export default class Changes extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {{ part?: string, menu?: MenuFile }} */
    const { part, menu } = props() ?? {};
    if (part === "diff") {
      this.diff = new DiffTab(cx);
      return;
    }
    if (menu) {
      this.menu = new PopupMenu(cx, () => fileItems(menu));
      return;
    }
    // What Git said at the last good look
    /** @type {Visit | null} */
    this.context = null;
    /** @type {string | null} */
    this.root = null;
    /** @type {string | null} */
    this.on = null;
    this.leaveCheckout();
    // What the user does
    this.cursorAt = 0; // the number of the cursor, for when it goes away
    this.keyboard = false; // the keyboard moved last, not the pointer: only then the cursor has a ring
    this.ringWatch = new RingWatch();
    this.pressed = false; // the pointer went down on a button, so the click must leave the keyboard where it was
    /** Where the keyboard was when an overlay opened. @type {"list" | "field" | "elsewhere" | null} */
    this.asked = null;
    /** The repository below a folder that the user opened, by folder. @type {Map<string, { path: string, name: string }>} */
    this.opened = new Map();
    this.loading = false;
    /** The px for the list and the preview, after the first draw. @type {number} */
    this.room = 0;
    this.menuKeys = false; // the keyboard opened the menu of the branch
    /** @type {Partial<Look>} */
    this.drawn = {};
    // Its parts
    this.handle = cx.focus_handle();
    this.retry = cx.focus_handle();
    this.list = new FileList(this);
    this.preview = new Preview();
    this.form = new CommitForm(this);
    this.writes = new Writes(this);
    this.questions = new Questions(this);
    this.history = new History();
    this.pull = new PullRequest(this, cx);
    this.actions = new Dropdown(cx, { placeholder: "", closed: () => { if (this.menuKeys) this.takeKeyboard(); else giveKeyboardBack(); } });
    this.repoScroll = VirtualListScrollHandle.new();
    this.noteScroll = ScrollHandle.new();
    if (!checking()) {
      cx.bind_keys(FIELD_KEYS);
      cx.spawn(async (cx) => {
        for (;;) this.command(await nextCommand(), cx);
      });
    }
    this.refresh(cx);
    cx.timer.every(500, (cx) => { this.refreshIfDue(cx); this.followPull(cx); });
  }

  close() {
    this.context?.watch?.cancel();
    this.diff?.close();
    this.actions?.release();
  }

  // ---- The checkout ----

  /** Forgets what the panel knows of a checkout. */
  leaveCheckout() {
    this.form?.leave();
    this.root = null;
    /** @type {File[]} */
    this.files = [];
    this.total = 0;
    /** @type {Changed["totals"]} */
    this.totals = {};
    /** @type {Branch | null} */
    this.branch = null;
    /** The merge or the rebase that waits. @type {Conflict["op"] | null} */
    this.stopped = null;
    /** Outside a repository, those below the folder. @type {{ repos: Repo[], more: number } | null} */
    this.repos = null;
    /** The folder is in no repository and has none below it. */
    this.outside = false;
    /** The key of the file in the preview. @type {string | null} */
    this.open = null;
    /** Why the last look failed. @type {string | null} */
    this.error = null;
    this.preview?.set();
  }

  /** The folder that the panel works in: that of the last terminal, or the repository that the user opened below it. @returns {Location} */
  location() {
    const { cwd, on } = place(), repo = this.opened.get(JSON.stringify([on, cwd]));
    return repo ? { cwd: repo.path, on, above: cwd, name: repo.name } : { cwd, on };
  }

  key() {
    return JSON.stringify(this.location());
  }

  /** @param {string} path @param {Context} cx */
  openRepo(path, cx) {
    const { cwd, on, above } = this.location(), repo = !above && this.repos?.repos.find((repo) => repo.path === path);
    if (!repo) return;
    this.opened.set(JSON.stringify([on, cwd]), { path, name: repo.name });
    this.cursor = "";
    this.cursorAt = 0;
    this.refresh(cx);
    cx.notify();
  }

  /** Back to the list, with the cursor on the repository that was open. `note` says why, if the user did not ask. @param {Context} cx @param {string | null} [note] */
  closeRepo(cx, note = null) {
    const { cwd, on, above } = this.location();
    if (!above) return;
    this.opened.delete(JSON.stringify([on, above]));
    this.cursor = cwd;
    this.cursorAt = 0;
    this.refresh(cx);
    this.note = note;
    cx.notify();
  }

  /** The checkout, for git/commands.js. @returns {At} */
  at() {
    return { exec, root: this.root, on: this.on };
  }

  /** The checkout as a key, or "" before the panel knows it. Two folders of a visit can have the same one. */
  checkout() {
    return this.root ? JSON.stringify([this.on, this.root]) : "";
  }

  /** One visit to a folder: results from an earlier visit to the same folder are stale too. @param {Visit} context */
  current(context) {
    return this.context === context && this.key() === context?.key;
  }

  /** What runs in this checkout, also from an earlier visit. Another checkout does not wait for it. */
  get doing() {
    return this.writes.running.get(this.checkout())?.what ?? "";
  }

  get busy() {
    return Boolean(this.doing);
  }

  /** The agents that work or wait in this checkout. @param {boolean} [all] also the ones without a pane */
  agents(all = true) {
    const { cwd, above } = this.location();
    return agentsIn({ root: this.root, on: this.on, cwd, above }, all);
  }

  // ---- Commands ----

  /** @param {string} name @param {Context} cx */
  command(name, cx) {
    if (name === "refresh") this.refresh(cx, true); // from the diff's tab
    else if (name === "focus") {
      // A question that closes sends this too. Then the keyboard goes back to where it was.
      const before = this.asked;
      this.asked = null;
      if (before === "field") this.form.input.focus();
      else if (before !== "elsewhere") {
        this.handle.focus();
        this.moveTo(this.cursorIndex(), cx);
      }
    } else if (name.startsWith("row:")) this.chosen(JSON.parse(name.slice(4)), cx);
    else {
      this.note = this.questions.open.answer(name, cx) || this.note;
      cx.notify();
    }
  }

  /** What the user chose in the menu of a row. The list can be another one by now. @param {{ act: string, checkout: string, key: string, path: string }} choice @param {Context} cx */
  chosen({ act, checkout, key, path }, cx) {
    if (act === "copy") return copyText(cx, "path", path);
    const file = this.fileOf(key);
    if (!file || checkout !== this.checkout() || !this.current(this.context)) this.note = "The list changed, so nothing happened.";
    else if (act === "stage") this.toggleStaged(file, cx);
    else if (act === "discard") this.questions.discard(file, cx);
    else this.openFile(file, cx);
    cx.notify();
  }

  /** `keys`: the keyboard asks for it, and gets the list back. After a right-click it stays where it was. @param {Pick<File, "key" | "group" | "path" | "status">} file @param {boolean} keys */
  openMenu({ key, group, path, status: letter }, keys) {
    // A staged file can be gone from the folder.
    const status = this.files.some((file) => file.group === "changes" && file.path === path && file.status === "D") ? "D" : letter;
    const { space } = place(), menu = { path: `${this.root}/${path}`, on: this.on, space, checkout: this.checkout(), key, group, status };
    this.asked = keys ? "list" : "elsewhere";
    openOverlay({ mod: MOD, kind: "popup", ...menuSize(fileItems(menu)), props: { menu } });
  }

  /** What the overlay of a question gives back when it closes. */
  overlayOpens() {
    this.asked = this.form.typing ? "field" : this.handle.is_focused() ? "list" : "elsewhere";
  }

  // ---- The looks at Git ----

  /** @param {Context} cx */
  refreshIfDue(cx) {
    if (refreshDue(this, "changes")) this.refresh(cx);
  }

  /** The checkout whose pull request shows, or null. */
  pullCheckout() {
    return this.root && this.branch?.branch && this.current(this.context) ? { root: this.root, ref: `refs/heads/${this.branch.branch}`, on: this.on, git: this.branch, at: this.context.lastStatus } : null;
  }

  /** Another panel can have read it, so compare the answer too. @param {Context} cx */
  followPull(cx) {
    const checkout = this.pullCheckout();
    this.pull.follow(checkout, cx);
    const shown = this.pull.shown(checkout);
    if (shown === (this.drawn.pull ?? null) && !this.pull.losesKeyboard(checkout)) return;
    if (!this.pull.visible()) return;
    this.keepKeyboard();
    cx.notify();
  }

  /** The button that has the keyboard can go away with its pull request or with a failure, and GPUI would drop the keyboard. */
  keepKeyboard() {
    if (this.pull.losesKeyboard(this.pullCheckout()) || this.retry.is_focused() && !this.error) this.takeKeyboard();
  }

  /** @param {Context} cx @param {boolean} [force] */
  refresh(cx, force = false) {
    const { cwd, on } = this.location(), next = this.key(), visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.cancel();
      this.context = { key: next, on, dirtyAt: 0, taken: new Set() };
      this.leaveCheckout();
      this.history.clear();
      this.questions.open.pending = null;
      this.list.hovered = null;
      this.actions.open = ""; // its menu is of the other checkout
      this.note = null;
      this.closed = false; // the user closed the preview
      this.loading = false;
    }
    this.form.dropCommitted();
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const { context } = this, now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    // A write may finish during the first read of a return visit. Keep actions
    // disabled until a second read has seen the completed write.
    if (this.loading && force) context.reload = true;
    if (this.loading || this.busy) return;
    if (force || (context.catchUp && !context.dirtyAt)) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: force || visiting || context.catchUp,
      allowInactive: force || visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        await readCheckout(this, request, cx);
      } catch (e) {
        if (this.current(context)) this.error = errorMessage(e);
      } finally {
        if (this.context === context) {
          this.loading = false;
          pause(context);
          if (context.reload) {
            context.reload = false;
            this.refresh(cx, true);
          }
        }
        this.keepKeyboard();
        if (this.changed()) cx.notify();
      }
    });
  }

  /** A good look, then the preview and the history. @param {string} root @param {string | null} on @param {Changed} changed @param {{ stopped: Conflict["op"] | null, branch: Branch | null }} more */
  async found(root, on, { files, total, totals }, { stopped, branch }) {
    const { context } = this, entering = root !== this.root || on !== this.on;
    // Removing a nested .git can change the root without a visit to another folder.
    if (entering && this.root) this.form.leave();
    if (files.length !== this.files.length || files.some((file, i) => file.key !== this.files[i].key)) this.list.hovered = null; // another row can be under the pointer
    Object.assign(this, { root, on, files, total, totals, stopped, branch, repos: null, outside: false, error: null });
    if (entering) this.form.enter();
    this.pull.looked(this.pullCheckout(), branch);
    const notice = this.writes.earlier(entering);
    if (notice) {
      this.showNote(notice.note);
      if (notice.message && !this.form.message) this.form.set(notice.message);
    }
    if (!this.busy) context.taken.clear();
    if (this.open && !this.fileOf(this.open)) {
      // A file that got staged or unstaged stays open.
      const path = this.open.slice(this.open.indexOf(":") + 1);
      this.open = files.find((file) => file.path === path)?.key ?? null;
      this.preview.set();
    }
    // The first file's diff shows until you pick another.
    if (!this.open && !this.closed && files.length) this.open = files[0].key;
    await this.loadPreview();
    await this.history.load(this.at(), () => this.current(context));
  }

  async loadPreview() {
    const { open, context } = this, file = this.fileOf(open);
    if (file) await this.preview.load(this.at(), file, () => this.current(context) && this.fileOf(this.open) === file);
  }

  look() {
    const failed = this.error ?? "", conflict = Boolean(this.totals.conflicts);
    return {
      root: this.root, staged: this.preview.mismatch ? null : this.context?.staged,
      files: this.files, total: this.total, repos: JSON.stringify(this.repos), outside: this.outside, rows: this.preview.rows, said: this.preview.note, open: this.open, note: this.note, stopped: this.stopped,
      history: this.history.look(), branch: JSON.stringify(this.branch), pull: this.pull.shown(this.pullCheckout()),
      // The list of the last good look stays, but it can be old.
      failed, retrying: Boolean(failed && this.loading), first: this.loading && !this.root,
      // A merge can need its commit without a change, such as one that kept all of this side.
      enabled: Boolean(this.form.message.trim() && this.root && (this.files.length || this.stopped === "merge") && !conflict && !this.busy && !this.loading && !failed),
    };
  }

  /** Each redraw draws the whole window, and most refreshes find nothing new. */
  changed() {
    const { files, ...now } = this.look(), old = this.drawn, before = old.files ?? [];
    return /** @type {(keyof typeof now)[]} */ (Object.keys(now)).some((name) => now[name] !== old[name]) || files.length !== before.length
      || files.some((file, i) => /** @type {const} */ (["key", "status", "add", "del"]).some((name) => file[name] !== before[i][name]));
  }

  // ---- What the user does with a file ----

  /** @param {string | null} key */
  fileOf(key) {
    return this.files.find((file) => file.key === key);
  }

  /** Shows the diff of a file in the panel. The one that shows closes. @param {string} key @param {Context} cx */
  pick(key, cx) {
    this.cursor = key;
    this.cursorAt = this.files.findIndex((file) => file.key === key);
    this.open = this.open === key ? null : key;
    this.closed = !this.open;
    this.preview.set();
    this.clearNote();
    cx.spawn(async (cx) => {
      await this.loadPreview();
      cx.notify();
    });
    cx.notify();
  }

  /** @param {Pick<Target, "file" | "commit">} target @param {string} name */
  openTab(target, name) {
    const { space } = place(), { cwd, above } = this.location();
    if (space && this.root) openDiff(space, { root: this.root, on: this.on, cwd, ...above ? { above } : {}, ...target }, name);
  }

  /** Its row and its diff are also the chosen ones in the panel. @param {File} file @param {Context} cx */
  openFile({ key, group, path, status, fresh }, cx) {
    if (this.open !== key) this.pick(key, cx);
    this.openTab({ file: { group, path, status, fresh } }, `${flat(baseName(path))} (${group === "staged" ? "staged" : "diff"})`);
  }

  /** @param {Commit} commit */
  openCommit({ id, subject, author }) {
    this.openTab({ commit: { id, subject, author } }, `Commit ${id.slice(0, 7)}`);
  }

  /** @param {Context} cx @param {string} what follows “Cannot” @param {Step["run"]} run @param {{ waits?: boolean, message?: string }} [more] */
  write(cx, what, run, more) {
    this.writes.start(cx, what, run, more);
  }

  /** @param {string} note */
  showNote(note) {
    this.note = note;
    this.noteScroll.scroll_to_item(lastLine(note));
  }

  /** @param {string} what follows “Cannot” @param {unknown} error */
  fail(what, error) {
    this.showNote(failureNote(what, error));
  }

  /** The user acts, and has seen the note. */
  clearNote() {
    this.note = null;
    this.writes.notices.delete(this.checkout());
  }

  /** @param {File} file @param {Context} cx */
  toggleStaged(file, cx) {
    const staged = file.group === "staged";
    /** @param {Context} cx */
    const run = (cx) => {
      this.leave(file);
      this.write(cx, `${staged ? "unstage" : "stage"} ${quoted(file.path)}`, (at) => (staged ? unstage : stage)(at, file), { waits: true });
    };
    if (file.group === "conflicts") this.questions.resolve(file, run, cx);
    else run(cx);
  }

  /** The file goes to the other group, but the keyboard goes on in this one. Else a second Space would take it back. @param {File} file */
  leave({ key, group }) {
    const { taken } = this.context;
    taken.add(key);
    if (this.cursor !== key) return;
    const at = this.files.findIndex((file) => file.key === key);
    /** @param {File} file */
    const stays = (file) => file.group === group && !taken.has(file.key);
    const next = this.files.slice(at + 1).find(stays) ?? this.files.slice(0, at).findLast(stays);
    if (!next) return;
    this.cursor = next.key;
    this.cursorAt = this.files.indexOf(next);
  }

  /** @param {File["group"]} group @param {Context} cx */
  toggleAll(group, cx) {
    const staged = group === "staged";
    this.write(cx, `${staged ? "unstage" : "stage"} all files`, staged ? unstageAll : stageAll);
  }

  // ---- The commit, and what the sidebar does ----

  /** Cmd+Enter during a refresh waits for it, because then the button is off for a moment. @param {Context} cx */
  commitWhenLoaded(cx) {
    if (!this.loading) return this.commit(cx);
    const { context, form } = this, { message } = form, shown = this.drawn.files ? this.drawn : this.look();
    cx.spawn(async (cx) => {
      while (this.loading && this.context === context) await cx.sleep(25);
      if (this.context === context && form.message === message) this.commit(cx, shown);
    });
  }

  /** What a commit takes. */
  group() {
    return this.files.some((file) => file.group === "staged") ? "staged" : "changes";
  }

  /** @param {Context} cx @param {Partial<Look>} [shown] */
  commit(cx, shown = this.drawn) {
    const message = this.form.message.trim();
    if (!message || !this.root || this.busy || this.loading || this.error || !this.current(this.context)) return;
    // The preview can still be loading after the model has moved to a new selection.
    if (this.preview.mismatch || shown.files && (shown.root !== this.root || shown.staged !== this.context.staged || shown.branch !== JSON.stringify(this.branch))) {
      this.fail(COMMIT, Error("The checkout changed. Look at the changes again."));
      if (this.preview.mismatch) this.refresh(cx, true);
      return cx.notify();
    }
    if (!this.totals.conflicts) return this.questions.commit(message, this.group(), cx);
    this.fail("commit changes", Error("Resolve the conflicts first."));
    cx.notify();
  }

  /** The sidebar works on the folder of the last terminal, as this panel does. @param {GitOp} op @param {Context} cx */
  askSidebar(op, cx) {
    const { root, branch } = this;
    if (!root || this.busy || !branch || op === "conflicts" || !this.current(this.context)) return;
    if (op === "finish" && !branch.branch) return;
    this.clearNote();
    if (op === "finish" || op === "push" || op === "sync") this.pull.pushAsked(this.pullCheckout(), branch);
    const { above, cwd } = this.location(), folder = above ? { above, cwd } : {}, more = op === "finish" ? { ...folder, ...this.form.hand() } : { ...folder, op };
    cx.spawn((cx) => askSidebar(op === "finish" ? "finish" : "git", root, branch, cx, more));
    cx.notify();
  }

  // ---- The keyboard and the pointer ----

  /** The places for the arrow keys. */
  stops() {
    return this.repos ? this.repos.repos.map((repo) => repo.path) : [...this.files.map((file) => file.key), ...this.root ? this.history.stops() : []];
  }

  cursorIndex() {
    const stops = this.stops(), at = stops.indexOf(this.cursor);
    // What went away, such as the last file of a group, leaves its place to the next one.
    return at >= 0 ? at : Math.min(this.cursorAt, Math.max(0, (this.repos ? stops : this.files).length - 1));
  }

  /** @param {number} at @param {Context} cx */
  moveTo(at, cx) {
    const stop = this.stops()[at];
    this.keyboard = true;
    this.cursor = stop;
    this.cursorAt = at;
    if (this.repos) this.repoScroll.scroll_to_item(at);
    else if (this.files[at]) this.list.reveal(this.files[at]);
    else this.history.reveal(stop);
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    this.asked = null;
    if (!this.handle.is_focused()) return; // a button in the panel has the keyboard
    const at = this.cursorIndex(), stops = this.stops(), stop = stops[at], file = this.files[at];
    if (e.keystroke === "escape" && this.location().above) {
      this.keyboard = true;
      this.closeRepo(cx);
      return cx.stop_propagation();
    }
    if (!stops.length) return;
    const page = Math.max(1, Math.floor((this.repos ? this.repoScroll : this.list.scroll).viewport_size().height / PANEL_ROW) - 1), last = stops.length - 1;
    const to = { up: at - 1, down: at + 1, pageup: at - page, pagedown: at + page, home: 0, end: last }[e.keystroke];
    if (to !== undefined) this.moveTo(Math.max(0, Math.min(last, to)), cx);
    else if (!(this.repos ? this.repoKey(e, stop, cx) : file ? this.fileKey(e, file, at, cx) : this.historyKey(e, stop, cx))) return;
    this.keyboard = true;
    cx.stop_propagation(); // else the list scrolls too
  }

  /** Whether the key does something there. @param {KeyEvent} e @param {string} path @param {Context} cx */
  repoKey(e, path, cx) {
    if (!isPress(e)) return false;
    this.openRepo(path, cx);
    return true;
  }

  /** @param {KeyEvent} e @param {string} stop @param {Context} cx */
  historyKey(e, stop, cx) {
    if (stop === HEADER && (isPress(e) || e.keystroke === (this.history.open ? "left" : "right"))) this.toggleHistory(cx);
    else if (!isPress(e)) return false;
    else if (stop === MORE) this.showMore(cx);
    else this.openCommit(this.history.commits.find((commit) => commitStop(commit) === stop));
    return true;
  }

  /** @param {KeyEvent} e @param {File} file @param {number} at @param {Context} cx */
  fileKey(e, file, at, cx) {
    /** @type {Record<string, () => void>} */
    const keys = {
      "enter": () => this.openFile(file, cx),
      "space": () => { this.toggleStaged(file, cx); this.moveTo(this.cursorIndex(), cx); },
      "shift-space": () => this.toggleAll(file.group, cx),
      "backspace": () => this.questions.discard(file, cx),
      "menu": () => this.openMenu(file, true),
      "shift-f10": () => this.openMenu(file, true),
    };
    if (e.is_held || !Object.hasOwn(keys, e.keystroke)) return false;
    this.cursor = file.key;
    this.cursorAt = at;
    keys[e.keystroke]();
    return true;
  }

  /** @param {Context} cx */
  toggleHistory(cx) {
    this.history.open = !this.history.open;
    this.loadHistory(cx);
  }

  /** @param {Context} cx */
  showMore(cx) {
    this.history.grow();
    this.loadHistory(cx);
  }

  /** @param {Context} cx */
  loadHistory(cx) {
    const { context } = this;
    cx.notify();
    if (this.root) cx.spawn(async (cx) => {
      await this.history.load(this.at(), () => this.current(context));
      cx.notify();
    });
  }

  /** The list gets the keyboard, and shows it. */
  takeKeyboard() {
    this.handle.focus();
    this.keyboard = true;
  }

  /** A button whose click must leave the keyboard in the terminal. At the press, giving it back could cancel the click. @template {Element} E @param {E} button */
  fromPointer(button) {
    return button.on_mouse_down("left", () => { this.pressed = true; });
  }

  /** Call it at the click of such a button. Whether the pointer pressed it, and not the keyboard. */
  endPress() {
    const { pressed } = this;
    this.pressed = false;
    if (pressed) giveKeyboardBack();
    return pressed;
  }

  /** Call it at the click of such a button that goes away with what it does: GPUI would drop the keyboard. */
  leavesButton() {
    if (!this.endPress()) this.takeKeyboard();
  }

  /** A click leaves the keyboard in the terminal, as in the Explorer. @param {Context} cx */
  pointerPressed(cx) {
    this.keyboard = false;
    this.asked = null;
    cx.timer.after(0, () => { if (this.handle.is_focused()) giveKeyboardBack(); });
  }

  // ---- What it draws ----

  /** @param {Context} cx */
  render(cx) {
    if (this.diff) return this.diff.render(cx);
    if (this.menu) return this.menu.render();
    if (this.key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = /** @type {Theme} */ (theme()), look = this.drawn = this.look(), { files, failed, pull } = look, list = this.repos, { above, name } = this.location();
    const ring = this.keyboard && this.handle.is_focused() ? this.stops()[this.cursorIndex()] : "", staged = this.group() === "staged", conflicts = Boolean(this.totals.conflicts);
    if (ring) this.ringWatch.watch(() => this.keyboard && this.handle.is_focused(), cx);
    const working = this.root ? this.agents(false) : [];
    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      .on_key_down(() => { this.pressed = false; }) // that press ended outside the button
      .child(titleRow(this, t))
      .when(Boolean(above), (el) => el.child(backRow(name, above, t, (button) => this.fromPointer(button), (cx) => {
        this.leavesButton();
        this.closeRepo(cx);
      })))
      .when(Boolean(this.branch), (el) => el.child(branchPart(this, t)))
      .when(Boolean(pull), (el) => el.child(this.pull.draw(pull, this.branch, t)))
      .when(Boolean(failed), (el) => el.child(failurePart(this, look, t)))
      .child(v_flex().id("changes-body").flex_1().min_h(0).track_focus(this.handle).tab_index(0)
        .role("list").accessibility_label(list ? "Repositories in this folder. Enter opens the changes of one" : "Changed files. Space stages or unstages, Shift Space does it for the whole group, Enter opens the diff, Backspace discards, Shift F10 opens the menu")
        .on_key_down((e, cx) => this.keyPressed(e, cx))
        // The key down for Tab into this panel went to the previous view.
        .on_key_up((e, cx) => { if ((e.keystroke === "tab" || e.keystroke === "shift-tab") && this.handle.is_focused()) this.moveTo(this.cursorIndex(), cx); })
        .on_mouse_down("left", (_e, cx) => this.pointerPressed(cx))
        .on_mouse_down("right", (_e, cx) => {
          const { asked } = this; // the row came first, and its menu is open
          this.pointerPressed(cx);
          this.asked = asked;
        })
        .when(Boolean(list), (el) => el.children(repoList(list, t, { ring, scroll: this.repoScroll, open: (path, cx) => this.openRepo(path, cx) })))
        .when(!list, (el) => el.child(v_flex().id("changes-split").relative().flex_1().min_h(0).on_size_change(({ height }, cx) => this.measured(height, cx))
          .children(files.length ? filesPart(this, { ring, chosen: this.open }, t) : emptyPart(this, look, t))))
        .when(!list && Boolean(this.root), (el) => el.child(this.history.draw(t, {
          ring, off: this.busy, amendable: staged || this.form.message.trim() ? "" : "Stage files or write a message first",
          own: (button) => this.fromPointer(button), toggle: (cx) => this.toggleHistory(cx), load: (cx) => { this.leavesButton(); this.loadHistory(cx); }, more: (cx) => this.showMore(cx), open: (commit) => this.openCommit(commit),
          undo: (commit, cx) => this.questions.undo(commit, cx), amend: (commit, cx) => this.questions.amend(commit, cx),
        }))))
      .when(Boolean(this.note), (el) => el.child(actionNote(this.note, { scroll: this.noteScroll, own: (button) => this.fromPointer(button), close: (cx) => { this.leavesButton(); this.clearNote(); cx.notify(); } }, t)))
      .when(working.length > 0, (el) => el.child(agentsNote(working, Boolean(above), t)))
      // Outside a repository there is nothing to commit.
      .when(!list && !look.outside && Boolean(this.location().cwd), (el) => el.child(this.form.draw({
        enabled: look.enabled, staged, dialog: files.length > 0 && !conflicts && !this.stopped && !this.on && Boolean(this.branch?.branch) && Boolean(shownTerminal()),
        block: failed ? "Git cannot read the changes. Try again before you commit." : conflicts ? "Resolve the conflicts first." : "",
      }, t)));
  }

  /** @param {number} height in px of the window @param {Context} cx */
  measured(height, cx) {
    const room = height / (Number(settings().zoom) || 1);
    if (room === this.room) return;
    this.room = room;
    cx.notify();
  }
}

/** @param {KeyEvent} e */
const isPress = (e) => !e.is_held && ["enter", "space"].includes(e.keystroke);
