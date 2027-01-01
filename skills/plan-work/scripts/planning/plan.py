"""A plan, as its file says it."""

import re

NAMES = ("Request", "Done when", "Approvals", "Questions", "Rules", "How to try it", "Parts", "Log")
NEEDED = ("Request", "Done when", "Parts")
PART = re.compile(r"- \[([ x])\] ([A-Z]\d+): (.+)")
FIELD = re.compile(r"\s*(Files|After|Check):\s*(.*)")
# A line that means to be a part. In the text of a part, only one with a name counts.
LIKE_PART = re.compile(r"(?:[-*+]|\d+[.)]|#+) *(?:\[|[A-Z]\d+[a-z]?(?::| -))")
LIKE_PART_INSIDE = re.compile(r"\s+(?:[-*+]|\d+[.)]|#+) *(?:\[.?\] *)?[A-Z]\d+[a-z]?(?::| -)")
USER = "the user"


class Plan:
    def __init__(self, path, text):
        self.path, self.slug, self.source = path, path.stem, text
        self.head, self.sections, self.repeated = {}, {}, []
        self.parts, self.twice, self.preface = {}, [], []
        self.read_parts(self.read_sections(text))

    def read_sections(self, text):
        """Collect the header and sections and return the first line of Parts."""
        name, first = None, 0
        for at, line in enumerate(text.split("\n")):
            title = line.removeprefix("## ").strip() if line.startswith("## ") else None
            if title in NAMES and title not in self.sections:
                name = title
                if name == "Parts":
                    first = at + 1
                self.sections[name] = []
            elif name:
                if title in NAMES:
                    self.repeated.append(title)
                self.sections[name].append(line)
            elif match := re.match(r"(Status|Parent|Checkout|Branch|Base): (.*)", line):
                # The first one is the header of the file.
                self.head.setdefault(match[1], match[2].strip())
        return first

    def read_parts(self, first):
        part = None
        for at, line in enumerate(self.sections.get("Parts", []), first):
            if match := PART.match(line):
                part = {"id": match[2], "done": match[1] == "x", "title": match[3].strip(), "at": at, "lines": [line], "fields": {}}
                if match[2] in self.parts:
                    self.twice.append(match[2])
                self.parts[match[2]] = part
            elif part and line.strip():
                part["lines"].append(line)
                # A result can name fields too, and it comes last.
                if line.strip().startswith("Result:"):
                    part["fields"]["Result"] = "yes"
                elif "Result" not in part["fields"] and (match := FIELD.match(line)):
                    part["fields"].setdefault(match[1], match[2].strip())
            elif line.strip():
                self.preface.append(line)

    @property
    def open(self):
        return self.head.get("Status") == "open"

    @property
    def parent(self):
        """The epic and the milestone, or two empty strings."""
        slug, _, part = self.head.get("Parent", "").partition(":")
        return (slug, part) if part else ("", "")

    def text(self, name):
        return "\n".join(self.sections.get(name, [])).strip()

    def after(self, part):
        return re.findall(r"\b[A-Z]\d+\b", part["fields"].get("After", ""))

    def waits(self, part):
        left = [name for name in self.after(part) if name in self.parts and not self.parts[name]["done"]]
        return left + ([USER] if re.search(r"\buser\b", part["fields"].get("After", "")) and not part["done"] else [])

    def ready(self):
        return [part for part in self.parts.values() if not part["done"] and not self.waits(part)]

    def not_parts(self):
        found, result = [], False
        for line in self.sections.get("Parts", []):
            if PART.match(line):
                result = False
            elif LIKE_PART.match(line) or (not result and LIKE_PART_INSIDE.match(line)):
                found.append(line)
            elif line.strip().startswith("Result:"):
                result = True
        return found

    def problems(self):
        found = [f"The section `## {name}` is missing or empty." for name in NEEDED if not self.text(name)]
        found += [f"The heading `## {name}` is there twice. Indent it if it is the user's text." for name in self.repeated]
        found += [f"{name} is there twice." for name in self.twice]
        found += [f"This line is not a part, use `- [ ] P1: title`: {line.strip()}" for line in self.not_parts()]
        found += [f"This part is not under `## Parts`: {line}" for name, lines in self.sections.items() if name not in ("Request", "Parts")
                  for line in lines if PART.match(line)]
        for part in self.parts.values():
            words = re.split(r"[,\s]+", part["fields"].get("After", "none").strip())
            if odd := [word for word in words if not re.fullmatch(r"[A-Z]\d+|user|none|and", word)]:
                found.append(f"{part['id']}: `After` holds only part names, `user` or `none`, not {' '.join(odd)!r}.")
            for name in part["fields"].get("Files", "none").split(","):
                bare = name.strip()
                if (not bare or (" " in bare and not re.fullmatch(r"`[^`]+`", bare)) or bare.strip("`").startswith(("/", "~"))
                        or ".." in bare.strip("`").split("/")):
                    found.append(f"{part['id']}: `Files` is one line of paths in the checkout with commas, not {bare!r}.")
            if not part["fields"].get("Check"):
                found.append(f"{part['id']} has no `Check:`.")
            found += [f"{part['id']} waits for {name}, which does not exist." for name in self.after(part) if name not in self.parts]
        if self.text("Parts") and not self.parts:
            found.append("No part has the form `- [ ] P1: title`.")
        # Each round takes away the parts whose needs are met. A circle is what stays.
        left = {name: set(self.after(part)) for name, part in self.parts.items()}
        while free := [name for name, needs in left.items() if needs.isdisjoint(left)]:
            for name in free:
                del left[name]
        if left:
            found.append(f"These parts wait for each other: {', '.join(left)}.")
        return found
