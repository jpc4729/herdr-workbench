"""The file that the agent writes. A message never has text of it, which can be private."""

import json
import os
import re
import unicodedata

from saved_sets.common import Failure

OWN = re.compile(r"set\.json|\d{1,2}\.png")
FILE_BYTES = 256 * 1024
GROUPS, CHECKS, MISSING = 8, 40, 12
NAME, TEXT, VERDICT, WHY, NOTE, PATH, AGENT, COMMAND = 40, 120, 200, 240, 400, 1000, 200, 20_000
PROOFS = ("picture", "command", "review")


def document(source):
    try:
        with source.open("rb") as file:
            data = file.read(FILE_BYTES + 1)
    except OSError as error:
        raise Failure(f"Cannot read the file: {error.strerror}.") from None
    if len(data) > FILE_BYTES:
        raise Failure(f"The file has more than {FILE_BYTES // 1024} KB.")
    try:
        return json.loads(data)
    except json.JSONDecodeError as error:
        raise Failure(f"The file is not valid JSON: {error.msg} at line {error.lineno}, column {error.colno}.") from None
    except (ValueError, RecursionError):
        raise Failure("The file is not valid JSON.") from None


def keys(value, where, required, optional=()):
    if not isinstance(value, dict):
        raise Failure(f"{where} must be an object.")
    if missing := [name for name in required if name not in value]:
        raise Failure(f"{where} needs {', '.join(missing)}.")
    if not set(value) <= {*required, *optional}:
        raise Failure(f"{where} can have only {', '.join((*required, *optional))}.")


def text(value, where, limit, lines=False):
    value = value.strip() if isinstance(value, str) else ""
    if not 0 < len(value) <= limit:
        raise Failure(f"{where} must be text of 1 to {limit} characters.")
    # Cs is half a character, which UTF-8 cannot save.
    if any(unicodedata.category(c) in ("Cc", "Cs", "Zl", "Zp") and not (lines and c in "\n\t") for c in value):
        raise Failure(f"{where} has a line break or a control character.")
    return value


def flag(value, where):
    if not isinstance(value, bool):
        raise Failure(f"{where} must be true or false.")
    return value


def listed(value, where, least, most):
    if not isinstance(value, list) or not least <= len(value) <= most:
        raise Failure(f"{where} must be a list of {least} to {most}.")
    return value


def one_check(value, where, folder):
    keys(value, where, ("text",), (*PROOFS, "note", "failed"))
    given = [name for name in PROOFS if name in value]
    if len(given) > 1:
        raise Failure(f"{where} can have only one of {', '.join(PROOFS)}.")
    if not given and "note" not in value:
        raise Failure(f"{where} needs a proof or a note. What nobody checked goes in `missing`.")
    if "failed" in value and given and given[0] != "picture":
        raise Failure(f"{where}: `failed` is only for a picture or a note. The proof says it for a {given[0]}.")
    check = {"text": text(value["text"], f"{where}: text", TEXT),
             "note": text(value["note"], f"{where}: note", NOTE) if "note" in value else None,
             "failed": flag(value.get("failed", False), f"{where}: failed"), **dict.fromkeys(PROOFS)}
    if "picture" in value:
        check["picture"] = {"source": os.path.abspath(folder / os.path.expanduser(text(value["picture"], f"{where}: picture", PATH)))}
    if "command" in value:
        check["command"] = {"text": text(value["command"], f"{where}: command", COMMAND, lines=True)}
    if "review" in value:
        review = value["review"]
        if isinstance(review, dict):
            keys(review, where, ("name", "run"))
            name = text(review["name"], where, AGENT)
            run = text(review["run"], where, PATH)
            if not re.fullmatch("[a-z0-9_-]{1,25}", name) or not os.path.isabs(run):
                raise Failure(f"{where} needs a Workbench name and the full path of its run folder.")
            check["review"] = {"name": name, "run": run}
        else:
            check["review"] = {"name": text(review, f"{where}: review", AGENT)}
    return check


def report(value, folder):
    """The checked file, and each of its checks with the place that a message names."""
    keys(value, "The file", ("rate", "verdict", "groups"), ("missing",))
    rate = value["rate"]
    if isinstance(rate, bool) or not isinstance(rate, int) or not 1 <= rate <= 10:
        raise Failure("rate must be a whole number from 1 to 10.")
    missing, groups, places = [], [], []
    for n, entry in enumerate(listed(value.get("missing", []), "missing", 0, MISSING), 1):
        where = f"Missing {n}"
        keys(entry, where, ("text", "why"), ("blocks",))
        missing.append({"text": text(entry["text"], f"{where}: text", TEXT), "why": text(entry["why"], f"{where}: why", WHY),
                        "blocks": flag(entry.get("blocks", False), f"{where}: blocks")})
    for n, entry in enumerate(listed(value["groups"], "groups", 0, GROUPS), 1):
        group = f"Group {n}"
        keys(entry, group, ("name", "checks"))
        checks = []
        for m, item in enumerate(listed(entry["checks"], f"{group}: checks", 1, CHECKS), 1):
            where = f"{group}, check {m}"
            check = one_check(item, where, folder)
            places.append((where, check))
            checks.append(check)
        groups.append({"name": text(entry["name"], f"{group}: name", NAME), "checks": checks})
    if len(places) > CHECKS:
        raise Failure(f"The groups can have {CHECKS} checks in all.")
    if not places and not missing:
        raise Failure("The file needs a check, or something that is missing.")
    return {"rate": rate, "verdict": text(value["verdict"], "verdict", VERDICT), "missing": missing, "groups": groups}, places


def rate_limit(content, checks):
    """The highest rate that the report allows, and why."""
    if not checks:
        return 3, "with no check"
    if any(check["failed"] for check in checks):
        return 4, "with a failed check"
    if any(entry["blocks"] for entry in content["missing"]):
        return 6, "if something that is missing blocks the release"
    if not any(c["picture"] or c["review"] or c["command"] and c["command"]["here"] for c in checks):
        return 7, "if only notes and commands that ran elsewhere, or in a folder that the record does not tell, prove the checks"
    return (9, "if something is missing") if content["missing"] else (10, "")


def as_file(path, content):
    """A set as a file for `save`. Its pictures are those of the set."""
    groups = []
    for group in content["groups"]:
        checks = []
        for check in group["checks"]:
            picture, command, review = (check[name] for name in PROOFS)
            shown = {"text": check["text"]}
            if picture and OWN.fullmatch(picture["image"]):
                shown["picture"] = str(path / picture["image"])
            if command:
                shown["command"] = command["text"]
            if review:
                shown["review"] = {key: review[key] for key in ("name", "run")} if "run" in review else review["name"]
            if check["note"]:
                shown["note"] = check["note"]
            if check["failed"] and not command and not review:
                shown["failed"] = True
            checks.append(shown)
        groups.append({"name": group["name"], "checks": checks})
    return {"rate": content["rate"], "verdict": content["verdict"], "missing": content["missing"], "groups": groups}
