// Moves terminals between tabs: to a tab of their own, or beside the terminals of a neighbor.
import { notify, panes, run } from "herdr";
import { find, inTab } from "./facts.js";

/** @import { AsyncContext } from "gpui-kit" */

// Each look waits 20 ms. Another machine can take some seconds to answer.
const MOVE_LOOKS = 500;

// Herdr has no command for this: the terminal runs on without a pane for a
// moment, then gets one in the other place. Herdr drops the second command
// without an error if the pane is still there, so this waits for each step.
/** @param {string} terminal @param {"tab" | "right"} place @param {string} home a tab of the space where it goes @param {AsyncContext} cx */
async function moveTerminal(terminal, place, home, cx) {
  const from = panes().find((p) => p.terminal === terminal)?.tab, shown = () => panes().some((p) => p.terminal === terminal);
  /** @param {boolean} on */
  const until = async (on) => { for (let i = 0; i < MOVE_LOOKS && shown() !== on; i++) await cx.sleep(20); };
  run("terminal.park", { terminal });
  await until(false);
  for (let i = 0; i < 3 && !shown(); i++) {
    // The person can go to another space during the wait, and Herdr then refuses.
    if (!find(home)?.space.active) await showTab(home, cx).catch(() => {});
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
async function showTab(id, cx) {
  run("tab.select", { id });
  const shows = () => find(id)?.space.active;
  for (let i = 0; i < 100 && !shows(); i++) await cx.sleep(20);
  if (!shows()) throw Error("The space of this tab did not open, so nothing moved.");
}

/** @param {string} pane @param {AsyncContext} cx */
export async function ownTab(pane, cx) {
  const from = panes().find((p) => p.pane === pane);
  if (!from?.terminal || inTab(from.tab).length < 2) return;
  await showTab(from.tab, cx);
  await moveTerminal(from.terminal, "tab", from.tab, cx);
}

/** Moves the terminals of a tab beside the tab at its left, or at its right if it is the first. @param {string} id @param {AsyncContext} cx */
export async function join(id, cx) {
  const found = find(id);
  if (!found) return;
  const { tabs } = found.space, at = tabs.findIndex((t) => t.id === id), into = tabs[at - 1] ?? tabs[at + 1], moving = inTab(id);
  if (!into) return;
  if (moving.some((p) => !p.terminal)) {
    notify({ title: "Only terminals can join another tab", body: "Drag or open the file beside a terminal instead.", timeout: 4000 });
    return;
  }
  await showTab(into.id, cx);
  for (const { terminal } of moving) await moveTerminal(terminal, "right", into.id, cx);
}
