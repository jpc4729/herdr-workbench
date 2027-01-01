// Whether the Voice card shows, for the mark of its button.
import { listening, press } from "../../../shared/window/voice.js";

/** @import { Context } from "gpui-kit" */

export class VoiceCard {
  open = false;

  /** @param {boolean} held whether the key is down @param {Context} cx */
  talk(held, cx) {
    press(held);
    if (this.open || !listening()) return;
    this.open = true;
    cx.notify();
    cx.spawn(async (cx) => {
      while (listening()) await cx.sleep(200);
      this.open = false;
      cx.notify();
    });
  }
}
