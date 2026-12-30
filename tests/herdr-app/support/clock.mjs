// Time for the panels that refresh again and again, and what they do with it. The Explorer and Git use it.

/** Runs `fn` on a clock that only `pass` moves, with the sleeps and the timers of `cx` and `app.wait`.
 * Use one for each panel, else the older one runs too. */
export async function onClock(app, cx, fn) {
  const { now } = Date, { sleep, timer } = cx, ticks = [];
  let at = now(), waits = [];
  Date.now = () => at;
  cx.sleep = app.wait = (ms) => new Promise((resolve) => waits.push({ at: at + ms, resolve }));
  cx.timer = { ...timer, every: (ms, fn) => ticks.push({ ms, next: at + ms, fn }) };
  const pass = async (ms) => {
    await new Promise(setImmediate);
    for (const end = at + ms; at < end;) {
      at += 25;
      for (const wait of waits) if (wait.at <= at) wait.resolve();
      waits = waits.filter((wait) => wait.at > at);
      for (const tick of ticks) if (tick.next <= at) { tick.next += tick.ms; tick.fn(cx); }
      await new Promise(setImmediate); // the promises that are ready
    }
  };
  try { await fn(pass); } finally { Date.now = now; Object.assign(cx, { sleep, timer }); }
}
/** A change in the folder every 100 ms. */
export async function keepChanging(app, path, ms, pass) {
  for (let i = 0; i < ms / 100; i++) { app.change([path]); await pass(100); }
}
/** The start and the end of each refresh from now on. */
export function refreshes(view) {
  const runs = [];
  let { loading } = view;
  Object.defineProperty(view, "loading", { get: () => loading, set(value) {
    if (value && !loading) runs.push({ start: Date.now() });
    else if (!value && loading && runs.length) runs.at(-1).end = Date.now();
    loading = value;
  } });
  return runs;
}
/** The pauses between the refreshes, from an end to the next start. */
export const pauses = (runs) => runs.slice(1).map((run, i) => run.start - runs[i].end);
/** The layout with the panel on the right. */
export const panel = (hidden, active) => ({ children: [{ id: "sidebar" }, { id: "panel", hidden, children: [{ id: "panel-body", active, children: [{ id: "files" }, { id: "changes" }] }] }] });
