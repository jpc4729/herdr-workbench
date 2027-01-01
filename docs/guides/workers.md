# Workers in Herdr terminals

The optional [Workbench skill](../../skills/workbench/SKILL.md) coordinates workers in Herdr terminals. Use Python 3.11 or later for Codex workers. Workers can edit files and spend provider quota.

1. Connect or add an account of each tool that you want as a worker. A worker uses [the account of the project](../accounts.md#choose-the-account-of-a-project) that it works in, else the account of the main session if that runs the same tool, else `<tool>-default`. If the account of the project cannot start, no worker starts. `herd.py start` and `herd.py status` name the account.
2. Start a session from Workbench and invoke the skill, with `/workbench:workbench` in Claude Code or `$workbench:workbench` in Codex. Agents can only suggest it. Only this main session starts agents. It can run three workers or reviewers at once across all runs. Idle and blocked terminals still count. Give each editing worker one `--owns <path>` for each file or folder that it can change.
3. Follow the workers in Spaces or Agents. The [row of each worker](../sessions.md#read-the-sidebar) says if its report is not checked, if it needs an answer or if it exited.

Each session that you start from Workbench has the skill, the roles and the `scratch` command. The first one adds the [templates](../../herdr-core/templates) to Herdr Core, and a later one replaces those that an update changed. A template that you edited stays. The skill uses only a template that starts an account of Workbench. It keeps each run in a temporary folder and records each report separately. Keep its [references](../../skills/workbench/references) with the skill. Cleanup refuses to delete a folder if a worker may still be active or the folder contains unexpected files or links.

Worker commands leave the prompt history alone. Only `/usr/bin/python3 -ISB ~/.config/herdr-app/mods/workbench-sources/skills/workbench/scripts/herd.py clean-history` replaces recognized worker prompts with spaces in the prompt history of the Claude and Codex accounts in Workbench. It changes nothing in an account that uses a folder of yours. An exact copy of a worker notice can match too. The transcripts stay intact.
