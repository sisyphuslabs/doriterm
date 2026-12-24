### Reliability

- Long-running terminal and relay sessions no longer retain chained stream pump promises in memory.
- Hosts without a paired-devices file no longer trigger repeated missing-file lookups on every terminal output chunk.
- Cancelling a relay reconnect no longer opens extra fallback sockets or marks the last working route as failed.
