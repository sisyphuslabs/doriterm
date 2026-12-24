### Reliability

- Stream-read MCP `hc` subprocess stdout and stderr with bounded byte limits and cancel the `SIGKILL` grace timer when a child exits promptly.
- Reject duplicate in-flight MCP JSON-RPC request IDs and cap concurrent MCP calls at 128 per session.
- Guard push stream replies against close races and failed sends, apply backpressure via `onData`, and replace quadratic line buffering with linear byte scanning.
- Prevent duplicate observe streams and unbounded per-terminal report queue retention in `resumeWatch`.
- Cancel superseded and stopped mesh dial timers across `MemberGates`, `DialPolicy`, `MeshRuntime`, and `PeekedWire`, and catch synchronous `link.send()` errors on `line.sock`.
- Enforce `MAX_NAME_LINE` on single-chunk attached lines and cap buffered early bytes in `serveAttached`.
