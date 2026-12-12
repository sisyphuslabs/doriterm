# Hosts, the relay and the mesh

A host (`doriface-host`) runs beside hc on each machine and keeps an end-to-end encrypted uplink
to the relay, so a phone, a browser or another machine reaches it with no open port. Machines
that join one mesh list each other in `hc machine ls` and in the window's sidebar. Source and
docs: `github.com/sisyphuslabs/doriterm` (`README.md`, `docs/install.md`, `docs/transport.md`,
`skills/doriterm-setup/SKILL.md`).

Below, `dt` is the SDK (`references/sdk.md`). Every call goes to the host's `host.sock`.

## Read the state first

`dt.host.status()` and `dt.mesh.status()` give the relay state and each mesh member with its line.

| Line | Meaning |
|---|---|
| `self` | this machine |
| `connected` | reachable through the mesh now |
| `connecting` | being dialed; a new member takes about 20 seconds |
| `absent` | no line right now; normal for a phone or browser that is closed |
| `unreachable`, `hc_missing`, `incompatible` | broken, with the reason beside it |

`dt.mesh.status()` keeps each line from its last roster check, so a member can read `connecting` there
while `dt.machines.list()` already shows it `connected`. The machine list is the current one.

## Install or update a host

- On a desktop, the Doriterm app from `get.doriterm.com` starts its own host when the person
  chooses "Use this computer".
- On a server, run `curl -fsSL https://get.doriterm.com | sh` as the user and never as root. It
  installs the binary into `~/.local/bin`, installs herdr-core when missing, registers a user
  service (systemd unit `doriface-host` on Linux, LaunchAgent `dev.omo.doriface-host` on macOS)
  and keeps itself updated from the signed stable channel. The SDK does not install or update a
  host: a person, or an agent asked to, runs the installer on that machine.
- From a checkout, the repository's own setup skill uses another label
  (`com.sisyphuslabs.doriface-host`) and state dir (`~/.local/state/doriface-host-mesh`), and it
  refuses a Mac the installer already set up. Keep the way a machine already has.

The app and the installer keep state in `~/.local/state/doriface-host`, the setup skill in
`~/.local/state/doriface-host-mesh`; both sit under `$XDG_STATE_HOME` when it is set. The SDK
takes, in order: the `hostStateDir` option of `connect()`, `$DORIFACE_HOST_STATE_DIR`, the dir
that holds `mesh.json`, the one that holds `host.sock`, the one that holds `host-keys.json`,
then `~/.local/state/doriface-host`. When both dirs hold the same file, the setup skill's wins.

## Add a machine to the mesh

### It only has ssh: enroll

```js
await dt.mesh.enroll("user@box", { dryRun: true }) // action: none, join, or install+join
await dt.mesh.enroll("user@box")
```

The options are `dryRun`, `allowRoot`, `timeoutSeconds` (120), `stateDir` (the remote state
dir to use instead of the two usual ones) and `remoteEnv` (variables for the remote steps). The
result is `{ target, probe, action, dryRun, member, notes }`.

1. It reaches the machine through hc, so key login has to work without a prompt. A machine hc
   already knows, by name or by ssh target, is used as it is; otherwise a temporary entry is
   added and removed afterwards. If that removal fails, the result's `notes` say so. On the
   remote it uses the state dir whose host answers on `host.sock`.
