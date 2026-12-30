// The Voice card and the button that opens it, which are in two mods. All mods share one memory of the open card.
import { closeOverlay, notify, openOverlay, run, settings } from "herdr";
import { shownTerminal } from "./last-terminal.js";

/** The card on screen: its overlay, when it opened, and whether it runs. @typedef {{ id: string, at: number, ready: boolean }} Card */

/** `ended`: when the key that ended a card last went down or repeated, or 0 once it is up. `repeats`: it came again since then. @type {{ card: Card | null, ended: number, repeats: boolean }} */
export const voice = (/** @type {any} */ (globalThis))[Symbol.for("workbench-voice.card")] ??= { card: null, ended: 0, repeats: false };

export const MOD = "workbench-voice";
export const SIZE = { width: 580, height: 124 };
const ABOVE = 28; // px between the card and the lower edge of the window
const LOADS = 3000; // a card that does not run after this will not come
/** A key that is down repeats for the first time sooner than `FIRST`, and then each time sooner than `NEXT`. */
export const FIRST = 1000;
const NEXT = 250;

export const listening = () => Boolean(voice.card);

/** Open the card, or tell the open one. @param {boolean} held whether the key is down, and not a click */
export function press(held) {
  const { card } = voice;
  if (card?.ready) return run(`${MOD}.${held ? "press" : "finish"}`);
  if (card && Date.now() - card.at < LOADS) return;
  // The key that ended the last card is still down. That is no new press.
  const still = held && Date.now() - voice.ended < (voice.repeats ? NEXT : FIRST);
  Object.assign(voice, { ended: still ? Date.now() : 0, repeats: still });
  if (still) return;
  if (card) closeOverlay(card.id);
  voice.card = null;
  const to = shownTerminal();
  if (!to) return void notify({ level: "warning", title: "No terminal for your words", body: "Click in a terminal first, then talk." });
  const zoom = Number(settings().zoom) || 1, view = window.viewport_size();
  const width = Math.min(SIZE.width, view.width / zoom - 16);
  const at = { x: (view.width - width * zoom) / 2, y: Math.max(0, view.height - (SIZE.height + ABOVE) * zoom) };
  // A window and no popup: a click beside it must not end the recording.
  voice.card = { id: "", at: Date.now(), ready: false };
  voice.card.id = openOverlay({ mod: MOD, kind: "window", frame: "none", width, height: SIZE.height, at, props: { held, pane: to.pane.pane, name: to.name } });
}
