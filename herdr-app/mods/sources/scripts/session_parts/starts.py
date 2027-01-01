"""What each tool gets at a start: its files in the setup, and the arguments and variables that name them.

`new` is the folder that the build fills. It goes to SETUP at the end, so the arguments name that place.
"""

import json
import os
import pwd
from collections import namedtuple
from pathlib import Path

from workbench.root import ROOT

from .files import SETUP, SOURCES, copy_skills, link_skills, write
from .profile import role_choice

# `skills` and `roles` by name, `rules` by tool, `models` from roles.json, and the name of the theme or None.
Parts = namedtuple("Parts", "skills roles rules models theme")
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


def starts(new, parts):
    return {tool: start(new, parts) for tool, start in (("claude", claude), ("codex", codex), ("agy", agy), ("grok", grok))}


def claude(new, parts):
    """A plugin for one session gives the skills. With --add-dir, each start asks if the user trusts the folder.

    The roles are an option, because a role in a plugin gets the name workbench:worker.
    """
    folder = new / "claude"
    link_skills(folder / "skills", parts.skills)
    write(folder / ".claude-plugin/plugin.json", PLUGIN)
    write(folder / "rules.md", parts.rules["claude"] + "\n")
    (folder / "themes").symlink_to(SOURCES / "themes/claude")
    # A second plugin has the skills that the other tools share. Its link is to the whole folder, so that a new
    # skill needs no build, and one that is broken or gone stops nothing. Claude Code accepts a link to no folder.
    write(new / "claude-shared/.claude-plugin/plugin.json", SHARED)
    (new / "claude-shared/skills").symlink_to(shared_skills())
    agents = {role: {"description": parts.roles[role][0], "prompt": role_text(parts, "claude", role), "omitClaudeMd": True,
                     **chosen(parts, "claude", role)} for role in parts.roles}
    start = {
        "args": ["--plugin-dir", str(SETUP / "claude"), "--plugin-dir", str(SETUP / "claude-shared"), "--agents", json.dumps(agents, ensure_ascii=False)],
        "rules": {"args": ["--append-system-prompt-file", str(SETUP / "claude/rules.md")] if parts.rules["claude"] else [], "env": {}},
        "needs": [str(SETUP / path) for path in ("claude/.claude-plugin/plugin.json", "claude/rules.md", "claude-shared/.claude-plugin/plugin.json")],
    }
    if parts.theme:
        start["settings"] = {"theme": f"custom:workbench:{parts.theme}"}
    return start


def shared_skills():
    """The user's own ~/.agents/skills. A session of a connected Antigravity account has a HOME in this root."""
    home = Path.home()
    return (Path(pwd.getpwuid(os.getuid()).pw_dir) if ROOT in home.resolve().parents else home) / ".agents/skills"


def codex(new, parts):
    """A plugin gives the skills. Its cache in the Codex home has a link to this folder, but only in an account of Workbench.

    Codex takes no folder of skills or plugins from an option. So a session in a folder of the user gets the list in its rules.
    """
    folder = new / "codex/workbench/1"
    link_skills(folder / "skills", parts.skills)
    write(folder / ".codex-plugin/plugin.json", {**PLUGIN, "skills": "./skills/"})
    args = ["-c", "plugins.workbench@workbench.enabled=true"]
    for role in parts.roles:
        choice = chosen(parts, "codex", role)
        lines = {"name": role, "description": parts.roles[role][0], "developer_instructions": role_text(parts, "codex", role),
                 "model": choice.get("model"), "model_reasoning_effort": choice.get("effort")}
        # A JSON string is also a TOML string.
        write(new / f"codex/{role}.toml", "".join(f"{key} = {json.dumps(value, ensure_ascii=False)}\n" for key, value in lines.items() if value))
        args += ["-c", f"agents.{role}.config_file={json.dumps(str(SETUP / f'codex/{role}.toml'), ensure_ascii=False)}"]
    if parts.theme:
        # Codex adds .tmTheme to the name and looks in its own themes/, but takes an absolute path as it is.
        args += ["-c", f"tui.theme={json.dumps(str(SOURCES / 'themes/codex' / parts.theme), ensure_ascii=False)}"]
    return {
        "args": args,
        "rules": {"args": [], "env": {}, "text": parts.rules["codex"], "skills": skill_list(parts)},
        "needs": [str(SETUP / f"codex/{role}.toml") for role in parts.roles],
    }


def agy(new, parts):
    """Antigravity reads a second folder as it reads a project. It takes no theme of a file at a start."""
    folder = new / "agy"
    copy_skills(folder / ".agents/skills", parts.skills)
    write(folder / "AGENTS.md", parts.rules["agy"] + "\n")
    for role in parts.roles:
        write(folder / f".agents/agents/{role}.md", role_file(parts, "agy", role, AGY))
    return {"args": ["--add-dir", str(SETUP / "agy")], "rules": {"args": [], "env": {}}, "needs": [str(SETUP / "agy/AGENTS.md")]}


def grok(new, parts):
    """Grok takes only rules at a start. They name the skills and roles by path."""
    for role in parts.roles:
        write(new / f"grok/{role}.md", role_file(parts, "grok", role))
    roles = ["Workbench roles. To start one as a subagent, give it the text of its file as its instructions.", "",
             *(f"- `{role}`: {parts.roles[role][0]} File: `{SETUP}/grok/{role}.md`" for role in parts.roles)]
    words = "\n\n".join(filter(None, (parts.rules["grok"], skill_list(parts), "\n".join(roles))))
    start = {"args": [], "rules": {"args": ["--rules", words], "env": {}}, "needs": [str(SETUP / f"grok/{role}.md") for role in parts.roles]}
    if parts.theme:
        # Grok has no themes of a file. This one takes the colors of the terminal, and is hidden without the second variable.
        start["env"] = {"GROK_THEME": "terminal", "GROK_TERMINAL_THEME": "1"}
    return start


def skill_list(parts):
    """The skills for a tool that cannot load them. It does not read the start settings of a skill in this list."""
    return "\n".join(["Workbench skills. When a task matches one, or the user names it, read its file first and follow it.", "",
                      *(f"- `{name}`: {'Only when the user names it. ' if skill['user_only'] else ''}{skill['description']}"
                        f" File: `{skill['folder']}/SKILL.md`" for name, skill in parts.skills.items())])


def role_text(parts, tool, role):
    return f"{parts.roles[role][1]}\n\n{RETURNS[tool]}"


def role_file(parts, tool, role, *lines):
    head = "\n".join([f"name: {role}", f"description: {json.dumps(parts.roles[role][0], ensure_ascii=False)}",
                      *(f"{key}: {value}" for key, value in chosen(parts, tool, role).items()), *lines])
    return f"---\n{head}\n---\n\n{role_text(parts, tool, role)}\n"


def chosen(parts, tool, role):
    """The model and the effort that the user wants for a role, without what they leave to the tool."""
    return {key: value for key in ("model", "effort") if (value := role_choice(parts.models, tool, role, key))}
