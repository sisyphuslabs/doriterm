### Reliability

- Added handshake-negotiated Noise-record batching (`"batch": 1`) that packs multiple 64 KiB Noise transport records
  into single binary WebSocket messages up to 512 KiB during bulk terminal bursts and session resume replays, while
  keeping 0 ms flush latency on keystrokes and control RPCs and 100% backward compatibility with older hosts and
  browsers.
