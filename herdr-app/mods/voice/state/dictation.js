// The recording of the card: it starts, the words come, and they go into the terminal, without Enter.
import { focused, notify, panes, run, setShared, shared } from "herdr";
import { errorMessage, exceptionMessage } from "../../../shared/errors.js";
import { MOD, voice } from "../../../shared/window/voice.js";
import { folderOf, listen, readLive, tell } from "../data/listener.js";
import { isWriting } from "../model.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { Recording } from "../../../shared/window/voice.js" */
/** @import { Live } from "../model.js" */
/** `leave`: it is over. `focus`: the user must read something. `keyUp` waits until no key is down that the terminal would get, and `watch` comes at each look at the recording.
 * @typedef {{ leave: (cx: AsyncContext) => void, focus: () => void, keyUp: (cx: AsyncContext) => Promise<boolean>, watch: (cx: AsyncContext) => void }} Tell */

const LANGUAGE = `${MOD}.language`; // the last choice
const POLL = 60;

export class Dictation {
  /** @type {Live} */
  live = { state: "starting", text: "", level: 0, language: "", languages: [], names: [], error: "" };
  heard = false; // it listened, so the user could say something
  ending = false; // the user is done
  dropped = false; // the user does not want the words, or has them
  unstopped = false; // it listened on after the user was done, so the words can have more than the user wants
  /** The end that the user asked for, on its way to the listener. @type {Promise<void> | null} */
  stopping = null;
  problem = "";
  /** The recording that shows. @type {Recording | null} */
  recording = null;
  count = 0;

  /** `pane` gets the text, also if the user goes to another one, and `name` is what the user calls it. @param {string} pane @param {string} name @param {Tell} tell */
  constructor(pane, name, tell) {
    this.pane = pane;
    this.name = name;
    this.tell = tell;
  }

  /** @param {Recording} recording */
  shows(recording) { return recording === this.recording && !this.dropped; }

  terminal() { return panes().find((p) => p.pane === this.pane); }

  /** The terminal waits for an answer, so nothing is pasted there. */
  get blocked() { return this.terminal()?.status === "blocked"; }

  /** The recording ended, and the last words come. */
  get writing() { return this.ending || isWriting(this.live); }

  /** macOS listens for one language from the start, so after the first word a change would lose words. */
  get canChoose() { return !this.live.text && !this.writing && !this.problem; }

  /** After the end of a recording, an answer would only leave a folder. @param {string} name */
  async answer(name, recording = this.recording) {
    if (recording && !recording.over) await tell(recording.folder, name);
  }

  /** What the card shows starts again too. @param {Context} cx */
  start(cx) {
    const id = `${Date.now().toString(36)}${++this.count}`, recording = { folder: folderOf(id), over: false, given: false, pasting: false };
    const { recording: old } = voice;
    this.recording = voice.recording = recording;
    this.live = { ...this.live, state: "starting", text: "", level: 0 };
    this.heard = this.ending = this.dropped = this.unstopped = false;
    this.stopping = null;
    this.problem = "";
    cx.spawn(async (cx) => {
      // Only one can listen, also after a reload of this mod.
      if (old && !await this.cancel(old)) return cx.notify();
      cx.spawn((cx) => this.follow(recording, cx));
      await this.listen(id, recording, cx);
    });
    cx.notify();
  }

  /** Ends a recording without its words. Gives whether that worked: else the microphone can be on, and the card says so and pastes nothing. */
  async cancel(recording = this.recording) {
    try {
      await this.answer("cancel", recording);
      return true;
    } catch (e) {
      this.recording = voice.recording = recording;
      this.dropped = true;
      this.problem = `The microphone can still be on. ${errorMessage(e)}`;
      return false;
    }
  }

  /** Start again in this language, which stays the choice. @param {string} language @param {Context} cx */
  speak(language, cx) {
    if (language === this.live.language || !this.canChoose) return;
    setShared(LANGUAGE, language);
    this.start(cx);
  }

