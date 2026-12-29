// “Sharpen what I typed”: the card beside the Sharpen button. It takes the text
// in the input box of the last terminal, and the result takes its place there.
// workbench-sharpen.py does both, so a run also ends well when the app closes.
import { div, svg } from "gpui-kit";
import { Button, HoverCard, v_flex } from "gpui-base";
import { notify, setShared, shared, writeTextFile } from "herdr";
import { TOOLS } from "../../shared/fork.js";
import { errorMessage } from "../../shared/open.js";
import { CHANGED, RECENT, choices, entryId, provider } from "../../shared/sharpen-model.js";
import { RepoSource, SessionSource, checkSession, helper } from "../../shared/sharpen-source.js";
import { shownTarget } from "../../shared/target.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Choice, Repo, Session } from "../../shared/sharpen-model.js" */
/** @import { Target } from "../../shared/target.js" */

/** The command that stops the run of the last terminal, or with `:` and its address of another one. */
export const STOP = "sharpen-stop";
const POLL = 1000, LOOK = 10_000, MISSES = 10;
const OPEN = { name: "workbench-notes.sharpen" };

/** Why this terminal has no text to sharpen, or "". @param {Target | null} target */
function refusal(target) {
  if (!target || !TOOLS[target.live.tool]) return "The last terminal has no Claude Code, Codex, Grok or Antigravity.";
  if (target.machine) return `This session is on ${target.machine}. Sharpen works only on this Mac.`;
  if (target.status === "blocked") return `${target.program} waits for your answer.`;
  return "";
}

/** What a run sends, and to whom. @param {{ session: Session | null, repo: Repo | null }} reads @param {Choice} choice */
function sends({ session, repo }, choice) {
  const more = session ? `the session “${session.name}” and ` : repo ? `the instructions, README and file names of ${repo.name} and ` : "only ";
  return `Sends ${more}your text to ${provider(choice)}. The result takes the place of your text. Nothing presses Enter.`;
}

export class QuickSharpen {
  constructor() {
    this.session = new SessionSource(checkSession);
    this.repo = new RepoSource();
    this.near = false; // the pointer is on the button
    /** The run of each terminal, "" until it has an ID. @type {Map<string, string>} */
    this.running = new Map();
  }

  release() {
    this.session.closed = true;
  }

  /** What a run gets beside the text: the session, else the repo, else nothing. As the panel does by default. */
  reads() {
    const session = this.session.found.state === "ready" ? this.session.found.session : null;
    return { session, repo: this.repo.found.repo };
  }

  looking() {
    return this.session.found.state === "looking" || this.repo.found.state === "looking";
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
    return this.looking() ? "Looking at this terminal…" : sends(this.reads(), choices(shared(RECENT))[0]);
  }

  /** `card`: a click on the card, which said what it sends. The command says it in a notice. @param {Context} cx */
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
    if (!said) notify({ level: "info", title: `Sharpening your text with ${provider(choice)}`, body: sends(reads, choice) });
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

  /** @param {Context} cx @param {string} [terminal] */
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
    const off = !busy && (Boolean(why) || this.looking());
    const action = Button.new("quick-sharpen").flex().w_full().h(32).px(10).gap(8).items_center().justify_start().rounded(7).text_size(12.5).font_medium().disabled(off || id === "")
      .text_color(off ? t.muted : t.foreground).accessibility_label(busy ? "Stop sharpening" : "Sharpen what I typed")
      .when(!off, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.selected))
        .on_click((_e, cx) => busy ? this.stop(cx, target.terminal) : this.start(cx, true)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(svg("mods/workbench-notes/wand-sparkles.svg").size(15).flex_none().text_color(off ? t.muted : t.accent))
      .child(busy ? id ? "Sharpening… Stop" : "Reading your text…" : "Sharpen what I typed");
    return HoverCard.new("quick-sharpen-card").anchor("right_center").open_delay(250).close_delay(300)
      .trigger(div().id("quick-sharpen-spot").on_hover((near, cx) => {
        if (near && !this.near && !this.looking()) this.reset(); // a run can wait for a look
        this.near = near;
        cx.notify();
      }).child(trigger))
      .content(v_flex().id("quick-sharpen-menu").w(264).p(6).gap(4).mr(8).rounded(10).bg(t.raised).border_1().border_color(t.border).shadow_lg()
        .child(action)
        .child(div().px(10).pb(6).text_size(12).line_height("16px").text_color(t.muted).child(why || this.says())));
  }
}
