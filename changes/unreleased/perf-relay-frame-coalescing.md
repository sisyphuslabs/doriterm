### Reliability

- Coalesced rapid host terminal output bursts into full 64 KiB Noise frames on a leading-edge 16 ms cadence (0 ms delay
  when idle or typing), batched concurrent same-tick client JSON-RPC requests into a single write, and raised relay flow
  acknowledgements to 256 KiB to cut relayed WebSocket message volume without adding interactive latency.
