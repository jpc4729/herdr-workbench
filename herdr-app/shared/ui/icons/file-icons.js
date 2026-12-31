// The icon of a file by its name, as VS Code shows it.
// SVG paths are relative to the Herdr home. Herdr tints each one with text_color().
import { div, svg } from "gpui-kit";
import { settings } from "herdr";
import { EXTENSIONS, ICONS, LANGUAGE_EXTENSIONS, LANGUAGE_NAMES, LANGUAGE_PATTERNS, NAMES } from "./file-icons-data.js";

/** @param {Map<string, string>} icons @param {string} name */
function byExtension(icons, name) {
  for (let dot = name.indexOf("."); dot >= 0; dot = name.indexOf(".", dot + 1)) {
    const icon = icons.get(name.slice(dot + 1));
    if (icon) return icon;
  }
}

/** @param {string} name */
const byPattern = (name) => [...LANGUAGE_PATTERNS].find(([pattern]) => pattern.test(name))?.[1];

// VS Code's order: Seti's names and extensions, then the file's language, then the default.
/** @param {string} name A file name without its folder @param {boolean} dark @returns {{ path: string, color: `#${string}` }} */
export function fileIcon(name, dark) {
  const key = name.toLowerCase();
  const icon = NAMES.get(key) ?? byExtension(EXTENSIONS, key)
    ?? LANGUAGE_NAMES.get(key) ?? byPattern(key) ?? byExtension(LANGUAGE_EXTENSIONS, key) ?? "default";
  const [file, darkColor, lightColor] = ICONS.get(icon);
  return { path: `mods/workbench-files/icons/${file}.svg`, color: /** @type {`#${string}`} */ (dark ? darkColor : lightColor) };
}

// Seti glyphs have wide margins: at 1.5 times the text they fill the place of a program's icon.
/** @param {string} name */
export function fileGlyph(name) {
  const { path, color } = fileIcon(name, Boolean(settings().dark));
  return div().size(14).flex_none().flex().items_center().justify_center().child(svg(path).size(19).flex_none().text_color(color));
}
