"""Copy pictures of a set to the place where the normal Herdr can show them.

    python3 -ISB preview.py checks|artifacts SET PICTURE...
"""

import sys

sys.path.append(__file__.rpartition("/")[0])
import saved_sets  # noqa: F401  It finds the scripts of the Accounts mod.
from workbench.cache import use_bytecode

use_bytecode()
from saved_sets.common import Failure
from saved_sets.previews import preview

if __name__ == "__main__":
    try:
        preview(*sys.argv[1:])
    except (Failure, OSError, TypeError):
        sys.exit("Cannot prepare these pictures for Herdr.")
