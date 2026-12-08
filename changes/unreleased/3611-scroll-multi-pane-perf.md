### Terminal

- Eliminate scroll-time main-thread CPU spikes under active multi-pane agent output by removing React state re-renders on synchronized output toggles, caching terminal scroll and wheel row geometry across resizes, skipping unchanged scroll-overlay notifications, and removing unnecessary pointer/scroll DOM work and listener churn (#3611).
