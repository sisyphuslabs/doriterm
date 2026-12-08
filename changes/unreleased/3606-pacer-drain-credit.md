### Terminal

- Flush coalesced manual terminal credits synchronously when `OutputPacer` drains its queue instead of polling `requestAnimationFrame` or `setTimeout`, keeping idle terminals at zero frame callbacks while preserving 64 KiB burst coalescing and `#560` backpressure.
