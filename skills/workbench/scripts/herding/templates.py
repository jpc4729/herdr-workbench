"""The template and the role of a worker."""

import json
import re
import shlex

from workbench_skills.paths import ROOT

from workbench.account import link_of

from .accounts import account_config, account_script
from .failure import fail
from .hc import shared_config
from .names import CHOICE, ROLES, TOOLS


def subagent_args(tool, account):
    """Exclude only Claude's managed global instructions and output style, never a project's."""
    if tool != "claude":
        return []
    settings = {"claudeMdExcludes": [str(account_config(account) / "CLAUDE.md")], "outputStyle": "default"}
    return ["--settings", json.dumps(settings)]


def role_prompt(tool, role, account):
    """Load the instructions that the provider's session flag replaces."""
    setup = ROOT / "setup"

    def read(path, required=True):
        if not required and not path.exists():
            return ""
        if path.resolve() != path or not path.is_file() or path.stat().st_nlink != 1:
            fail(f"expected a regular file without links: {path}", "Build the roles in Rules & skills.")
        return path.read_text(encoding="utf-8")

    if tool == "grok":
        text = read(setup / f"grok/{role}.md")
        return re.sub(r"\A---\n.*?\n---\n", "", text, flags=re.DOTALL).strip()
    from workbench.tool_files import toml

    # The command-line value overrides developer_instructions in config.toml.
    try:
        config = toml(read(account_config(account) / "config.toml", required=False)).get("developer_instructions", "")
        instructions = toml(read(setup / f"codex/{role}.toml")).get("developer_instructions")
    except ValueError:
        fail(f"invalid TOML in the managed Codex config or {role} role")
    if not isinstance(config, str) or not isinstance(instructions, str):
        fail(f"expected developer_instructions in the managed Codex {role} role")
    if not instructions.strip():
        fail(f"the managed Codex {role} role is empty")
    # In a folder of the user, no plugin gives the skills, and this value replaces the list of the setup.
    skills = ""
    if link_of(ROOT / "accounts" / account):
        try:
            skills = json.loads(read(setup / "codex.json"))["rules"].get("skills", "").strip()
        except (ValueError, LookupError, TypeError, AttributeError):
            fail("invalid codex.json in the setup", "Start any session from Workbench, which builds it again.")
    return "\n\n".join(part.strip() for part in (config, skills, instructions) if part.strip())


def template_parts(name):
    """The tool and the role of a template name."""
    tool, _, role = name.partition("-")
    if tool not in TOOLS or role not in ROLES:
        fail(f"expected a worker or reviewer template for {', '.join(TOOLS)}: {name}")
    return tool, role


def read_template(name, account):
    """A template as (the flags of its tool, body), for this account."""
    tool, role = template_parts(name)
    path = shared_config() / "herdr-core/templates" / f"{name}.md"
    if path.resolve() != path or not path.is_file():
        fail(f"expected a regular template file without links: {path}")
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        fail(f"could not read the template: {path}")
    parts = re.fullmatch(r"---\n(.*?)\n---\n(.*)", text, re.DOTALL)
    command = parts and re.search(r"^command:[ \t]*(\S.*)$", parts[1], re.MULTILINE)
    if not command:
        fail(f"the template has no command line: {path}")
    try:
        words = shlex.split(command[1])
    except ValueError:
        fail(f"invalid template command: {path}")
    prefix = [*account_script("session.py"), "herd", f"{tool}-default"]
    if words[:len(prefix)] != prefix:
        fail(f"the command of the template must start with {shlex.join(prefix)}")
    body = parts[2].strip()
    marker = "<!-- managed role -->\n"
    if body.startswith(marker):
        prompt = role_prompt(tool, role, account)
        if not prompt:
            fail(f"the managed {name} role is empty")
        body = f"{prompt}\n\n{body.removeprefix(marker).lstrip()}"
    return words[len(prefix):], body


def choice(kind, value):
    if value is not None and not CHOICE.fullmatch(value):
        fail(f"the {kind} has a character outside A-Z a-z 0-9 . _ : / [ ] -: {value}")
    return value


def known_model(tool, role, model):
    """The model of a worker, or None for an unknown default. A profile can give
    the one model that Codex workers use, in roles.json."""
    if tool != "codex":
        return model
    path = ROOT / "setup/models.json"
    try:
        only = json.loads(path.read_text(encoding="utf-8")).get(role)
    except FileNotFoundError:
        only = None
    except (ValueError, AttributeError):
        fail("invalid models.json in the setup", "Start any session from Workbench, which builds it again.")
    if only and model and model != only:
        fail(f"a {tool} {role} requires {only}")
    return only or model
