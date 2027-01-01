"""The sets of artifacts and checks that the skills save for the window.

A set is one folder, <root>/herdr-app/data/<kind>/<time>-<key>/. It appears whole and never changes. The key says what it
is about, so a new save with the same key replaces the older set. Names that start with a dot are work in progress.

common    the place, the limits, and how to open a file and start a program safely
saver     which session saves, and its checkout
store     save a set, and remove what is old or too much
previews  the copies of pictures that Herdr can show
"""

import sys

# The place of Workbench has one owner, the Accounts mod. pack-layout names the folder of a mod workbench-NAME.
_mods, _mod, _scripts, _, _ = __file__.rsplit("/", 4)
ACCOUNTS = f"{_mods}/{_mod.replace('artifacts', 'accounts')}/{_scripts}"
sys.path.append(ACCOUNTS)
try:
    from workbench import cache  # noqa: F401
except ImportError:
    sys.exit("The Accounts mod of Workbench is missing. Checks and Artifacts need it to find your session.")
