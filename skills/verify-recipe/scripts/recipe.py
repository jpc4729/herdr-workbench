"""The user's verify recipe of this repo, which the Rules & skills panel of Herdr shows and edits.

python3 -ISB recipe.py show                               print the recipe, and its version on stderr
python3 -ISB recipe.py save < recipe.md                   save a new recipe
python3 -ISB recipe.py save --replace VERSION < recipe.md change the recipe that `show` gave

Run it in a checkout of the repo. The file is outside the repo, in
<data folder of Workbench>/herdr-app/data/verify-recipes/<repo>.md. <repo> is the common Git folder, the same in each worktree, encoded as
encodeURIComponent does. The sources mod finds the file in the same way.
"""

import hashlib
import os
import subprocess as sp
import sys
import tempfile
from pathlib import Path
from urllib.parse import quote

sys.dont_write_bytecode = True
sys.path.append(str(Path(__file__).resolve().parents[3] / "scripts"))
try:
    from workbench_skills.paths import ROOT
except ImportError:
    sys.exit("Use this skill from an installed Workbench.")

LIMIT = 64 * 1024


def recipes():
    folder = ROOT / "herdr-app/data/verify-recipes"
    if any(path.is_symlink() for path in (ROOT / "herdr-app", folder.parent, folder)):
        sys.exit("The folder of the recipes must not be a link.")
    return folder


def recipe_path():
    path = os.pathsep.join(part for part in os.get_exec_path() if os.path.isabs(part))
    done = sp.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                  env={"PATH": path or os.defpath, "HOME": os.environ["HOME"], "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull},
                  stdout=sp.PIPE, stderr=sp.DEVNULL, encoding="utf-8", check=False)
    if done.returncode:
        sys.exit("This folder is not in a Git checkout.")
    name = quote(done.stdout.removesuffix("\n"), safe="!*'()")
    return recipes() / f"{name}.md"


def read(path):
    """The recipe, or "" if there is none. The user can leave an empty one."""
    if path.is_symlink():
        sys.exit("The recipe must not be a link.")
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return ""
    return text if text.strip() else ""


def version(text):
    return hashlib.sha256(text.encode()).hexdigest()[:12]


def save(path, text, replaced):
    if not text.strip() or len(text.encode()) > LIMIT:
        sys.exit(f"Give the recipe on stdin, with at most {LIMIT // 1024} KB.")
    now = read(path)
    if now and not replaced:
        sys.exit("Not saved: this repo has a recipe. Use --replace only if the user asked to change it.")
    if replaced and replaced != version(now):
        sys.exit("Not saved: the recipe is not the version that you name. Run `show` again and keep the user's edits.")
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    # The panel must never read half a recipe.
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, prefix=".", delete=False) as file:
        file.write(text)
    os.replace(file.name, path)
    print("Saved. The user can edit it in the Rules & skills panel of Herdr.")


def main(args):
    if args == ["show"]:
        text = read(recipe_path())
        print(text.rstrip() or "This repo has no verify recipe.")
        if text:
            print(f"Version: {version(text)}", file=sys.stderr)
    elif args == ["save"] or args[:2] == ["save", "--replace"] and len(args) == 3 and args[2]:
        save(recipe_path(), sys.stdin.read(), args[2] if args[1:] else "")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
