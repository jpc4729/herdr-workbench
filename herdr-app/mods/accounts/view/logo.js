// The logo of a tool, as Herdr draws it: a glyph of one color or a picture.
import { div, image, svg } from "gpui-kit";
import { MARK } from "../../../shared/ui/look.js";

/** @import { Theme } from "../../../shared/ui/look.js" */
/** @import { KnownAgent } from "../model.js" */

/** Herdr knows claude and codex by key, and agy by the command that starts it. @param {KnownAgent[]} agents @param {string} tool @param {Theme} t */
export function toolLogo(agents, tool, t) {
  const agent = agents.find((a) => a.key === tool || a.run?.[0] === tool);
  if (!agent?.icon) return div().w(MARK).flex_none();
  return agent.tint ? svg(agent.icon).size(MARK).flex_none().text_color(t.muted) : image(agent.icon).w(MARK).h(MARK).flex_none();
}
