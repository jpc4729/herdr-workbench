"""List the notes of a folder, as JSON: the path of each Markdown file, and in ms when it changed.

    notes.py FOLDER

BSD and GNU `stat` print a name and a time in different ways, and JSON keeps the spaces and line breaks of a name.
A folder that is not there yet has no notes.
"""

import json
import os
import sys

try:
    with os.scandir(sys.argv[1]) as entries:
        notes = [{"path": f.path, "at": f.stat(follow_symlinks=False).st_mtime_ns // 1000000} for f in entries
                 if not f.name.startswith(".") and f.name.lower().endswith((".md", ".markdown")) and f.is_file(follow_symlinks=False)]
except FileNotFoundError:
    notes = []
print(json.dumps(notes))
