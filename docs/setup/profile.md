# Rules, skills and roles

Each session that you start from Workbench loads the skills of this repo and its `worker` and `reviewer` roles. A main session also loads [the flow](../../rules/flow.md), which says how to split a task, when to use each skill and when to start a subagent. A `claude` or `codex` that you start yourself does not. Workbench gives them as start options, so your own `CLAUDE.md`, `AGENTS.md` and skills stay as they are and still load.

In the commands below, set `workbench` as in the [install page](../install.md#install-on-macos). `<root>` is the folder that `"$workbench" --root` prints.

To add your own, make a folder and name it once with `./install.sh --profile ~/my-workbench`. Each file is optional:

| File               | Effect                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| `rules.md`         | Rules for each main session, after the flow. A worker does not get them.                       |
| `rules.<tool>.md`  | More rules for `claude`, `codex`, `agy` or `grok`                                              |
| `roles.md`         | More limits for the worker and the reviewer                                                    |
| `roles.json`       | `{"claude": {"worker": {"model": "opus", "effort": "medium"}}}`, for each tool                 |
| `options.json`     | `{"claude": ["--permission-mode", "auto"]}`, [start options](../accounts.md#set-start-options) for each tool |
| `theme.json`       | `{"theme": "dark-2026"}`, [the colors of VS Code](../accounts.md#use-the-colors-of-vs-code) for Claude Code, Codex and Grok |
| `branches.json`    | [A rule for the names of new branches](../git.md#a-rule-for-branch-names)                    |
| `skills/<name>/`   | More skills. One with the name of a Workbench skill replaces it.                               |
| `ui/<name>/`       | The same, to keep skills about interfaces apart. A name can be in only one of the two.         |
| `accounts/<tool>/` | [Settings that a new account can start with](../accounts.md#start-with-your-own-settings)                    |

If your `rules.md` has its own way of working, turn off the one of Workbench with `"$workbench" --setup off flow`.

## Set your own limits

Without a profile, a main session has no rules from Workbench about what needs your approval. Only the worker and the reviewer have [such limits](../../roles/limits.md). The permission mode of the tool still applies, but it can allow more than you expect, such as a push to Git. For your own limits, save a `rules.md` such as this one in a folder, such as `~/my-workbench`, and run `./install.sh --profile ~/my-workbench` once in the checkout:

```markdown
- Get my approval before irreversible data loss, spending money, changing production or shared systems, publishing as me, or changing credentials or access.
- Commit, push and open pull requests only when I ask for it.
```

## How sessions get the skills

Sessions also have the skills in `~/.agents/skills`, a folder that several tools share. Codex, Antigravity and Grok read it by themselves. Workbench adds it for Claude Code, which shows them as `agents:<name>`. A new skill there needs no build. An Antigravity account that you connected in Workbench has a home folder of its own and does not see it.

Claude Code and Codex show the skills of Workbench and your profile as `workbench:<name>`. An edit of a skill counts at once, except the `SKILL.md` for Antigravity, which needs a copy. After such an edit or any other one, run `"$workbench" --setup`. It builds `<root>/setup`, and a mistake in a file leaves the last good one. If a file is missing later, Workbench does not start the session and says which one.

| Tool        | How Workbench gives the setup                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| Claude Code | `--plugin-dir` for skills, `--agents` for roles and `--append-system-prompt-file` for rules              |
| Codex       | `-c` options, and one link in the Codex home, `plugins/cache/workbench`, that other sessions do not load. With a [`theme.json`](../accounts.md#use-the-colors-of-vs-code), also links in `themes/`. |
| Antigravity | `--add-dir`                                                                                              |
| Grok        | `--rules`, with a list of the skills and roles by path                                                   |
