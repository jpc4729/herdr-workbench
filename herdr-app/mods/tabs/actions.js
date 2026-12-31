// What the commands of the tab bar do to tabs: close, pin, move, split, go
// back and reopen. Each command can name its tabs after a colon, as one ID or
// as a JSON list, and else means the shown tab.
import { exec, layout, notify, openOverlay, panes, run, setShared, settings, shared, spaces, terminals } from "herdr";
import { copyText } from "../../shared/copy.js";
import { errorMessage } from "../../shared/errors.js";
import { PINNED, ask, closePane, endings } from "../../shared/sessions/close.js";
import { label, leadOf, tabFiles } from "../../shared/sessions/label.js";
import { findNode } from "../../shared/window/layout.js";
import { rowName } from "../../shared/sessions/live.js";
import { entryKey, tabOf } from "../../shared/window/global-files.js";
import { baseName, editorOf, globalFiles, isGlobal, keepOpen, keyMachine, keyPath, openFile, setGlobal, showFile } from "../../shared/window/open.js";
import { openPanels, panelShown, showPanels } from "../../shared/window/panels.js";
import { FIND_SIZE, popupSize } from "../../shared/ui/popup.js";
import { reveal } from "../../shared/window/reveal.js";
import { SIDEBAR, hideSidebar, showSidebar } from "../../shared/window/sidebar.js";
import { openView } from "../../shared/window/views.js";
import { total } from "../../shared/words.js";
import { fileOf, hasGlobal, inTab, keyOf, pinned, savedFiles, stays } from "./facts.js";
import { askCloseKeys, askKeys, askVoiceKey, offerCloseKeys, useCloseKeys, useKeys, useVoiceKey } from "./keys.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @import { PaneInfo, SpaceInfo, TabInfo } from "herdr" */
/** @import { GlobalFiles } from "./global-files.js" */
/** @import { TabHistory } from "./history.js" */

// Shared: what the focus command hid, or null.
const FOCUS = "workbench-tabs.focus";

// Each look waits 20 ms. Another machine can take some seconds to answer.
const MOVE_LOOKS = 500;

const pins = () => /** @type {Record<string, boolean>} */ (shared(PINNED)) ?? {};

/** Whether a plain close of this tab would stop work or take a pin away. @param {string | undefined} id */
const losesWork = (id) => Boolean(id) && (pinned(id) || endings(inTab(id)).some((e) => e.busy));

/** The name of a pane in the lists. @param {PaneInfo} pane */
const nameOf = (pane) => rowName(pane, spaces(), panes(), /** @type {import("../../shared/sessions/live.js").Terminal[]} */ (terminals()));

/** @param {string} id @returns {{ space: SpaceInfo, tab: TabInfo } | null} */
function find(id) {
  for (const space of spaces()) {
    const tab = space.tabs.find((t) => t.id === id);
    if (tab) return { space, tab };
  }
  return null;
}

/** The path of a tab or of an entry for another space: the one of its file, else the folder of its terminal. @param {string} id @returns {{ path: string | undefined, on: string | null, file: boolean }} */
function placeOf(id) {
  const key = entryKey(id);
  if (key) return { path: keyPath(key), on: keyMachine(key), file: true };
  const { space, tab } = find(id), pane = leadOf(tab, panes()), file = fileOf(pane);
  return file ? { ...file, file: true } : { path: pane?.cwd, on: space.machine, file: false };
}

const shownTab = () => spaces().find((s) => s.active)?.tabs.find((t) => t.active);

/** The tabs, and the entries of files that are in another space, that a command means. @param {string} arg @returns {string[]} */
function targets(arg) {
  const shown = shownTab()?.id;
  const ids = arg.startsWith("[") ? JSON.parse(arg) : arg ? [arg] : shown ? [shown] : [];
  return ids.filter((/** @type {string} */ id) => find(id) || entryKey(id));
}

export class TabActions {
  /** @param {TabHistory} history @param {GlobalFiles} globals @param {() => void} opening runs before each popup or question */
  constructor(history, globals, opening) {
    this.history = history;
    this.globals = globals;
    this.opening = opening;
    this.offered = false;
    this.looking = false; // whether offerKeys looks again soon
  }

