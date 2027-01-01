// Checks and Artifacts watch the same saved-set store. Drive their timers without a real delay.
import { drawsNow, focusHandle } from "../herdr.mjs";

export const settle = () => new Promise(setImmediate);

export function savedSetClock(app, immediateBelowMs = 0) {
  Date.now = () => app.now;
  const cx = {
    notify() { app.redraws++; },
    stop_propagation() { app.stopped++; },
    write_to_clipboard(value) { app.copied = value; },
    focus_handle: () => focusHandle(app),
    sleep: (ms) => ms < immediateBelowMs ? settle() : new Promise((resolve) => app.sleeps.push({ until: app.now + ms, resolve })),
    timer: {
      every(_ms, fn) { app.timers.push(fn); },
      after(_ms, fn) { setImmediate(() => fn(cx)); return { cancel() {} }; },
    },
    spawn(fn) {
      let done = false;
      Promise.resolve(fn(cx)).finally(() => { done = true; });
      return { is_done: () => done, cancel() {} };
    },
  };
  async function pass(seconds, view) {
    for (let i = 0; i < seconds * 2; i++) {
      app.now += 500;
      for (const tick of app.timers) tick(cx);
      const due = app.sleeps.filter(({ until }) => until <= app.now);
      app.sleeps = app.sleeps.filter(({ until }) => until > app.now);
      for (const { resolve } of due) resolve();
      await settle();
      if (view && drawsNow(view)) view.render(cx);
      await settle();
    }
  }
  return { cx, pass };
}
