// Sends one prompt to the session that the panel shows. All buttons use it, and
// share what was sent, so a second click anywhere sends nothing.
import { agents, hc, terminals } from "herdr";
import { NOT_SENT, SENDING, SENT, UNSURE, WAITING, refusal } from "./prompts.js";
import { confirmSession, redrawPanels } from "../../shared/session.js";

/** @import { Context } from "gpui-kit" */

const LIMIT = 65000; // up to 30 s each for the session check and hc
const SLOW = 2000; // `hc` takes less, unless it waits for an unsent draft
const REST = 5000; // until the session says that it works
const REST_FAILED = 15000; // to read why
const REFUSED = [3, 9, 10]; // no such terminal, blocked, another state: `hc` typed nothing

/** Why a terminal gets no prompt for a short time. @type {Map<string, { text: string, until: number }>} */
const holds = (/** @type {any} */ (globalThis))[Symbol.for("workbench-checks.sends.v1")] ??= new Map();

/** @param {string} terminal @param {string} text @param {number} time */
function hold(terminal, text, time) {
  holds.set(terminal, { text, until: Date.now() + time });
  redrawPanels();
}

/** @param {string} terminal */
function statusOf(terminal) {
  // agents() gives an error as `blocked`.
  if (terminals().find(({ address }) => address === terminal)?.status === "error") return "error";
  return agents().find(({ address }) => address === terminal)?.status;
}

/** Why a click sends nothing now, or "". Show it at the button. @param {string} terminal */
export function sendBlock(terminal) {
  const held = holds.get(terminal);
  return held && Date.now() < held.until ? held.text : refusal(statusOf(terminal));
}

/** Send `text` once, if the session can take it. It must have no text of the user: see prompts.js. @param {import("../../shared/session.js").Shown} shown @param {string} text @param {Context} cx */
export function sendPrompt(shown, text, cx) {
  if (!shown.target) return;
  const { terminal } = shown.target;
  const status = statusOf(terminal);
  if (sendBlock(terminal)) return;
  hold(terminal, SENDING, LIMIT);
  cx.notify();
  cx.spawn(async (cx) => {
    let result = NOT_SENT;
    try {
      if (await confirmSession(shown) && statusOf(terminal) === status) {
        result = UNSURE;
        const sending = holds.get(terminal);
        cx.spawn(async (cx) => {
          await cx.sleep(SLOW);
          if (holds.get(terminal) !== sending) return;
          hold(terminal, WAITING, LIMIT);
          cx.notify();
        });
        // `--if idle` refuses `done`, a session whose end the user has not seen.
        const { code } = await hc(["send", ...status === "idle" ? ["--if", "idle"] : [], "--", terminal, text]);
        if (code === 0) result = SENT;
        else if (REFUSED.includes(code)) result = NOT_SENT;
      }
    } catch { /* The error can quote the prompt. */ }
    const rest = result === SENT ? REST : REST_FAILED;
    hold(terminal, result, rest);
    cx.notify();
    await cx.sleep(rest);
    redrawPanels();
    cx.notify();
  });
}