  /** The first time that ⌘W could stop work or close a pin in the shown tab, offers the keys that ask. @param {string | undefined} id @param {import("gpui-kit").Context} cx */
  offerKeys(id, cx) {
    if (this.offered || this.looking || !losesWork(id)) return;
    this.looking = true;
    // A shell that starts, or a short command, is over by then.
    cx.timer.after(2000, () => {
      this.looking = false;
      if (!losesWork(shownTab()?.id)) return;
      this.offered = offerCloseKeys();
    });
  }

  /**
   * The answer to the question of `close`. Work that started since then, or that the question did not name, gets a new question.
   * @param {string} arg
   */
  closeAnswered(arg) {
    const { ids, named, space } = /** @type {{ ids: string[], named: string[], space?: string }} */ (JSON.parse(arg)), open = ids.filter((id) => find(id));
    if (!open.length) return;
    const late = endings(open.flatMap(inTab)).some((e) => e.busy && !named.includes(e.terminal));
    // The other tabs of the space can be gone by now, and the question did not say that it closes.
    const { space: home } = find(open[0]), empties = home.id !== space && home.tabs.every((t) => open.includes(t.id));
    if (late || empties) this.close(open, open.length > 1);
    else this.closeNow(open);
  }

  /** Closes the tabs of one space at once, after their question. The latest shown tab that stays takes the place of the shown one. @param {string[]} ids */
  closeNow(ids) {
    const space = find(ids[0])?.space;
    if (!space) return;
    const closing = space.tabs.filter((t) => ids.includes(t.id)), stay = space.tabs.filter((t) => !ids.includes(t.id));
    if (stay.length && closing.some((t) => t.active)) {
      const next = this.history.latest(stay.map((t) => t.id))[0];
      // Only in the shown space: a selection would show the other one.
      if (space.active) run("tab.select", { id: next });
    }
    this.globals.closing(ids);
    // The last tab also closes its space, which the question said.
    for (const tab of closing) run("tab.close", { id: tab.id, confirmed: true });
    const left = pins();
    if (closing.some((t) => left[t.id])) this.savePins(closing.map((t) => t.id), false);
  }

  /** @param {string[]} ids @param {boolean} many asks about idle agents too */
  close(ids, many) {
    const found = ids.map(find).filter(Boolean), space = found[0]?.space;
    if (!space) return;
    const closing = found.filter((f) => f.space.id === space.id).map((f) => f.tab), whole = closing.length === space.tabs.length;
    const ends = endings(closing.flatMap((t) => inTab(t.id)), nameOf).filter((e) => e.busy || many);
    if (!ends.length && !whole) return this.closeNow(closing.map((t) => t.id));
    // Herdr has its own question for the last tab of a space. It does not give the answer, which counts for a file of all spaces.
    if (!ends.length && closing.length === 1 && !hasGlobal(closing[0].id)) return void run("tab.close", { id: closing[0].id });
    const lead = leadOf(closing[0], panes()), file = tabFiles(space.tabs, (tab) => leadOf(tab, panes())).get(closing[0].id);
    const what = closing.length === 1 ? `“${label(closing[0], lead, file)}”` : total(closing.length, "tab");
    const idle = ends.some((e) => !e.busy) ? " “Resume a session…” can reopen an idle Claude Code, Codex or Antigravity agent." : "";
    this.opening();
    ask({
      title: whole ? `Close ${what} and the space “${space.name}”?` : `Close ${what}?`,
      detail: `${ends.length ? "This stops what runs there." : closing.length === 1 ? "This is the only tab of the space." : "These are all the tabs of the space."}${idle}`,
      ends, verb: closing.length === 1 ? "Close tab" : `Close ${total(closing.length, "tab")}`,
      command: { name: `workbench-tabs.close-now:${JSON.stringify({ ids: closing.map((t) => t.id), named: ends.filter((e) => e.busy).map((e) => e.terminal), ...(whole ? { space: space.id } : {}) })}` },
    });
  }

