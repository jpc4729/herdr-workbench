"""The services that a repository uses through a CLI, and who is signed in to each."""

import configparser
import json
import re
import shutil
from pathlib import Path

from workbench.tool_files import data, listed, parents, short, table, text

from .files import ODD, is_file, jsonc
from .programs import run
from .shown import clean


def folders(top, repo):
    """The repository and the packages in it, two levels down. Another folder, such as the home, can have private ones."""
    found = [top]
    if not repo:
        return found
    for level in (top, *(top / name for name in ("apps", "packages", "services", "workers", "sites"))):
        found += [path for path in listed(level, "*/") if not path.name.startswith(".") and path.name != "node_modules" and not path.is_symlink()]
    return list(dict.fromkeys(found))


def ini(path, section):
    parser = configparser.ConfigParser(interpolation=None, strict=False)
    try:
        words = "\n".join(line for line in (text(path) or "")[:65536].splitlines() if len(line) < 1000)  # old Python needs much time for long lines
        parser.read_string(words if words.lstrip().startswith("[") else f"[{section}]\n{words}")
        return {key.removeprefix("defaults."): value.strip("\"'") for key, value in parser.items(section)}
    except (configparser.Error, ValueError):
        return {}


def word(value):
    """A name from a file, if it reads like one."""
    return value if isinstance(value, str) and re.fullmatch(r"[\w@][\w .@/-]{0,80}", value) else ""


def services(top, repo):
    found = []

    def add(kind, name, project, path, note=""):
        shown = str(path.relative_to(top)) if path.is_relative_to(top) else short(path)
        found.append({"id": kind, "name": name, "project": project, "source": str(path), "shown": shown, "note": note})

    for folder in folders(top, repo):
        try:
            linked(folder, add)
        except ODD:  # this folder only
            pass
    projects = table(data(Path.home() / ".railway/config.json"), "projects")
    for place, project in projects.items():
        if isinstance(project, dict) and (Path(place) == top or top in Path(place).parents):
            add("railway", "Railway", word(project.get("name")) or word(project.get("project")), Path.home() / ".railway/config.json")
    return found


def linked(folder, add):
    """The projects that the files of one folder name."""
    project, several = folder / ".vercel/project.json", folder / ".vercel/repo.json"
    if is_file(project):
        options = data(project) or {}
        add("vercel", "Vercel", word(options.get("projectName")) or word(options.get("projectId")), project)
    elif is_file(several):
        for entry in (data(several) or {}).get("projects") or ():
            add("vercel", "Vercel", word(entry.get("name")) or word(entry.get("id")), several)
    elif is_file(folder / "vercel.json"):
        add("vercel", "Vercel", "", folder / "vercel.json", "Not linked. Run vercel link.")
    if path := next(filter(is_file, (folder / ".sentryclirc", folder / "sentry.properties")), None):
        options = ini(path, "defaults")
        add("sentry", "Sentry", "/".join(filter(None, (word(options.get("org")), word(options.get("project"))))), path)
    if path := next(filter(is_file, (folder / "wrangler.jsonc", folder / "wrangler.json", folder / "wrangler.toml")), None):
        options = (data(path) if path.suffix == ".toml" else jsonc(path)) or {}
        add("cloudflare", "Cloudflare", word(options.get("name")), path)
    path = folder / "supabase/config.toml"
    if is_file(path):
        # A reference has exactly 20 small letters. Another text could be a key, such as through a link to a private file.
        said = (text(folder / "supabase/.temp/project-ref") or "").strip()
        reference = said if re.fullmatch(r"[a-z]{20}", said) else ""
        add("supabase", "Supabase", reference, path, "" if reference else "Not linked. Run supabase link.")


WHO = {
    "vercel": ["vercel", "whoami", "--json"],
    "sentry": ["sentry", "auth", "whoami", "--json"],
    "cloudflare": ["wrangler", "whoami", "--json"],
    "railway": ["railway", "whoami", "--json"],
    # It has no command that names the account.
    "supabase": ["supabase", "projects", "list", "--output", "json"],
}


def signed_in(folder):
    """The account of each service that the repository uses."""
    chain, repo = parents(folder)
    return {kind: who(kind) for kind in dict.fromkeys(entry["id"] for entry in services(chain[0], repo))}


def who(kind):
    """The account of a service CLI, in words. It runs in the home folder, where no repository can change the CLI."""
    argv = WHO[kind]
    if not shutil.which(argv[0]):
        return {"account": "", "note": f"{argv[0]} is not installed"}
    done = run(argv, Path.home(), timeout=30)
    try:
        found = json.loads(done.stdout)
    except ValueError:
        found = None
    if done.returncode == 0 and isinstance(found, dict) and found.get("loggedIn") is not False:
        user = found.get("user") if isinstance(found.get("user"), dict) else found
        name = next((user[key] for key in ("email", "username", "name") if isinstance(user.get(key), str) and user[key]), "")
        team = found["team"].get("slug") if isinstance(found.get("team"), dict) else ""
        return {"account": " · ".join(filter(None, (clean(name), word(team)))) or "Signed in", "note": ""}
    if done.returncode == 0 and found is not None and not isinstance(found, dict):
        return {"account": "Signed in", "note": ""}
    said = done.stdout + done.stderr
    if isinstance(found, dict) or re.search(r"(?i)not (logged|authenticated|signed)|unauthori[sz]ed|log ?in|access token", said):
        return {"account": "", "note": "Not signed in"}
    return {"account": "", "note": f"{argv[0]} {done.own.partition(' in ')[0] or 'stopped with an error'}"}
