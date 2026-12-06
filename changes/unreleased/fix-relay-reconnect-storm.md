### Reliability

- Hidden tabs now pause offline relay reconnect and session-resume loops instead of retrying indefinitely in the
  background, and resume immediately (0 ms) when the tab becomes visible, regains focus, or comes back online.
- Reconnect retries and post-`4404` offline probes now open a single relay socket (`bestOf: 1`) while keeping initial
  connects on `bestOf: 3` for lowest latency.
- Unselected offline mesh members now back off progressively (`30 s -> 60 s -> 120 s`) on `4404 HostOffline`, waking
  immediately when selected or when an online peer signals their presence.
