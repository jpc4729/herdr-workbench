// @ts-nocheck: Herdr ships this file without types.
// The Git panel, whose ID is still `changes`: from Herdr 0.1.21's changes mod, under the Apache License
// 2.0 in LICENSE. A file's tab keeps the last terminal's folder, so a commit
// goes to the repository of that folder, and the letters are those of the Explorer.
// refresh.js has the Git scan, the folder watch and the refresh times, which
// both panels share. A refresh redraws only for a visible change, and the list
// of files draws only the rows on screen. The two groups, the buttons and the
// menu of a row, the keyboard, the questions, the history, the tab for a diff, the
// branch, its pull request and the notice of an old list are not Herdr's. git.js has what runs in Git.
import { View, div, svg } from "gpui-kit";
import { Button, ScrollHandle, Scrollbar, Textarea, VirtualListScrollHandle, h_flex, v_flex, v_virtual_list } from "gpui-base";
import { checking, exec, nextCommand, notify, openOverlay, props, readTextFile, settings, theme } from "herdr";
import { giveKeyboardBack } from "../../shared/focus.js";
import { location as place, shownTerminal } from "../../shared/last-terminal.js";
import { MessageField } from "../../shared/message.js";
import { baseName, errorMessage } from "../../shared/open.js";
import { popupSize } from "../../shared/popup.js";
import { MENU_WIDTH, PopupMenu, menuHeight } from "../../shared/popup-menu.js";
import { pause, refreshDue, repoStatus, watchRepo } from "../../shared/refresh.js";
import { LETTER_COLORS, lineColor, splitStatus } from "../../shared/git-letters.js";
import { gitError } from "../../shared/git-state.js";
import { CONFIRM_TIME, MOD, agentCount, agentsIn, ask, flat } from "./ask.js";
import { askSidebar, branchRow, readBranch } from "./branch.js";
import { DiffTab, openDiff } from "./diff-tab.js";
import { addedLines, charWidth, countLines, cutLines, diffRows, drawRow, gutterWidth, measure, rowHeight } from "./diff.js";
import { CommitError, amend, commit, countArgs, discard, fileDiff, isMerging, messages, planDiscard, stage, stageAll, stagedNow, undo, unstage, unstageAll } from "./git.js";
import { bodyOf } from "./patch.js";
import { PullRequest } from "./pull.js";
import { HEADER, History, MORE, commitStop } from "./history.js";
import { fileItems } from "./menu.js";
import { backRow, repoList, reposBelow } from "./repos.js";

const LIMIT = 1500; // lines of the preview in the panel
const ROW = 22, PAD = 6;
const NOTE = 10, NOTE_LINE = 160, NOTE_HEIGHT = 160; // the last lines of an error, and the characters of each
const NO_REPO = 128, NO_REPO_TEXT = "Not a git repository"; // the exit code of Git outside a repository, and after some other fatal errors
const GROUPS = { staged: "Staged", changes: "Not staged" };
const ACTIONS = 68; // the room of the buttons of a row
const FIELD = "WorkbenchCommit"; // the key context of a message field that Up and Down can fill

/** The lines of an error as the panel shows it. The end of a long one says what went wrong. */
function shortNote(note) {
  const [title, ...lines] = note.split("\n");
  return [title, ...(lines.length > NOTE ? ["…"] : []), ...lines.slice(-NOTE).map((line) => line.length > NOTE_LINE ? `${line.slice(0, NOTE_LINE)}…` : line)];
}

export default class Changes extends View {
  init(_props, cx) {
    if (props()?.part === "diff") {
      this.diff = new DiffTab(cx);
      return;
    }
    if (props()?.menu) {
      this.menu = new PopupMenu(cx, () => fileItems(props().menu));
      return;
    }
    this.files = []; this.drawn = { files: [] }; this.lines = []; this.rows = []; this.size = measure([]); this.message = ""; this.handle = cx.focus_handle(); this.retry = cx.focus_handle(); this.retryPressed = false; this.branchPressed = false;
    this.scroll = VirtualListScrollHandle.new(); this.noteScroll = ScrollHandle.new();
    this.writes = new Map(); // what runs, by checkout: { what, waiting }
    this.failures = new Map(); // why the last write failed, by checkout, until the user acts there: { note, message, context }
    this.history = new History();
    this.branch = null; // of the last good look
    this.pull = new PullRequest(cx);
    this.repos = null; // outside a repository, those below the folder: { repos, more }
    this.opened = new Map(); // the one of them that the user opened, by folder: { path, name }
    this.repoScroll = VirtualListScrollHandle.new();
    this.cursor = ""; // where the arrow keys are: the key of a file, or a place in the history
    this.cursorAt = 0; // its number, for when it goes away
    this.keyboard = false; // the keyboard moved last, not the pointer: only then the cursor has a ring
    this.hovered = null; // the key of the file under the pointer
    this.recalled = null; // the earlier message in the field: { list, at, text }
    this.field = new MessageField({
      placeholder: "Commit message (⌘↵ commits)", rows: [1, 8],
      changed: (cx) => {
        const hadMessage = Boolean(this.message.trim()), recalls = this.recalls();
        this.message = this.input.value();
        if (hadMessage !== Boolean(this.message.trim()) || recalls !== this.recalls()) cx.notify();
      },
      send: (text, cx) => {
        this.setMessage(text);
        this.commitWhenLoaded(cx);
      },
      focus: (on, cx) => { this.typing = on; cx.notify(); },
    });
    this.input = this.field.input;
    if (!checking()) {
      // The field's own bindings take Up and Down before a key handler does.
      cx.bind_keys(["up", "down"].map((keystroke) => ({ keystroke, action: `${MOD}.${keystroke}`, context: `${FIELD} > Input` })));
      cx.spawn(async (cx) => {
        for (;;) this.command(await nextCommand(), cx);
      });
    }
    this.refresh(cx);
    cx.timer.every(500, cx => { this.refreshIfDue(cx); this.followPull(cx); });
  }

