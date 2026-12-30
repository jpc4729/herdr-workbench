// The claims of the agent: what evidence each one has, in words, and their rows.
// A state never says that a claim is true, because the agent chose the evidence.
// The times and exit codes are from the session record. sets.js has the claims.
import { div, image } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { changeText, clock, duringText, short } from "../../shared/checks.js";
import { actionButton, alarm } from "./parts.js";
import { DRAFT, claimPrompt } from "./prompts.js";
import { sendPrompt } from "./send.js";
import { counted, folder, heading, line, link, monospace, note, noteLine, openLarge } from "./ui.js";

/** @import { Color, Context } from "gpui-kit" */
/** @import { Picture, Said, ShownClaim } from "./sets.js" */
/** @import { StepRecord } from "./record.js" */
/** @import { Shown } from "../../shared/session.js" */
/** @import { Line } from "./ui.js" */
/** `attached` is evidence from after the last edit, `undated` some that can be older, and `strange` some that can be of another checkout. @typedef {"failed" | "none" | "old" | "stopped" | "hidden" | "strange" | "undated" | "attached"} State */
/** What the panel shows for a claim. `status` says the state in words. `picture` is null if there is none to open, `step` is of the shown session or "", and `command` is on one line. `ask`: a check could give better evidence. @typedef {{ key: string, set: string, place: number, text: string, own: boolean, state: State, status: string, details: string[], picture: Picture | null, step: string, command: string, ask: boolean }} Claim */
/** `why` says why there are no claims to ask for. @typedef {{ claims: Claim[], others: Claim[], summary: string, problems: string[], why: string }} Claims */

/** The order of the claims, and how the summary counts each state. @type {Map<State, string>} */
const STATES = new Map([
  ["failed", "failed"], ["none", "without evidence"], ["old", "old"], ["stopped", "stopped"], ["hidden", "with a hidden result"], ["strange", "from an unknown folder"], ["undated", "with evidence of unknown age"], ["attached", "with evidence"],
]);
const ORDER = [...STATES.keys()];
const THUMB = { width: 96, height: 60 };
const MOST = 24; // claims of other sessions, so more come after a click

// ---- The rules -------------------------------------------------------------

/** The state and its words, without the age of the evidence. `at` is when it started. @param {ShownClaim} claim @param {number} now @returns {{ state: State, status: string, at?: number }} */
function evidence({ visual, picture, command, run, ran }, now) {
  if (visual !== null) {
    if (!picture) return { state: "none", status: "No evidence. The panel cannot show its picture." };
    if (!picture.image) return { state: "none", status: "No evidence. The file of the picture is missing." };
    if (picture.when === "before") return { state: "old", status: `Screenshot at ${clock(picture.at, now)}, from before the change` };
    return { state: "attached", status: `Screenshot at ${clock(picture.at, now)}` };
  }
  if (command === null) return { state: "none", status: "No evidence" };
  if (!run) return { state: "none", status: "No evidence. The session record has no finished run of this command." };
  if (ran === "elsewhere") return { state: "none", status: "No evidence. The command ran outside of this checkout." };
  const at = clock(run.end ?? run.at, now);
  if (run.masked) return { state: "hidden", status: `Result hidden at ${at}`, at: run.at };
  if (run.exit === null) return { state: "stopped", status: `Stopped at ${at}, with no result`, at: run.at };
  return run.exit ? { state: "failed", status: `Failed with exit code ${run.exit} at ${at}`, at: run.at } : { state: "attached", status: `Exit code 0 at ${at}`, at: run.at };
}

/** @param {ShownClaim} claim @param {number} now @param {StepRecord | null} record @returns {Claim} */
function claimOf(claim, now, record) {
  const { set, place, text, own, picture, command, run } = claim, { state, status, at } = evidence(claim, now);
  /** @type {Claim} */
  const shown = {
    key: `${set}/${place}`, set, place, text, own, state, status, details: [], picture: picture?.image ? picture : null,
    // The step that ran the command, or that looked at the picture. Only the record of its own session has it.
    step: own ? run?.step ?? record?.views.get(picture?.source) ?? "" : "", command: command === null ? "" : short(command), ask: own,
  };
  if (state === "none") return shown;
  const { edit, during, known, edited } = claim.age, strange = Boolean(run) && !claim.ran;
  if (strange) shown.details.push("Nobody can tell which folder the command ran in.");
  if (edit) shown.details.unshift(`${at === undefined ? "" : `The run started at ${clock(at, now)}. `}${changeText(edit, now)}`);
  if (state !== "attached") return shown;
  if (edit) return { ...shown, state: "old", status: `${status}, older than the last ${edit.path === null ? "edit" : "change"}` };
  if (strange) return { ...shown, state: "strange", status: `${status}, in an unknown folder` };
  if (during) return { ...shown, state: "undated", status: `${status}, but a file changed during the command`, details: [duringText(during, "the check")] };
  if (!known) return { ...shown, state: "undated", status: `${status}. The last edit is unknown.` };
  return { ...shown, status: `${status}, ${edited ? "after the last edit" : "with no edits in this session"}`, ask: false };
}

/** The claims in words, the gaps first. @param {Said} said @param {number} now @param {StepRecord | null} [record] @returns {Claims} */
export function claimsOf({ claims: own, others, problems, why }, now, record = null) {
  /** @param {ShownClaim[]} claims */
  const sorted = (claims) => claims.map((claim) => claimOf(claim, now, record)).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const claims = sorted(own), counts = [...ORDER].reverse().flatMap((state) => {
    const count = claims.filter((claim) => claim.state === state).length;
    return count ? [`${count} ${STATES.get(state)}`] : [];
  });
  return { claims, others: sorted(others), problems, why, summary: claims.length ? `${counted(claims.length, "claim")}: ${counts.join(", ")}` : "" };
}

