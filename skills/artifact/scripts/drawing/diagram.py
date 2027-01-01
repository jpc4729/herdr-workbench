"""The diagrams of a document."""

import html
import re
import xml.etree.ElementTree as ET

from saved_sets.common import Failure

from .names import COLORS, short

SVG_BYTES = 256 * 1024
GEOMETRY = {"x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "dx", "dy", "width", "height", "points", "d", "transform", "class"}
SHAPES = {"g", "path", "line", "polyline", "polygon", "rect", "circle", "ellipse", "text", "tspan", "title"}
SVG_CLASSES = {"box", "arrow", "dashed", "middle", "accent", *COLORS}
SVG = "{http://www.w3.org/2000/svg}"
NUMBERS = re.compile(r"[-+0-9.,eE\s]+")
DRAWN = re.compile(r"[-+0-9.,\sA-Za-z()]*")


def diagram(data, label):
    """The svg element of a file, with only its geometry and the classes of the style."""
    if len(data) > SVG_BYTES or b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        raise Failure("the svg is too large or has a doctype. Save it as png.")
    try:
        top = ET.fromstring(data)
    except (ET.ParseError, ValueError):
        raise Failure("the svg is not valid XML.") from None
    if top.tag not in ("svg", f"{SVG}svg"):
        raise Failure("the file is no svg.")
    box = re.fullmatch(r"\s*0[\s,]+0[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*", top.get("viewBox") or "")
    if not box or not 0 < float(box[1]) <= 4000 or not 0 < float(box[2]) <= 8000:
        raise Failure('the svg needs viewBox="0 0 WIDTH HEIGHT", at most 4000 by 8000.')

    def one(node):
        name = str(node.tag).replace(SVG, "")
        if name not in SHAPES:
            raise Failure(f"<{short(name)}> is not possible in a diagram. Use only what `--help` lists, or save it as png.")
        given = []
        for key, value in node.attrib.items():
            if key not in GEOMETRY:
                raise Failure(f"`{short(key)}` is not possible in a diagram: the style gives colors and fonts. Use a class, or save it as png.")
            if key == "class":
                if wrong := set(value.split()) - SVG_CLASSES:
                    raise Failure(f"class `{short(min(wrong))}` is not possible in a diagram.")
            elif not (DRAWN if key in ("d", "transform") else NUMBERS).fullmatch(value):
                raise Failure(f"`{key}` in the diagram is not a plain number or path.")
            given.append(f' {key}="{html.escape(value)}"')
        inner = html.escape(node.text or "", quote=False) + "".join(one(child) + html.escape(child.tail or "", quote=False) for child in node)
        return f"<{name}{''.join(given)}>{inner}</{name}>"

    try:
        content = "".join(one(child) for child in top)
    except RecursionError:
        raise Failure("the svg has too many groups inside each other.") from None
    return (f'<svg role="img" aria-label="{html.escape(label)}" viewBox="0 0 {box[1]} {box[2]}" style="width:{box[1]}px">'
            f'<defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0.5L7.5 4L0 7.5z"/></marker></defs>{content}</svg>')
