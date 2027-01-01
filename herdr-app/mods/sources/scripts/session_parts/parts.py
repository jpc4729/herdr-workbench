"""The parts of a session in groups, by the place that they come from, in the order that the panel shows them."""

from workbench.tool_files import data, listed, text

from .frontmatter import head, value


def matter(path, key):
    found = value(head(text(path) or ""), key)
    return found[1:-1] if len(found) > 1 and found[0] == found[-1] and found[0] in "\"'" else found


class Groups:
    def __init__(self):
        self.groups = []
        self.seen = set()

    def group(self, key, name, folder):
        """What comes next goes in this group."""
        self.items = []
        self.groups.append({"id": key, "name": name, "folder": str(folder), "items": self.items})

    def add(self, kind, name, path, note="", about="", **more):
        self.items.append({"kind": kind, "name": name, "source": str(path), "note": note, "about": about[:300], **more})

    def file(self, kind, path, name=None, note="", about=""):
        """Add a file once, although a tool can reach it by two names."""
        try:
            info = path.stat()
        except OSError:
            if path.is_symlink():
                self.add(kind, name or path.name, path, "The link leads to no file", missing=True)
            return False
        if (info.st_dev, info.st_ino) in self.seen or not info.st_size:
            return False
        self.seen.add((info.st_dev, info.st_ino))
        self.add(kind, name or path.name, path, note, about)
        return True

    def rules(self, folder, pattern="*.md"):
        for path in listed(folder, pattern):
            # Claude Code reads such a rule when it opens a matching file.
            note = "Only for some files" if matter(path, "paths") else ""
            self.file("rules", path, str(path.relative_to(folder)), note)

    def skills(self, folder, inside=None):
        for path in listed(folder, "*"):
            file = path / "SKILL.md"
            if inside and file.is_file() and inside.resolve() not in file.resolve().parents:
                self.add("skill", path.name, file, "Not loaded: the link leaves this folder", missing=True)
            elif file.is_file():
                self.add("skill", path.name, file, "", matter(file, "description"))
            elif path.is_symlink() and not path.exists():
                self.add("skill", path.name, path, "The link leads to no folder", missing=True)

    def roles(self, folder, pattern="*.md"):
        for path in listed(folder, pattern):
            found = (data(path) or {}) if path.suffix == ".toml" else {key: matter(path, key) for key in ("name", "description")}
            self.add("role", str(found.get("name") or path.stem), path, "", str(found.get("description", "")))
