### Before you update

- A new device that connects with `doriface-host pair` now needs its owner's approval. The command stays open and asks for
  the six digits the device shows. Update the app on the device first: an older one is told to update and can use the
  same link afterwards. Pairing a phone or browser from the app's QR code or link works as before.
- If your `doriface-host` runs by itself, update the app and the host together. If the app says "This computer's host did
  not start" right after such an update, update the app.
- A machine or browser that joins your mesh is let in the same way: type the six digits it shows, in the terminal of
  `mesh pair` or in the app, then confirm on the joining side once this one says approved. The inviting side no longer shows
  digits to compare.
- For an assistant, the question also names what it asks for, and that `act` runs commands as you: with it, an assistant can
  do whatever you can do on this computer.
- `doriface-host pair --auto` and `doriface-host mesh pair --auto`, which connect without asking, no longer print
  their link. The host puts it in a private file (mode 0600) in its state dir, the command prints the file's path, and the
  host deletes the file once the link is used or expires. `pair --auto` is for a new
  host only: with a device or another machine connected, run `pair` in a terminal.
- The host does not start when a folder above its state folder may be written by everyone, or by a group with other people in
  it, and is not sticky (as `/tmp` is). The message names the folder and the `chmod` that closes it.
- **Connect a device**, Computer: Run this line in a terminal on the new computer itself.
- The setup tool's `invite` takes no `--out` any more and prints the path of that file. The agent skill's `mesh.invite()` and
  `mesh_invite` return its path too, never the link.
- After a machine joined on an invite that asks nobody, the apps keep showing that it joined until you dismiss it.
