// The question before something that the user cannot take back at once. workbench-confirm draws it, and its yes runs a command.
import { openOverlay } from "herdr";

/** A line of the question: an agent or a name, or with `as` a line of code, a commit or a file with its Git letter. @typedef {string | { text: string, as: "code" | "commit" | import("../git/checkout/letters.js").Letter }} Line */
/** `detail` says in one or two sentences what is lost, and `verb` is the main button, with its object: “End agent”. `destructive` is for a loss that the user cannot undo.
 * @typedef {{ title: string, detail: string, lines?: Line[], verb: string, destructive?: boolean, command: { name: string, args?: Record<string, unknown> } }} Question */

const WIDTH = 460;
// In px, as mods/confirm draws them: the frame with the buttons, a row of the title, one of the sentence, and one of a line with its gap.
const FRAME = 100, TITLE_ROW = 20, ROW = 18, LINE_ROW = 24;
// The letters in a row of each, a few less than fit.
const TITLE_LETTERS = 42, LETTERS = 58, MAX_TITLE = 3;
const LINES = 6;
const NAME = 32; // characters of a name in a question: the dialog cuts its lines, and the state is at the end
/** @type {Record<string, string>} */
const STATE = { working: "is working", blocked: "waits for you", done: "has finished", idle: "is idle" };

/** @param {string} name */
export const shortName = (name) => name.length > NAME ? `${name.slice(0, NAME - 1).trimEnd()}…` : name;

/** A program and what it does, such as “Claude Code, “Fix rounding”, is working”. A title that is only the name of the program says nothing. @param {{ program?: string | null, title?: string, status: string | null }} agent */
export const agentLine = ({ program, title, status }) => `${program ?? "An agent"}${title && title !== program ? `, “${shortName(title)}”,` : ""} ${STATE[status] ?? "is open"}`;

/** The first lines, and how many more there are. @template T @param {T[]} lines @param {number} [most] @returns {(T | string)[]} */
export const firstLines = (lines, most = LINES) => lines.length > most ? [...lines.slice(0, most), `and ${lines.length - most} more`] : lines;

/** @param {string} text @param {number} letters */
const rows = (text, letters) => Math.max(1, Math.ceil(text.length / letters));

/** The overlay of a question, as high as its text. @param {Question} question */
export const question = ({ lines = [], destructive = false, ...rest }) => ({
  mod: "workbench-confirm", kind: /** @type {const} */ ("dialog"), width: WIDTH,
  height: FRAME + TITLE_ROW * Math.min(MAX_TITLE, rows(rest.title, TITLE_LETTERS)) + ROW * rows(rest.detail, LETTERS) + LINE_ROW * lines.length,
  props: { ...rest, lines, destructive },
});

/** @param {Question} asked @returns {string} the overlay */
export const askFirst = (asked) => openOverlay(question(asked));

/** `hint` says what an empty name does. The command gets the name as `name`. @typedef {{ title: string, value: string, hint: string, command: { name: string, args: Record<string, unknown> } }} Naming */
/** Herdr's own prompt for a name, with a title that says of what. @param {Naming} naming @returns {string} the overlay */
export const askName = (naming) => openOverlay({ mod: "prompt", kind: "dialog", width: 420, height: 204, props: naming });
