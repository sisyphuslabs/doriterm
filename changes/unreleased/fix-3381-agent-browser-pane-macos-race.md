### Reliability

- The desktop app now keeps its loopback host session open when own-mesh admission records the host id (including when
  the host was already published as a learned view member), preventing the workspace and browser panes from unmounting
  and dropping an agent's browser CDP connection.
- Browser pane agent grants now survive re-renders and remounts without leaking listeners or leaving stale dead ports,
  and `agent-browser-pane.e2e.ts` deterministically disposes its scratch `hc` core even on timeout.