  /** The person closes tabs one by one or as a marked group. @param {string[]} ids */
  closeTabs(ids) {
    const free = ids.filter((id) => !pinned(id));
    if (!free.length) {
      if (ids.length) notify({ title: ids.length === 1 ? "This tab is pinned" : "These tabs are pinned", body: ids.length === 1 ? "Unpin it to close it." : "Unpin them to close them.", timeout: 4000 });
      return;
    }
    for (const id of free) if (entryKey(id)) this.closeEntry(entryKey(id));
    this.close(free, free.length > 1);
  }

  /** Closes a file of all spaces whose tab is not in the shown one. @param {string} key */
  closeEntry(key) {
    const pane = editorOf(key), found = pane && find(pane.tab), name = globalFiles()[key];
    setGlobal(key, null);
    if (!found) return;
    if (inTab(pane.tab).length > 1) run("pane.close", { pane: pane.pane });
    // Its close would also close that space.
    else if (found.space.tabs.length === 1) notify({ title: `${name} is still open in ${found.space.name}`, body: "It is the only tab there.", timeout: 4000 });
    else run("tab.close", { id: pane.tab, confirmed: true });
  }

  /** Opens a file of all spaces in the shown one. Its tab in another space closes. @param {string} id @param {AsyncContext} cx */
  async bring(id, cx) {
    const key = entryKey(id), space = spaces().find((s) => s.active)?.id;
    if (!key) return;
    const file = { on: keyMachine(key), space, name: globalFiles()[key] };
    // A file that is open can show also when it is gone from the disk.
    await (editorOf(key) ? showFile({ real: keyPath(key), ...file }, cx) : openFile({ path: keyPath(key), ...file }, cx));
  }

  /** Shows the file of a tab in all spaces, or only where its tab is. @param {string | undefined} id */
  toggleGlobal(id) {
    const key = id && keyOf(id), found = key && !entryKey(id) && find(id);
    if (!key) notify({ title: "Only a file can show in all spaces", timeout: 4000 });
    else if (isGlobal(key)) setGlobal(key, null);
    else setGlobal(key, found && found.tab.named && inTab(id).length === 1 ? found.tab.name : baseName(keyPath(key)));
  }

  /** @param {(tab: TabInfo, index: number, at: number) => boolean} which @param {string} arg @param {string} none */
  closeSome(which, arg, none) {
    const [id] = targets(arg), space = id && find(id)?.space;
    if (!space) return;
    const at = space.tabs.findIndex((t) => t.id === id);
    const ids = space.tabs.filter((t, i) => !stays(t.id) && which(t, i, at)).map((t) => t.id);
    if (ids.length) this.close(ids, true);
    else notify({ title: none, timeout: 3000 });
  }

  /** @param {string[]} ids @param {boolean} on */
  savePins(ids, on) {
    const open = new Set(spaces().flatMap((s) => s.tabs.map((t) => t.id))), next = { ...pins() };
    for (const id of ids) {
      if (on) next[id] = true;
      else delete next[id];
    }
    // Drop tabs that are gone, but only when a list grows long: a machine that is offline has its tabs away.
    const list = Object.keys(next);
    if (list.length > 200) for (const id of list) if (!open.has(id)) delete next[id];
    setShared(PINNED, next);
  }

  // Pinned tabs stand together at the left, as in VS Code.
  /** @param {string[]} ids @param {boolean} on */
  pin(ids, on) {
    // An entry has the pin of its tab in the other space.
    const changed = ids.map(tabOf).filter((id) => id && pinned(id) !== on);
    if (!changed.length) return;
    const space = find(changed[0]).space, before = space.tabs.filter((t) => pinned(t.id)).length;
    this.savePins(changed, on);
    // The next preview closes the old one, and must not close a pinned tab.
    if (on) for (const id of changed) for (const p of inTab(id)) if (p.name) keepOpen(p.name);
    const moves = space.tabs.filter((t) => changed.includes(t.id));
    if (on) moves.forEach((t, i) => run("tab.move", { id: t.id, index: before + 1 + i }));
    else moves.forEach((t) => run("tab.move", { id: t.id, index: before })); // each goes after the one before it
  }