  close() {
    this.diff?.close();
  }

  /** The folder that the panel works in: that of the last terminal, or the repository that the user opened below it.
   * Then `above` is the terminal's folder. */
  location() {
    const { cwd, on } = place(), repo = this.opened.get(JSON.stringify([on, cwd]));
    return repo ? { cwd: repo.path, on, above: cwd, name: repo.name } : { cwd, on };
  }

  key() {
    return JSON.stringify(this.location());
  }

  openRepo(path, cx) {
    const { cwd, on, above } = this.location(), repo = !above && this.repos?.repos.find((repo) => repo.path === path);
    if (!repo) return;
    this.opened.set(JSON.stringify([on, cwd]), { path, name: repo.name });
    this.cursor = ""; this.cursorAt = 0;
    this.refresh(cx);
    cx.notify();
  }

  // Back to the list, with the cursor on the repository that was open. `note` says why, if the user did not ask.
  closeRepo(cx, note = null) {
    const { cwd, on, above } = this.location();
    if (!above) return;
    this.opened.delete(JSON.stringify([on, above]));
    this.cursor = cwd; this.cursorAt = 0;
    this.refresh(cx);
    this.note = note;
    cx.notify();
  }

  command(name, cx) {
    if (name === "refresh") this.refresh(cx, true); // from the diff's tab
    else if (name === "focus") {
      // A question that closes sends this too. Then the keyboard goes back to where it was.
      const before = this.asked;
      this.asked = null;
      if (before === "field") this.input.focus();
      else if (before !== "elsewhere") {
        this.handle.focus();
        this.moveTo(this.cursorIndex(), cx);
      }
    } else if (name === this.pending?.command) {
      const { act, until, context } = this.pending;
      this.pending = null;
      if (Date.now() > until || !this.current(context)) this.note = "The question expired. Nothing changed.";
      else act(cx);
      cx.notify();
    } else if (name.startsWith("row:")) this.chosen(JSON.parse(name.slice(4)), cx);
  }

  /** What the user chose in the menu of a row. The list can be another one by now. */
  chosen({ act, checkout, key: row, path }, cx) {
    if (act === "copy") {
      cx.write_to_clipboard(path);
      notify({ title: "Path copied", body: path, level: "success", timeout: 2500 });
      return;
    }
    const file = this.files.find((f) => f.key === row);
    if (!file || checkout !== this.checkout() || !this.current(this.context)) {
      this.note = "The list changed, so nothing happened.";
      cx.notify();
    } else if (act === "discard" && this.busy) {
      this.note = "Git still works on another change. Try again after it.";
      cx.notify();
    } else if (act === "stage") this.toggleStaged(file, cx);
    else if (act === "discard") this.askDiscard(file, cx);
    else this.openFile(file);
  }

  /** `keys`: the keyboard asks for it, and gets the list back. After a right-click it stays where it was. */
  openMenu({ key, group, path, status: letter }, keys) {
    // A staged file can be gone from the folder.
    const status = this.files.some((f) => f.key === `changes:${path}` && f.status === "D") ? "D" : letter;
    const { space } = place(), menu = { path: `${this.root}/${path}`, on: this.on, space, checkout: this.checkout(), key, group, status };
    this.asked = keys ? "list" : "elsewhere";
    openOverlay({ mod: MOD, kind: "popup", ...popupSize(MENU_WIDTH, menuHeight(fileItems(menu))), props: { menu } });
  }

  refreshIfDue(cx) {
    if (refreshDue(this, "changes")) this.refresh(cx);
  }

  /** The checkout whose pull request shows, or null. */
  pullCheckout() {
    return this.root && this.branch?.name && this.current(this.context) ? { root: this.root, ref: `refs/heads/${this.branch.name}`, on: this.on } : null;
  }

  // Another panel can have read it, so compare the answer too.
  followPull(cx) {
    const checkout = this.pullCheckout();
    this.pull.follow(checkout, cx);
    if (this.pull.shown(checkout) === this.drawn.pull) return;
    this.keepKeyboard();
    cx.notify();
  }

  /** The button that has the keyboard can go away with its pull request, and GPUI would drop the keyboard. */
  keepKeyboard() {
    if (!this.pull.losesKeyboard(this.pullCheckout())) return;
    this.handle.focus();
    this.keyboard = true;
  }

  watch(root, context, cx) {
    watchRepo(this, root, context, cx);
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && this.key() === context.key;
  }

