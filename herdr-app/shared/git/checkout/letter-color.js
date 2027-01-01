// The colors of the Git letters.
import { settings } from "herdr";

/** @import { Color } from "gpui-kit" */
/** @import { Letter } from "./letters.js" */

/** The colors of VS Code's Dark 2026 and Light 2026 themes. @type {Record<"dark" | "light", Record<Letter, Color>>} */
export const LETTER_COLORS = {
  dark: { M: "#e5ba7d", A: "#73c991", U: "#73c991", D: "#f48771", "!": "#f48771" },
  light: { M: "#667309", A: "#587c0c", U: "#587c0c", D: "#ad0707", "!": "#ad0707" },
};

/** The color of a letter, and of added or deleted lines and their counts. @param {Letter} letter */
export const letterColor = (letter) => LETTER_COLORS[settings().dark ? "dark" : "light"][letter];
