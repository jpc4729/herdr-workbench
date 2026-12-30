// The words of the sidebar's toasts.
import { spacesIcon } from "../../shared/paths.js";

/** @typedef {Parameters<typeof import("herdr").notify>[0]} Toast */

/** @param {unknown} error */
export function errorText(error) {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  return String(message ?? error);
}

/** @param {string} s */
export const capital = (s) => s[0].toUpperCase() + s.slice(1);

// Herdr draws a warning toast with the gray working dot: this icon marks it.
const WARNING_ICON = spacesIcon("toast-warning");

// The toast `n`, as notify takes it, with the warning icon when it is a warning.
/** @param {Toast} n */
export const withWarningIcon = (n) => (n.level === "warning" ? { ...n, icon: WARNING_ICON } : n);

/** Why a request runs nothing. `reason` ends the title of the warning, `body` is its text and `action` what a click on it runs. */
export class Refusal extends Error {
  /** @param {string} reason @param {string} [body] @param {Toast["action"]} [action] */
  constructor(reason, body, action) {
    super(reason);
    this.body = body;
    this.action = action;
  }
}
