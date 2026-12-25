# Hosts, the relay and the mesh

A host (`doriface-host`) runs beside hc on each machine and keeps an end-to-end encrypted uplink to the relay: a phone, browser or other machine reaches it with no open port. Machines in one mesh list each other in `dt.machines.list()` and the window's sidebar. Source and docs: `github.com/sisyphuslabs/doriterm` (`README.md`, `docs/install.md`, `docs/transport.md`, `skills/doriterm-setup/SKILL.md`).

`dt` is the SDK (`sdk.md`). Every call goes to the host's `host.sock`.

## Read the state first

`dt.host.status()` and `dt.mesh.status()` give the relay state and each member with its line.

| Line | Meaning |
|---|---|
| `self` | this machine |
| `connected` | reachable through the mesh now |
| `connecting` | being dialed; a new member takes about 20 seconds |
| `absent` | no line right now; normal for a closed phone or browser |
| `unreachable`, `hc_missing`, `incompatible` | broken, reason beside it |

`dt.mesh.status()` keeps each line from its last roster check: a member can read `connecting` there while `dt.machines.list()` already shows `connected`. **The machine list is the current one.**

## Install or update a host

**The SDK does NOT install or update a host**: a person, or an agent asked to, runs the installer on that machine.

- Desktop: the Doriterm app from `get.doriterm.com` starts its own host when the person chooses "Use this computer".
- Server: `curl -fsSL https://get.doriterm.com | sh` as the user, **NEVER as root**. Installs the binary into `~/.local/bin`, installs herdr-core when missing, registers a user service (systemd unit `doriface-host` on Linux, LaunchAgent `dev.omo.doriface-host` on macOS), self-updates from the signed stable channel.
- From a checkout: the repository's own setup skill uses another label (`com.sisyphuslabs.doriface-host`) and state dir (`~/.local/state/doriface-host-mesh`), and refuses a Mac the installer already set up. Keep the way a machine already has.

State dirs: app and installer `~/.local/state/doriface-host`; setup skill `~/.local/state/doriface-host-mesh`; both under `$XDG_STATE_HOME` when set. SDK order: `hostStateDir` option of `connect()`, `$DORIFACE_HOST_STATE_DIR`, the dir holding `mesh.json`, the one holding `host.sock`, the one holding `host-keys.json`, then `~/.local/state/doriface-host`. Both dirs hold the same file: the setup skill's wins.

## Add a machine to the mesh

### It only has ssh: enroll

```js
await dt.mesh.enroll("user@box", { dryRun: true }); // action: none, join, or install+join
await dt.mesh.enroll("user@box");
```

Options: `dryRun`, `allowRoot`, `timeoutSeconds` (120), `stateDir` (remote state dir to use instead of the two usual ones), `remoteEnv` (variables for the remote steps). Result: `{ target, probe, action, dryRun, member, notes }`.

