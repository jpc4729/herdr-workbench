# Security

Report a vulnerability or a possible credential leak in private, with “Report a vulnerability” on the Security tab of this repository. Do not open a public issue for it. Leave out tokens, transcripts and account names.

Only the newest commit on `main` gets fixes.

Workbench starts tools that run commands with the permissions of your user. It reads their login folders and transcripts, and keeps its own data in one private folder. See [storage and sign-in](docs/storage.md) for what it stores, and [optional workers](README.md#optional-workbench-workers) for what agents can do.