  // A pinned tab moves among the pinned ones and the others among themselves.
  /** @param {string} id @param {number} index from 1 */
  move(id, index) {
    const space = find(id)?.space;
    if (!space) return;
    const n = space.tabs.filter((t) => pinned(t.id)).length, [low, high] = pinned(id) ? [1, n] : [n + 1, space.tabs.length];
    const to = Math.min(high, Math.max(low, index));
    if (to !== space.tabs.findIndex((t) => t.id === id) + 1) run("tab.move", { id, index: to });
  }

  // Herdr has no command for this: the terminal runs on without a pane for a
  // moment, then gets one in the other place. Herdr drops the second command
  // without an error if the pane is still there, so this waits for each step.
  /** @param {string} terminal @param {"tab" | "right"} place @param {string} home a tab of the space where it goes @param {AsyncContext} cx */
  async moveTerminal(terminal, place, home, cx) {
    const from = panes().find((p) => p.terminal === terminal)?.tab, shown = () => panes().some((p) => p.terminal === terminal);
    /** @param {boolean} on */
    const until = async (on) => { for (let i = 0; i < MOVE_LOOKS && shown() !== on; i++) await cx.sleep(20); };
    run("terminal.park", { terminal });
    await until(false);
    for (let i = 0; i < 3 && !shown(); i++) {
      // The person can go to another space during the wait, and Herdr then refuses.
      if (!find(home)?.space.active) await this.showTab(home, cx).catch(() => {});
      run("terminal.keep", { terminal, place });
      await until(true);
    }
    // Another machine can answer after all this time, and then the pane goes.
    const help = `show a space on its machine and run “herdr-app do terminal.keep --terminal ${terminal}”.`;
    if (inTab(from).some((p) => p.terminal === terminal)) throw Error(`The machine of this terminal did not answer. If the pane goes away later, ${help}`);
    if (!shown()) throw Error(`Terminal ${terminal} still runs, but it has no pane. To get it back, ${help}`);
  }

  // A terminal gets its new pane in the shown space, so the space of the tab must show first.
  /** @param {string} id @param {AsyncContext} cx */
  async showTab(id, cx) {
    run("tab.select", { id });
    const shows = () => find(id)?.space.active;
    for (let i = 0; i < 100 && !shows(); i++) await cx.sleep(20);
    if (!shows()) throw Error("The space of this tab did not open, so nothing moved.");
  }

  /** @param {string} pane @param {AsyncContext} cx */
  async ownTab(pane, cx) {
    const from = panes().find((p) => p.pane === pane);
    if (!from?.terminal || inTab(from.tab).length < 2) return;
    await this.showTab(from.tab, cx);
    await this.moveTerminal(from.terminal, "tab", from.tab, cx);
  }

  /** Moves the terminals of a tab beside the tab at its left, or at its right if it is the first. @param {string} id @param {AsyncContext} cx */
  async join(id, cx) {
    const found = find(id);
    if (!found) return;
    const { tabs } = found.space, at = tabs.findIndex((t) => t.id === id), into = tabs[at - 1] ?? tabs[at + 1], moving = inTab(id);
    if (!into) return;
    if (moving.some((p) => !p.terminal)) {
      notify({ title: "Only terminals can join another tab", body: "Drag or open the file beside a terminal instead.", timeout: 4000 });
      return;
    }
    await this.showTab(into.id, cx);
    for (const { terminal } of moving) await this.moveTerminal(terminal, "right", into.id, cx);
  }

