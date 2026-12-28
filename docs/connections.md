# Connections

Connections shows the MCP servers of each connected account and of the repository in the focused terminal, and the services that the repository uses through a CLI. Choose Connections in the rail at the right edge of the window, or “Connections” in the command palette (`Cmd Shift P`).

| Group           | What it has                                                                                                                                                                   |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| This repository | The servers in `.mcp.json`, `.cursor/mcp.json`, `.codex/config.toml`, `.grok/config.toml` and `.agents/mcp_config.json`, and how each account loads them. For Claude Code, also `.mcp.json` in the folders above it. |
| Services        | Vercel, Sentry, Cloudflare, Supabase and Railway, if the repository has their file: the linked project and the account of the CLI. Workbench changes nothing here.            |
| Each account    | The servers of the account, its plugins and, for Claude Code, the connectors of claude.ai that it used. For Claude Code, also the servers that are only for this repository. |

Click a server to see the file that defines it and the changes that are possible. If a change is not possible, the panel says why.

## Checks

The list comes from the files of each tool. To make it, Workbench starts no server and contacts none. It can say that a sign-in is saved, but not that it still works. A server of a repository shows as on only if the tool loads it: Claude Code after you approve the server, Codex and Grok after you trust the folder.

Check runs the check of the tool itself, in the folder of the terminal, only when you press it. `claude mcp list` and `grok mcp doctor` connect to the servers, and can start a server that is a local program. `codex mcp list` only asks each address about the sign-in. A result shows for 10 minutes, or until the files of the account change. The tools give only names, so if an account has two servers with one name, neither shows a result.

For the services, the panel runs `whoami` or a similar command of each CLI in your home folder, at most every 10 minutes for a repository. In a folder without Git, it looks only at the files of that folder, not at the folders in it.

## Changes

| Tool        | Add                             | Remove | On and off | Sign in | Sign out |
| ----------- | ------------------------------- | ------ | ---------- | ------- | -------- |
| Claude Code | Account, repository, `.mcp.json` | Yes    | `/mcp`     | Yes     | Yes      |
| Codex       | Account                         | Yes    | Yes        | Yes     | Yes      |
| Antigravity | Account                         | Yes    | Yes        | `/mcp`  | `/mcp`   |
| Grok        | Account, `.grok/config.toml`    | Yes    | Yes        | `/mcps` | No       |

`/mcp` and `/mcps` are screens in a session of the tool. It has no command for this that another program can use.

- Workbench runs the `mcp` commands of the tool for the account. Codex has none that turns a server on or off, so Workbench uses the `config/value/write` method of `codex app-server`. After each change, Workbench reads the file again and tells you if nothing changed.
- If a command fails, the panel shows the command but not the message of the tool, which can quote a key from the file. Run the command yourself to read it.
- On macOS, Codex saves a sign-in by the name and address of the server, without the account. So a sign-in or sign-out counts for all your Codex accounts, and the panel says so before a sign-out.
- A sign-in opens a terminal, and the tool opens your browser. Codex also adds an address in a terminal, because it can start the sign-in at once.
- No tool has a command that changes a server in `.cursor/mcp.json`, `.codex/config.toml` or `.agents/mcp_config.json`. Open the file. Grok can turn off the ones that it loads from `.cursor/mcp.json` and `.mcp.json`.
- A change counts for new sessions. A session that runs can keep what it loaded.

## Servers from chezmoi

If [chezmoi](https://www.chezmoi.io) manages the file of a server, the panel opens the source and does not offer a change that the next apply would undo. You can still sign in and out.

A source can also own only some keys of a file that a tool rewrites. List these files in `overlays/managed.json` of the source, with `target` relative to your home. A `*` in it stands for a part of one name. The panel then treats each server that is in the `source` file as managed. You can still turn it on or off if the source does not set `enabled` or `disabled`, because an apply keeps that key.

```json
{ "managedApps": [{ "source": "overlays/codex.toml", "target": ".codex/config.toml" }] }
```

Add `"follows": ".tool/config.toml"` if an apply also copies on and off from the servers of another file. The panel then sends you to that file.

If Workbench cannot read what chezmoi manages, such as after an error in a template, it changes no server.

## Privacy

The panel shows the host and the plain parts of an address, and the program of a command, with the package if a runner such as `npx` starts it. It leaves out all other arguments, headers, tokens and values of variables. Workbench writes none of them in a log.

The form that adds a server refuses text that looks like a key, but it cannot know each one. Do not type a key there, because other programs on this computer can see the arguments of a command. Add the server first, then put the key in its file. In a terminal that the panel opens, you see all that the tool itself prints.

## Limits

- Only accounts that can start a session show. Sign in to the others in Accounts.
- The panel leaves out the plugins and the hosted connectors of Grok, and servers and rules that an administrator set.
- If two files define a server with one name, a tool loads one of them. The panel shows both.
- On macOS, Claude Code keeps its sign-ins in one Keychain entry that Workbench does not read. Until a check, the panel only knows if Claude Code asked for a sign-in.
- `grok mcp doctor` does not see the sign-ins of the background service of Grok, so it can say that a server needs a sign-in that a session has.
- It shows only this computer.