  refresh(cx, force = false) {
    const { cwd, on, above } = this.location(), next = this.key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel();
      this.context = { key: next, on, dirtyAt: 0, taken: new Set() }; this.root = null; this.files = []; this.branch = null; this.repos = null; this.open = null;
      this.setLines([]); this.setMessage(""); this.recalled = null; this.pending = null; this.hovered = null; this.history.clear(); this.error = null; this.note = null; this.closed = false; this.limited = false;
      this.loading = false;
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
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
        // A repository that the user opened can go away. Then Git fails, or it finds one around it.
        const top = await (above ? exec("git", ["-C", cwd, "rev-parse", "--show-toplevel", "--show-prefix"], { cwd: above, on }) : exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }));
        if (!this.current(context)) return;
        if (top.code !== 0 && top.code !== NO_REPO) throw Error(gitError(top, "rev-parse")); // such as a lost connection
        if (above && (top.code || !top.stdout.endsWith("\n\n"))) return this.closeRepo(cx, `Git cannot open ${flat(this.location().name)} any more.`);
        if (top.code) {
          this.root = null; this.files = []; this.branch = null; this.setLines([]); this.open = null;
          const repos = await reposBelow(cwd, on, request, cx, () => this.context === context);
          if (!this.current(context)) return;
          this.repos = repos; this.error = repos ? null : NO_REPO_TEXT;
          if (context.dirtyAt <= now + 1) context.dirtyAt = 0;
          return;
        }
        this.repos = null;
        const root = top.stdout.replace(above ? /\n\n$/ : /\n$/, "");
        this.watch(root, context, cx);
        const scan = await repoStatus(root, on, request, cx, () => this.context === context);
        if (!scan || !this.current(context)) return;
        const { status, started, pollAt, watchAt } = scan;
        context.lastStatus = started;
        context.pollAt = pollAt;
        context.watchAt = watchAt;
        // A failed scan still answers the edit that asked for it: retrying at once would spin.
        if (context.dirtyAt <= started) context.dirtyAt = 0;
        if (scan.error) throw scan.error;
        if (status.code !== 0) throw Error(gitError(status, "status"));
        if (request.urgent && request.after > started) context.catchUp = true;
        const entries = status.stdout.split("\0").filter(Boolean), isStaged = (entry) => Boolean(splitStatus(entry.slice(0, 2)).staged);
        // The limit must not hide a staged file, because the commit button goes by them.
        const shown = entries.length > 1000 ? [...entries.filter(isStaged), ...entries.filter((entry) => !isStaged(entry))].slice(0, 1000) : entries;
        const files = shown.flatMap(entry => {
          const xy = entry.slice(0, 2), path = entry.slice(3), letters = splitStatus(xy);
          return Object.keys(GROUPS).filter(group => letters[group]).map(group => ({ key: `${group}:${path}`, group, path, status: letters[group], fresh: xy === "??", add: 0, del: 0 }));
        }).sort((a, b) => Number(a.group === "changes") - Number(b.group === "changes"));
        for (const group of Object.keys(GROUPS)) {
          const counted = new Map(files.filter(f => f.group === group && !f.fresh).map(f => [f.path, f]));
          if (!counted.size) continue;
          const result = await exec("git", countArgs(group), { cwd: root, on });
          if (result.code !== 0) throw Error(gitError(result, "diff"));
          for (const entry of result.stdout.split("\0")) {
            const [a, d, ...parts] = entry.split("\t"), file = counted.get(parts.join("\t"));
            if (file) Object.assign(file, { add: file.add + (Number(a) || 0), del: file.del + (Number(d) || 0), binary: a === "-" });
          }
        }
        const merging = !files.length && await isMerging({ exec, root, on });
        const branch = await readBranch({ exec, root, on });
        if (!this.current(context)) return;
        if (files.length !== this.files.length || files.some((f, i) => f.key !== this.files[i].key)) this.hovered = null; // another row can be under the pointer
        this.root = root; this.on = on; this.files = files; this.branch = branch; this.pull.looked(this.pullCheckout(), branch); this.merging = merging; this.limited = entries.length > 1000; this.error = null;
        this.showFailure();
        if (!this.busy) context.taken.clear();
        if (this.open && !files.some((f) => f.key === this.open)) {
          // A file that got staged or unstaged stays open.
          const path = this.open.slice(this.open.indexOf(":") + 1);
          this.open = files.find((f) => f.path === path)?.key ?? null;
          this.setLines([]);
        }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && files.length) this.open = files[0].key;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (this.current(context)) this.setLines(["Cannot preview this diff (too large or unreadable)"]); }
        }
        await this.history.load(this.at(), () => this.current(context));
      } catch (e) { if (this.current(context)) this.error = errorMessage(e); }
      finally {
        if (this.context === context) { this.loading = false; pause(context); }
        // The button goes away with the failure, and GPUI would drop the keyboard.
        if (!this.look().failed && this.retry.is_focused()) { this.handle.focus(); this.keyboard = true; }
        this.keepKeyboard();
        if (this.changed()) cx.notify();
      }
    });
  }

  /** The checkout, for git.js. */
  at() {
    return { exec, root: this.root, on: this.on };
  }

  /** The checkout as a key, or "" before the panel knows it. Two folders of a visit can have the same one. */
  checkout() {
    return this.root ? JSON.stringify([this.on, this.root]) : "";
  }

  /** What runs in this checkout, also from an earlier visit. Another checkout does not wait for it. */
  get busy() {
    return this.writes.get(this.checkout())?.what ?? false;
  }

  // What render() draws of the data that a refresh can change.
  look() {
    // The list of the last good look stays, but it can be old. Without a repository, there is nothing to try again.
    const failed = this.error && this.error !== NO_REPO_TEXT ? this.error : "";
    return {
      files: this.files, repos: JSON.stringify(this.repos), rows: this.rows, open: this.open, note: this.note, limited: this.limited, history: this.history.look(), branch: JSON.stringify(this.branch), pull: this.pull.shown(this.pullCheckout()), failed, retrying: Boolean(failed && this.loading),
      // A merge can need its commit without a change, such as one that kept all of this side.
      enabled: Boolean(this.message.trim() && this.root && (this.files.length || this.merging) && !this.busy && !this.loading && !this.error),
      text: this.files.length || failed ? "" : this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder"),
    };
  }

  // Each redraw draws the whole window, and most refreshes find nothing new.
  changed() {
    const { files, ...now } = this.look(), old = this.drawn;
    return Object.keys(now).some(name => now[name] !== old[name]) || files.length !== old.files.length
      || files.some((f, i) => ["key", "status", "add", "del"].some(name => f[name] !== old.files[i][name]));
  }

  async load(open, context) {
    const file = this.files.find((f) => f.key === open), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh) {
      const text = await readTextFile(`${root}/${file.path}`, { on }).catch(() => null);
      if (text !== null && !text.includes("\0")) {
        const add = countLines(text);
        this.files = this.files.map(f => f === file ? { ...f, add } : f); // a new object: `drawn` can have the old one
      }
      lines = addedLines(text, LIMIT);
    } else {
      const body = bodyOf(await fileDiff(this.at(), file));
      lines = body ? body.split("\n") : [file.binary ? "Binary file changed" : "No text diff available"];
    }
    if (this.current(context) && this.open === open) this.setLines(cutLines(lines, LIMIT));
  }

  setLines(lines) {
    if (lines.length === this.lines.length && lines.every((line, i) => line === this.lines[i])) return; // the same `rows` mean the same diff
    this.lines = lines;
    this.rows = diffRows(lines);
    this.size = measure(this.rows);
  }

  pick(open, cx) {
    this.cursor = open; this.cursorAt = this.files.findIndex((f) => f.key === open);
    this.open = this.open === open ? null : open; this.setLines([]); this.clearNote();
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(open, context); }
      catch (e) { if (this.current(context) && this.open === open) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  openTab(target, name) {
    const { space } = place();
    const { cwd, above } = this.location();
    if (space && this.root) openDiff(space, { root: this.root, on: this.on, cwd, ...above ? { above } : {}, ...target }, name);
  }

  openFile({ group, path, status, fresh }) {
    this.openTab({ file: { group, path, status, fresh } }, `${flat(baseName(path))} (${group === "staged" ? "staged" : "diff"})`);
  }

  openCommit({ id, subject, author }) {
    this.openTab({ commit: { id, subject, author } }, `Commit ${id.slice(0, 7)}`);
  }

  // One write at a time in a checkout, and not during a refresh, which would show an old state after it.
  // `waits`: it can come after the current write. A visit to another folder drops what waits.
  // `message`: the one in the field, which comes back in a later visit if this fails.
  write(cx, what, fn, { waits = false, message = "" } = {}) {
    if (!this.root || this.busy && !waits || this.context?.key !== this.key()) return;
    const checkout = this.checkout(), step = { what, fn, message, at: this.at(), context: this.context };
    if (this.busy) return void this.writes.get(checkout).waiting.push(step);
    const now = { what, waiting: [step] };
    this.clearNote(); this.hovered = null; this.writes.set(checkout, now);
    cx.spawn(async (cx) => {
      while (now.waiting.length) {
        const { what, fn, message, at, context } = now.waiting.shift();
        now.what = what;
        try {
          while (this.loading && this.context === context) await cx.sleep(25);
          if (this.current(context)) await fn(at, context);
        } catch (e) {
          const text = e instanceof CommitError ? e.message : errorMessage(e);
          const note = `${what} failed:${text.includes("\n") ? "\n" : " "}${text}`;
          if (this.current(context)) this.showNote(note);
          this.failures.set(checkout, { note, message: message || this.failures.get(checkout)?.message, context });
        }
      }
      this.writes.delete(checkout);
      // A new visit can be at its first look, which can be older than this write.
      while (this.loading) await cx.sleep(25);
      this.refresh(cx, true); cx.notify();
    });
    cx.notify();
  }

  showNote(note) {
    this.note = note;
    this.noteScroll.scroll_to_item(shortNote(note).length - 1);
  }

  /** The user acts, and has seen the note. */
  clearNote() {
    this.note = null;
    this.failures.delete(this.checkout());
  }

  /** Shows a failure from an earlier visit, once in each visit. */
  showFailure() {
    const failure = this.failures.get(this.checkout());
    if (!failure || failure.context === this.context) return;
    failure.context = this.context;
    this.showNote(failure.note);
    if (failure.message && !this.message) this.setMessage(failure.message);
  }

  toggleStaged(file, cx) {
    const staged = file.group === "staged";
    const run = (cx) => {
      this.leave(file);
      this.write(cx, staged ? "Unstage" : "Stage", (at) => (staged ? unstage : stage)(at, file), { waits: true });
    };
    if (file.status !== "!") run(cx);
    else this.ask({ title: `Mark ${flat(baseName(file.path))} as resolved?`, detail: "Staging a file with a conflict tells Git that you resolved it. Check that no conflict marks are left.", verb: "Mark as resolved" }, run, cx);
  }

  // The file goes to the other group, but the keyboard goes on in this one. Else a second Space would take it back.
  leave({ key, group }) {
    const { taken } = this.context;
    taken.add(key);
    if (this.cursor !== key) return;
    const at = this.files.findIndex((f) => f.key === key), stays = (f) => f.group === group && !taken.has(f.key);
    const next = this.files.slice(at + 1).find(stays) ?? this.files.slice(0, at).findLast(stays);
    if (next) { this.cursor = next.key; this.cursorAt = this.files.indexOf(next); }
  }

  toggleAll(group, cx) {
    const staged = group === "staged";
    this.write(cx, staged ? "Unstage" : "Stage", staged ? unstageAll : stageAll);
  }

  askDiscard(file, cx) {
    const { group, path } = file, name = flat(baseName(path)), { context } = this;
    if (this.busy || !this.root) return;
    this.clearNote();
    cx.spawn(async (cx) => {
      try {
        const { trash, lost, partial, stamp } = await planDiscard(this.at(), file);
        if (!this.current(context)) return;
        const both = group === "staged" && partial, later = both ? " Its changes that are not staged go too." : "";
        const back = group === "changes" && partial ? "The staged version comes back." : "The version of the last commit comes back.";
        this.ask({
          title: trash ? `Move ${name} to the Trash?` : `Discard the changes in ${name}?`,
          detail: trash ? `No commit has this file.${both ? " Only the version in the folder goes to the Trash, and the staged version is lost." : ""}` : lost ? "No commit has this file, and it is gone from the folder. The staged copy is the last one. You cannot undo this." : `${back}${later} You cannot undo this.`,
          lines: [flat(path)], verb: trash ? "Move to Trash" : "Discard", destructive: true,
        }, (cx) => this.write(cx, "Discard", (at) => discard(at, file, stamp)), cx);
      } catch (e) { if (this.current(context)) this.note = `Cannot discard ${name}: ${errorMessage(e)}`; }
      cx.notify();
    });
  }

  // The agents that work or wait in this checkout, also the ones without a pane.
  agents(all = true) {
    const { cwd, above } = this.location();
    return agentsIn({ root: this.root, on: this.on, cwd, above }, all);
  }

  ask(question, act, cx, agents = this.agents()) {
    this.pending = { command: ask(question, agents), act, until: Date.now() + CONFIRM_TIME, context: this.context };
    this.asked = this.typing ? "field" : this.handle.is_focused() ? "list" : "elsewhere";
    cx.notify();
  }

  /** The sidebar pushes, or opens its dialog. It works on the folder of the last terminal, as this panel does. */
  askSidebar(what, cx) {
    const pressed = this.branchPressed;
    this.branchPressed = false;
    if (pressed) giveKeyboardBack(); // as after Try again
    if (!this.root || this.busy || !this.branch?.name || !this.current(this.context)) return;
    this.clearNote();
    // Push goes away with its commits, and GPUI would drop the keyboard.
    if (!pressed && what === "push") { this.handle.focus(); this.keyboard = true; }
    const { root, branch } = this;
    this.pull.pushAsked(this.pullCheckout(), branch);
    const { above, cwd } = this.location();
    cx.spawn((cx) => askSidebar(what, root, branch, cx, above ? { above, cwd } : undefined));
    cx.notify();
  }

  setMessage(text) {
    this.message = text;
    this.field.set(text);
  }

  // Cmd+Enter during a refresh waits for it, because then the button is off for a moment.
  commitWhenLoaded(cx) {
    if (!this.loading) return this.commit(cx);
    const { context, message } = this;
    cx.spawn(async (cx) => {
      while (this.loading && this.context === context) await cx.sleep(25);
      if (this.context === context && this.message === message) this.commit(cx);
    });
  }

  group() {
    return this.files.some((f) => f.group === "staged") ? "staged" : "changes";
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.error || this.context?.key !== this.key()) return;
    const message = this.message.trim(), group = this.group(), agents = this.agents();
    const run = (cx) => this.write(cx, "Commit", async (at, context) => {
      if (this.error) throw Error("Git status failed. Nothing was committed."); // since the question
      await commit(at, message, group);
      // The message can be another one by now.
      if (this.current(context) && this.message.trim() === message) { this.setMessage(""); this.recalled = null; }
    }, { message });
    if (!agents.length) return run(cx);
    this.ask({
      title: `Commit while ${agentCount(agents.length)} here?`,
      detail: group === "staged" ? "The commit has only the staged files. An agent can stage files too." : "The commit has all files, also those that an agent has not finished.",
      verb: "Commit anyway",
    }, run, cx, agents);
  }

  askUndo(last, cx) {
    const merge = last.parents.length > 1 ? " It is a merge, and the link to the merged branch goes away." : "";
    this.ask({ title: "Undo the last commit?", detail: `Its changes stay in your files, staged. As far as the last fetch shows, no remote has it.${merge}`, lines: [last.subject], verb: "Undo commit" }, (cx) => this.write(cx, "Undo", async (at, context) => {
      const message = await undo(at, last.id);
      if (this.current(context) && !this.message.trim()) this.setMessage(message);
    }), cx);
  }

  askAmend(last, cx) {
    const message = this.message.trim(), { context } = this;
    if (this.busy || !this.root) return;
    this.clearNote();
    cx.spawn(async (cx) => {
      try {
        const staged = await stagedNow(this.at());
        if (!this.current(context)) return;
        const count = Math.floor(staged.split("\0").length / 2); // each file has two fields, and the list of the panel can be old
        const adds = count ? `${count} staged ${count === 1 ? "file goes" : "files go"} into it.` : "No staged files go into it.";
        this.ask({
          title: "Amend the last commit?", detail: `${adds} ${message ? "Your message takes the place of the old one." : "Its message stays."} As far as the last fetch shows, no remote has it.`,
          lines: [last.subject, ...message ? [`New: ${message.split("\n")[0]}`] : []], verb: "Amend commit",
        }, (cx) => this.write(cx, "Amend", async (at, context) => {
          await amend(at, last.id, message, staged);
          if (this.current(context) && this.message.trim() === message) { this.setMessage(""); this.recalled = null; }
        }, { message }), cx);
      } catch (e) { if (this.current(context)) this.note = `Cannot amend: ${errorMessage(e)}`; }
      cx.notify();
    });
  }

  toggleHistory(cx) {
    this.history.open = !this.history.open;
    this.loadHistory(cx);
  }

  loadHistory(cx) {
    const { context } = this;
    cx.notify();
    if (this.root) cx.spawn(async (cx) => {
      await this.history.load(this.at(), () => this.current(context));
      cx.notify();
    });
  }

  // Up and Down can fill the field only while the user has written nothing in it.
  recalls() {
    return !this.message || this.message === this.recalled?.text;
  }

  // As in a shell: Up brings the message before this one, and Down goes back to the empty field.
  recall(by, cx) {
    const { recalled, context } = this;
    if (!this.recalls() || !this.root || this.input.selected_range().start) return false;
    if (!recalled || !this.message) {
      if (by < 0) return false;
      cx.spawn(async (cx) => {
        const list = await messages(this.at()).catch(() => []);
        if (!this.current(context) || this.message || !list.length) return;
        this.show({ list, at: 0 });
        cx.notify();
      });
      return true;
    }
    const at = recalled.at + by;
    if (at < 0) { this.recalled = null; this.setMessage(""); }
    else if (at < recalled.list.length) this.show({ ...recalled, at });
    cx.notify();
    return true;
  }

  show({ list, at }) {
    this.recalled = { list, at, text: list[at] };
    this.setMessage(list[at]);
    this.input.set_selected_range({ start: 0, end: 0 }); // where Up and Down go on
  }

  // The rows of the list: the files, and a title above each group that has some.
  items() {
    const groups = Object.keys(GROUPS).map((group) => this.files.filter((f) => f.group === group));
    return Object.keys(GROUPS).flatMap((group, i) => groups[i].length ? [{ key: `#${group}`, title: GROUPS[group], count: groups[i].length }, ...groups[i]] : []);
  }

  stops() {
    if (this.repos) return this.repos.repos.map((repo) => repo.path);
    return [...this.files.map((f) => f.key), ...this.history.stops()];
  }

  cursorIndex() {
    const stops = this.stops(), at = stops.indexOf(this.cursor);
    // What went away, such as the last file of a group, leaves its place to the next one.
    return at >= 0 ? at : Math.min(this.cursorAt, Math.max(0, (this.repos ? stops : this.files).length - 1));
  }

  moveTo(at, cx) {
    const stop = this.stops()[at];
    this.keyboard = true;
    this.cursor = stop; this.cursorAt = at;
    if (this.repos) {
      this.repoScroll.scroll_to_item(at);
      return cx.notify();
    }
    const item = this.items().findIndex((row) => row.key === stop);
    if (item >= 0) this.scroll.scroll_to_item(at ? item : 0); // the first file shows its title too
    else this.history.reveal(stop);
    cx.notify();
  }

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
    const page = Math.max(1, Math.floor((this.repos ? this.repoScroll : this.scroll).viewport_size().height / ROW) - 1), last = stops.length - 1;
    const to = { up: at - 1, down: at + 1, pageup: at - page, pagedown: at + page, home: 0, end: last }[e.keystroke];
    const press = !e.is_held && ["enter", "space"].includes(e.keystroke);
    if (to !== undefined) this.moveTo(Math.max(0, Math.min(last, to)), cx);
    else if (this.repos) {
      if (!press) return;
      this.openRepo(stop, cx);
    } else if (press && stop === HEADER || stop === HEADER && e.keystroke === (this.history.open ? "left" : "right")) this.toggleHistory(cx);
    else if (press && stop === MORE) this.showMore(cx);
    else if (press && !file) this.openCommit(this.history.commits.find((commit) => commitStop(commit) === stop));
    else if (file && press) {
      this.cursor = stop; this.cursorAt = at;
      if (e.keystroke === "enter") this.openFile(file);
      else {
        this.toggleStaged(file, cx);
        this.moveTo(this.cursorIndex(), cx);
      }
    } else if (file && !e.is_held && e.keystroke === "shift-space") this.toggleAll(file.group, cx);
    else if (file && !e.is_held && e.keystroke === "backspace") this.askDiscard(file, cx);
    else if (file && ["menu", "shift-f10"].includes(e.keystroke)) {
      this.cursor = stop; this.cursorAt = at;
      this.openMenu(file, true);
    } else return;
    this.keyboard = true;
    cx.stop_propagation(); // else the list scrolls too
  }

  showMore(cx) {
    this.history.grow();
    this.loadHistory(cx);
  }

  // A click leaves the keyboard in the terminal, as in the Explorer.
  pointerPressed(cx) {
    this.keyboard = false;
    this.asked = null;
    cx.timer.after(0, () => { if (this.handle.is_focused()) giveKeyboardBack(); });
  }

  // Herdr does not say when the keyboard leaves, and then the ring must go.
  watchRing(cx) {
    if (this.watching) return;
    this.watching = true;
    cx.timer.after(80, cx => {
      this.watching = false;
      if (this.keyboard && this.handle.is_focused()) this.watchRing(cx);
      else cx.notify();
    });
  }

  // A row of a virtual list cannot have a handler, so the buttons of the row
  // under the pointer are drawn over the list. This finds that row.
  pointerMoved({ local_position: at, bounds }, items, cx) {
    const zoom = Number(settings().zoom) || 1, over = at.x >= 0 && at.y >= 0 && at.x < bounds.width && at.y < bounds.height;
    const row = over ? items[Math.floor((at.y / zoom - PAD + this.scroll.offset().y) / ROW)] : undefined;
    const hovered = row?.key ?? null;
    if (hovered === this.hovered) return;
    this.hovered = hovered;
    cx.notify();
  }

  fileRow(f, t, open, ring) {
    const parts = f.path.split("/"), name = parts.pop(), state = { M: "Modified", A: "Added", U: "Untracked", D: "Deleted", "!": "Conflicted" }[f.status];
    const about = [flat(f.path), state, f.group === "staged" ? "Staged" : ""].filter(Boolean).join(" · ");
    const pointed = f.key === this.hovered; // the buttons are over its right end
    return h_flex().id(`change-${f.key}`).role("list_item").aria_selected(open === f.key).accessibility_label(about).tooltip(about)
      .w_full().h(ROW).flex_none().px(7).when(pointed, (e) => e.pr(ACTIONS)).gap(8).items_center().rounded(4).border_1().border_color(ring === f.key ? t.accent : "#00000000").cursor_pointer().when(open === f.key, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .when(ring === f.key, (e) => e.aria_active_descendant())
      .child(div().w(14).text_size(12).text_color(LETTER_COLORS[settings().dark ? "dark" : "light"][f.status]).child(f.status))
      // A long path loses the end of its folder first.
      .child(h_flex().flex_1().min_w(0).child(div().min_w(0).text_color(t.dim).truncate().child(parts.length ? flat(parts.join("/")) + "/" : "")).child(div().flex_none().min_w(0).max_w(parts.length ? "75%" : "100%").truncate().child(flat(name))))
      .when(!pointed && f.add > 0, (e) => e.child(div().text_size(12).text_color(lineColor("A")).child(`+${f.add}`))).when(!pointed && f.del > 0, (e) => e.child(div().text_size(12).text_color(lineColor("D")).child(`−${f.del}`)));
  }

  titleRow({ key, title, count }, t) {
    return h_flex().id(key).w_full().h(ROW).flex_none().px(8).gap(6).items_center().text_size(12).text_color(t.muted)
      .child(div().font_semibold().child(title)).child(div().text_color(t.dim).child(String(count)));
  }

  // The buttons of the row under the pointer. The title of a group has one for all its files.
  actions(items, t) {
    const at = items.findIndex((row) => row.key === this.hovered), file = items[at];
    if (!file) return null;
    const group = file.title ? file.key.slice(1) : file.group, staged = group === "staged", name = file.title ?? flat(baseName(file.path));
    const verb = staged ? "Unstage" : "Stage", toggle = `mods/workspace-chrome/${staged ? "minus" : "plus"}.svg`;
    const button = (id, icon, about, click) => Button.new(id).accessibility_label(`${about}: ${name}`).tooltip(about).flex().flex_none().items_center().justify_center().size(18).rounded(4)
      .cursor_pointer().hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected)).on_click((_e, cx) => click(cx)).child(svg(icon).size(13).text_color(t.foreground));
    return h_flex().id("change-actions").absolute().right(PAD + 4).top(PAD + at * ROW + 1 - this.scroll.offset().y).h(20).px(1).gap(1).items_center().rounded(4).bg(t.popover).border_1().border_color(t.border)
      .on_mouse_down("left", (_e, cx) => { this.pointerPressed(cx); cx.stop_propagation(); }) // the row below must not get the click
      .when(Boolean(file.title), (el) => el.child(button("change-all", toggle, `${verb} all`, (cx) => this.toggleAll(group, cx))))
      .when(!file.title, (el) => el.child(button("change-diff", "mods/workspace-chrome/git-compare.svg", "Open the diff in a tab", () => this.openFile(file)))
        .child(button("change-discard", "mods/workbench-spaces/icons/undo-2.svg", "Discard changes…", (cx) => this.askDiscard(file, cx)))
        .child(button("change-stage", toggle, verb, (cx) => this.toggleStaged(file, cx))));
  }

  // Between the title and the list, while the last look at Git failed.
  failure(failed, retrying, t) {
    const said = retrying ? "Trying again…" : "Try again";
    return v_flex().id("changes-failed").on_key_down(() => { this.retryPressed = false; }) // that press ended outside the button
      .role("alert").flex_none().px(14).py(6).gap(4).border_b(1).border_color(t.border).text_size(12).text_color(t.blocked)
      .child(div().w_full().child(`Git status failed.${this.files.length ? " This list can be out of date." : ""}`))
      .child(h_flex().w_full().gap(8).items_center().child(div().id("changes-failed-why").flex_1().min_w(0).truncate().tooltip(failed).child(flat(failed)))
        .child(Button.new("changes-retry").track_focus(this.retry).disabled(retrying).accessibility_label(said).flex().flex_none().items_center().h(22).px(8).rounded(4).border_1().border_color(t.border).focus((s) => s.border_color(t.accent))
          .text_color(retrying ? t.dim : t.foreground).when(!retrying, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))).on_mouse_down("left", () => { this.retryPressed = true; })
          .on_click((_e, cx) => {
            if (this.retryPressed) giveKeyboardBack(); // at the press, that could cancel the click
            this.retryPressed = false;
            this.refresh(cx, true);
            cx.notify();
          }).child(said)));
  }

  render(cx) {
    if (this.diff) return this.diff.render(cx);
    if (this.menu) return this.menu.render();
    if (this.key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme(), size = settings().font_size, add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    const { files, open, enabled, text, failed, retrying, pull } = this.drawn = this.look();
    const blank = Boolean(failed && !files.length); // the failure says it all
    const bare = props()?.bare === true, items = this.items(), staged = this.group() === "staged", count = new Set(files.map((f) => f.path)).size;
    const ring = this.keyboard && this.handle.is_focused() ? this.stops()[this.cursorIndex()] : "", actions = this.actions(items, t);
    if (ring) this.watchRing(cx);
    const { above, name } = this.location(), list = this.repos;
    const verb = staged ? "Commit staged" : "Commit all", working = this.root ? this.agents(false) : [];
    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(8).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(13))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .child(div().font_semibold().child("Git"))
        .when(Boolean(list), (el) => el.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.muted).child(`${list.repos.length + list.more} ${list.repos.length + list.more === 1 ? "repository" : "repositories"}`)))
        .when(!list && (files.length > 0 || !failed), (el) => el.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(11).text_color(t.muted).child(`${count} ${count === 1 ? "file" : "files"}`))
          .child(div().flex_1()).child(div().text_size(12).text_color(lineColor("A")).child(`+${add}`)).child(div().text_size(12).text_color(lineColor("D")).child(`−${del}`))))
      .when(Boolean(above), (el) => el.child(backRow(name, above, t, {
        press: () => { this.backPressed = true; },
        release: () => { this.backPressed = false; }, // that press ended outside the button
        back: (cx) => {
          if (this.backPressed) giveKeyboardBack(); // as after Try again
          else { this.handle.focus(); this.keyboard = true; } // the button goes away, and GPUI would drop the keyboard
          this.backPressed = false;
          this.closeRepo(cx);
        },
      })))
      .when(Boolean(this.branch), (el) => el.child(branchRow(this.branch, t, {
        local: !this.on, off: Boolean(this.busy), commit: files.length > 0 && Boolean(shownTerminal()), press: () => { this.branchPressed = true; }, ask: (what, cx) => this.askSidebar(what, cx),
      }).on_key_down(() => { this.branchPressed = false; }))) // that press ended outside the button
      .when(Boolean(pull), (el) => el.child(this.pull.draw(pull, this.branch, t)))
      .when(Boolean(failed), (el) => el.child(this.failure(failed, retrying, t)))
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
        // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
        .when(!list, (el) => el.child(div().id("changes-rows").flex_1().min_h(blank ? 0 : 44).max_h(blank ? 0 : items.length * ROW + 2 * PAD).relative().overflow_hidden().border_b(blank ? 0 : 1).border_color(t.border)
          .on_window_mouse_move((e, cx) => this.pointerMoved(e, items, cx))
          .on_scroll_wheel((_e, cx) => { if (this.hovered) { this.hovered = null; cx.notify(); } })
          .when(files.length > 0, (e) => e.child(div().absolute().inset_0().child(v_virtual_list("changes-files", items.length, ROW, (i) => items[i].key, ({ start, end }) =>
            items.slice(start, end).map((row) => row.title ? this.titleRow(row, t) : this.fileRow(row, t, open, ring)))
            .size_full().p(PAD).track_scroll(this.scroll).on_item_click((key, cx) => { if (!key.startsWith("#")) this.pick(key, cx); })
            .on_item_secondary_click((key) => {
              const file = this.files.find((f) => f.key === key);
              if (file) this.openMenu(file, false);
            }))).child(Scrollbar.vertical("changes-files").viewport_from_layout().absolute().inset_0()))
          .when(Boolean(actions), (e) => e.child(actions))
          .when(!files.length, (e) => e.child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).child(div().p(8).text_color(t.dim).child(text)))
            .child(Scrollbar.vertical("changes-list").absolute().inset_0())))
        .when(this.limited, el => el.child(div().px(12).py(4).text_size(12).text_color(t.dim).child("Showing the first 1,000 changed files")))
        .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
          .child(div().id("changes-diff-x").size_full().overflow_x_scrollbar()
            .child(div().w_full().min_w(Math.max(300, this.size.longest * charWidth(size) + gutterWidth(this.size.gutterChars, size) + 20)).h_full().child(v_virtual_list("changes-diff", this.rows.length, rowHeight(size), (i) => String(i),
              (range) => this.rows.slice(range.start, range.end).map((row) => drawRow(row, t, size, gutterWidth(this.size.gutterChars, size)))).size_full())))
          .child(Scrollbar.vertical("changes-diff").viewport_from_layout().absolute().inset_0())
          .when(!this.open && files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(12).text_color(t.dim).child("Select a file to view its changes"))))
        .when(Boolean(this.root), (el) => el.child(this.history.draw(t, {
          ring, off: Boolean(this.busy), amendable: staged || this.message.trim() ? "" : "Stage files or write a message first",
          toggle: (cx) => this.toggleHistory(cx), more: (cx) => this.showMore(cx), open: (commit) => this.openCommit(commit),
          undo: (commit, cx) => this.askUndo(commit, cx), amend: (commit, cx) => this.askAmend(commit, cx),
        })))))
      .when(Boolean(this.note), (e) => e.child(v_flex().id("changes-note").role("alert").flex_none().max_h(NOTE_HEIGHT).overflow_y_scrollbar().track_scroll(this.noteScroll).px(10).py(6).text_size(12).text_color(t.blocked).tooltip(this.note)
        .children(shortNote(this.note).map((line) => div().flex_none().w_full().child(line)))))
      .when(working.length > 0, (el) => el.child(div().id("changes-agents").role("status").flex_none().px(12).pt(6).truncate().text_size(12).text_color(t.muted).tooltip(working.join("\n")).child(`${agentCount(working.length)} ${above ? "here" : "in this checkout"}`)))
      .when(!list, (el) => el.child(h_flex().flex_none().p(10).gap(8).items_end().border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).min_h(32).px(10).py(6).rounded(4).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .when(this.recalls(), (el) => el.key_context(FIELD))
          .on_action(`${MOD}.up`, (_e, cx) => { if (!this.recall(1, cx)) cx.propagate(); })
          .on_action(`${MOD}.down`, (_e, cx) => { if (!this.recall(-1, cx)) cx.propagate(); })
          .on_key_down((e, cx) => {
            if (e.key !== "escape") return;
            this.typing = false; this.handle.focus(); this.keyboard = true;
            cx.stop_propagation(); cx.notify();
          })
          .child(Textarea.new(this.input).accessibility_label("Commit message. Cmd+Enter commits, Up in the empty field brings earlier messages").w_full().text_size(13).line_height("18px").text_color(t.foreground)))
        .child(Button.new("commit").disabled(!enabled).accessibility_label(verb).tooltip(failed ? "Git status failed. Try again before you commit." : staged ? "Commit only the staged files (⌘↵)" : "Stage and commit all files (⌘↵)")
          .flex().flex_none().h(32).px(14).items_center().rounded(4).border_1().border_color("#00000000").focus((s) => s.border_color(t.accent)).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(13).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy === "Commit" ? "Committing…" : verb))));
  }
}