  /** @param {AsyncContext} cx */
  async reopen(cx) {
    const live = new Set(terminals().filter((t) => t.state === "live").map((t) => t.address));
    const entry = this.history.reopen((terminal) => live.has(terminal));
    if (!entry) {
      notify({ title: "No closed tab to reopen", timeout: 3000 });
      return;
    }
    const all = spaces(), old = all.find((s) => s.id === entry.space);
    if (entry.kind === "file") return openFile({ path: entry.path, on: entry.on, space: old?.id ?? null }, cx);
    if (entry.kind === "agent") {
      if (entry.machine) return void notify({ title: "Resume this agent on its machine", body: `${entry.machine} keeps its saved sessions. Choose “New or saved session…” on its folder.` });
      return void run(`workbench-spaces.reopen-closed:${JSON.stringify({ terminal: entry.terminal, time: entry.time })}`);
    }
    // Its space can be gone, but a folder is only right on its own machine.
    const there = all.filter((s) => (s.machine ?? null) === entry.machine), space = (old ?? there.find((s) => s.active) ?? there[0])?.id;
    if (space) run("tab.new", { space, ...(entry.folder ? { folder: entry.folder } : {}), ...(entry.name ? { name: entry.name } : {}) });
    else if (!entry.machine) run("space.new", entry.folder ? { folder: entry.folder } : {});
    else notify({ title: "This tab cannot come back", body: `No space of ${entry.machine} is open.` });
  }

