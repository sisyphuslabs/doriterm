# @doriface/ghostty-wasm

`ghostty-vt.wasm` for `@wterm/ghostty` 0.6.1, rebuilt from Ghostty v1.4.0 instead of the v1.3.1 source that
`@wterm/ghostty` 0.6.1 ships.

```ts
import { loadGhosttyCore } from "@doriface/ghostty-wasm";
import { Terminal } from "@wterm/react";

const core = await loadGhosttyCore({ scrollbackLimit: 8_000_000 });
// <Terminal core={core} ... />
```

`ghosttyWasmUrl` is exported for callers that build their own `GhosttyCore.load({ wasmPath })` options, and
`ghosttyBuild` exposes `wasm/build.json`.

## How the binary is built

`@wterm/ghostty` does not load Ghostty's own C API. It loads wterm's Zig export layer
(`packages/@wterm/ghostty/zig` in wterm), compiled against Ghostty. `bun run build:wasm` fetches both by commit,
checks their archive digests, applies `patches/`, builds with the pinned Zig 0.17.0 (the minimum Ghostty v1.4.0
accepts), and writes `wasm/ghostty-vt.wasm` and `wasm/build.json`. `bun run build:wasm --ref <tag|commit>` builds
another Ghostty revision into the same two files, overwriting the committed ones; an unpinned revision has its
archive digest recorded rather than checked. Commit only a pinned build: to move to another revision, change
`scripts/pins.ts` first, because `scripts/verify.ts` rejects a `build.json` whose revisions differ from the pins.

| Patch          | Why                                                                                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ghostty/0001` | Ghostty v1.4.0 turns Kitty graphics off for every freestanding target; WebAssembly keeps them, with file and shared-memory media refused.                  |
| `ghostty/0002` | Counts evicted Kitty images for `getResourceState().graphics.evicted`.                                                                                     |
| `ghostty/0003` | Counts scrollback rows pruned from the top, for `get_scrollback_discarded_count`.                                                                          |
| `ghostty/0004` | Makes the stream's `print` and `csiDispatch` public for the export layer's fast paths.                                                                     |
| `ghostty/0005` | Caps resident Kitty image and placement metadata at 4096 each on WebAssembly, whose memory never shrinks; see below for what happens at the cap.           |
| `ghostty/0006` | Allocates WebAssembly pages from one exact-size heap that merges freed ranges; Zig's allocator gave a page grown past 512 KiB a 1 MiB slot.                |
| `ghostty/0007` | A row erased from its first column (EL 0 there, EL 2, ED 1, ED 2) no longer continues the row above, so copy and reflow keep what is written there apart.  |
| `ghostty/0008` | Reserves a complete direct Kitty payload at its exact size once it fits the size limit, so completing the image keeps that buffer instead of copying it.   |
| `ghostty/0010` | ESC[2J keeps an image its program had already unplaced, which it can place again; one on screen is freed with its placement as before.                     |
| `wterm/0001`   | Ports the export layer to Zig 0.17 and the Ghostty v1.4.0 API (`std.Io`, terminal stream effects, compressed pages, image data union, glyph protocol APC). |
| `wterm/0002`   | Answers the OSC 7501 Program Status probe and keeps the root status record, readable through `get_program_status_*`.                                       |
| `wterm/0003`   | Exports visible Kitty Unicode placeholder runs from the grid, including history, without painting their codepoints as text.                                |
| `wterm/0004`   | Exports `write_kitty_rgba`, which writes one payload-free Kitty `f=32` transmit header with caller RGBA (up to 32 MiB) standing in for its base64 payload. |
| `wterm/0005`   | Exports `write_kitty_bgrx` (BGRX made opaque RGBA in place, then lent), `can_write_kitty_rgba`, and `graphics_image_rgba_ptr` to read RGBA in place.       |

CI does not rebuild Zig. `scripts/verify.ts` checks that the committed wasm, its size, and every patch match
`wasm/build.json`, and that `wasm/build.json` names the pinned revisions and Zig.

## Kitty metadata cap

At 4096 resident images (or placements), a command that would add a new one is refused with `ENOMEM` instead of
evicting the oldest. This is the behavior of the stock 0.6.1 binary, whose wterm build patches its Ghostty the same
way: it keeps a full byte-eviction scan off the path of every metadata-only overflow, so the resident set stays
bounded until a program deletes images or byte-budget eviction frees room.

## Raw pixel exports

These exports pass decoded pixels in and out without base64. Callers allocate and free their own buffers with
`alloc_buffer` and `free_buffer`; Ghostty copies the pixels it keeps before a call returns.

- `write_kitty_rgba(term, header, header_len, rgba, rgba_len)` writes one Kitty graphics APC made of control keys only,
  `ESC _ G <keys> ; ESC \`, and lends `rgba` as its payload for that call. Only a complete, direct, uncompressed `f=32`
  `a=t` or `a=T` whose `s` and `v` match `rgba_len` (at most 32 MiB) uses the pixels, and only while no chunked load is
  in progress; anything else is handled exactly as `write` handles the header.
- `write_kitty_bgrx` takes the same arguments with 4-byte BGRX pixels, the layout WebCodecs decodes to without a color
  conversion. It rewrites the buffer in place as opaque RGBA (blue and red swapped, alpha 255), then lends it the same
  way; a length that is not whole pixels or exceeds 32 MiB is left untouched.
- `can_write_kitty_rgba(term)` returns 1 when those two writes can lend pixels now: the parser is at a sequence boundary
  with no partial UTF-8 and no chunked Kitty load is in progress. Otherwise it returns 0, and the host should send the
  image through `write` with a base64 payload, which behaves exactly as the original command. Call it right before the
  write, with nothing written in between.
- `graphics_image_rgba_ptr(term, image_id, version)` returns the address of a stored RGBA image's `graphics_image_size`
  bytes, or 0 for an RGB image, a missing image or a stale version. Read the bytes before any other call into the
  module, which may free the image or grow memory.

## Differences from the stock 0.6.1 binary

wterm's own `@wterm/ghostty` suite (187 tests at 0.5.8) passed on the 0.5.8 build of this binary except two cases
that pin v1.3.1 behavior; the 0.6.1 suite has not been run against this build:

- An ANSI-mode DECRQM (`CSI 4 $ p`) now gets a DECRPM reply; Ghostty v1.3.1 never dispatched it.
- 4096 repeated Kitty placements settle at about 2.4 MiB of WebAssembly memory instead of about 1.3 MiB; the
  plateau is the same, but the per-placement metadata of v1.4.0 is larger.

`set_scrollback_lines` is also implemented differently, because its upstream shape needs Ghostty v1.3.1 internals:
here it calls Ghostty v1.4.0's `PageList.setMaxLines`, which prunes whole historical pages and always keeps at least
one standard page, so a limit of `0` does not clear the history and the retained count can sit slightly above the
limit. Stock 0.6.1 converts lines to a page byte budget, frees whole pages past the limit after every write and
resize, and erases rows hidden past the limit through Ghostty's private `eraseRows`; those rows do not exist on this build, so `get_scrollback_discarded_count` counts only the rows
pruning discarded. The web app is unaffected today: `terminal-view.tsx` always passes `scrollbackLimit` in bytes, so
`GhosttyCore` never calls the line limit at all.
