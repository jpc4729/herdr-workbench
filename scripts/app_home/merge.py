"""Add the Workbench parts to a copy of a Sheet layout. Keep the user's order, sizes and hidden blocks."""

import json
import os
from itertools import count


def add_layout(staged, destination):
    """The shipped main layout stays in place. Save an earlier personal Workbench layout before an edit."""
    source = destination if os.path.lexists(destination) else destination.with_name("main.json")
    if not os.path.lexists(source):
        return
    if source.is_symlink() or not source.is_file():
        raise ValueError(f"Expected a layout file without a link at {source}")
    original = source.read_bytes()
    try:
        layout = json.loads(original)
        merge(layout, json.loads(staged.read_bytes()))
    except (AttributeError, TypeError, KeyError, IndexError, ValueError) as error:
        raise ValueError(f"Cannot add Workbench to {source}. Move it away, or use a copy of Herdr's main layout, "
                         f"and run this again. {error}") from None
    if source == destination:
        if layout == json.loads(original):
            staged.unlink()
            return
        for number in count():
            backup = source.with_suffix(".json.bak" + (f".{number}" if number else ""))
            try:
                os.link(source, backup)
                break
            except FileExistsError:
                if os.path.samestat(backup.lstat(), source.lstat()):
                    break  # An update that stopped halfway made it.
    staged.write_text(json.dumps(layout, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def nodes(layout):
    """Only layout nodes have an ID here. A mod can use the same word in its props."""
    found = {}

    def visit(node):
        name = node.get("id")
        if name:
            if name in found:
                raise ValueError(f"Two blocks have the ID {name}.")
            found[name] = node
        for child in node.get("children", []):
            visit(child)
        for child in node.get("floating", []):
            visit(child)

    visit(layout)
    return found


def merge(layout, default):
    old, new = nodes(layout), nodes(default)
    if layout["type"] != "row" or old["main"]["content"]["tab"] != "active" or old["panel-body"]["type"] != "stack":
        raise ValueError("Expected a row, a terminal and a panel stack.")
    if "workbench-body" not in old:
        from_sheet(layout, old, new)
        old = nodes(layout)
    for name in ("spaces", "agents", "changes", "files", "tabs", "rail"):
        if old[name]["content"]["mod"] != new[name]["content"]["mod"]:
            raise ValueError(f"The ID {name} is in use.")

    # Earlier versions can lack a block. An existing one can be anywhere in the tree.
    for parent, key, names in (
        ("workbench-bar", "children", ["workbench-vitals"]),
        ("workbench-tabs", "children", ["repo-tools"]),
        ("panel", "children", ["checks"]),
        ("panel-body", "children", ["sharpen", "sources", "connections"]),
        ("main", "floating", ["stickies"]),
    ):
        children = old[parent].setdefault(key, [])
        for name in names:
            if name in old:
                if old[name]["content"]["mod"] != new[name]["content"]["mod"]:
                    raise ValueError(f"The ID {name} is in use.")
            else:
                before = {"workbench-vitals": "bar-foot", "checks": "panel-body"}.get(name)
                at = next((i for i, child in enumerate(children) if before and child.get("id") == before), len(children))
                children.insert(at, new[name])
    layout.setdefault("options", {}).setdefault("editor_text", default["options"]["editor_text"])
    if layout.get("terminal_menu", "menu") == "menu":
        layout["terminal_menu"] = default["terminal_menu"]
    handlers = layout.setdefault("link_handlers", [])
    if "workbench-editor" not in handlers:
        handlers.append("workbench-editor")


def from_sheet(layout, old, new):
    # Leave the layout alone if a personal block already uses a name that Workbench needs.
    for name in ("workbench-bar", "workbench-tabs", "sidebar-view", "sharpen", "sources", "connections",
                 "checks", "rail", "repo-tools", "stickies", "bar-top", "bar-views", "bar-foot", "workbench-vitals"):
        if name in old:
            raise ValueError(f"The ID {name} is in use.")
    for name, mod, part in (("sidebar-top", "sheet-side", "top"), ("spaces", "sheet-side", "spaces"),
                            ("agents", "sheet-side", "agents"), ("tabs", "sheet-tabs", None),
                            ("files", "files", None), ("changes", "changes", None)):
        content = old[name]["content"]
        if content["mod"] != mod or part and content["props"]["part"] != part:
            raise ValueError(f"The ID {name} is in use.")
        content["mod"] = new[name]["content"]["mod"]
        if name in ("spaces", "agents"):
            del content["props"]["part"]
            if not content["props"]:
                del content["props"]
    header = old["main"]["content"]["pane"]["header"]
    if header["content"]["mod"] != "sheet-pane" or old["sheet-right-margin"]["children"]:
        raise ValueError("Expected a Sheet pane header and an empty margin.")
    header["content"]["mod"] = "workbench-pane"
    old["tabs"]["content"].setdefault("props", {})["workbench"] = True
    footer = old["sidebar-footer"]
    if footer.get("content", {}).get("mod", "sheet-side") != "sheet-side" or footer.get("children"):
        raise ValueError("Expected the Sheet sidebar footer.")
    old["sidebar"]["children"].remove(footer)
    for key in ("hidden", "min", "max", "size"):
        if key in footer and not (key == "size" and footer[key] == {"px": 32}):
            new["bar-foot"][key] = footer[key]
    panels = old["panel-body"]
    move_files = old["files"] in panels["children"]
    if move_files:
        panels["children"].remove(old["files"])
        if panels.get("active") == "files":
            panels["active"] = "changes"
    old["panel"].setdefault("divider", new["panel"]["divider"])
    old["main"].setdefault("min", new["main"]["min"])
    layout.get("options", {}).pop("sidebar_button", None)
    if layout.get("preview") == "mods/sheet-tabs/preview.svg":
        del layout["preview"]
    wrap(old["spaces"], new["sidebar-view"], [old["files"]] if move_files else [])
    tabs = wrap(old["tabs"], new["workbench-tabs"], [new["repo-tools"]])
    tabs["size"] = new["tabs"]["size"]
    margin = old["sheet-right-margin"]
    if margin["type"] != "row" or "px" not in margin["size"]:
        raise ValueError("Expected an empty Sheet margin of fixed width.")
    size = margin["size"]
    margin.update(new["rail"])
    if size != {"px": 8}:
        margin["size"] = size
    del margin["children"]
    body = new["workbench-body"]
    body["children"] = layout["children"]
    if "divider" in layout:
        body["divider"] = layout.pop("divider")
    layout.update(children=[new["workbench-bar"], body], resizable=False)
    layout.setdefault("title", "Workbench")


def wrap(node, wrapper, siblings):
    """Put a stack or row in the same place and give it the size and visibility of its first child."""
    child = node.copy()
    node.clear()
    node.update(wrapper)
    for key in ("size", "min", "max", "hidden"):
        if key in child:
            node[key] = child.pop(key)
    node["children"] = [child, *siblings]
    return child
