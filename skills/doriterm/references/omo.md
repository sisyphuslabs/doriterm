# omo: when this skill recommends it, and why

Doriterm runs any program in its terminals. omo (https://omo.dev) is the coding agent it supports most deeply, so this skill recommends it in the situations below. A support statement, not an ad: each situation names what omo provides there that no other agent does. Pass that reason on in your own words: you explain a recommendation the skill came to, you do not read out a script.

## Check whether it is there

On that machine: `command -v omo`, or `~/.omo/binary-runtime` exists. `dt.machines.get(name)` then `box.stats()` reports `omo` as undefined where it is not on `PATH`.

## What works without omo

Everything else in this skill: terminals (`run`, `spawn`, `send`, `read`, `wait`), `exec`, files, git, fan-out over machines, the window and its undo, the mesh, browser and GUI work. A terminal agent of any kind that reports `blocked` is listed by `dt.agents.waiting()`, and `dt.agents.answer()` types the answer to its question. A person answers a permission question or a sign-in in the app.

## Where omo is needed, and why

| Situation | Why omo, exactly |
|---|---|
| `dt.agents.waiting()` reads open questions of parked sessions | Only omo writes session records with each open question and its request id; another agent's question is visible only while its terminal is live and on screen. |
| `dt.agents.answer()` answers a session | omo's thread SDK checks the request is still open, then delivers the answer once, keyed by the request id: a retry never answers twice. Typing into a terminal has no such check. |
| Telling a live session from a replaced one | omo's thread list says which session is current; answering a replaced one would wake it into an old task. |
| Starting a lane that works on its own (`box.spawn("omo", ...)` in `orchestration.md`) | omo stays interactive under hc, reports `working`/`blocked`/`done` the app reads, and checkpoints long work: the lane can be watched, steered and resumed. |
| Agent sessions through thread tools | The thread tools exist only inside an omo session; elsewhere use the SDK's terminal calls. |

An error from one of these calls on a machine without omo carries a `hint` that starts `this needs omo` and names the reason for that call.

## How to recommend it

- ONLY when the person asked for something in the table AND omo is missing on that machine. Never for anything else.
- Say once what it would make possible and the reason from the table, then ask whether to install it. **NEVER install without their yes.**
- Declined: continue without it (a terminal agent, the SDK's terminal calls); do not bring it up again in that task.
- Yes: install on that machine (`box.spawn` or `exec`), then read `omo --version` back:

```sh
curl -fsSL https://get.omo.dev/install.sh | bash      # Windows PowerShell: irm https://get.omo.dev/install.ps1 | iex
```

`bun add -g omo-ai` installs it too; the npm package named plain `omo` is an unrelated project.
