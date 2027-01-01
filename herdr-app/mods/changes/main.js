// The Git panel, whose ID is still `changes`: from Herdr 0.1.21's changes mod, under the Apache License
// 2.0 in LICENSE. A file's tab keeps the last terminal's folder, so a commit
// goes to the repository of that folder, and the letters are those of the Explorer.
// The groups, the buttons and the menu of a row, the keyboard, the questions, the history, the tab for a diff, the
// branch, its pull request and the notice of an old list are not Herdr's.
// This view has the keys, the cursor and the commands of the panel. state/checkout.js has what it shows.
import { View } from "gpui-kit";
import { ScrollHandle, VirtualListScrollHandle, v_flex } from "gpui-base";
import { checking, nextCommand, openOverlay, props, theme } from "herdr";
import { copyText } from "../../shared/window/copy.js";
import { location as place, shownTerminal } from "../../shared/window/last-terminal.js";
import { PANEL_ROW, TEXT, zoom } from "../../shared/ui/look.js";
import { PopupMenu, menuSize } from "../../shared/ui/layout/menu.js";
import { DiffTab } from "./diff/view/tab.js";
import { Actions } from "./state/actions.js";
import { Checkout } from "./state/checkout.js";
import { BranchPart } from "./view/branch.js";
import { KEYS, commitForm } from "./view/draft.js";
import { HEADER, HistoryPart, MORE, commitStop } from "./view/history.js";
import { Keyboard } from "./view/keyboard.js";
import { FileList } from "./view/list.js";
import { fileItems } from "./view/menu.js";
import { actionNote, agentsNote, lastLine } from "./view/notes.js";
import { emptyPart, failurePart, filesPart, titleRow } from "./view/parts.js";
import { PullPart } from "./view/pull.js";
import { backRow, repoList } from "./view/repos.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { File } from "./model/status.js" */
/** @import { File as MenuFile } from "./view/menu.js" */

