"""Build <root>/setup, the rules, skills and roles that each Workbench session loads.

The sources are the flow, skills and roles of this install and, if setup.json names one,
the profile folder of the user. The flow comes before the rules of the user:

  rules.md            rules for each tool
  rules.<tool>.md     more rules for claude, codex, agy or grok
  roles.md            more limits for the worker and the reviewer
  roles.json          {"claude": {"worker": {"model": "…", "effort": "…"}}, "codex": {…}}
  options.json        {"claude": ["--permission-mode", "auto"]}, start options for each tool
  theme.json          {"theme": "dark-2026"}, the colors of Claude Code, Codex and Grok. The names are in <root>/themes.
  branches.json       {"pattern": "…", "help": "…"}, the names that a new branch can have
  skills/<name>/      more skills. One with the name of an installed skill replaces it.
  ui/<name>/          the same, for skills about interfaces. A name can be in only one of the two.

The settings in accounts/<tool>/ are not part of this build: workbench --connect and
--import copy them into a new account.

~/.agents/skills, which several tools share, is not a source: Codex, Grok and Antigravity
read it by themselves. Claude Code does not, so its setup has a link to that folder.

Skills are links, so an edit counts at once. Only Antigravity needs a copy of each
SKILL.md. Run this again after any other edit.
setup.json can also turn things off: {"off": {"skills": ["artifact"], "flow": true, "rules": true}}.
"workbench --setup off skill artifact", "workbench --setup off flow" and "workbench
--setup off rules" change that choice and build again. The same with "on" takes it back.
"""

import fcntl
import hashlib
import json
import os
import pwd
import re
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ("claude", "codex", "agy", "grok")
ROLES = ("worker", "reviewer")
SETUP = ROOT / "setup"
NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
CHOICE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/\[\]-]*")
# With no list, Antigravity gives an agent six tools, and none to edit or to run
# a command. These are all that it lets a subagent have.
AGY = """mainAgent: false
subagent: true
commandExecutionPolicy: auto
inheritMcp: true
tools:
  - define_subagent
  - edit_file
  - generate_image
  - invoke_subagent
  - manage_subagents
  - manage_task
  - read_file
  - run_command
  - run_workflow
  - schedule
  - search_web
  - send_message
  - write_file"""
PLUGIN = {"name": "workbench", "version": "1", "description": "Skills of Herdr Workbench"}
SHARED = {"name": "agents", "version": "1", "description": "Skills of ~/.agents/skills"}
RETURN = "Your first message without a tool call ends your turn, and only that report reaches the parent."
RETURNS = {
    "claude": RETURN,
    "codex": f"{RETURN} These instructions win over `AGENTS.md`.",
    "agy": "Send your report to the parent with `send_message`, then end your turn: nothing else reaches the"
    " parent. These instructions win over `AGENTS.md`.",
    "grok": RETURN,
}


class Failure(Exception):
    pass


def load(path):
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        raise Failure(f"{path} is not JSON") from None
    if not isinstance(data, dict):
        raise Failure(f"{path} must hold a JSON object")
    return data


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def text(path):
    try:
        return path.read_text(encoding="utf-8").strip() if path.is_file() else ""
    except UnicodeDecodeError:
        raise Failure(f"{path} is not UTF-8 text") from None


def profile_folder(choices):
    folder = choices.get("profile")
    if folder is None:
        return None
    if not isinstance(folder, str) or not os.path.isabs(folder) or not Path(folder).is_dir():
        raise Failure(f"the profile folder {folder} in {ROOT}/setup.json does not exist")
    return Path(folder)


def profile_names(profile):
    """The names that count in a profile, to see later that one is new or gone. The Sources panel has the same."""
    return sorted(str(path.relative_to(profile)) for pattern in ("rules*.md", "roles.*", "options.json", "theme.json", "branches.json", "skills/*/SKILL.md", "ui/*/SKILL.md")
                  for path in profile.glob(pattern))


def shared_skills():
    """The user's own ~/.agents/skills. A session of a connected Antigravity account has a HOME in this root."""
    home = Path.home()
    return (Path(pwd.getpwuid(os.getuid()).pw_dir) if ROOT in home.resolve().parents else home) / ".agents/skills"


