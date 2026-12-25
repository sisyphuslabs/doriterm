# Audit log of remote calls

Every host records the calls that another machine or a paired device makes on it, so the owner can see who ran what. The log never leaves the machine.

## Where it lives

`<state dir>/audit/remote-calls.log`. The state dir is `$DORIFACE_HOST_STATE_DIR`, else `$XDG_STATE_HOME/doriface-host`, else `~/.local/state/doriface-host`. Only the owner can read the directory (0700) and the file (0600; an owner-only ACL on Windows). When the file passes 4 MiB it is renamed to `remote-calls.log.1`, and older copies move to `.2` up to `.4`. The oldest is deleted.

On Windows the host keeps one copy of the log, made at its first start, in `audit/at-first-start`.

`doriface-host audit status [--json]` prints the path and how many records the running host has written. It also prints how many it could not write, with the last error code. A failed write (a full disk, a file that cannot be opened) never fails or delays the call itself.

## What a record holds

One JSON object per line:

| field                                                 | meaning                                                                                                                                            |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `at`                                                  | when the call started (ISO 8601)                                                                                                                   |
| `caller`                                              | `{kind, id, name?}`: a mesh `member` or `client` by its hostId and name, or a `device` by the 8-character id `doriface-host devices list` shows    |
| `via`                                                 | `lan`, `relay` or `mcp`                                                                                                                            |
| `op`                                                  | `exec`, `spawn` (a new terminal), `file-read`, `file-write`, `file-edit`, `input` (text or keys sent into a terminal), or `mcp` (an MCP tool call) |
| `argv`, `argc`, `shell`                               | the first three words of the command, each cut to 80 characters; how many words it had; `true` when it was a shell line                            |
| `path`, `cwd`, `on`, `terminal`                       | where the call acted, when it says                                                                                                                 |
| `result`, `exit`, `signal`, `timedOut`, `error`, `ms` | how it ended (`ok`, `error`, or `closed` when the session ended first), an exec's exit code, a JSON-RPC error code, and how long it took           |

## What a record never holds

A record never holds stdin, environment variables, file contents, edits, text or keys sent to a terminal, command output, or any word of a command after the third. Fields are copied into a record by name, so a field that is not listed above can never reach the log.

The first words of a command are kept by what they mean, and every word that is not known to be metadata is replaced by `<redacted>`:

- a shell line is split into words the way the shell splits it, so a quoted value (`PASS="a b c"`) is one word and is redacted whole;
- a program's name, a control operator (`&&`, `|`, `;`) and an option's name are kept; a value attached to an option is not (`--password=<redacted>`, `-u<redacted>` for `-uuser:pw`, `-p<redacted>` for `-pPASS`);
- an assignment keeps its name only (`TOKEN=<redacted>`), also after `env`, `export`, `sudo` and the like;
- the subcommand of a well-known tool (`git status`, `systemctl restart`) is kept; every other positional word of every program (paths, hosts, passwords, messages) is redacted;
- an MCP tool call keeps its verb and only the words that verb marks as metadata: the terminal of `send`, `keys` and `put` (never what they send), the command of `exec` and `run` as above, the subcommand and path of `file`, the name of `doc`. A verb outside that list keeps nothing.

Kept words still pass two backstops: a URL's user and password, and token-shaped strings, become `<redacted>`.

Read the log with any line tool, for example `tail -n 20 <state dir>/audit/remote-calls.log | jq -c '{at, caller, op, argv}'`.
