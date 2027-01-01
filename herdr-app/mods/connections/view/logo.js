// The logo of a service, a server or a tool. Each file is a square SVG of 16 px, because Herdr draws a picture of another size less sharp.
import { image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { IDS } from "../model/brands.js";

/** @import { Color } from "gpui-kit" */

const LOGO = 16;
const FOLDER = "mods/workbench-connections";
// These logos are black or white, so they get the color of the text.
const PLAIN = new Set(("aws clerk cursor elasticsearch elevenlabs expo github grok miro netlify nextdotjs openai planetscale posthog prisma pubmed railway render resend "
  + "sanity sentry shadcn sqlite square tradingview vercel wix").split(" "));
// These are too dark for a dark panel, so they get a light tile.
const DARK = new Set(["datadog", "exa"]);

/** `icon` is a saved picture for a service without a logo here. Without both, this is a plug. @param {string} brand @param {Record<string, Color>} t @param {string} [icon] */
export function logo(brand, t, icon = "") {
  /** @param {string} path */
  const onLight = (path) => h_flex().size(LOGO).flex_none().items_center().justify_center().rounded(3).bg("#FFFFFF").child(image(path).size(LOGO - 2).rounded(2));
  // Many websites have a dark icon for a light tab.
  if (!IDS.has(brand)) return icon ? onLight(icon) : svg(`${FOLDER}/plug.svg`).size(LOGO).flex_none().text_color(t.muted);
  const path = `${FOLDER}/logos/${brand}.svg`;
  if (DARK.has(brand)) return onLight(path);
  return PLAIN.has(brand) ? svg(path).size(LOGO).flex_none().text_color(t.foreground) : image(path).size(LOGO).flex_none();
}