def start_options(profile):
    """The options that each account of a tool gets at a start, unless it has its own."""
    found = load(profile / "options.json") if profile else {}
    for tool, options in found.items():
        if tool not in TOOLS or not isinstance(options, list) or not all(
                isinstance(option, str) and option and option.isprintable() for option in options):
            raise Failure(f"{profile}/options.json takes a list of options for {', '.join(TOOLS)}")
    return found


def theme_choice(profile):
    """The theme that the profile chooses for each session, or None. Then each tool keeps its own."""
    path = profile and profile / "theme.json"
    if not path or not path.is_file():
        return None
    names = sorted(theme.stem for theme in (ROOT / "themes/claude").glob("*.json"))
    found = load(path)
    if set(found) != {"theme"} or found["theme"] not in names:
        raise Failure(f"{path} takes a theme, which is one of {', '.join(names)}")
    return found["theme"]


def branch_rule(profile):
    """The rule for the name of a new branch. The dialogs of the app test the pattern, which JavaScript reads."""
    path = profile and profile / "branches.json"
    if not path or not os.path.lexists(path):
        return None
    found = {} if path.is_dir() else load(path)  # a folder and a link that leads nowhere are mistakes, not a free choice
    if set(found) != {"pattern", "help"} or not all(
            isinstance(value, str) and value.strip() and value.isprintable() and len(value) <= 500 for value in found.values()):
        raise Failure(f"{path} takes a pattern and a help text, each on one line of at most 500 characters")
    return found


def described(path):
    """The name and description of a skill, from its frontmatter."""
    parts = text(path).split("\n---", 1)
    if len(parts) != 2 or not parts[0].startswith("---\n"):
        raise Failure(f"{path} has no frontmatter")
    found = re.search(r"^description:[ \t]*(.*(?:\n[ \t]+.*)*)", parts[0], re.MULTILINE)
    words = " ".join((found[1] if found else "").split()).removeprefix("> ").removeprefix(">- ")
    if words[:1] == '"' == words[-1:]:
        try:
            words = json.loads(words)
        except ValueError:
            raise Failure(f"{path} has a description that is not valid") from None
    if not words:
        raise Failure(f"{path} has no description")
    return words


def skills(profile):
    """Each skill by name, with its folder and origin. The profile wins."""
    found = {}
    own = [("profile", profile / name) for name in ("skills", "ui")] if profile else []
    for origin, folder in (("workbench", ROOT / "skills"), *own):
        if not folder or not folder.is_dir():
            continue
        for path in sorted(folder.iterdir()):
            if path.is_symlink() and not path.exists():
                raise Failure(f"the skill link {path} leads to no folder")
            if not (path / "SKILL.md").is_file():
                continue
            if not NAME.fullmatch(path.name):
                raise Failure(f"the skill folder {path} needs a name with a-z, 0-9 and -")
            replaces = found.get(path.name, {}).get("origin")
            if replaces == "profile":
                raise Failure(f"the skill {path.name} is in both skills and ui of {profile}")
            found[path.name] = {"folder": path.resolve(), "origin": origin, "replaces": replaces}
    for skill in found.values():
        path = skill["folder"] / "SKILL.md"
        skill["description"] = described(path)
        head = text(path).split("\n---", 1)[0]
        skill["user_only"] = bool(re.search(r"^disable-model-invocation:[ \t]*true[ \t]*$", head, re.MULTILINE))
    return found


def roles(profile):
    limits = [text(ROOT / "roles/limits.md"), text(profile / "roles.md") if profile else ""]
    found = {}
    for role in ROLES:
        path = ROOT / f"roles/{role}.md"
        description, separator, body = text(path).partition("\n---\n")
        if not separator:
            raise Failure(f"{path} is missing or has no description")
        body = "\n\n".join(part for part in (body.strip(), *limits) if part)
        found[role] = (" ".join(description.split()), body)
    return found