  /** @param {string} id @param {boolean} relative @param {AsyncContext} cx */
  async copyPath(id, relative, cx) {
    const { path, on, file } = placeOf(id);
    if (!path) return;
    let text = path;
    if (relative) {
      const folder = file ? path.replace(/\/[^/]*$/, "") || "/" : path;
      const root = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on }).then((r) => r.code === 0 ? r.stdout.replace(/\n$/, "") : null, /** @returns {null} */ () => null);
      if (root && path.startsWith(`${root}/`)) text = path.slice(root.length + 1);
      else if (root === path) text = ".";
    }
    copyText(cx, "path", text);
  }

  /** @param {string} id */
  async reveal(id) {
    const { path, on, file } = placeOf(id);
    if (!path || on) return;
    await reveal(path, file ? path.replace(/\/[^/]*$/, "") || "/" : path);
  }

  /** Hides the sidebar and the panels, or brings back what it hid. */
  focus() {
    const hidden = /** @type {{ sidebar: boolean, panels: unknown[] } | null} */ (shared(FOCUS));
    const sidebar = findNode(layout(), SIDEBAR.id), panels = openPanels();
    // Something shows again already: the person wants the focus once more.
    if (hidden && (!sidebar || sidebar.hidden) && !panels.length) {
      setShared(FOCUS, null);
      if (hidden.sidebar) showSidebar();
      if (hidden.panels.length) showPanels(hidden.panels);
      return;
    }
    const shows = Boolean(sidebar && !sidebar.hidden);
    if (!shows && !panels.length) return;
    // Another space can show its panels while the sidebar is still hidden from before.
    setShared(FOCUS, { sidebar: shows || Boolean(hidden?.sidebar), panels });
    if (shows) hideSidebar();
    if (panels.length) showPanels([]);
  }

  // The Explorer answers only while it shows.
  /** @param {string} id @param {AsyncContext} cx */
  async showInFiles(id, cx) {
    if (!find(id).tab.active) run("tab.select", { id });
    if (!panelShown("files")) {
      openView("files");
      for (let i = 0; i < 50 && !panelShown("files"); i++) await cx.sleep(20);
      await cx.sleep(200); // until its mod listens
    }
    run("workbench-files.reveal");
  }

  /** @param {string} start what its field starts with */
  find(start) {
    const size = popupSize(FIND_SIZE.width, FIND_SIZE.height), zoom = Number(settings().zoom) || 1;
    this.opening();
    // At the top, as in VS Code: a dialog would stand in the middle.
    openOverlay({ mod: "workbench-find", kind: "popup", at: { x: (window.viewport_size().width - size.width * zoom) / 2, y: 40 }, ...size, props: { start, recent: this.history.recent } });
  }

  /** @param {number} step */
  cycle(step) {
    const tabs = (spaces().find((s) => s.active)?.tabs ?? []).filter((t) => !t.settled).map((t) => t.id);
    const id = this.history.cycle(tabs, step, Date.now());
    if (id) run("tab.select", { id });
  }

  /** @param {number} step */
  go(step) {
    const id = this.history.go(step);
    if (id) run("tab.select", { id });
  }

  /** Whether it knows the command. @param {string} command @param {AsyncContext} cx */
  handle(command, cx) {
    const [, name, arg = ""] = /^([a-z-]+)(?::(.*))?$/s.exec(command) ?? [];
    const ids = () => targets(arg), one = () => targets(arg)[0];
    /** @param {(cx: AsyncContext) => Promise<void>} task */
    const later = (task) => cx.spawn(async (cx) => {
      try {
        await task(cx);
      } catch (e) {
        notify({ level: "error", title: "That did not work", body: errorMessage(e) });
      }
    });
    /** @type {Record<string, () => void>} */
    const commands = {
      "close": () => this.closeTabs(ids()),
      "close-now": () => this.closeAnswered(arg),
      "close-others": () => {
        // With marked tabs, the others are the ones without a mark.
        const keep = ids();
        this.closeSome((t) => !keep.includes(t.id), keep[0] ?? "", "No other tab to close");
      },
      "close-right": () => this.closeSome((_t, i, at) => i > at, arg, "No tab to close at the right"),
      "close-files": () => this.closeSome((t) => savedFiles(t.id), arg, "No saved file to close"),
      "close-all": () => this.closeSome(() => true, arg, "No tab to close: all are pinned or show in all spaces"),
      "close-pane": () => {
        const pane = arg || panes().find((p) => p.focused)?.pane;
        const tab = panes().find((p) => p.pane === pane)?.tab;
        if (tab && inTab(tab).length === 1) this.closeTabs([tab]);
        else if (pane) {
          this.globals.closing([pane]);
          closePane(pane, nameOf, this.opening);
        }
      },
      "pin": () => this.pin(ids(), !ids().every(pinned)),
      "all-spaces": () => this.toggleGlobal(one()),
      "bring": () => later((cx) => this.bring(arg, cx)),
      "keep-open": () => { for (const id of ids()) for (const p of inTab(id)) if (p.name) keepOpen(p.name); },
      "move-left": () => { const id = one(); if (id) this.move(id, find(id).tab.index - 1); },
      "move-right": () => { const id = one(); if (id) this.move(id, find(id).tab.index + 1); },
      "own-tab": () => { const pane = arg || panes().find((p) => p.focused)?.pane; if (pane) later((cx) => this.ownTab(pane, cx)); },
      "join": () => { const id = one(); if (id) later((cx) => this.join(id, cx)); },
      "reopen-closed": () => later((cx) => this.reopen(cx)),
      "copy-path": () => { const id = one(); if (id) later((cx) => this.copyPath(id, false, cx)); },
      "copy-relative-path": () => { const id = one(); if (id) later((cx) => this.copyPath(id, true, cx)); },
      "show-in-files": () => { const id = one(); if (id) later((cx) => this.showInFiles(id, cx)); },
      "reveal": () => { const id = one(); if (id) later(() => this.reveal(id)); },
      "recent-next": () => this.cycle(1),
      "recent-previous": () => this.cycle(-1),
      "back": () => this.go(-1),
      "forward": () => this.go(1),
      "find": () => this.find(arg),
      "find-text": () => this.find(`%${arg}`),
      "focus-mode": () => this.focus(),
      "use-keys": () => later(() => askKeys(this.opening)),
      "use-keys-now": () => later(useKeys),
      "use-close-keys": () => later(() => askCloseKeys(this.opening)),
      "use-close-keys-now": () => later(useCloseKeys),
      "use-voice-key": () => later(() => askVoiceKey(this.opening)),
      "use-voice-key-now": () => later(useVoiceKey),
    };
    if (!name || !Object.hasOwn(commands, name)) return false;
    try {
      commands[name]();
    } catch (e) {
      // A list that is not JSON, or a tab that is gone, stops no later command.
      notify({ level: "error", title: "That did not work", body: errorMessage(e) });
    }
    return true;
  }
}
