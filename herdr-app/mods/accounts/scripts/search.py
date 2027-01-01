"""Answer one request about the saved sessions of the accounts, as one JSON value.

    python3 -ISB search.py REQUEST

REQUEST is JSON with an "op": query, insights, read, identify, validate, ended or refresh.
"""

import sys

sys.path.append(__file__.rpartition("/")[0])

from workbench import cache as private

UNAVAILABLE = '{"error":"Session history is unavailable. Check the private cache and try again."}'


def answer(root, cache, request):
    from search_index import accounts

    op = request.get("op")
    if op not in ("query", "insights", "read", "identify", "validate", "ended", "refresh"):
        raise ValueError("Unknown operation")
    before = accounts.markers(root)
    ready = accounts.ready(root)
    if op == "refresh":
        if not cache:
            return {"changed": False, "more": False, "warnings": []}
        from search_index.scan import refresh

        return refresh(root, cache, ready, request.get("stage"))
    result = look_up(op, root, cache, ready, accounts.removed(before), request)
    # An account can be removed while this reads an older snapshot of its sessions.
    if accounts.markers(root) != before:
        raise PermissionError("An account changed")
    return result


def look_up(op, root, cache, ready, removed, request):
    live = request.get("live")
    live = live if isinstance(live, list) else []
    if op == "identify":
        from search_index.live import identify

        return {"live": identify(ready, live, verify=True)}

    from contextlib import closing

    from search_index import database

    with closing(database.reader(cache)) as db:
        if op == "validate":
            from search_index.resume import validate

            return validate(db, root, ready, removed, request.get("key"))
        if op == "ended":
            from search_index.resume import ended

            return ended(db, root, ready, request["keys"], request.get("lost") is True)
        database.show_only(db, ready)
        if op == "read":
            from search_index.pages import read

            return read(db, request)
        if op == "insights":
            from search_index.insights import insights

            return insights(db, request)
        if live:
            from search_index.live import identify

            live = identify(ready, live, verify=False)
        from search_index.query import search

        return search(db, request, live)


def main(request):
    private.use_bytecode()
    import json

    from workbench.root import MARKER

    # Before the first account there is nothing to search. A folder made here could then stop Accounts.
    cache = private.make_folder(private.folder(private.ROOT) + "/workbench-search") if MARKER.exists() else None
    result = answer(private.ROOT, cache, json.loads(request))
    return json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()


if __name__ == "__main__":
    try:
        output = main(*sys.argv[1:])
    except Exception:  # noqa: BLE001  An error can quote a prompt or a path, so never show it.
        output = UNAVAILABLE.encode()
    sys.stdout.buffer.write(output)
