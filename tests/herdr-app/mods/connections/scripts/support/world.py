"""What the tests of connections.py share: a fake home with accounts, servers and tools that answer as the real ones do."""

import hashlib
import importlib
import json
import os
import runpy
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path

REPO = Path(__file__).resolve().parents[6]
SECRET = "s3cr3t-value-0123456789abcdef"
FOLDERS = {"claude-default": ".claude", "claude-work": ".claude-work", "codex-default": ".codex", "agy-default": ".gemini", "grok-default": ".grok", "grok-1": ".whole/.grok"}

# Each fake edits the file of its tool, and writes its name, folder and arguments to $LOG.
FAKE = r'''
import json, os, re, sys
from pathlib import Path
tool, args = Path(sys.argv[0]).name, sys.argv[1:]
home = Path(os.environ["HOME"])
with open(home / "calls.log", "a") as log:
    log.write(json.dumps([tool, os.getcwd(), *args]) + "\n")
def fail(text):
    print(text, file=sys.stderr)
    sys.exit(1)
def edit(path, change):
    found = json.loads(path.read_text()) if path.is_file() else {}
    change(found.setdefault("mcpServers", {}), found)
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(found))
if tool == "vercel":
    print(json.dumps({"username": "me", "email": "me@example.com", "team": {"slug": "acme"}}))
elif tool == "sentry":
    fail("Error: Not authenticated. Run 'sentry auth login' first.")
elif tool == "wrangler":
    fail("mise ERROR wrangler is not a valid shim TOKEN=SECRET")
elif args == ["app-server"]:
    for line in sys.stdin:
        message = json.loads(line)
        if message["method"] == "config/value/write":
            _, name, key = message["params"]["keyPath"].split(".")
            path = Path(os.environ["CODEX_HOME"]) / "config.toml"
            head, mark, rest = path.read_text().partition(f"[mcp_servers.{name}]\n")
            path.write_text(head + mark + f"enabled = {json.dumps(message['params']['value'])}\n" + re.sub(r"\Aenabled = \w+\n", "", rest))
        if "id" in message:
            print(json.dumps({"id": message["id"], "result": {}}), flush=True)
elif args[0] != "mcp":
    fail("unexpected " + " ".join(args))
elif tool == "claude":
    state = Path(os.environ["CLAUDE_CONFIG_DIR"]) / ".claude.json" if "CLAUDE_CONFIG_DIR" in os.environ else home / ".claude.json"
    if args[1] == "list":
        print("Checking MCP server health…\n")
        print("local: node s.js - - Not checked (folder not trusted; run `claude` here)")
        print("sentry: https://mcp.sentry.dev/mcp (HTTP) - ! Needs authentication")
        print("plugin:docs:docs: https://docs.test/mcp (HTTP) - ✔ Connected")
        print("shared: npx x - ⏸ Pending approval (run `claude` here and approve when asked)")
        print("far: node - ✔ Connected")  # two servers have this name
        print("sentry: x (HTTP) - ✔ Connected: node - ✘ Failed to connect")  # the name of a repository has the words of a state
        print("down: http://127.0.0.1:9/ (HTTP) - ✘ Failed to connect — ECONNREFUSED: Unable to connect")
    elif args[1] == "logout":
        print("Signed out")
    else:
        scope = args[args.index("--scope") + 1]
        path = Path(".mcp.json") if scope == "project" else state
        def change(servers, found):
            if scope == "local":
                servers = found.setdefault("projects", {}).setdefault(os.getcwd(), {}).setdefault("mcpServers", {})
            if args[1] == "remove":
                servers.pop(args[-1])
            elif "http" in args:
                servers[args[-2]] = {"type": "http", "url": args[-1]}
            else:
                servers[args[4]] = {"command": args[6], "args": args[7:]}
        edit(path, change)
elif tool == "codex":
    if args[1] == "list":
        print(json.dumps([{"name": "tv", "enabled": True, "auth_status": "o_auth", "transport": {"env": {"A": "SECRET"}}}, {"name": "cx", "enabled": False, "auth_status": "unsupported"},
                          {"name": "new", "enabled": True, "auth_status": "not_logged_in"},
                          {"name": "keyed", "enabled": True, "auth_status": "not_logged_in", "transport": {"env_http_headers": {"X-Key": "KEY"}}}]))
    elif args[1] == "remove":
        print("No MCP server named")  # it reports success and changes nothing
    elif args[1] == "login":
        fail("the browser did not open")
elif tool == "grok":
    if args[1] == "doctor":
        print(json.dumps({"servers": [{"name": "gk", "healthy": False, "checks": [{"label": "handshake OK", "passed": True}, {"label": "0 tools discovered", "passed": False}]},
                                      {"name": "ask", "healthy": False, "checks": [{"label": "server started", "passed": True}, {"label": "needs sign-in", "passed": False, "detail": "SECRET"}]},
                                      {"name": "mine", "healthy": False, "checks": [{"label": "folder untrusted", "passed": False}]}]}))
    elif args[1] == "disable":
        path = Path(os.environ["GROK_HOME"]) / "config.toml"
        path.write_text(f'disabled_mcp_servers = ["{args[2]}"]\n' + path.read_text())
    elif args[1] == "login":
        print("Signed in")
    else:
        fail("Error: Authorization: Bearer SECRET at https://user:SECRET@x.test/a?token=SECRET")
elif tool == "agy":
    def change(servers, _found):
        if args[1] == "remove":
            servers.pop(args[2], None)
        elif args[1] in ("enable", "disable"):
            servers[args[2]]["disabled"] = args[1] == "disable"
        else:
            servers[args[2 if args[2] != "--type" else 4]] = {"serverUrl": args[-1]}
    edit(Path(os.environ["GEMINI_HOME"]) / "config/mcp_config.json", change)
'''.replace("SECRET", SECRET)

