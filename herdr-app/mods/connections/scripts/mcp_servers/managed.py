"""The source in chezmoi: a tool cannot change for long what the next apply writes again."""

import fnmatch
import json
import os
import shutil
from functools import cache
from pathlib import Path

from workbench.tool_files import data, short, table, toml

from .programs import run

MANAGED = "chezmoi manages this server. An edit here would not last, so change its source."


class Managed:
    """Which files, and which servers in a file, come from a chezmoi source.

    A source can also own only some keys of a file that a tool rewrites. It then lists them in
    `overlays/managed.json`: {"managedApps": [{"source": "overlays/a.json", "target": ".tool/a.json"}]}.
    With `"follows": ".tool/b.json"`, the next apply also copies on and off from the servers of that file.
    If any of this cannot be read, no change is possible: it could be one that the next apply undoes.
    """

    def __init__(self):
        self.files, self.overlays, self.read, self.broken = {}, [], {}, ""
        broken = "Workbench cannot read what chezmoi manages, so it changes no server. Run chezmoi managed to see why."
        if not shutil.which("chezmoi"):
            if any((Path.home() / place).exists() for place in (".config/chezmoi", ".local/share/chezmoi")):
                self.broken = "Workbench does not find chezmoi, which manages files here, so it changes no server."
            return
        source = run(["chezmoi", "source-path"], timeout=10)
        folder = Path(source.stdout.strip() or "/")
        if source.returncode == 0 and not folder.is_dir():
            if (Path.home() / ".config/chezmoi").exists():
                self.broken = f"Workbench does not find the source of chezmoi in {short(folder)}, so it changes no server."
            return  # chezmoi is installed but not in use
        found = run(["chezmoi", "managed", "--include=files,symlinks", "--path-style=all", "--format=json"], timeout=10)
        try:
            entries = json.loads(found.stdout or "{}")
            # An apply writes a create_ file only once, so an edit of it lasts.
            self.files = {entry["absolute"]: entry["sourceAbsolute"] for entry in entries.values() if not os.path.basename(entry["sourceAbsolute"]).startswith("create_")}
            for app in data(folder / "overlays/managed.json").get("managedApps", []):
                self.overlays.append((app["target"] + "", folder / app["source"], app.get("follows", "") + ""))
        except (ValueError, AttributeError, KeyError, TypeError):
            self.broken = broken
        if source.returncode or found.returncode:
            self.broken = broken

    def whole(self, path):
        return self.files.get(str(path)) or self.files.get(os.path.realpath(path)) or ""

    def parts(self, path):
        """The overlays of this file: the source, what it sets, and the file that it follows."""
        for place in dict.fromkeys((Path(path), Path(os.path.realpath(path)))):
            if place.is_relative_to(Path.home()):
                target = str(place.relative_to(Path.home()))
                for pattern, source, follows in self.overlays:
                    if fnmatch.fnmatchcase(target, pattern) and target.count("/") == pattern.count("/"):
                        if source not in self.read:
                            self.read[source] = overlay(source)
                        yield source, self.read[source], follows

    def file(self, path):
        """Why nothing can be added to this file, or ""."""
        if self.broken:
            return self.broken
        if whole := self.whole(path):
            return f"chezmoi manages this file. Add the server in {short(Path(whole))}."
        return next((unread(source) for source, options, _ in self.parts(path) if options is None), "")

    def server(self, path, key, name):
        """The source of this server, or "", and why it cannot change here."""
        if self.broken:
            return "", {"remove": self.broken, "switch": self.broken}
        if whole := self.whole(path):
            return whole, {"remove": MANAGED, "switch": MANAGED}
        managed, why = "", {}
        for source, options, follows in self.parts(path):
            if options is None:
                return "", {"remove": unread(source), "switch": unread(source)}
            if name in table(options, key):
                managed, why["remove"] = str(source), "chezmoi manages this server and would add it again. Remove it from its source."
                if {"enabled", "disabled"} & set(table(options, key, name)):
                    why["switch"] = MANAGED
            leader = data(Path.home() / follows) if follows else {}
            if leader is None:
                why["switch"] = f"Workbench cannot read ~/{follows}, from which chezmoi copies on and off."
            elif name in table(leader, key):
                why["switch"] = f"chezmoi copies on and off from ~/{follows}. Change the server there."
        return managed, why

    def grok_switch(self, path):
        """Grok turns off each server, also one of another file, with a list in its own config. Why that cannot change, or ""."""
        if self.broken or self.whole(path):
            return self.broken or f"chezmoi manages {short(path)}, where Grok turns servers on and off. Change it in {short(Path(self.whole(path)))}."
        for source, options, _ in self.parts(path):
            if options is None or "disabled_mcp_servers" in options:
                return unread(source) if options is None else f"chezmoi manages the list of servers that are off. Change it in {short(source)}."
        return ""


@cache
def managed():
    """One for the whole program, because no change of a server changes what chezmoi manages."""
    return Managed()


def unread(source):
    return f"Workbench cannot read {short(source)}, which manages parts of this file, so it changes nothing here."


def overlay(source):
    if not source.is_file():
        return None
    if source.suffix in (".json", ".toml"):
        return data(source)
    # Such as codex.toml.in, which has only placeholders in strings.
    try:
        return toml(source.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