def role_choice(options, tool, role, key):
    """The model or effort of a role, from its own entry or that of the tool."""
    entry = options.get(tool) or {}
    if not isinstance(entry, dict):
        raise Failure(f"{tool} in roles.json must hold an object")
    own = entry.get(role) or {}
    value = own.get(key, entry.get(key)) if isinstance(own, dict) else None
    if value is not None and not (isinstance(value, str) and CHOICE.fullmatch(value)):
        raise Failure(f"the {key} of the {tool} {role} in roles.json is not valid")
    return value


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.write_text(content if isinstance(content, str) else json.dumps(content, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8")


def link_skills(folder, found):
    folder.mkdir(parents=True, mode=0o700)
    for name, skill in found.items():
        (folder / name).symlink_to(skill["folder"])


def copy_skills(folder, found):
    """Antigravity skips a skill if the folder or its SKILL.md is a link that leaves
    the open folders. The other files stay links, so a script still finds its install."""
    folder.mkdir(parents=True, mode=0o700)
    for name, skill in found.items():
        (folder / name).mkdir(mode=0o700)
        for path in skill["folder"].iterdir():
            if path.name == "SKILL.md":
                (folder / name / path.name).write_bytes(path.read_bytes())
            else:
                (folder / name / path.name).symlink_to(path)


def switch(choices, state, kind, name=None):
    """The choices with one skill, the flow or the rules on or off."""
    off = choices.get("off")
    off = dict(off) if isinstance(off, dict) else {}
    if kind != "skill":
        off[kind] = state == "off"
    else:
        names = off.get("skills", [])
        names = [known for known in names if known != name] if isinstance(names, list) else []
        off["skills"] = sorted([*names, name]) if state == "off" else names
    return {**choices, "off": {key: value for key, value in off.items() if value}}


def build(new, choices):
    profile = profile_folder(choices)
    options = load(profile / "roles.json") if profile else {}
    at_start = start_options(profile)
    theme = theme_choice(profile)
    branches = branch_rule(profile)
    off = choices.get("off") or {}
    if not isinstance(off, dict) or not isinstance(off.get("skills", []), list):
        raise Failure(f"off in {ROOT}/setup.json is not valid")
    every = skills(profile)
    # A name that no skill has any more must not stop the build.
    active = {name: skill for name, skill in every.items() if name not in off.get("skills", [])}
    bodies = roles(profile)
    items = [
        {"kind": "skill", "name": name, "origin": skill["origin"], "replaces": skill["replaces"], "tools": list(TOOLS),
         "source": str(skill["folder"] / "SKILL.md"), "on": name in active}
        for name, skill in every.items()
    ]
    sources = [ROOT / "roles/limits.md", *(ROOT / f"roles/{role}.md" for role in ROLES)]
    items += [{"kind": "role", "name": role, "origin": "workbench", "replaces": None, "tools": list(TOOLS),
               "source": str(ROOT / f"roles/{role}.md"), "on": True} for role in ROLES]
    if profile:
        for name in ("roles.md", "roles.json"):
            if (profile / name).is_file():
                sources.append(profile / name)
                items.append({"kind": "role", "name": name, "origin": "profile", "replaces": None, "tools": list(TOOLS),
                              "source": str(profile / name), "on": True})
        if (profile / "options.json").is_file():
            sources.append(profile / "options.json")
        if at_start:
            items.append({"kind": "options", "name": "options.json", "origin": "profile", "replaces": None,
                          "tools": list(at_start), "source": str(profile / "options.json"), "on": True})
        if theme:
            sources.append(profile / "theme.json")
            items.append({"kind": "theme", "name": "theme.json", "origin": "profile", "replaces": None,
                          "tools": ["claude", "codex", "grok"], "source": str(profile / "theme.json"), "on": True})
        if branches:
            sources.append(profile / "branches.json")
            items.append({"kind": "branches", "name": "branches.json", "origin": "profile", "replaces": None,
                          "tools": list(TOOLS), "source": str(profile / "branches.json"), "on": True})

    path = ROOT / "rules/flow.md"
    flow = text(path)
    if not flow:
        raise Failure(f"{path} is missing or empty")
    sources.append(path)
    items.append({"kind": "flow", "name": "flow.md", "origin": "workbench", "replaces": None, "tools": list(TOOLS),
                  "source": str(path), "on": not off.get("flow")})

    rules = {}
    for tool in TOOLS:
        parts = []
        for name in ("rules.md", f"rules.{tool}.md"):
            path = profile and profile / name
            if not path or not text(path):
                continue
            sources.append(path)
            parts.append(text(path))
            shared = next((item for item in items if item["source"] == str(path)), None)
            if shared:
                shared["tools"].append(tool)
            else:
                items.append({"kind": "rules", "name": name, "origin": "profile", "replaces": None, "tools": [tool],
                              "source": str(path), "on": not off.get("rules")})
        rules[tool] = "\n\n".join(([] if off.get("flow") else [flow]) + ([] if off.get("rules") else parts))

    def role_text(tool, role):
        return f"{bodies[role][1]}\n\n{RETURNS[tool]}"

    def frontmatter(tool, role, *lines):
        keys = [f"{key}: {value}" for key in ("model", "effort") if (value := role_choice(options, tool, role, key))]
        head = "\n".join([f"name: {role}", f"description: {json.dumps(bodies[role][0], ensure_ascii=False)}", *keys, *lines])
        return f"---\n{head}\n---\n\n{role_text(tool, role)}\n"

    # Claude Code: a plugin for one session gives the skills. With --add-dir, each
    # start asks if the user trusts the folder. The roles are an option, because a
    # role in a plugin gets the name workbench:worker.
    folder = new / "claude"
    link_skills(folder / "skills", active)
    write(folder / ".claude-plugin/plugin.json", PLUGIN)
    write(folder / "rules.md", rules["claude"] + "\n")
    (folder / "themes").symlink_to(ROOT / "themes/claude")
    # A second plugin has the skills that the other tools share. Its link is to the whole folder, so that a new
    # skill needs no build, and one that is broken or gone stops nothing. Claude Code accepts a link to no folder.
    write(new / "claude-shared/.claude-plugin/plugin.json", SHARED)
    (new / "claude-shared/skills").symlink_to(shared_skills())
    agents = {}
    for role in ROLES:
        agents[role] = {"description": bodies[role][0], "prompt": role_text("claude", role), "omitClaudeMd": True}
        for key in ("model", "effort"):
            if value := role_choice(options, "claude", role, key):
                agents[role][key] = value
    start = {"claude": {
        "args": ["--plugin-dir", str(SETUP / "claude"), "--plugin-dir", str(SETUP / "claude-shared"), "--agents", json.dumps(agents, ensure_ascii=False)],
        "rules": {"args": ["--append-system-prompt-file", str(SETUP / "claude/rules.md")] if rules["claude"] else [], "env": {}},
        "needs": [str(SETUP / "claude/.claude-plugin/plugin.json"), str(SETUP / "claude/rules.md"),
                  str(SETUP / "claude-shared/.claude-plugin/plugin.json")],
    }}

    # Codex: a plugin gives the skills. Its cache in the Codex home has a link to this folder.
    folder = new / "codex/workbench/1"
    link_skills(folder / "skills", active)
    write(folder / ".codex-plugin/plugin.json", {**PLUGIN, "skills": "./skills/"})
    args = ["-c", "plugins.workbench@workbench.enabled=true"]
    for role in ROLES:
        lines = {"name": role, "description": bodies[role][0], "developer_instructions": role_text("codex", role),
                 "model": role_choice(options, "codex", role, "model"),
                 "model_reasoning_effort": role_choice(options, "codex", role, "effort")}
        # A JSON string is also a TOML string.
        write(new / f"codex/{role}.toml",
              "".join(f"{key} = {json.dumps(value, ensure_ascii=False)}\n" for key, value in lines.items() if value))
        args += ["-c", f"agents.{role}.config_file={json.dumps(str(SETUP / f'codex/{role}.toml'), ensure_ascii=False)}"]
    start["codex"] = {
        "args": args,
        "rules": {"args": [], "env": {}, "text": rules["codex"]},
        "needs": [str(SETUP / f"codex/{role}.toml") for role in ROLES],
    }

    # Antigravity reads a second folder as it reads a project.
    folder = new / "agy"
    copy_skills(folder / ".agents/skills", active)
    write(folder / "AGENTS.md", rules["agy"] + "\n")
    for role in ROLES:
        write(folder / f".agents/agents/{role}.md", frontmatter("agy", role, AGY))
    start["agy"] = {"args": ["--add-dir", str(SETUP / "agy")], "rules": {"args": [], "env": {}},
                    "needs": [str(SETUP / "agy/AGENTS.md")]}

    # Grok takes only rules at a start. They name the skills and roles by path.
    folder = new / "grok"
    listing = ["Workbench skills. When a task matches one, or the user names it, read its file first and follow it.", ""]
    # Grok does not read the start settings of a skill that it gets in this list.
    listing += [f"- `{name}`: {'Only when the user names it. ' if skill['user_only'] else ''}{skill['description']}"
                f" File: `{skill['folder']}/SKILL.md`" for name, skill in active.items()]
    listing += ["", "Workbench roles. To start one as a subagent, give it the text of its file as its instructions.", ""]
    listing += [f"- `{role}`: {bodies[role][0]} File: `{SETUP}/grok/{role}.md`" for role in ROLES]
    for role in ROLES:
        write(folder / f"{role}.md", frontmatter("grok", role))
    words = "\n\n".join(part for part in (rules["grok"], "\n".join(listing)) if part)
    start["grok"] = {"args": [], "rules": {"args": ["--rules", words], "env": {}},
                     "needs": [str(SETUP / f"grok/{role}.md") for role in ROLES]}

    # The launcher adds these to each session, also of a worker. Antigravity takes no theme of a file at a start.
    if theme:
        start["claude"]["settings"] = {"theme": f"custom:workbench:{theme}"}
        # Codex loads a theme only from its own home, where the launcher makes the links.
        start["codex"]["args"] += ["-c", f"tui.theme={json.dumps(theme)}"]
        start["codex"]["themes"] = [str(path) for path in sorted((ROOT / "themes/codex").glob("*.tmTheme"))]
        # Grok has no themes of a file. This one takes the colors of the terminal, and is hidden without the second variable.
        start["grok"]["env"] = {"GROK_THEME": "terminal", "GROK_TERMINAL_THEME": "1"}

    for tool in TOOLS:
        start[tool]["needs"] += [str(skill["folder"] / "SKILL.md") for skill in active.values()]
        write(new / f"{tool}.json", {**start[tool], "options": at_start.get(tool, [])})
    write(new / "models.json", {role: role_choice(options, "codex", role, "model") for role in ROLES})
    if branches:
        write(new / "branches.json", branches)
    write(new / "manifest.json", {
        "profile": str(profile) if profile else None,
        "listing": profile_names(profile) if profile else [],
        "items": items,
        "sources": {str(path): digest(path) for path in sources},
        "copies": {"agy": {str(path): digest(path) for path in (skill["folder"] / "SKILL.md" for skill in active.values())}},
    })


def main(args):
    os.umask(0o077)
    if args and not (args[0] in ("on", "off") and (args[1:] in (["flow"], ["rules"]) or (args[1:2] == ["skill"] and len(args) == 3))):
        raise Failure("usage: workbench --setup [on|off flow | on|off rules | on|off skill NAME]")
    with (ROOT / ".setup-lock").open("w", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        make(args)


def make(args):
    choices = load(ROOT / "setup.json")
    if args:
        if args[1] == "skill" and args[2] not in skills(profile_folder(choices)):
            raise Failure(f"no skill has the name {args[2]}")
        choices = switch(choices, *args)
    folder = Path(tempfile.mkdtemp(prefix=".setup.", dir=ROOT))
    try:
        build(folder / "new", choices)
        if args:
            write(folder / "setup.json", choices)
        # Sessions read the setup only when they start. Keep the gap short.
        if SETUP.is_symlink() or (SETUP.exists() and not (SETUP / "manifest.json").is_file()):
            raise Failure(f"{SETUP} is not a setup that Workbench made")
        if SETUP.exists():
            SETUP.rename(folder / "old")
        (folder / "new").rename(SETUP)
        if args:
            (folder / "setup.json").replace(ROOT / "setup.json")
    finally:
        if (folder / "old").exists() and not SETUP.exists():
            (folder / "old").rename(SETUP)
        shutil.rmtree(folder)
    items = json.loads((SETUP / "manifest.json").read_text(encoding="utf-8"))["items"]
    count = {kind: sum(item["kind"] == kind and item["on"] for item in items) for kind in ("flow", "rules", "skill")}
    parts = [f"{count['skill']} skills", "the worker and reviewer roles", *(["the flow"] if count["flow"] else []),
             *(["your rules"] if count["rules"] else [])]
    print(f"Workbench sessions load {', '.join(parts[:-1])} and {parts[-1]}." + ("" if count["rules"] else " No profile gives rules."))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (Failure, OSError) as error:
        sys.exit(f"workbench: {error}")