2. A machine already in this mesh is reported and left alone. One in another mesh is refused:
   run `doriface-host mesh leave` there first if it should move. A root login is refused too,
   because a host running as root hands every mesh member a root shell; `allowRoot: true` is for
   the case where the person has decided to accept that. A host binary with no keys, or a host
   whose mesh state cannot be read, is refused as `host_unreadable`. So is a second host state
   on the machine that holds a mesh (a stopped service host beside the app's host, say), or
   `other_mesh` when that state names another mesh: joining the other host would leave the
   machine in two meshes. A dry run makes the same refusals, and every refusal comes before an
   invite is opened.
3. It opens a single-use invite here, valid for 10 minutes, that admits without asking. A missing
   host is installed for the user ssh logged in as: the installer is downloaded to a file first,
   and a failed download is `enroll_failed`.
4. The link travels as the stdin of hc's `machine.exec`. On the remote it stays in the shell:
   it goes to the host's socket in a request, or through a pipe to `doriface-host mesh join
   --from-file /dev/stdin`; when the host is missing it is in the installer's environment. It is
   never on disk or on a command line. A signal that ends the script ends everything it started,
   and the downloaded installer file is removed however the script ends, short of a kill no
   script can catch.
5. It waits up to 120 seconds (`timeoutSeconds`) for the new member. The remote reports its own
   hostId, so the member returned is that machine and no other. A member that is listed but not
   yet `connected` is returned as it is. If none has appeared by the deadline, `enroll` throws
   `enroll_failed`: read `dt.mesh.status()` a little later.

When a remote cannot report its hostId, the new member is the one machine that was not in the
mesh before; two such machines at once are `ambiguous`, so enroll one at a time then. A Linux
target needs a systemd user manager, which a real ssh login provides and most containers lack.
For the host to survive logout it needs lingering; the installer turns that on or names the
`sudo loginctl enable-linger <user>` command an admin has to run.

### No ssh between them: an invite file

```js
await dt.mesh.invite(`${process.env.HOME}/doriterm-invite`) // on a member: { fingerprint, expires, file }, never the link
await dt.mesh.join(`${process.env.HOME}/doriterm-invite`)   // in a session on the joining machine
```

`invite` writes a new 0600 file: a path that already holds a file or a link, or a folder that
does not exist, is `usage`, and the offer opens only after the file exists. Carry the file to the
joining machine the way you would carry a key; the person moves it (when hc reaches that machine,
`dt.mesh.enroll` does all of this instead). `dt.mesh.join` talks to the host of the machine it
runs on. It takes a mesh link from the first line, or a pairing code when the file holds nothing else;
any other file is refused and left as it is. It removes the invite (and a link that points at
it) whether or not the join worked, and masks the link in any error.

### Outside the mesh

`dt.machines.add({ target })` reaches a machine over plain ssh with no host.
Its terminals show up the same way, and nothing joins the mesh.

## Remove or rename a member

`dt.mesh.previewRevoke(member)` returns the one member the name resolves to and changes
nothing. Show that to the person and get their yes, because a revoke is a permanent record on
every machine and the revoked machine has to join again to come back. Then pass that same
preview to `dt.mesh.revoke(preview)`: the host writes it only if the set still matches what the
person approved, and throws otherwise. `previewRevoke(member, { compromised: true })` also names
everyone that member admitted.

`dt.mesh.previewLeave()` shows which paired devices leave with this machine; after the person's
yes, `dt.mesh.leave(preview)` takes this machine out. `dt.mesh.rename(member, name)` changes the
name the mesh shows. On a host in no mesh, all of these throw `no_mesh`.

## Phones and browsers

`doriface-host pair --state-dir <dir>` shows a QR code, a link and an 8-character code that pair
a phone or browser for 10 minutes. `dt.host.devices()` lists what is paired, and
`doriface-host devices revoke <id>` (the `id` from that list) removes one.

## When something is off

| What you see | What to do |
|---|---|
| `relay` is `reconnecting`, or a member stuck `connecting` | Read the host log (`~/Library/Logs/doriface-host.log`, or `journalctl --user -u doriface-host`). The host retries by itself; outbound HTTPS to the relay has to be allowed. |
| `relay` is undefined | The SDK found no relay line in the logs it reads (the host's logs under `~/Library/Logs/` and the setup skill's log in `~/.local/state/doriterm-setup/`). On Linux the host logs to journald: read `journalctl --user -u doriface-host`. |
| `host_unreachable` | Nothing answers on `host.sock`: no host here, or it is stopped. Install or start one, above. |
| `no_mesh` | This host is in no mesh yet. The first invite it writes starts one. |
| `unreachable` from `enroll` | hc could not log in over ssh without a prompt. Fix the key or the alias, then run it again. |
| `host_unreadable` from `enroll` | The remote has a host that did not answer, a host binary with no keys, or a second host state that holds a mesh. Start that host there (and leave its mesh, if it is a second one), then run it again. |
| `enroll_failed` | The message has the remote step's last line. Exit 7 means the installer could not be downloaded. "The member has not appeared" means the remote finished: read `dt.mesh.status()` again shortly. |
| `no_host_keys` from `invite` | This host has no keys in its state dir yet. Start the host once. |
| A machine is missing from `machines` | Check `dt.mesh.status()` on a member: revoked members are listed at the end, and a revoked machine has to join again. |
| `no systemd user manager answers` | Log in over ssh or at the console and run again; `sudo` and `su` sessions have none. |