/** @param {Claim} claim */
const wordsOf = ({ text, status, details, command }) => [text, status, ...details, command];

/** The picture of a claim. It keeps its shape and is never enlarged. @param {Claim} claim @param {"image" | "thumb"} size */
export function drawing({ set, picture }, size) {
  const file = picture[size] ?? picture.image;
  return image(`data/session-visuals/${set}/${file}`).size_full().max_w(picture.width).max_h(picture.height);
}

// ---- The rows --------------------------------------------------------------

export class ClaimRows {
  /** @param {(step: string, cx: Context) => void} go shows a step in Activity */
  constructor(go) {
    this.go = go;
    /** Whether the claims of other sessions show, and how many of them. */
    this.open = false;
    this.most = MOST;
  }

  /** @param {Claim} claim @param {Shown} shown @param {string} block why the session takes no prompt @param {Record<string, Color>} t @returns {Line} */
  claim(claim, shown, block, t) {
    const { key, set, place, text, state, status, details, picture, step, command, ask } = claim, askId = `ask-${key}`, stepId = `claim-step-${key}`;
    const open = picture && (() => openLarge({ show: "picture", at: key }));
    /** @param {Context} cx */
    const show = (cx) => this.go(step, cx);
    /** @param {Context} cx */
    const send = (cx) => { if (!block) sendPrompt(shown, claimPrompt(set, place), cx); };
    const color = state === "failed" ? t.ansi9 : state === "attached" || state === "undated" ? t.muted : alarm(t);
    const about = [text, status, ...details, ...command ? [`Command: ${command}`] : []].map((part) => part.replace(/\.?$/, ".")).join(" ");
    return { words: wordsOf(claim), stops: [{ id: key, press: open }, ...step ? [{ id: stepId, press: show }] : [], ...ask ? [{ id: askId, press: send }] : []], draw: (chosen) => v_flex().id(`claim-${key}`).role("list_item").accessibility_label(about)
      .flex_none().px(14).py(9).gap(6).when(chosen === key, (el) => el.bg(t.selected))
      .child(h_flex().gap(12).items_start()
        .child(v_flex().flex_1().min_w(0).gap(1).line_height("19px")
          .child(div().font_medium().child(text))
          .child(div().text_color(state === "failed" && chosen === key ? t.foreground : color).child(status))
          .when(Boolean(command), (el) => el.child(div().id(`claim-command-${key}`).truncate().tooltip(command).font_family(monospace()).text_size(12).line_height("17px").text_color(t.muted).child(command)))
          .children([...details, ...ask && block ? [block] : []].map((detail) => note(detail, t))))
        .when(Boolean(picture), (el) => el.child(Button.new(`claim-picture-${key}`).flex().flex_none().items_center().justify_center().w(THUMB.width).h(THUMB.height).p(1)
          .rounded(6).border_1().border_color(t.border).overflow_hidden().bg(t.canvas).cursor_pointer().tooltip("Open large").accessibility_label(`Picture of “${text}”. Open large`)
          .hover((s) => s.border_color(t.input)).focus((s) => s.border_color(t.accent)).on_click(open).child(drawing(claim, "thumb")))))
      .when(Boolean(step) || ask, (el) => el.child(h_flex().gap(8).items_center()
        .when(ask, (el) => el.child(actionButton(askId, { button: "Ask to check", about: `Asks the session to check claim ${place} and to save the result. ${DRAFT}`, block }, chosen === askId, t).on_click((_e, cx) => send(cx))))
        .when(Boolean(step), (el) => el.child(link(stepId, "Show step", "Show the step with this evidence in Activity", t).when(chosen === stepId, (el) => el.bg(t.selected)).on_click((_e, cx) => show(cx)))))) };
  }

  /** The claims of the session, then those of the other sessions. With `fits`, only those that the filter finds, also in the fold. @param {Claims} claims @param {Shown} shown @param {string} block @param {((words: string[]) => boolean) | null} fits @param {Record<string, Color>} t @returns {Line[]} */
  lines({ claims, others, summary, problems }, shown, block, fits, t) {
    /** @param {Claim} claim */
    const draw = (claim) => this.claim(claim, shown, block, t), title = "Other sessions on this branch";
    if (fits) {
      const [found, elsewhere] = [claims, others].map((all) => all.filter((claim) => fits(wordsOf(claim))).map(draw));
      return [
        ...found.length ? [heading("claims", "Claims", `${found.length} found`, t), ...found] : [],
        ...elsewhere.length ? [heading("claims-others", title, `${elsewhere.length} found`, t), ...elsewhere] : [],
      ];
    }
    const more = Math.min(others.length - this.most, MOST);
    /** @param {Context} cx */
    const fold = (cx) => { this.open = !this.open; cx.notify(); };
    /** @param {Context} cx */
    const press = (cx) => { this.most += MOST; cx.notify(); };
    return [
      ...claims.length ? [heading("claims", "Claims", summary, t)] : [],
      ...problems.map((text, i) => noteLine(`claims-problem-${i}`, text, t)), ...claims.map(draw),
      ...others.length ? [folder("claims-others", title, others.length, counted(others.length, "claim"), !this.open, fold, t)] : [],
      ...this.open ? others.slice(0, this.most).map(draw) : [],
      ...this.open && more > 0 ? [line("claims-more", () => h_flex().flex_none().px(14).py(8).child(link("claims-more-button", `Show ${more} more`, "Show more claims", t).on_click((_e, cx) => press(cx))), t, press)] : [],
    ];
  }
}
