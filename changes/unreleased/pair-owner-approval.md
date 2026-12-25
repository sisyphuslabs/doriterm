### Before you update

- A new device that connects with `doriface-host pair` now needs its owner's approval. The command stays open and asks for
  the six digits the device shows. Update the app on the device first: an older one is told to update and can use the
  same link afterwards. Pairing a phone or browser from the app's QR code or link works as before.
- If your `doriface-host` runs by itself, update the app and the host together. If the app says "This computer's host did
  not start" right after such an update, update the app.
- For an assistant, the question also names what it asks for, and that `act` runs commands as you: with it, an assistant can
  do whatever you can do on this computer.
- `doriface-host pair --auto` and `doriface-host mesh pair --auto`, which connect without asking, now also need
  `--out <file>`. Both write their link to that new private file (mode 0600) in the host's state dir and no longer print it;
  the host deletes the file once the link is used or expires. `pair --auto` is for a new
  host only: with a device or another machine connected, run `pair` in a terminal.
- The host does not start when a folder above its state folder may be written by everyone and is not sticky (as `/tmp` is).
  The message names the folder; `chmod o-w <folder>` closes it.
- The setup tool's `invite --out <file>` needs a path in the host's state dir too, and the agent skill's `mesh.invite()`
  and `mesh_invite` write the link to such a file and return its path, never the link.
- After a machine joined on an invite that asks nobody, the apps keep showing that it joined until you dismiss it.