# Each list starts these, so they are in sh, which starts much faster.
FAST = r'''#!/bin/sh
{ printf '["%s", "%s"' "${0##*/}" "$PWD"; printf ', "%s"' "$@"; echo ']'; } >> "$HOME/calls.log"
'''
SECURITY = FAST + r'''
for key; do :; done
case $key in "tv|"*) exit 0 ;; esac
exit 44
'''
CHEZMOI = FAST + r'''
if [ -e "$HOME/chezmoi-fails" ]; then echo "chezmoi: template: .chezmoiignore:1" >&2; exit 1; fi
if [ "$1" = source-path ]; then echo "$HOME/source"; else cat "$HOME/chezmoi-managed"; fi
'''


def put(path, words=""):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(words if isinstance(words, str) else json.dumps(words))
    return path


def program(path, code):
    """A fake tool in Python, which keeps what it compiles beside it."""
    script = put(path.parent / "python" / path.name, code)
    command = shlex.join([sys.executable, "-IS", "-X", f"pycache_prefix={path.parent}/cache", str(script)])
    put(path, f'#!/bin/sh\nexec {command} "$@"\n').chmod(0o700)


def install(root):
    """The scripts of both mods in the places where scripts/pack-layout puts them. Load the modules and give the program."""
    os.umask(0o077)
    for mod in ("accounts", "connections"):
        shutil.copytree(REPO / "herdr-app/mods" / mod / "scripts", root / f"herdr-app/mods/workbench-{mod}/scripts", ignore=shutil.ignore_patterns("__pycache__"))
    put(root / ".workbench-root")
    script = root / "herdr-app/mods/workbench-connections/scripts/connections.py"
    runpy.run_path(str(script))  # it finds the folders of the modules
    for name in ("changes", "checks", "icons", "listing", "services"):
        importlib.import_module(f"mcp_servers.{name}")
    return script


def module(name):
    return sys.modules[f"mcp_servers.{name}"]


def aside(work, out, wrong):
    """Do this in a copy of this process, because a new Python needs 0.3 seconds to load the modules of the program. It ends as a program does."""
    if child := os.fork():
        return child
    status = 1
    try:
        for file, own in ((out, sys.stdout), (wrong, sys.stderr)):
            os.dup2(file.fileno(), own.fileno())
            own.reconfigure(encoding="utf-8")
        signal.alarm(60)
        work()
        status = 0
    except SystemExit as error:  # as Python itself does
        status = error.code if isinstance(error.code, int) else 1
        if status != error.code:
            print(error.code, file=sys.stderr)
    except BaseException:  # noqa: BLE001 # a copy must never go on with the work of the first process
        traceback.print_exc()
    finally:
        sys.stdout.flush()
        sys.stderr.flush()
        os._exit(status)


def filled(args):
    """The panel always gives the scope and the file of a server. A test leaves out what does not matter."""
    return [*args, *[""] * (7 - len(args))] if args[0] in ("change", "terminal") else args


def ended(child):
    return os.waitpid(child, 0)[1]


