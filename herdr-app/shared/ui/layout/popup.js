// The sizes and frames of popups and overlays.
import { checking, settings } from "herdr";
import { TEXT } from "../look.js";

/** @import { NativeElement } from "gpui-kit" */
/** @import { Theme } from "../look.js" */

export const START_SIZE = { width: 420, height: 440 };
/** Accounts, Git and the finish flow. The mod.json of Accounts has it too. */
export const DIALOG_SIZE = { width: 560, height: 600 };
/** The + menu of the tabs, whose list of agents scrolls. */
export const NEW_MENU_SIZE = { width: 320, height: 445 };
// Also in the mod.json of the Find mod.
export const FIND_SIZE = { width: 640, height: 460 };

/** The frame of what floats beside a button. Herdr draws the one of an overlay. @template {NativeElement} E @param {E} el @param {Theme} t */
export const surface = (el, t) => el.rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(TEXT).text_color(t.foreground);

// Overlay dimensions are in logical px. Leave 8 px at each window edge.
/** @param {number} [preferredWidth] @param {number} [preferredHeight] */
export function popupSize(preferredWidth = Infinity, preferredHeight = Infinity) {
  const { width, height } = window.viewport_size(), zoom = Number(settings().zoom) || 1;
  return {
    width: Math.min(preferredWidth, Math.max(0, width / zoom - 16)),
    height: Math.min(preferredHeight, Math.max(0, height / zoom - 16)),
  };
}

// Herdr keeps the opening frame when the window grows.
/** @param {{width: number, height: number}} [opening] */
export function overlaySize(opening = DIALOG_SIZE) {
  return checking() ? opening : popupSize(opening.width, opening.height);
}