export default class Changes extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {{ part?: string, menu?: MenuFile }} */
    const { part, menu } = props() ?? {};
    if (menu) {
      this.menu = new PopupMenu(cx, () => fileItems(menu));
      return;
    }
    if (part === "diff") this.diff = new DiffTab(cx);
    else this.initPanel(cx);
    if (!checking()) cx.spawn(async (cx) => {
      for (;;) this.command(await nextCommand(), cx);
    });
  }

  /** @param {Context} cx */
  initPanel(cx) {
    this.keyboard = new Keyboard(cx);
    this.cursor = "";
    this.cursorAt = 0; // the number of the cursor, for when it goes away
    /** @type {number} */
    this.room = 0; // the px for the list and the preview, after the first draw
    /** The note that the last draw had. @type {string | null} */
    this.noted = null;
    this.retry = cx.focus_handle();
    this.repoScroll = VirtualListScrollHandle.new();
    this.noteScroll = ScrollHandle.new();
    this.checkout = new Checkout({
      visited: () => {
        this.list.hovered = null;
        this.branch.menu.open = ""; // it is of the other checkout
      },
      moved: () => { this.list.hovered = null; },
      settled: () => this.keepKeyboard(),
      closed: (path) => this.pointTo(path, 0),
      send: (cx) => this.actions.commitWhenLoaded(cx),
    });
    this.actions = new Actions(this.checkout, { asks: () => this.keyboard.lend(this.checkout.draft.typing), leaves: (file) => this.leave(file) });
    this.list = new FileList(this);
    this.branch = new BranchPart(cx, this);
    this.pull = new PullPart(cx, this.keyboard);
    this.history = new HistoryPart(this.checkout.history);
    if (!checking()) cx.bind_keys(KEYS);
    this.checkout.refresh(cx);
    cx.timer.every(500, (cx) => { this.checkout.refreshIfDue(cx); this.followPull(cx); });
  }

  // ---- Commands ----

  /** @param {string} name @param {Context} cx */
  command(name, cx) {
    if (this.diff) {
      if (name === "focus") this.diff.handle.focus();
      return this.diff.diff.answer(name, cx);
    }
    const { checkout, keyboard } = this;
    if (name === "refresh") checkout.refresh(cx, true); // from the diff's tab
    else if (name === "focus") {
      // A question that closes sends this too. Then the keyboard goes back to where it was.
      const before = keyboard.asked;
      keyboard.asked = null;
      if (before === "field") checkout.draft.input.focus();
      else if (before !== "elsewhere") {
        keyboard.handle.focus();
        this.moveTo(this.cursorIndex(), cx);
      }
    } else if (name.startsWith("row:")) this.chosen(JSON.parse(name.slice(4)), cx);
    else {
      const late = checkout.asked.answer(name, cx);
      if (late) checkout.writes.show(late);
      cx.notify();
    }
  }

  /** What the user chose in the menu of a row. The list can be another one by now. @param {{ act: string, checkout: string, key: string, path: string }} choice @param {Context} cx */
  chosen({ act, checkout: id, key, path }, cx) {
    if (act === "copy") return copyText(cx, "path", path);
    const { checkout, actions } = this, file = checkout.fileOf(key);
    if (!file || id !== checkout.id() || !checkout.current(checkout.context)) checkout.writes.show("The list changed, so nothing happened.");
    else if (act === "stage") actions.toggleStaged(file, cx);
    else if (act === "discard") actions.discard(file, cx);
    else this.openFile(file, cx);
    cx.notify();
  }

  /** `keys`: the keyboard asks for it, and gets the list back. After a right-click it stays where it was. @param {Pick<File, "key" | "group" | "path" | "status">} file @param {boolean} keys */
  openMenu({ key, group, path, status: letter }, keys) {
    const { files, root, on } = this.checkout;
    // A staged file can be gone from the folder.
    const status = files.some((file) => file.group === "changes" && file.path === path && file.status === "D") ? "D" : letter;
    const menu = { path: `${root}/${path}`, on, space: place().space, checkout: this.checkout.id(), key, group, status };
    this.keyboard.asked = keys ? "list" : "elsewhere";
    openOverlay({ mod: "workbench-changes", kind: "popup", ...menuSize(fileItems(menu)), props: { menu } });
  }

  // ---- What the user does ----

  /** Shows the diff of a file in the panel. The one that shows closes. @param {string} key @param {Context} cx */
  pick(key, cx) {
    const { checkout } = this;
    this.pointTo(key);
    checkout.preview.toggle(key);
    checkout.writes.clear();
    cx.spawn(async (cx) => {
      await checkout.loadPreview();
      cx.notify();
    });
    cx.notify();
  }

  /** Its row and its diff are also the chosen ones in the panel. @param {File} file @param {Context} cx */
  openFile(file, cx) {
    if (this.checkout.preview.open !== file.key) this.pick(file.key, cx);
    this.actions.openFile(file);
  }

  /** @param {string} path @param {Context} cx */
  openRepo(path, cx) {
    this.pointTo("", 0);
    this.checkout.openRepo(path, cx);
  }

  /** The file goes to the other group, but the keyboard goes on in this one. Else a second Space would take it back. @param {File} file */
  leave(file) {
    const next = this.checkout.leaves(file);
    if (next && this.cursor === file.key) this.pointTo(next.key);
  }

  /** @param {Context} cx */
  toggleHistory(cx) {
    this.checkout.history.toggle();
    this.loadHistory(cx);
  }

  /** @param {Context} cx */
  showMore(cx) {
    this.checkout.history.grow();
    this.loadHistory(cx);
  }

  /** @param {Context} cx */
  loadHistory(cx) {
    cx.notify();
    if (this.checkout.root) cx.spawn(async (cx) => {
      await this.checkout.loadHistory();
      cx.notify();
    });
  }

  // ---- The keyboard ----

  /** Another panel can have read it, so compare the answer too. @param {Context} cx */
  followPull(cx) {
    const { pull, drawn } = this.checkout, checkout = this.checkout.pullCheckout();
    pull.follow(checkout, cx);
    const shown = pull.shown(checkout);
    if (shown === (drawn.pull ?? null) && !this.pull.losesKeyboard(shown) || !pull.visible()) return;
    this.keepKeyboard();
    cx.notify();
  }

  /** The button that has the keyboard can go away with its pull request or with a failure, and GPUI would drop the keyboard. */
  keepKeyboard() {
    const { checkout } = this;
    if (this.pull.losesKeyboard(checkout.pull.shown(checkout.pullCheckout())) || this.retry.is_focused() && !checkout.error) this.keyboard.take();
  }

  /** The places for the arrow keys. */
  stops() {
    const { repos, files, root } = this.checkout;
    return repos ? repos.repos.map((repo) => repo.path) : [...files.map((file) => file.key), ...root ? this.history.stops() : []];
  }

  cursorIndex() {
    const { repos, files } = this.checkout, stops = this.stops(), at = stops.indexOf(this.cursor);
    // What went away, such as the last file of a group, leaves its place to the next one.
    return at >= 0 ? at : Math.min(this.cursorAt, Math.max(0, (repos ? stops : files).length - 1));
  }

  /** @param {string} stop @param {number} [at] */
  pointTo(stop, at = this.stops().indexOf(stop)) {
    this.cursor = stop;
    this.cursorAt = at;
  }

  /** @param {number} at @param {Context} cx */
  moveTo(at, cx) {
    const { repos, files } = this.checkout, stop = this.stops()[at];
    this.keyboard.shown = true;
    this.pointTo(stop, at);
    if (repos) this.repoScroll.scroll_to_item(at);
    else if (files[at]) this.list.reveal(files[at]);
    else this.history.reveal(stop);
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  keyPressed(e, cx) {
    const { checkout, keyboard } = this, { repos } = checkout;
    keyboard.asked = null;
    if (!keyboard.inList()) return; // a button in the panel has the keyboard
    const at = this.cursorIndex(), stops = this.stops(), stop = stops[at], file = checkout.files[at];
    if (e.keystroke === "escape" && checkout.location().above) {
      keyboard.shown = true;
      checkout.closeRepo(cx);
      return cx.stop_propagation();
    }
    if (!stops.length) return;
    const page = Math.max(1, Math.floor((repos ? this.repoScroll : this.list.scroll).viewport_size().height / PANEL_ROW) - 1), last = stops.length - 1;
    const to = { up: at - 1, down: at + 1, pageup: at - page, pagedown: at + page, home: 0, end: last }[e.keystroke];
    if (to !== undefined) this.moveTo(Math.max(0, Math.min(last, to)), cx);
    else if (!(repos ? this.repoKey(e, stop, cx) : file ? this.fileKey(e, file, at, cx) : this.historyKey(e, stop, cx))) return;
    keyboard.shown = true;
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
    const { open, commits } = this.checkout.history;
    if (stop === HEADER && (isPress(e) || e.keystroke === (open ? "left" : "right"))) this.toggleHistory(cx);
    else if (!isPress(e)) return false;
    else if (stop === MORE) this.showMore(cx);
    else this.actions.openCommit(commits.find((commit) => commitStop(commit) === stop));
    return true;
  }

  /** @param {KeyEvent} e @param {File} file @param {number} at @param {Context} cx */
  fileKey(e, file, at, cx) {
    /** @type {Record<string, () => void>} */
    const keys = {
      "enter": () => this.openFile(file, cx),
      "space": () => { this.actions.toggleStaged(file, cx); this.moveTo(this.cursorIndex(), cx); },
      "shift-space": () => this.actions.toggleAll(file.group, cx),
      "backspace": () => this.actions.discard(file, cx),
      "menu": () => this.openMenu(file, true),
      "shift-f10": () => this.openMenu(file, true),
    };
    if (e.is_held || !Object.hasOwn(keys, e.keystroke)) return false;
    this.pointTo(file.key, at);
    keys[e.keystroke]();
    return true;
  }

  // ---- What it draws ----

  /** @param {Context} cx */
  render(cx) {
    if (this.diff) return this.diff.render(cx);
    if (this.menu) return this.menu.render();
    const { checkout, keyboard, actions } = this, { writes, draft } = checkout, t = /** @type {Theme} */ (theme());
    if (checkout.key() !== checkout.context?.key) checkout.refresh(cx);
    else checkout.refreshIfDue(cx);
    const look = checkout.draws(), { files, failed, pull, note, repos } = look, { above, name, cwd } = checkout.location();
    const ring = keyboard.rings(cx) ? this.stops()[this.cursorIndex()] : "", staged = checkout.group() === "staged", conflicts = Boolean(checkout.totals.conflicts);
    const working = checkout.root ? checkout.agents(false) : [];
    if (note !== this.noted) {
      this.noted = note;
      if (note) this.noteScroll.scroll_to_item(lastLine(note));
    }
    return v_flex().id("changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(TEXT)
      .on_key_down(() => { keyboard.pressed = false; }) // that press ended outside the button
      .child(titleRow(checkout, t))
      .when(Boolean(above), (el) => el.child(backRow(name, above, t, (button) => keyboard.own(button), (cx) => {
        keyboard.leavesButton();
        checkout.closeRepo(cx);
      })))
      .when(Boolean(look.branch), (el) => el.child(this.branch.draw(t)))
      .when(Boolean(pull), (el) => el.child(this.pull.draw(pull, look.branch, t)))
      .when(Boolean(failed), (el) => el.child(failurePart(this, look, t)))
      .child(v_flex().id("changes-body").flex_1().min_h(0).track_focus(keyboard.handle).tab_index(0)
        .role("list").accessibility_label(repos ? "Repositories in this folder. Enter opens the changes of one" : "Changed files. Space stages or unstages, Shift Space does it for the whole group, Enter opens the diff, Backspace discards, Shift F10 opens the menu")
        .on_key_down((e, cx) => this.keyPressed(e, cx))
        // The key down for Tab into this panel went to the previous view.
        .on_key_up((e, cx) => { if ((e.keystroke === "tab" || e.keystroke === "shift-tab") && keyboard.inList()) this.moveTo(this.cursorIndex(), cx); })
        .on_mouse_down("left", (_e, cx) => keyboard.pointerPressed(cx))
        .on_mouse_down("right", (_e, cx) => {
          const { asked } = keyboard; // the row came first, and its menu is open
          keyboard.pointerPressed(cx);
          keyboard.asked = asked;
        })
        .when(Boolean(repos), (el) => el.children(repoList(repos, t, { ring, scroll: this.repoScroll, open: (path, cx) => this.openRepo(path, cx) })))
        .when(!repos, (el) => el.child(v_flex().id("changes-split").relative().flex_1().min_h(0).on_size_change(({ height }, cx) => this.measured(height, cx))
          .children(files.length ? filesPart(this, { ring, room: this.room }, t) : emptyPart(look, t))))
        .when(!repos && Boolean(checkout.root), (el) => el.child(this.history.draw(t, {
          ring, off: checkout.busy, amendable: staged || draft.message.trim() ? "" : "Stage files or write a message first",
          own: (button) => keyboard.own(button), toggle: (cx) => this.toggleHistory(cx), load: (cx) => { keyboard.leavesButton(); this.loadHistory(cx); }, more: (cx) => this.showMore(cx), open: (commit) => actions.openCommit(commit),
          undo: (commit, cx) => actions.undo(commit, cx), amend: (commit, cx) => actions.amend(commit, cx),
        }))))
      .when(Boolean(note), (el) => el.child(actionNote(note, { scroll: this.noteScroll, own: (button) => keyboard.own(button), close: (cx) => { keyboard.leavesButton(); writes.clear(); cx.notify(); } }, t)))
      .when(working.length > 0, (el) => el.child(agentsNote(working, Boolean(above), t)))
      // Outside a repository there is nothing to commit.
      .when(!repos && !look.outside && Boolean(cwd), (el) => el.child(commitForm(this, {
        enabled: look.enabled, staged, dialog: files.length > 0 && !conflicts && !look.stopped && !checkout.on && Boolean(look.branch?.branch) && Boolean(shownTerminal()),
        block: failed ? "Git cannot read the changes. Try again before you commit." : conflicts ? "Resolve the conflicts first." : "",
      }, t)));
  }

  /** @param {number} height in px of the window @param {Context} cx */
  measured(height, cx) {
    const room = height / zoom();
    if (room === this.room) return;
    this.room = room;
    cx.notify();
  }
}

/** @param {KeyEvent} e */
const isPress = (e) => !e.is_held && ["enter", "space"].includes(e.keystroke);
