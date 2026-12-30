// “Sharpen what I typed”: the card beside the Sharpen button, and a hold of that
// button. It takes the text in the input box of the last terminal, and the result
// takes its place there.
// workbench-sharpen.py does both, so a run also ends well when the app closes.
import { div, svg } from "gpui-kit";
import { Button, HoverCard, v_flex } from "gpui-base";
import { notify, setShared, shared, writeTextFile } from "herdr";
import { giveKeyboardBack } from "../../shared/focus.js";
import { TOOLS } from "../../shared/fork.js";
import { errorMessage } from "../../shared/open.js";
import { CHANGED, RECENT, choices, entryId, toolName } from "../../shared/sharpen-model.js";
import { RepoSource, SessionSource, blockedMode, checkSession, chosenMode, helper } from "../../shared/sharpen-source.js";
import { shownTarget } from "../../shared/target.js";

/** @import { Color, Context, Element, MouseButtonEvent, MouseMoveEvent, Task } from "gpui-kit" */
/** @import { Choice, Repo, Session } from "../../shared/sharpen-model.js" */
/** @import { Target } from "../../shared/target.js" */

/** The command that stops the run of the last terminal, or with `:` and its address of another one. */
export const STOP = "sharpen-stop";
const POLL = 1000, LOOK = 10_000, MISSES = 10;
const HOLD = 1000; // a press on the button this long is a hold, not a click
const OPEN = { name: "workbench-notes.sharpen" };

/** Why this terminal has no text to sharpen, or "". @param {Target | null} target */
function refusal(target) {
  if (!target || !TOOLS[target.live.tool]) return "The last terminal has no Claude Code, Codex, Grok or Antigravity.";
  if (target.machine) return `This session is on ${target.machine}. Sharpen works only on this Mac.`;
  if (target.status === "blocked") return `${target.program} waits for your answer.`;
  return "";
}

/** Which tool a run uses, and what that gets. @param {{ session: Session | null, repo: Repo | null }} reads @param {Choice} choice */
function sends({ session, repo }, choice) {
  const more = session ? ` and the session “${session.name}”` : repo ? ` and the instructions, README and file names of ${repo.name}` : " alone";
  return `Uses ${toolName(choice)} with your text${more}. The result takes the place of your text. Nothing presses Enter.`;
}

/** Whether the pointer is on the element of the event. @param {MouseButtonEvent | MouseMoveEvent} event */
const inside = ({ local_position: p, bounds: b }) => Boolean(p && b) && p.x >= 0 && p.y >= 0 && p.x < b.width && p.y < b.height;

export class QuickSharpen {
  constructor() {
    this.session = new SessionSource(checkSession);
    this.repo = new RepoSource();
    this.near = false; // the pointer is on the button
    /** The press on the button that is not a hold yet. @type {Task | null} */
    this.pressed = null;
    this.held = false; // the press was a hold, and its click has not come
    /** The run of each terminal, "" until it has an ID. @type {Map<string, string>} */
    this.running = new Map();
  }

  release() {
    this.session.closed = true;
    this.letGo();
  }

  /** The button goes down. A hold sharpens the text while it is still down. @param {Context} cx */
  press(cx) {
    this.letGo();
    this.held = false;
    this.pressed = cx.timer.after(HOLD, (cx) => {
      this.pressed = null;
      this.held = true;
      giveKeyboardBack(); // the press took it, and the next Enter is for the terminal
      this.start(cx);
    });
  }

  letGo() {
    this.pressed?.cancel();
    this.pressed = null;
  }

  /** The pointer leaves the button before the hold. The press took the keyboard, and no panel opens to use it. */
  leave() {
    if (!this.pressed) return;
    this.letGo();
    giveKeyboardBack();
  }

  /** Whether a click on the button only ends a hold. It says so once. */
  endsHold() {
    const { held } = this;
    this.held = false;
    return held;
  }

