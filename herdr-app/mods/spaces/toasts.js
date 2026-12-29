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

// The toast after a copy of `what`, such as "path", gave `text`.
/** @param {string} what @param {string} text @returns {Toast} */
export const copiedToast = (what, text) => ({ title: `Copied ${what}`, body: text, level: "success" });
