// The page of a document as the pane shows it, and the links to the others of the session.
import { div, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { picturePath } from "../../../shared/paths.js";
import { linkButton } from "../../../shared/ui/controls/button.js";
import { PAD, SMALL } from "../../../shared/ui/look.js";
import { spotButton } from "./spot.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { Documents } from "../state/documents.js" */
/** @import { Page } from "../state/drawing.js" */
/** @import { Opened } from "../state/spot.js" */
/** @import { PageScroll } from "../state/scroll.js" */

/** With an element at each stop, because a list can only scroll to a child. @param {Page} page @param {PageScroll} scroll @param {Opened} opened @param {Theme} t */
export function pageLines(page, scroll, opened, t) {
  const { artifact: { id, title, text }, drawing: { tiles, height, spots } } = page, by = scroll.grown(page), { room } = scroll;
  return [
    div().id("artifact").role("document").accessibility_label(`${title}. ${text}`).relative().flex_none().w(room.width).h(height * by)
      .children(tiles.map((tile) => image(picturePath("artifacts", id, tile.image)).w(room.width).h(tile.height * by)))
      .children(spots.map((_spot, i) => spotButton(page, i, by, opened, t))),
    ...scroll.stops.map((top) => div().absolute().left(0).top(top).w(1).h(room.height)),
  ];
}

/** The other documents of the session. @param {Documents} documents @param {Theme} t */
export function otherDocuments(documents, t) {
  const shown = documents.chosen();
  return h_flex().id("artifact-others").flex_none().flex_wrap().max_h(76).overflow_y_scroll().px(PAD).py(4).gap_x(10).items_center().border_t_1().border_color(t.border).text_size(SMALL).text_color(t.muted)
    .child("Also in this session")
    .children(documents.list.filter((one) => one !== shown).map((one) =>
      linkButton({ id: `artifact-${one.name}`, text: one.title, about: `Show ${one.title}`, press: (cx) => documents.choose(one, cx) }, t).max_w(320).py(3)));
}