  /** What a run gets beside the text: the scope that the user chose in the panel. Without a choice, the session, else the repo, else nothing. */
  reads() {
    const mode = chosenMode(), session = this.session.found.state === "ready" ? this.session.found.session : null;
    if (mode === "global") return { session: null, repo: null };
    return { session: mode === "repo" ? null : session, repo: this.repo.found.repo };
  }

  looking() {
    return chosenMode() !== "global" && (this.session.found.state === "looking" || this.repo.found.state === "looking");
  }

  /** Why the chosen scope cannot be read, or "". It never sends another scope in its place. */
  blocked() {
    const mode = chosenMode(), why = mode ? blockedMode(mode, this.session.found, this.repo.found) : "";
    return why && `${why} Choose another scope in Sharpen.`;
  }

  /** @param {Context} cx */
  look(cx) {
    this.session.now(cx);
    this.repo.now(cx);
  }

  /** Look again at the next `look`, with nothing from before: the session can have its first reply now, or the folder a repo. */
  reset() {
    this.session.reset();
    this.repo.reset();
  }

  /** What a click sends, before the user clicks. */
  says() {
    return this.looking() ? "Looking at this terminal…" : this.blocked() || sends(this.reads(), choices(shared(RECENT))[0]);
  }

  /** `card`: a click on the card, which said what it sends. The command and a hold say it in a notice. @param {Context} cx */
  start(cx, card = false) {
    const target = shownTarget(), why = refusal(target);
    if (target && this.running.has(target.terminal)) return this.active(target);
    if (why) return void notify({ level: "warning", title: "Nothing to sharpen", body: why });
    const { terminal } = target, said = card ? this.says() : "";
    this.running.set(terminal, "");
    if (!card) this.reset();
    this.look(cx);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.run(target, said, cx);
      } catch (e) {
        notify({ level: "error", title: "Your text was not sharpened", body: errorMessage(e) });
      }
      this.running.delete(terminal);
      cx.notify();
    });
  }

  /** The command again during a run. Sharpen can show another list than the one with this run, so stop it from here. @param {Target} target */
  active({ terminal, name }) {
    const starts = !this.running.get(terminal);
    notify({
      level: "warning", title: `Sharpen already runs in “${name}”`,
      body: starts ? "It reads your text now." : "Click to stop it, or choose “Stop sharpening” in the command palette.",
      ...(starts ? {} : { action: { name: `workbench-notes.${STOP}:${terminal}` } }),
    });
  }

  /** @param {Target} target @param {string} said on the card, else "" @param {Context} cx */
  async run(target, said, cx) {
    const { terminal, live, name } = target;
    for (let waited = 0; this.looking() && waited < LOOK; waited += 50) await cx.sleep(50);
    if (shownTarget()?.terminal !== terminal) throw Error("You went to another terminal, so nothing was sent.");
    const blocked = this.blocked();
    if (blocked) throw Error(blocked);
    const reads = this.reads(), { session, repo } = reads;
    if (session && !await this.session.confirm(session)) {
      this.session.forget();
      throw Error("This terminal has another session now, so nothing was sent. Try again.");
    }
    const choice = choices(shared(RECENT))[0], { tool, model, name: called, effort } = choice, id = entryId(Date.now());
    // The card can be from before a keyboard switch to this terminal.
    if (said && said !== sends(reads, choice)) throw Error("The card did not say what this terminal sends now, so nothing was sent. Read it again.");
    const draft = { terminal, tool: TOOLS[live.tool], pid: live.pid };
    const folder = (await helper("folder")).trim();
    await writeTextFile(`${folder}/${id}.json`, JSON.stringify({ state: "queued", prompt: "", tool, model, name: called, effort, session, repo, draft }), null);
    await helper("run", id); // it takes the text before it returns
    this.running.set(terminal, id);
    setShared(CHANGED, id);
    cx.notify();
    if (!said) notify({ level: "info", title: `Sharpening your text with ${toolName(choice)}`, body: sends(reads, choice) });
    for (let missed = 0;;) {
      await cx.sleep(POLL);
      let now;
      try { now = JSON.parse(await helper("state", id)); }
      catch (e) {
        if (++missed < MISSES) continue; // the run goes on without the app
        throw Error(`Sharpen does not answer, but the run can still end. Look in Sharpen. ${errorMessage(e)}`);
      }
      missed = 0;
      const { state, error, kept } = now;
      if (state === "queued" || state === "running") continue;
      setShared(CHANGED, `${id} ${state}`);
      if (state === "failed" && !/^You stopped/.test(error)) notify({ level: "error", title: "Your text was not sharpened", body: `${error} Your text stays in “${name}”.`, action: OPEN });
      else if (kept) notify({ level: "warning", title: "The sharpened prompt is in Sharpen", body: kept, action: OPEN });
      else if (state === "done" && shownTarget()?.terminal !== terminal) notify({ level: "success", title: "Your text is sharpened", body: `Read it in “${name}”, then press Enter.` });
      return;
    }
  }

  /** @param {Context} cx @param {string} [terminal] @returns {void} */
  stop(cx, terminal = shownTarget()?.terminal) {
    const id = this.running.get(terminal);
    if (!id) return void notify({ level: "warning", title: "Nothing to stop", body: id === "" ? "Sharpen still reads your text. Try again in a moment." : "Sharpen has no run in this terminal." });
    cx.spawn(async () => {
      try { await helper("stop", id); }
      catch (e) { notify({ level: "error", title: "Could not stop Sharpen", body: errorMessage(e) }); }
    });
  }

  /** The button of the panel with the card beside it. @param {Element} trigger @param {Record<string, Color>} t @param {Context} cx */
  render(trigger, t, cx) {
    if (this.near) this.look(cx);
    const target = shownTarget(), why = refusal(target), id = target && this.running.get(target.terminal), busy = id !== undefined && id !== null;
    const off = !busy && (Boolean(why) || this.looking() || Boolean(this.blocked()));
    const action = Button.new("quick-sharpen").flex().w_full().h(32).px(10).gap(8).items_center().justify_start().rounded(7).font_medium().disabled(off || id === "")
      .text_color(off ? t.muted : t.foreground).accessibility_label(busy ? "Stop sharpening" : "Sharpen what I typed")
      .when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
        .on_click((_e, cx) => {
          giveKeyboardBack(); // as for a hold
          if (busy) this.stop(cx, target.terminal);
          else this.start(cx, true);
        }))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(svg("mods/workbench-sharpen/pencil.svg").size(15).flex_none().text_color(off ? t.muted : t.accent))
      .child(busy ? id ? "Sharpening… Stop" : "Reading your text…" : "Sharpen what I typed");
    return HoverCard.new("quick-sharpen-card").anchor("right_center").open_delay(250).close_delay(300)
      .trigger(div().id("quick-sharpen-spot").on_hover((near, cx) => {
        if (near && !this.near && !this.looking()) this.reset(); // a run can wait for a look
        this.near = near;
        cx.notify();
      })
        .on_window_mouse_move((e) => { if (e.pressed_button !== "left" || !inside(e)) this.leave(); })
        .on_window_mouse_up("left", (e) => {
          if (inside(e)) return this.letGo();
          this.leave();
          this.held = false; // no click comes
        })
        .child(trigger))
      .content(v_flex().id("quick-sharpen-menu").w(264).p(6).gap(4).mr(8).rounded(10).bg(t.raised).border_1().border_color(t.border).shadow_lg().text_size(11).line_height("15px")
        .child(action)
        .child(div().px(10).pb(6).text_color(t.muted).child(why || this.says()))
        .when(!off && !busy, (el) => el.child(div().px(10).pb(6).text_color(t.muted).child("You can also hold the icon for a second."))));
  }
}
