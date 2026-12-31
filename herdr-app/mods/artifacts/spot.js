// A place in the page that a click opens: a link, a picture, or a video, which plays in the pane.
import { div, image } from "gpui-kit";
import { Button } from "gpui-base";
import { textButton } from "../../shared/ui/controls/button.js";
import { ICON, icon, spinner } from "../../shared/ui/icon.js";
import { GAP, focusRing } from "../../shared/ui/look.js";
import { fileOf } from "./drawing.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "../../shared/ui/look.js" */
/** @import { Spot } from "./drawing.js" */
/**
 * `id` is the artifact, `i` the number of the spot in it, and `by` how much larger the pane is than the drawing. `on`: this video plays, or waits for its
 * `clip`. `over`: the pointer is on it.
 * @typedef {{ id: string, spot: Spot, i: number, by: number, on: boolean, clip: string, over: boolean, press: (cx: Context) => void, outside: (cx: Context) => void, point: (over: boolean, cx: Context) => void }} Placed
 */

/** The round sign in the middle of a video. @param {Element} sign @param {Theme} t */
const disc = (sign, t) => div().size(32).flex().flex_none().items_center().justify_center().rounded(16).bg(t.background).border_1().border_color(t.border).text_color(t.foreground).child(sign);

/** @param {Placed} placed @param {Theme} t */
export function spotButton({ id, spot, i, by, on, clip, over, press, outside, point }, t) {
  const { kind, label } = spot, video = kind === "video", plays = on && Boolean(clip);
  const about = kind === "link" ? spot.to : !video ? "Open the picture" : plays ? "Stop" : on ? "Preparing the video…" : "Play here without sound";
  // Only with an ID does Herdr play an animated picture.
  const film = plays ? image(fileOf(id, clip)).id(`artifact-clip-${i}`).size_full() : null;
  const sign = !video ? null : on && !plays ? spinner(t.foreground, 16) : !plays ? icon(ICON.play, 16).ml(1) : over ? icon(ICON.stop, 16) : null;
  return div().id(`artifact-place-${i}`).absolute().left(spot.x * by).top(spot.y * by).w(spot.width * by).h(spot.height * by)
    .when(plays, (el) => el.on_hover((now, cx) => point(now, cx)))
    .child(focusRing(Button.new(`artifact-spot-${i}`), t).relative().size_full().flex().items_center().justify_center().cursor_pointer()
      .tooltip(about).accessibility_label(`${label}. ${about}`).on_click((_e, cx) => press(cx))
      .when(Boolean(film), (el) => el.child(film))
      .when(Boolean(sign), (el) => el.child(div().absolute().inset_0().flex().items_center().justify_center().child(disc(sign, t)))))
    .when(plays, (el) => el.child(div().absolute().right(GAP).bottom(GAP)
      .child(textButton({ id: `artifact-open-${i}`, text: "Open in its app", about: "Opens the video with sound", icon: ICON.outside, press: outside }, t))));
}
