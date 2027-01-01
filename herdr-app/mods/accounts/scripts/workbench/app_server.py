"""The server of Codex, which limits.py asks for the usage and the login."""

import json


class AppServer:
    """One request at a time. The caller owns the process and the deadline."""

    def __init__(self, process):
        self.process = process
        self.request_id = 0
        client = {"name": "workbench", "title": "workbench", "version": "1"}
        self.request("initialize", {"clientInfo": client})
        self._send({"method": "initialized", "params": {}})

    def _send(self, message):
        self.process.stdin.write(json.dumps(message).encode() + b"\n")
        self.process.stdin.flush()

    def request(self, method, params):
        self.request_id += 1
        self._send({"id": self.request_id, "method": method, "params": params})
        for line in self.process.stdout:
            message = json.loads(line)
            if not isinstance(message, dict) or message.get("id") != self.request_id or "method" in message:
                continue
            result = message.get("result")
            if isinstance(result, dict):
                return result
            break
        raise ValueError(f"no response for {method}")
