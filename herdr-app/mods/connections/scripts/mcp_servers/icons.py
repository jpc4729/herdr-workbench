"""The icon of a website. The panel has the logos of well-known services. This gets the icon of another one, only with a check."""

import http.client
import ipaddress
import re
import shutil
import signal
import socket
import struct
import tempfile
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from workbench.root import APP

from .programs import run
from .shown import ICONS

SERVICE = {"api", "app", "docs", "gateway", "mcp", "remote", "server", "sse", "www"}
# Below these, each name belongs to another customer.
HOSTING = re.compile(r"(co|com|net|org|ac|gov|edu)\.[a-z]{2}|(fly|pages|workers|deno|lovable)\.dev|(vercel|netlify|(up\.)?railway|web|run|replit|ngrok|ngrok-free|streamlit|zeabur)\.app|(onrender|herokuapp|amazonaws)\.com|(github|gitlab)\.io|trycloudflare\.com|supabase\.co|hf\.space|azurewebsites\.net")
PICTURES = (b"\x89PNG\r\n\x1a\n", b"\x00\x00\x01\x00")  # PNG and ICO, which can have a PNG in it
WIDE = 2048  # a small file can have a picture that needs gigabytes
MOST = 512 * 1024
PATIENCE = 12  # seconds for one answer with its redirects
ALL = 60  # seconds for all icons. A website can send its headers without an end
NO_ANSWER = (OSError, ValueError, http.client.HTTPException)
ICON_SIZE = 28  # the pixels of an icon of 14 on a sharp screen


def website(host):
    """mcp.acme.com belongs to acme.com. Another first part, such as a customer of a shared domain, stays."""
    parts = host.split(".")
    while len(parts) > 2 and parts[0] in SERVICE and not HOSTING.fullmatch(".".join(parts[1:])):
        parts = parts[1:]
    return ".".join(parts)


def public(host):
    """Whether each address of the host is on the internet, and not on this computer or its network."""
    found = {entry[4][0].partition("%")[0] for entry in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)}
    return bool(found) and all(ipaddress.ip_address(entry).is_global for entry in found)


def ours(url, site):
    """Whether an address is HTTPS on the website or a part of it. An icon elsewhere would tell a third party."""
    parts = urlsplit(url)
    host = parts.hostname or ""
    return parts.scheme == "https" and parts.port in (None, 443) and (host == site or host.endswith(f".{site}")) and public(host)


class Stay(urllib.request.HTTPRedirectHandler):
    """Python reads the whole body of a redirect before it follows it, with no limit. So read_url follows it."""

    def redirect_request(self, *_args):
        return None


class Links(HTMLParser):
    """The icons that a page names. The large ones for a phone come first."""

    def __init__(self):
        super().__init__()
        self.found = []

    def handle_starttag(self, tag, attrs):
        named = dict(attrs)
        kinds = (named.get("rel") or "").lower().split()
        if tag == "link" and named.get("href") and ("icon" in kinds or "apple-touch-icon" in kinds):
            self.found.append((0 if "apple-touch-icon" in kinds else 1, named["href"]))


def read_url(url, site):
    end = time.monotonic() + PATIENCE
    for _ in range(5):
        if not ours(url, site):
            return b""
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "text/html,image/*;q=0.9"})
        try:
            with urllib.request.build_opener(Stay()).open(request, timeout=6) as answer:
                found = b""
                while len(found) <= MOST and time.monotonic() < end and (part := answer.read1(MOST)):
                    found += part
                return found if time.monotonic() < end else b""
        except urllib.error.HTTPError as error:
            error.close()
            if error.code not in (301, 302, 303, 307, 308) or not error.headers.get("Location") or time.monotonic() > end:
                return b""
            url = urljoin(url, error.headers["Location"])
    return b""


def picture(found, path):
    """Save a picture as a small PNG. An SVG from a website can have a program in it, so it does not count."""
    sizes = [struct.unpack(">II", size) for size in re.findall(rb"IHDR(.{8})", found, re.DOTALL)]
    if not found.startswith(PICTURES) or len(found) > MOST or any(max(size) > WIDE for size in sizes):
        return False
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent, prefix=".") as folder:
        source, small = Path(folder) / "source", Path(folder) / "small.png"
        source.write_bytes(found)
        if shutil.which("sips"):
            size = str(ICON_SIZE)
            run(["sips", "-s", "format", "png", "--resampleHeightWidth", size, size, str(source), "--out", str(small)], timeout=10)
        elif found.startswith(PICTURES[0]):
            small = source
        if not small.is_file() or not small.read_bytes().startswith(PICTURES[0]):
            return False
        small.replace(path)
    return True


def icon(host):
    """Get and save the icon of a host. A website without one, or an error, gives ""."""
    site, path = website(host), APP / ICONS / f"{host}.png"
    home_page = f"https://{site}/"
    links = Links()
    try:
        links.feed(read_url(home_page, site).decode("utf-8", "replace"))
    except (*NO_ANSWER, NotImplementedError, AssertionError):  # the last two are from a page that the parser cannot read
        pass
    for _, link_ in [*sorted(links.found, key=lambda entry: entry[0])[:4], (2, "/favicon.ico")]:
        try:
            if picture(read_url(urljoin(home_page, link_), site), path):
                return f"{ICONS}/{host}.png"
        except NO_ANSWER:  # the next one can still work
            pass
    return ""


def icons(hosts):
    signal.alarm(ALL)  # it ends the program, and the saved icons stay
    with ThreadPoolExecutor(4) as pool:
        return dict(zip(hosts, pool.map(icon, hosts)))