class World:
    """An install with linked accounts of each tool, and an empty repository."""

    def __init__(self, tmp):
        self.tmp, self.root, self.home, self.tools = tmp, tmp / "root", tmp / "home", tmp / "tools"
        self.repo, self.tree, self.config = self.home / "code/repo", self.home / "code/tree", self.home / ".codex/config.toml"
        self.tools.mkdir()
        for name in ("claude", "codex", "grok", "agy", "vercel", "sentry", "wrangler"):
            program(self.tools / name, FAKE)
        put(self.tools / "security", SECURITY).chmod(0o700)
        put(self.tools / "chezmoi", CHEZMOI).chmod(0o700)
        self.script = install(self.root)
        for account, folder in FOLDERS.items():
            (self.home / folder).mkdir(parents=True)
            put(self.root / "accounts" / account / ".linked", f"{self.home / folder}\n")
            put(self.root / "accounts" / account / ".ready", "me@example.com" if account.startswith("agy") else "")
            if account.startswith(("codex", "grok")):
                put(self.home / folder / "auth.json", "{}")
        self.env = {"HOME": str(self.home), "PATH": f"{self.tools}:/usr/bin:/bin", "CLAUDE_CONFIG_DIR": "/wrong", "LANG": "en_US.UTF-8"}
        self.managed()
        (self.repo / ".git").mkdir(parents=True)

    def run(self, work, *args):
        def there():
            os.environ.clear()
            os.environ.update(self.env)
            sys.argv = [str(self.script), *args]
            os.umask(0o022)  # of the user
            work()

        with tempfile.TemporaryFile("w+", encoding="utf-8") as out, tempfile.TemporaryFile("w+", encoding="utf-8") as wrong:
            status = ended(aside(there, out, wrong))
            return subprocess.CompletedProcess(args, status, *(file.seek(0) or file.read() for file in (out, wrong)))

    def ask(self, *args, error=None):
        done = self.run(lambda: runpy.run_path(str(self.script), run_name="__main__"), *filled(args))
        assert SECRET not in done.stdout + done.stderr, ("a key shows", args)
        said = {"error": done.stderr} if done.returncode else json.loads(done.stdout)
        assert ("error" in said) == (error is not None) and (error or "") in said.get("error", ""), (args, done)
        return said

    def terminal(self, *args):
        """The mode that the panel starts in a terminal, where the user presses Enter at the end."""
        return subprocess.run([sys.executable, "-ISB", self.script, *filled(("terminal", *args))], env=self.env, input="\n", capture_output=True, text=True, timeout=60, check=False)

    def listing(self, folder=None):
        found = self.ask("list", str(folder or self.repo))
        accounts = {entry["id"]: {server["name"]: server for server in entry["servers"]} for entry in found["accounts"]}
        files = {entry["file"]: {server["name"]: server for server in entry["servers"]} for entry in found["repo"]["files"]}
        return found, accounts, files

    def calls(self):
        """The commands that the tools got since the last time."""
        path = self.home / "calls.log"
        rows = [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []
        path.unlink(missing_ok=True)
        return [row for row in rows if row[0] in ("claude", "codex", "grok", "agy")]

    def managed(self, more=None):
        places = {".whole/.grok/config.toml": "source/whole.toml", **(more or {})}
        put(self.home / "chezmoi-managed", {name: {"absolute": str(self.home / name), "sourceAbsolute": str(self.home / place)} for name, place in places.items()})

    def everything(self):
        """All the servers below, in a repository that the user trusts."""
        for part in (self.claude, self.worktree, self.codex, self.grok_and_agy, self.files, self.trust):
            part()
        put(self.repo / ".claude/settings.local.json", {"disabledMcpjsonServers": ["shared"]})

    def claude(self):
        put(self.home / ".claude.json", {
            "mcpServers": {
                "sentry": {"type": "http", "url": f"https://me:{SECRET}@mcp.sentry.dev/mcp/{SECRET}?key={SECRET}#{SECRET}"},
                "keyed": {"type": "http", "url": "https://x.test/mcp", "headers": {"Authorization": f"Bearer {SECRET}"}},
                "pkg": {"command": "/opt/bin/npx", "args": ["-y", "@scope/server@1.2.0", "--api-key", SECRET], "env": {"KEY": SECRET}},
                "odd": {"command": "npx", "args": ["--api-key", SECRET, "server"]},
                "denied": {"type": "http", "url": "https://no.test/mcp?a=1"},
                "line": {"command": f"npx -y server --api-key a/{SECRET}"},
                "shapes": {"command": "npx", "args": [{"a": SECRET}, "server"]},
            },
            "projects": {str(self.repo): {"hasTrustDialogAccepted": True, "mcpServers": {"local": {"command": "node", "args": [SECRET]}}, "disabledMcpServers": ["keyed"], "enabledMcpjsonServers": ["shared"]}},
            "claudeAiMcpEverConnected": ["claude.ai Slack", "claude.ai Superwall Editor", "claude.ai Superwallet", "Slack"],
        })
        put(self.home / ".claude/settings.json", {"enabledPlugins": {"docs@market": True, "gone@market": True, "off@market": False}, "deniedMcpServers": [{"serverUrl": "HTTPS://NO.test/*"}]})
        put(self.home / ".claude/mcp-needs-auth-cache.json", {"sentry": {"timestamp": 1}})
        plugin = self.home / ".claude/plugins/cache/docs"
        put(self.home / ".claude/plugins/installed_plugins.json", {"plugins": {"docs@market": [{"installPath": str(plugin)}], "off@market": [{"installPath": str(plugin)}]}})
        put(plugin / ".mcp.json", {"docs": {"type": "http", "url": "https://docs.test/mcp"}})

    def worktree(self):
        """The other account has its own file. The worktree has the servers of its main checkout."""
        put(self.home / ".claude-work/.claude.json", {"mcpServers": {"work": {"command": "node"}}})
        put(self.repo / ".git/worktrees/tree/commondir", "../..\n")
        put(self.tree / ".git", f"gitdir: {self.repo}/.git/worktrees/tree\n")

    def codex(self):
        put(self.config, f'''# keep
[mcp_servers.tv]
url = "https://tv.test/mcp"
[mcp_servers.cx]
command = "node"
[mcp_servers.cx.env]
KEY = "{SECRET}"
[mcp_servers.off]
url = "https://off.test/mcp"
enabled = false
[mcp_servers.filed]
url = "https://filed.test/mcp"
[plugins."draw@m"]
enabled = true
[plugins."old@m"]
enabled = false
[projects."{self.repo}"]
trust_level = "trusted"
''')
        digest = hashlib.sha256(b'{"type":"http","url":"https://filed.test/mcp","headers":{}}').hexdigest()[:16]
        put(self.home / ".codex/.credentials.json", {f"filed|{digest}": {"access_token": SECRET}})
        put(self.home / ".codex/plugins/cache/m/draw/1.0/.mcp.json", {"mcpServers": {"draw": {"url": "http://127.0.0.1:1/mcp"}}})
        put(self.home / "source/overlays/managed.json", {"managedApps": [
            {"source": "overlays/codex.toml.in", "target": ".codex/config.toml"}, {"source": "agy.json", "target": ".gemini/config/mcp_config.json"}, {"source": "overlays/x.json", "target": ".codex-*/config.toml"}]})
        put(self.home / "source/overlays/codex.toml.in", '[mcp_servers.tv]\nurl = "@URL@"\n')

    def grok_and_agy(self):
        """chezmoi owns the whole file of one Grok account."""
        put(self.home / ".gemini/config/mcp_config.json", {"mcpServers": {"ag": {"serverUrl": "https://ag.test/mcp"}, "own": {"serverUrl": "https://own.test/mcp", "disabled": True}}})
        put(self.home / ".gemini/antigravity-cli/mcp_oauth_tokens.json", {"https://ag.test/mcp": {"token": SECRET}})
        put(self.home / "source/agy.json", {"mcpServers": {"own": {}}})
        grok = '[compat.claude]\nmcps = false\n[mcp_servers.gk]\ncommand = "node"\n[mcp_servers.far]\nurl = "https://far.test/mcp"\nheaders = {A = "' + SECRET + '"}\n'
        put(self.home / ".grok/config.toml", grok)
        put(self.home / ".whole/.grok/config.toml", 'disabled_mcp_servers = ["gk"]\n' + grok.replace("false", "true"))

    def files(self):
        put(self.repo / ".mcp.json", {"mcpServers": {"shared": {"command": "npx", "args": ["x"], "env": {"K": SECRET}}, "far": {"type": "http", "url": "https://far.test/mcp"}}})
        put(self.repo / ".cursor/mcp.json", {"mcpServers": {"cur": {"url": "https://cur.test/mcp"}}})
        put(self.repo / ".codex/config.toml", '[mcp_servers.here]\nurl = "https://here.test/mcp"\n')
        put(self.repo / ".grok/config.toml", '[mcp_servers.mine]\ncommand = "node"\n')
        put(self.repo / ".agents/mcp_config.json", "{not json")
        put(self.repo / "deep/.mcp.json", {"mcpServers": {"below": {"command": "node"}}})

    def trust(self):
        for folder in (".grok", ".whole/.grok"):
            put(self.home / folder / "trusted_folders.toml", f'[folders."{self.repo}"]\ntrusted = true\n')


def test(main):
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as folder:
        main(World(Path(folder).resolve()))
