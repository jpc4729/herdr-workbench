---
name: run-herdr-app
description: "On explicit request, preview this checkout's Herdr mods and take screenshots in a separate macOS window."
---

Use this only when the user requests a live macOS preview. It is outside the automated checks. Skip it for code-only, Docker-only or no-launch tasks.

Use `start --no-cli` to stage just the layout, themes and mods. This mode skips the launcher and all Rust programs. Use it to test the Accounts mod with a fake Claude executable and an existing folder. Worktree creation, forks, summaries, combined sessions and the saved-session search still need the default preview. The default preview needs a release build in `workbench-cli/target/release`, Herdr Desktop in Applications, `herdr-app`, `hc` and `jq`. From the checkout, use `python3 -I skills/run-herdr-app/scripts/herdr_run.py` with these arguments.

1. Use `start` and keep the run folder it prints. Optional arguments are `--light`, `--size 700x900` and `--mod PATH` for a replacement mod directory with the same name as its source.
2. Use `exec RUN herdr-app do layout.show --id panel` to inspect a panel. Use `exec RUN` for every app or Core command so it reaches this preview.
3. Use `shot RUN FILE.png` for a screenshot. Check the image for private data before you share it.
4. Use `stop RUN` for each run you started, including after an error. This removes its temporary data. Start again to see later edits.

The preview uses a separate home, Workbench root and Core state. It still has the operating system permissions of your account. Use only test files. Do not connect accounts, start agents, change Git state or access personal data without explicit approval.
