"""Make the HTML file of a page, one kind of visual, from a document that visuals.py checked.

Each page has the same frame, blocks and stylesheet, page.css. All text of the document is escaped, and the
file has no script, link, image or request. Its policy forbids them too, so a browser can open it safely.
"""

from html import escape
from pathlib import Path

STYLE = Path(__file__).with_name("page.css")
POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
# The sign says the state without its color.
STATES = {"new": ("+", "New"), "changed": ("~", "Changed"), "unchanged": ("=", "Not changed"),
          "done": ("✓", "Done"), "open": ("○", "Open"), "problem": ("!", "Problem")}


def tag(name, content, kind="", **attributes):
    given = {"class": kind, **{key.replace("_", "-"): value for key, value in attributes.items()}}
    return f"<{name}{''.join(f' {key}={chr(34)}{escape(str(value))}{chr(34)}' for key, value in given.items() if value)}>{content}</{name}>"


def state(item):
    if not item.get("state"):
        return ""
    sign, name = STATES[item["state"]]
    return " " + tag("span", tag("span", sign, aria_hidden="true") + f" {name}", f"state {item['state']}")


def line(item):
    """A text with its state, and the detail below it."""
    detail = item.get("detail")
    return tag("p", escape(item["text"]) + state(item)) + (tag("p", escape(detail), "detail") if detail else "")


def rows(items, kind):
    return tag("ul", "".join(tag("li", line(item), item.get("state") or "") for item in items), kind)


def facts(block):
    return tag("dl", "".join(tag("div", tag("dt", escape(item["label"]) + state(item)) + tag("dd", escape(item["value"])))
                             for item in block["items"]), "facts")


def flow(block):
    def step(item):
        who = tag("span", escape(item["who"]), "who") if item.get("who") else ""
        branches = "".join(tag("li", tag("b", escape(branch["when"])) + " " + tag("span", escape(branch["text"])) + state(branch), branch.get("state") or "")
                           for branch in item.get("branches") or [])
        return tag("li", who + tag("div", line(item) + (tag("ul", branches, "branches") if branches else ""), "step"))

    named = " named" if any(item.get("who") for item in block["items"]) else ""
    return tag("ol", "".join(map(step, block["items"])), f"flow{named}")


def links(block):
    return tag("ul", "".join(tag("li", tag("span", escape(item["from"]), "part") + tag("span", tag("span", escape(item["does"]) + state(item)), "does")
                                 + tag("span", escape(item["to"]), "part to") + (tag("p", escape(item["detail"]), "detail") if item.get("detail") else ""))
                             for item in block["items"]), "links")


def compare(block):
    return tag("div", "".join(tag("section", tag("h3", escape(item["name"])) + rows(item["items"], "plain")) for item in block["items"]),
               f"compare of-{len(block['items'])}")


def table(block):
    head = tag("tr", "".join(tag("th", escape(name), scope="col") for name in block["columns"]))
    body = "".join(tag("tr", "".join(tag("td", escape(cell), data_name=name) for name, cell in zip(block["columns"], row))) for row in block["rows"])
    return tag("table", tag("thead", head) + tag("tbody", body), "wide" if len(block["columns"]) > 3 else "")


def amount(value, unit):
    return f"{value:,}" + (f" {unit}" if unit else "")


def bars(block):
    # A bar starts at zero, and its number is beside it.
    most = max(item["value"] for item in block["items"]) or 1
    return tag("dl", "".join(tag("div", tag("dt", escape(item["label"]) + state(item))
                                 + tag("dd", tag("span", "", "bar this" if item.get("state") else "bar", style=f"--size:{item['value'] / most:.4f}") + tag("span", escape(amount(item["value"], block["unit"])))))
                             for item in block["items"]), "bars some" if any(item.get("state") for item in block["items"]) else "bars")


def groups(block):
    return tag("div", "".join(tag("section", tag("h3", escape(item["name"])) + rows(item["items"], "plain")) for item in block["items"]), "groups")


BLOCKS = {"facts": facts, "list": lambda block: rows(block["items"], "list"), "flow": flow, "links": links, "compare": compare, "table": table, "bars": bars, "groups": groups}


def halves(blocks):
    """The places of the blocks that can stand beside each other: two in a row, and each is narrow by nature."""
    found = set()
    for n in range(1, len(blocks)):
        if n - 1 not in found and all(block["type"] in ("list", "bars", "links") or block["type"] == "table" and len(block["columns"]) < 4 for block in blocks[n - 1:n + 1]):
            found |= {n - 1, n}
    return found


def html(page):
    title = escape(page["caption"])
    half = halves(page["blocks"])
    blocks = "".join(tag("section", (tag("h2", escape(block["title"])) if block["title"] else "") + BLOCKS[block["type"]](block), "block half" if n in half else "block") for n, block in enumerate(page["blocks"]))
    return (f'<!doctype html>\n<html lang="{escape(page["language"])}">\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="{POLICY}">\n'
            f'<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="color-scheme" content="light dark">\n<title>{title}</title>\n'
            f"<style>\n{STYLE.read_text(encoding='utf-8')}</style>\n"
            f"<main>{tag('header', tag('h1', title) + (tag('p', escape(page['lead'])) if page['lead'] else ''))}{tag('div', blocks, 'blocks')}</main>\n</html>\n")


def words(page):
    """The page as plain text, for a screen reader and for a model that gets a question about it."""
    def named(item):
        said = [f"{item['who']}: " if item.get("who") else "", f"{item['when']}: " if item.get("when") else "", item["text"]]
        return "".join(said) + (f" ({STATES[item['state']][1]})" if item.get("state") else "") + (f". {item['detail']}" if item.get("detail") else "")

    lines = [page["lead"]] if page["lead"] else []
    for block in page["blocks"]:
        lines += [f"{block['title']}:"] if block["title"] else []
        if block["type"] == "table":
            lines += ["; ".join(f"{name}: {cell}" for name, cell in zip(block["columns"], row)) for row in block["rows"]]
            continue
        for n, item in enumerate(block["items"], 1):
            if "from" in item:
                lines.append("- " + named({**item, "text": f"{item['from']} → {item['does']} → {item['to']}"}))
            elif "label" in item:
                value = amount(item["value"], block["unit"]) if block["type"] == "bars" else item["value"]
                lines.append(named({"text": f"{item['label']}: {value}", "state": item.get("state")}))
            elif "name" in item:
                lines.append(f"{item['name']}: " + "; ".join(map(named, item["items"])))
            else:
                lines.append((f"{n}. " if block["type"] == "flow" else "- ") + named(item))
                lines += [f"   If {named(branch)}" for branch in item.get("branches") or []]
    return "\n".join(lines)
