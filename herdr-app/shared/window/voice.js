// The Voice card and the button that opens it, which are in two mods. All mods share one memory of the open card.
import { closeOverlay, notify, openOverlay, run, settings } from "herdr";
import { shownTerminal } from "../sessions/live/last-terminal.js";

/** `given`: a terminal or the user has the words. `pasting`: the terminal got the keyboard for them.
 * @typedef {{ folder: string, over: boolean, given: boolean, pasting: boolean }} Recording */
/** The card on screen: its overlay, when it opened, and whether it runs. @typedef {{ id: string, at: number, ready: boolean }} Card */

// Herdr runs the command of the key again and again while it is down, and only the card gets the release, if it has the
// keyboard. So this keeps one record of the press, and a press does one thing: it opens a card, or it ends one.
/** `from`: when the key went down. `last`: when it last did or repeated, or 0 once it is up. `gap`: ms between the last two
 * of these, or 0 before the first repeat. `used`: a card ended during this press, so it does no more.
 * @typedef {{ from: number, last: number, gap: number, used: boolean }} Press */

/** `recording`: the last one, which a new one ends. @type {{ card: Card | null, press: Press, recording: Recording | null }} */
export const voice = (/** @type {any} */ (globalThis))[Symbol.for("workbench-voice")] ??= { card: null, press: { from: 0, last: 0, gap: 0, used: false }, recording: null };

export const MOD = "workbench-voice";
// The card starts with one line of words and grows down to this height.
const SIZE = { width: 580, height: 160 };
const ABOVE = 28; // px between a full card and the lower edge of the window
const LOADS = 3000; // a card that does not run after this will not come
/** A key that is down repeats for the first time sooner than `FIRST`, and then each time sooner than `NEXT`, or two gaps. */
const FIRST = 1000, NEXT = 250;

/** Whether the key can still be down. */
export const isDown = () => Date.now() - voice.press.last < (voice.press.gap ? Math.max(NEXT, 2 * voice.press.gap) : FIRST);

export const listening = () => Boolean(voice.card);

/** Open the card, or tell the open one. @param {boolean} held whether the key is down, and not a click */
export function press(held) {
  const { card } = voice, now = Date.now();
  if (held) {
    if (isDown()) Object.assign(voice.press, { last: now, gap: now - voice.press.last });
    else voice.press = { from: now, last: now, gap: 0, used: false };
    if (voice.press.used) return;
  }
  if (card?.ready) return run(`${MOD}.${held ? "press" : "finish"}`);
  if (card && now - card.at < LOADS) return;
  if (card) closeOverlay(card.id);
  voice.card = null;
  const to = shownTerminal();
  if (!to) {
    voice.press.used = true; // one message for one press
    return void notify({ level: "warning", title: "No terminal for your words", body: "Click in a terminal first, then talk." });
  }
  const zoom = Number(settings().zoom) || 1, view = window.viewport_size();
  const width = Math.min(SIZE.width, view.width / zoom - 16);
  const at = { x: (view.width - width * zoom) / 2, y: Math.max(0, view.height - (SIZE.height + ABOVE) * zoom) };
  // A window and no popup: a click beside it must not end the recording.
  voice.card = { id: "", at: now, ready: false };
  voice.card.id = openOverlay({ mod: MOD, kind: "window", frame: "none", width, at, props: { held, pane: to.pane.pane, name: to.name } });
}
