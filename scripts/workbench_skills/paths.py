"""Where a skill finds Workbench, also if the tool uses a link to the skill or a different HOME."""

import sys
from pathlib import Path

SOURCES = Path(__file__).resolve().parents[2]
MODS = SOURCES.parent
if SOURCES.name != "workbench-sources" or MODS.name != "mods":
    raise ImportError("This copy of the skill is not in an installed Workbench")
sys.path.append(str(MODS / "workbench-accounts/scripts"))
try:
    from workbench.cache import use_bytecode

    use_bytecode()
    from workbench.root import ROOT as ROOT
except ImportError:
    sys.exit("The Accounts mod of Workbench is missing. The skills need it to find your session and your data.")


def scripts(mod):
    return MODS / f"workbench-{mod}" / "scripts"
