// The keyboard rule of Herdr, for the fake hosts of the panel tests. Nothing can take the keyboard while a view
// draws, also not through `cx.spawn`, which starts at once. The app loses the error, so a test must not.
let drawing = false;

/** Call for each fake that takes the keyboard. */
export function takeKeyboard() {
  if (drawing) throw Error("FocusHandle.focus() cannot run during render or layout");
}

/** Let `render` of a mod's view keep the rule. */
export function drawsAsHerdr({ prototype }) {
  const { render } = prototype;
  prototype.render = function (cx) {
    drawing = true;
    try { return render.call(this, cx); } finally { drawing = false; }
  };
}