  /** @param {string} id @param {Recording} recording @param {AsyncContext} cx */
  async listen(id, recording, cx) {
    /** @type {Live} */
    let end;
    try {
      end = await listen(id, String(shared(LANGUAGE) ?? ""));
    } catch (e) {
      end = { ...this.live, state: "failed", error: exceptionMessage(e) };
    }
    recording.over = true;
    if (this.dropped && this.problem && recording === this.recording) return this.tell.leave(cx); // it ended by itself after a cancel that failed
    if (!this.shows(recording)) return;
    if (end.state === "failed") this.problem = end.error;
    else if (end.text && !recording.given) this.problem = this.unstopped ? "Voice could not stop when you were done, so nothing was pasted. Read your words first." : "The clipboard changed before the paste. Your words are only here.";
    if (this.problem) {
      if (recording.pasting) this.tell.focus(); // the terminal got the keyboard for the paste
      if (end.text) this.live.text = end.text;
      return cx.notify();
    }
    if (!this.heard) notify({ title: "Voice is ready now", body: "It did not listen yet. Talk again." });
    else if (!end.text) notify({ level: "warning", title: "Voice heard no words", body: end.note || "Check the microphone, then talk again." });
    else if (end.note) notify({ title: "The recording ended", body: end.note });
    this.tell.leave(cx);
  }

  /** @param {Recording} recording @param {AsyncContext} cx */
  async follow(recording, cx) {
    let before = "", pasted = false;
    while (this.shows(recording)) {
      this.tell.watch(cx);
      const text = recording.over ? null : await readLive(recording.folder);
      if (text && text !== before && !recording.over && this.shows(recording)) {
        before = text;
        this.live = JSON.parse(text);
        if (this.live.state === "listening") this.heard = true;
        cx.notify();
        if (this.live.state === "paste" && !pasted) {
          pasted = true;
          const given = await this.paste(recording, cx);
          // Without the answer, the clipboard gets back what it had. Then only the card has the words.
          await this.answer(given ? "pasted" : "keep", recording).catch(() => { recording.given &&= given; });
        }
      }
      await cx.sleep(POLL);
    }
  }

  /** The text is on the clipboard now. Paste it, or say why it stays there. @param {Recording} recording @param {AsyncContext} cx @returns {Promise<boolean>} */
  async paste(recording, cx) {
    if (this.unstopped) return true; // nothing is pasted, and the clipboard gets back what it had
    // Another program can have copied something, or this came too late. Then the card keeps the words. The program adds one space.
    const ours = () => cx.read_from_clipboard() === `${this.live.text} `;
    /** @param {string} body */
    const kept = (body) => {
      if (!ours()) return false;
      recording.given = true;
      notify({ level: "warning", title: "Your words are on the clipboard", body });
      return false;
    };
    let up = await this.tell.keyUp(cx);
    if (this.stopping) {
      await this.stopping.catch(() => {}); // after an end that failed, the words can have more than the user wants
      if (up && !this.unstopped) up = await this.tell.keyUp(cx); // a key can be down again
    }
    if (!this.shows(recording) || this.unstopped || recording.over) return true;
    if (!this.terminal()) return kept("The terminal has closed. Paste them where you want.");
    if (!up) return kept("A key was down for too long. Paste them where you want.");
    recording.pasting = true;
    run("pane.focus", { pane: this.pane });
    for (let tries = 0; focused()?.pane !== this.pane; tries++) {
      if (tries === 20) return kept(`Paste them yourself. This terminal did not take the keyboard: ${this.name}`);
      await cx.sleep(50);
      if (!this.shows(recording) || this.unstopped || recording.over) return true;
    }
    // Text can choose an answer there, such as “yes” to a permission.
    if (this.blocked) return kept(`The terminal waits for your answer. Then paste them there: ${this.name}`);
    if (!ours()) return false;
    recording.given = true;
    run("terminal.paste");
    await cx.sleep(250); // the terminal reads the clipboard, which then gets back what it had
    return true;
  }

  /** The user does not want the words. Gives whether the recording ended. */
  drop() {
    this.dropped = true;
    return this.cancel();
  }

  /** The user is done. @param {Context} cx */
  stop(cx) {
    if (this.ending) return;
    this.ending = true;
    cx.spawn(async (cx) => {
      try {
        await (this.stopping = this.answer("stop"));
        this.unstopped = false;
      } catch (e) {
        this.ending = false;
        this.unstopped = true;
        notify({ level: "error", title: "Voice still listens", body: errorMessage(e) });
        cx.notify();
      }
    });
    cx.notify();
  }
}
