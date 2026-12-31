# Workers in Herdr terminals

The optional [Workbench skill](../../skills/workbench/SKILL.md) coordinates workers in Herdr terminals. Use Python 3.11 or later for Codex workers. Workers can edit files and spend provider quota.

1. Connect or add an account of each tool that you want as a worker. A worker uses [the account of the project](../accounts.md#choose-the-account-of-a-project) that it works in, else the account of the main session if that runs the same tool, else `<tool>-default`. If the account of the project cannot start, no worker starts. `herd.py start` and `herd.py status` name the account.
2. Start a session from Workbench and invoke the skill, with `/workbench:workbench` in Claude Code or `$workbench:workbench` in Codex. Agents can only suggest it. Only this main session starts agents. It can run three workers or reviewers at once across all runs. Idle and blocked terminals still count. Give each editing worker one `--owns <path>` for each file or folder that it can change.
3. Follow the workers in Spaces or Agents. The [row of each worker](../sessions.md#read-the-sidebar) says if its report is not checked, if it needs an answer or if it exited.

The installer adds the skill, the roles, the [templates](../../herdr-core/templates) and the `scratch` command. If Herdr Core already runs, it needs `<root>/bin` on its PATH. `<root>` is the [installed folder](../install.md#files).

The skill checks that Core and the templates use the same install. It keeps each run in a temporary folder and records each report separately. Keep its [references](../../skills/workbench/references) with the skill. Cleanup refuses to delete a folder if a worker may still be active or the folder contains unexpected files or links.

Worker commands leave the prompt history alone. Only `python3 -I <root>/skills/workbench/scripts/herd.py clean-history` replaces recognized worker prompts with spaces in the prompt history of the Claude and Codex accounts in Workbench, also in a folder of yours that you added with `--use`. An exact copy of a worker notice can match too. The transcripts stay intact.
