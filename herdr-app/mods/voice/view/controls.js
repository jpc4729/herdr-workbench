// What the Voice card says about its state, and the buttons for what can be done now.
import { shortcut } from "../../../shared/ui/shortcut.js";
import { voice } from "../../../shared/window/voice.js";
import { isWriting, languageName } from "../model.js";

/** @import { Context, FocusHandle } from "gpui-kit" */
/** @import { Menu } from "../../../shared/ui/layout/menu.js" */
/** @import { Dictation } from "../state/dictation.js" */
/** @typedef {"language" | "key" | "cancel" | "paste" | "again" | "close" | "copy"} Name */
/** `about` has its key, or why it is `off`. @typedef {{ name: Name, text: string, about?: string, main?: boolean, off?: boolean, press: (cx: Context) => void }} Action */
/** @typedef {(cx: Context) => void} Act */
/**
 * What the view needs of the card. `typing`: it has the keyboard. `down`: the key is. `choosing`: the list of languages is open.
 * @typedef {{
 *   dictation: Dictation, typing: boolean, down: boolean, choosing: boolean, buttons: Record<Name, FocusHandle>, menu: Menu,
 *   leave: (cx: Context, next?: string) => void, finish: Act, take: Act, again: Act, choose: Act, endChoice: Act,
 * }} Card
 */

const TALK = "workbench-notes.voice"; // what the key does
/** @type {Name[]} */
export const BUTTONS = ["language", "key", "cancel", "paste", "again", "close", "copy"];

/** @type {Record<string, string>} */
const SAYS = { building: "Preparing Voice…", downloading: "macOS downloads this language, once…", listening: "Listening" };

/** How it goes, in a few words. @param {Card} card */
export function saysOf({ dictation: { problem, recording, heard, ending, live } }) {
  if (problem) return recording.over ? "Voice stopped" : "Voice still listens";
  return isWriting(live) || ending && heard ? "Writing your words…" : SAYS[live.state] ?? "Starting…";
}

/** What the keys do now. @param {Card} card */
export function hintOf({ typing, down, choosing, dictation }) {
  const { problem, writing, live: { state, text } } = dictation;
  if (problem) return !typing ? "" : text ? "Enter copies your words · Esc drops them" : "Esc closes";
  if (writing) return typing ? "Esc cancels" : "";
  if (choosing) return "Voice starts again in the language that you choose";
  if (state !== "listening") return `Not listening yet${down ? ", keep holding" : ""}${typing ? " · Esc cancels" : ""}`;
  const key = shortcut(TALK);
  if (!typing) return key ? `${key} pastes` : "Click Paste when you are done";
  // Before the first repeat, a quick release can have come before the card had the keyboard.
  if (down) return `Release ${voice.press.gap ? "" : "or press Enter "}to paste · Esc cancels`;
  return "Enter pastes · Esc cancels";
}

/** What can be done now, the main one last. @param {Card} card @returns {Action[]} */
export function actionsOf(card) {
  const { problem, writing, name, live: { text, state } } = card.dictation, key = (/** @type {string} */ name) => card.typing ? ` (${name})` : "";
  if (problem) return [
    ...text ? [] : [/** @type {Action} */ ({ name: "again", text: "Talk again", press: (cx) => card.again(cx) })],
    { name: "close", text: text ? "Drop words" : "Close", about: text ? `Closes the card without them${key("Esc")}` : "", press: (cx) => card.leave(cx) },
    ...text ? [/** @type {Action} */ ({ name: "copy", text: "Copy your words", about: `Puts them on the clipboard${key("Enter")}`, main: true, press: (cx) => card.take(cx) })] : [],
  ];
  /** @type {Action} */
  const cancel = { name: "cancel", text: "Cancel", about: `${text ? "Drops your words" : "Closes the card"}${key("Esc")}`, press: (cx) => card.leave(cx) };
  if (writing) return [cancel];
  const listens = state === "listening";
  return [
    // It closes the card, so not after the first word.
    ...text || shortcut(TALK) ? [] : [/** @type {Action} */ ({ name: "key", text: "Set a key…", about: "A key to hold while you talk", press: (cx) => card.leave(cx, "workbench-tabs.use-voice-key") })],
    cancel,
    { name: "paste", text: "Paste", about: listens ? `Puts your words into ${name || "the terminal"}${key("Enter")}` : "Voice does not listen yet", main: true, off: !listens, press: (cx) => card.finish(cx) },
  ];
}

/** The button with the language. @param {Card} card @returns {Action | null} */
export function languageOf(card) {
  const { live, writing, problem, canChoose } = card.dictation;
  if (live.languages.length < 2 || writing || problem) return null;
  return {
    name: "language", text: languageName(live, live.language), about: canChoose ? "The language that you talk" : "You can change the language only before your first word",
    off: !canChoose, press: (cx) => card.choosing ? card.endChoice(cx) : card.choose(cx),
  };
}
