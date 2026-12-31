"""Wire compatibility with the 64-bit Rust search helper's DefaultHasher.

Rust does not promise stable hashes. These tokens identify UI positions in
one index. They are never credentials or a substitute for checking access.
"""

import os
from struct import pack

SLOTS = 4096
RECORD_SIZE = 32 + 8 + 32  # input digest, token, checksum


def anchor(role, text, cache=None):
    return _cached(_string(role) + _string(text), cache)


def revision(rows, summaries, cache):
    # The helper hashes all ranked sessions before fetching the visible page.
    # An unfiltered list has only the summary columns populated at this point.
    data = bytearray(pack("<Q", len(rows)))
    for row in rows:
        data.extend(_string(row["key"]))
        for field in ("tool", "profile", "id", "cwd"):
            data.extend(_string("" if summaries else row[field]))
        data.extend(_string(row["name"]))
        data.extend(pack("<q", row["time"]))
        for field in ("savedTime", "closed"):
            data.extend(pack("<Qq", 1, row[field]) if field in row else pack("<Q", 0))
        data.append(0)  # gone
        data.extend(_string(row.get("terminal", "")))
        data.extend(_string(row.get("state", "")))
        data.append(row["nameMatch"])
        data.extend(_string(row["role"]))
        data.extend(pack("<QQ", row["count"], row["at"]))
        data.extend(b"\xff" + pack("<Q", 0) + b"\xff")  # anchor, byte, excerpt
    return _cached(data, cache)


def binding(request, cursor):
    fields = ("key", "sessionRevision", "at", "turn", "role", "anchor", "prompts", "single", "limit")
    data = _string("copy") if request.get("copy") is True else b""
    data += b"".join(_value(request.get(name)) for name in fields)
    data += b"".join(_value(cursor.get(name)) for name in ("offset", "byte", "reverse"))
    return _token(data)


def _string(text):
    return text.encode() + b"\xff"


def _value(value):
    # serde_json::Value hashes its discriminant before the scalar.
    if value is None:
        return pack("<Q", 0)
    if isinstance(value, bool):
        return pack("<Q?", 1, value)
    if isinstance(value, int):
        return pack("<QQ" if value >= 0 else "<Qq", 2, value)
    if isinstance(value, str):
        return pack("<Q", 3) + _string(value)
    raise ValueError("invalid cursor field")


def _cached(data, cache):
    # A full ranked list and a long message can each take tens of milliseconds
    # to hash in Python. Memoize only the token, by digest of its exact input.
    # A collision in the bounded file costs one recomputation. The checksum
    # detects torn concurrent writes. Readers always validate anchors afresh.
    if cache is None or len(data) < 1024:
        return _token(data)
    from hashlib import sha256

    key = sha256(data).digest()
    position = (int.from_bytes(key[:2], "little") % SLOTS) * RECORD_SIZE
    record = os.pread(cache, RECORD_SIZE, position)
    if record[:32] == key and sha256(record[:40]).digest() == record[40:]:
        return format(int.from_bytes(record[32:40], "little"), "x")
    token = _token(data)
    payload = key + pack("<Q", int(token, 16))
    os.pwrite(cache, payload + sha256(payload).digest(), position)
    return token


def _token(data):
    # SipHash-1-3, with the fixed initial state used by DefaultHasher::new().
    a, b = 0x736F6D6570736575, 0x646F72616E646F6D
    c, d = 0x6C7967656E657261, 0x7465646279746573
    tail = len(data) & 7
    padded = data + b"\0" * (7 - tail) + bytes([len(data) & 255])
    for word in memoryview(padded).cast("Q"):
        d ^= word
        a, b, c, d = _round(a, b, c, d)
        a ^= word
    c ^= 0xff
    for _ in range(3):
        a, b, c, d = _round(a, b, c, d)
    return f"{a ^ b ^ c ^ d:x}"


def _round(a, b, c, d):
    mask = (1 << 64) - 1
    a = (a + b) & mask
    b = ((b << 13) & mask | b >> 51) ^ a
    a = (a << 32) & mask | a >> 32
    c = (c + d) & mask
    d = ((d << 16) & mask | d >> 48) ^ c
    a = (a + d) & mask
    d = ((d << 21) & mask | d >> 43) ^ a
    c = (c + b) & mask
    b = ((b << 17) & mask | b >> 47) ^ c
    c = (c << 32) & mask | c >> 32
    return a, b, c, d
