# Rules, skills and roles

Each session that you start from Workbench loads the skills of this repo and its `worker` and `reviewer` roles. A main session also loads [the flow](../../rules/flow.md), which says how to split a task, when to use each skill and when to start a subagent. A `claude` or `codex` that you start yourself does not. Workbench gives them as start options, so your own `CLAUDE.md`, `AGENTS.md` and skills stay as they are and still load.

To add your own, make a folder and [give it once to Workbench](../install.md#choose-your-own-folders), with `--profile ~/my-workbench`. Each file in it is optional:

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

If your `rules.md` has its own way of working, turn off the one of Workbench in [Rules & skills](../sources.md#switches).

## Set your own limits

Without a profile, a main session has no rules from Workbench about what needs your approval. Only the worker and the reviewer have [such limits](../../roles/limits.md). The permission mode of the tool still applies, but it can allow more than you expect, such as a push to Git. For your own limits, save a `rules.md` such as this one in your profile folder:

```markdown
- Get my approval before irreversible data loss, spending money, changing production or shared systems, publishing as me, or changing credentials or access.
- Commit, push and open pull requests only when I ask for it.
```

## How sessions get the skills

Sessions also have the skills in `~/.agents/skills`, a folder that several tools share. Codex, Antigravity and Grok read it by themselves. Workbench adds it for Claude Code, which shows them as `agents:<name>`. A new skill there needs no build. An Antigravity account that you connected in Workbench has a home folder of its own and does not see it.

Claude Code and Codex show the skills of Workbench and your profile as `workbench:<name>`. In a Codex folder of yours, a skill has its plain name, in a list in the rules. An edit of a skill counts at once, except the `SKILL.md` for Antigravity, which needs a copy. The next start of a session sees an edit of your profile and builds `<root>/setup` again. `<root>` is the [data folder](storage.md). If a file has a mistake, no session starts, and the message names the file.

| Tool        | How Workbench gives the setup                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| Claude Code | `--plugin-dir` for skills, `--agents` for roles and `--append-system-prompt-file` for rules              |
| Codex       | `-c` options, and in an account of Workbench one link, `plugins/cache/workbench`. In a folder of yours, the rules have a list of the skills in place of the link. A theme needs no file. |
| Antigravity | `--add-dir`                                                                                              |
| Grok        | `--rules`, with a list of the skills and roles by path                                                   |