1. **Reach.** Through hc, so key login must work without a prompt. A machine hc already knows (by name or ssh target) is used as is; otherwise a temporary entry is added and removed afterwards (a failed removal is in `notes`, or in the error's hint). On the remote it uses the state dir whose host answers on `host.sock`.
2. **Refusals.** A dry run refuses the same; every refusal comes before an invite is opened.
   - Already in this mesh: reported, left alone.
   - In another mesh: refused. Run `doriface-host mesh leave` there first if it should move.
   - Root login: refused (a root host hands every mesh member a root shell). `allowRoot: true` ONLY when the person decided to accept that.
   - `host_unreadable`: a host binary with no keys, a host whose mesh state cannot be read, or a second host state on the machine holding a mesh (a stopped service host beside the app's host, say).
   - `other_mesh`: that second state names another mesh; joining the other host would leave the machine in two meshes.
3. **Invite.** Opens a single-use invite here, valid 10 minutes, that admits without asking. A host holds ONE: a new one voids an unused one. Enrollments and invites of one `dt` take turns; other sessions do not. A missing host is installed for the user ssh logged in as: installer downloaded to a file first; failed download: `enroll_failed`.
4. **The link is NEVER on disk or on a command line.** It travels as stdin of hc's `machine.exec`. On the remote it stays in the shell: to the host's socket in a request, or through a pipe to `doriface-host mesh join --from-file /dev/stdin`; with the host missing, in the installer's environment. A signal ending the script ends everything it started; the downloaded installer file is removed however the script ends, short of a kill no script can catch.
5. **Wait.** Up to 120 seconds (`timeoutSeconds`) for the new member. The remote reports its own hostId, so the member returned is that machine and no other. Listed but not yet `connected`: returned as is. None by the deadline: `enroll_failed`; read `dt.mesh.status()` a little later.

A remote that cannot report its hostId: the new member is the one machine not in the mesh before. One client's enrollments take turns: the next one, and an invite, waits until the member is known, `timeoutSeconds` at most. A machine that another client or the app joins meanwhile makes it `ambiguous`. A Linux target needs a systemd user manager (a real ssh login has one, most containers do not). To survive logout the host needs lingering: the installer turns it on or names the `sudo loginctl enable-linger <user>` command an admin must run.

### No ssh between them: an invite file

```js
const { file } = await dt.mesh.invite(); // on a member: { file, fingerprint, expires }, never the link
await dt.mesh.join(file); // in a session on the joining machine: its own path of the carried file
```

- `invite` writes a new 0600 file in the host's state dir, which no MCP session reads; pass a path to choose its name there. `usage`: a path outside the state dir, one already holding a file or a link, or a folder that does not exist. The offer opens only after the file exists, and the host deletes the file once the invite is used, expired or replaced.
- Carry the file like a key; the person moves it, into the joining host's state dir too. When hc reaches that machine, `dt.mesh.enroll` does all of this instead.
- `dt.mesh.join` talks to the host of the machine it runs on. It takes a mesh link from the first line, or a pairing code when the file holds nothing else; any other file is refused and left as is. It removes the invite (and a link pointing at it) whether or not the join worked, and masks the link in any error.

### Outside the mesh

`dt.machines.add({ target })` reaches a machine over plain ssh, no host. Its terminals show up the same way; nothing joins the mesh.

## Remove or rename a member

**A revoke is a PERMANENT record on every machine; the revoked machine must join again to come back.**

1. `dt.mesh.previewRevoke(member)` → the one member the name resolves to; changes nothing. `previewRevoke(member, { compromised: true })` also names everyone that member admitted.
2. Show it to the person, `lines` (the host's warnings) included; get their yes.
3. Pass that SAME preview to `dt.mesh.revoke(preview)`: the host writes only if the set still matches what the person approved, else throws.

`dt.mesh.previewLeave()` shows which paired devices leave with this machine; after the person's yes, `dt.mesh.leave(preview)` takes this machine out → `{ signed, members, confirmed, revokeCommand, machinesKept }`; no member online: takes 30 s, and `revokeCommand` is what the person runs on one of them. `dt.mesh.rename(member, name)` changes the name the mesh shows. Host in no mesh: all of these throw `no_mesh`.

## Phones and browsers

`doriface-host pair --state-dir <dir>` shows a QR code, a link and an 8-character code, and asks the owner in that terminal for the six digits the new device shows. Never answer it for them. It pairs a phone or browser for 10 minutes. `dt.host.devices()` lists what is paired; `doriface-host devices revoke <id>` (the `id` from that list) removes one.

## When something is off

| What you see | What to do |
|---|---|
| `relay` is `reconnecting`, or a member stuck `connecting` | Read the host log (`~/Library/Logs/doriface-host.log`, or `journalctl --user -u doriface-host`). The host retries by itself; outbound HTTPS to the relay must be allowed. |
| `relay` is undefined | No relay line in the log the SDK reads: `~/Library/Logs/` on macOS, else the file the `doriface-host` systemd user unit names, or its journal (`journalctl --user -u doriface-host`). |
| `host_unreachable` | Nothing answers on `host.sock`: no host here, or stopped. Install or start one, above. |
| `no_mesh` | This host is in no mesh yet. The first invite it writes starts one. |
| `unreachable` from `enroll` | hc could not log in over ssh without a prompt. Fix the key or the alias, run again. |
| `host_unreadable` | From `dt.mesh.status()`: this host's mesh file is damaged; the message names it. From `enroll`: the remote has a host that did not answer or whose mesh file is damaged, a host binary with no keys, or a second host state holding a mesh. Start that host there (and leave its mesh, if it is a second one), run again. |
| `enroll_failed` | The message has the remote step's last line. Exit 7: the installer could not be downloaded. "The member has not appeared": the remote finished; read `dt.mesh.status()` again shortly. |
| `no_host_keys` from `invite` | No keys in this host's state dir yet. Start the host once. |
| A machine is missing from `machines` | Check `dt.mesh.status()` on a member: revoked members are listed at the end; a revoked machine has to join again. |
| `no systemd user manager answers` | Log in over ssh or at the console and run again; `sudo` and `su` sessions have none. |
