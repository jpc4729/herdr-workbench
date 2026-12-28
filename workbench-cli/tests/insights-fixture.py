"""A temporary Workbench install with the real launcher and local account markers."""

import os
import shutil
from pathlib import Path

CLI = Path(__file__).resolve().parents[1]


def install(root, *profiles):
    os.umask(0o077)
    bin_dir = root / "bin"
    bin_dir.mkdir(parents=True)
    (root / ".workbench-root").touch()
    Path(shutil.copy(CLI.parent / "bin/workbench", bin_dir)).chmod(0o700)
    (bin_dir / "workbench-core").symlink_to(CLI / "target/release/workbench")
    for name in profiles:
        tool = name.partition("-")[0]
        account = root / "accounts" / name
        config = account / (".gemini" if tool == "agy" else "." + tool)
        config.mkdir(parents=True)
        (account / ".ready").write_text("agy@example.com" if tool == "agy" else "")
        if tool in ("codex", "grok"):
            (config / "auth.json").write_text("{}")
        if tool == "codex":
            (config / "config.toml").write_text('cli_auth_credentials_store = "file"\n')
    return bin_dir
