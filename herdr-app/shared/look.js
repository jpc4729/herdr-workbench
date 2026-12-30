// The look of the panels that continue the terminal: its font, its size, one mark at the left of each line, and color
// only where it means something.
import { settings } from "herdr";

/** @import { Color } from "gpui-kit" */

/** In px: from the edge, of the mark, and between it and the text. */
export const PAD = 14, MARK = 14, GAP = 8;

export const font = () => String(settings().font_family ?? "JetBrains Mono");
/** The size of the text of the terminal. */
export const textSize = () => Number(settings().font_size) || 13;
/** Between two lines of text, in px. */
export const lineSize = () => Math.round(textSize() * 1.5);
/** A button does not take it from what is around it. @returns {`${number}px`} */
export const lineHeight = () => `${lineSize()}px`;

/** The yellow of a dark theme is as bright as a warning. @param {Record<string, Color>} t @returns {Color} */
export const amber = (t) => settings().dark ? "#E0B264" : t.ansi3;

/** Each part as a sentence. @param {(string | null)[]} parts */
export const spoken = (...parts) => parts.filter(Boolean).map((part) => part.replace(/[.:]?$/, ".")).join(" ");
