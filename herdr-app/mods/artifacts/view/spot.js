// A place in the page that a click opens: a link, a picture, or a video, which plays in the pane.
import { div, image } from "gpui-kit";
import { Button } from "gpui-base";
import { picturePath } from "../../../shared/paths.js";
import { textButton } from "../../../shared/ui/controls/button.js";
import { ICON, icon, spinner } from "../../../shared/ui/icon.js";
import { GAP, focusRing } from "../../../shared/ui/look.js";

/** @import { Element } from "gpui-kit" */
/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Page } from "../state/drawing.js" */
/** @import { Opened } from "../state/spot.js" */

/** The round sign in the middle of a video. @param {Element} sign @param {Theme} t */
const disc = (sign, t) => div().size(32).flex().flex_none().items_center().justify_center().rounded(16).bg(t.background).border_1().border_color(t.border).text_color(t.foreground).child(sign);

/** @param {Page} page @param {number} i the number of the spot in it @param {number} by how much larger the pane is than the drawing @param {Opened} opened @param {Theme} t */
export function spotButton(page, i, by, opened, t) {
  const spot = page.drawing.spots[i], { kind, label } = spot, video = kind === "video", clip = opened.clip(page, spot), waits = clip === "";
  const about = kind === "link" ? spot.to : !video ? "Open the picture" : clip ? "Stop" : waits ? "Preparing the video…" : "Play here without sound";
  // Only with an ID does Herdr play an animated picture.
  const film = clip ? image(picturePath("artifacts", page.artifact.id, clip)).id(`artifact-clip-${i}`).size_full() : null;
  const sign = !video ? null : waits ? spinner(t.foreground, 16) : !clip ? icon(ICON.play, 16).ml(1) : opened.over === spot.to ? icon(ICON.stop, 16) : null;
  return div().id(`artifact-place-${i}`).absolute().left(spot.x * by).top(spot.y * by).w(spot.width * by).h(spot.height * by)
    .when(Boolean(clip), (el) => el.on_hover((over, cx) => opened.point(spot, over, cx)))
    .child(focusRing(Button.new(`artifact-spot-${i}`), t).relative().size_full().flex().items_center().justify_center().cursor_pointer()
      .tooltip(about).accessibility_label(`${label}. ${about}`).on_click((_e, cx) => opened.press(page, spot, cx))
      .when(Boolean(film), (el) => el.child(film))
      .when(Boolean(sign), (el) => el.child(div().absolute().inset_0().flex().items_center().justify_center().child(disc(sign, t)))))
    .when(Boolean(clip), (el) => el.child(div().absolute().right(GAP).bottom(GAP)
      .child(textButton({ id: `artifact-open-${i}`, text: "Open in its app", about: "Opens the video with sound", icon: ICON.outside, press: (cx) => opened.outside(page, spot, cx) }, t))));
}
