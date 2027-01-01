"""All that the panel lists: the servers of each account and of the repository, and the services."""

from workbench.tool_files import data, short
from workbench.tools import NAMES

from .accounts import accounts, written
from .files import ODD, Failed
from .reader import Reader
from .repository import repository
from .services import services


def listing(folder):
    data.cache_clear()  # the files can be different after a change
    reader, homes = Reader(folder), accounts()
    found = []
    for account, tool, config in homes:
        entry = {"id": account, "tool": tool, "name": NAMES[tool], "shown": short(config), "servers": [], "error": "", "add": ""}
        try:
            entry["servers"] = getattr(reader, tool)(config)
        except Failed as error:
            entry["error"] = str(error)
        except ODD:
            entry["error"] = "Workbench cannot read the servers of this account. A file of it has an unknown form."
        entry["add"] = reader.managed.file(written(config, tool, "user", reader.top))
        found.append(entry)
    return {"repo": {"root": str(reader.top), "files": repository(reader, homes), "services": services(reader.top, reader.repo)}, "accounts": found}


def loaded(found, account):
    """All servers that an account can load here, from its own files and from those of the repository."""
    own = [server for entry in found["accounts"] if entry["id"] == account for server in entry["servers"]]
    return own + [server for file in found["repo"]["files"] for server in file["servers"] if any(use["account"] == account for use in server["uses"])]


def find(found, account, name, scope, source=""):
    """The server in a list, or None. Two files can have the same name, so the panel also gives the file."""
    if scope == "project":
        # Grok also loads the files of other tools, so its own file comes first.
        files = sorted(found["repo"]["files"], key=lambda file: file["tool"] != NAMES[account.split("-", 1)[0]])
        for server in (server for file in files if source in ("", file["path"]) for server in file["servers"] if server["name"] == name):
            for use in server["uses"]:
                if use["account"] == account:
                    return {**server, **use, "why": {**server["why"], **use["why"]}}
        return None
    rows = next((entry["servers"] for entry in found["accounts"] if entry["id"] == account), [])
    return next((server for server in rows if server["name"] == name and scope in ("", server["scope"]) and source in ("", server["source"])), None)
