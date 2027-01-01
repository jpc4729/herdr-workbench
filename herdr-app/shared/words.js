// Numbers, lists and sentences, in the words of the window.

/** A number with commas. The engine of Herdr has no locales, so there toLocaleString() gives the bare digits. @param {number} n */
export const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");

/** Such as “1 file” and “1,204 files”. @param {number} n @param {string} noun @param {string} [many] */
export const total = (n, noun, many = `${noun}s`) => `${thousands(n)} ${n === 1 ? noun : many}`;

/** Such as “a”, “a and b” and “a, b and c”. @param {string[]} parts */
export const listed = (parts) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** @param {string} text */
export const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** A name or a message on one line, whatever is in it. @param {string} text */
export const flat = (text) => text.replace(/[\r\n\t]+/g, " ");

/** What a program printed, as a sentence. @param {string | null | undefined} text */
export const sentence = (text) => text ? capital(text).replace(/([^.!?…])$/, "$1.") : "";

/** What a list says when nothing in it matches. @param {string} query */
export const noMatch = (query) => `Nothing here has “${query}”.`;

const NAME = 32; // characters: a dialog cuts its lines, and what matters is often at the end
/** A name in a sentence. @param {string} name */
export const shortName = (name) => name.length > NAME ? `${name.slice(0, NAME - 1).trimEnd()}…` : name;
