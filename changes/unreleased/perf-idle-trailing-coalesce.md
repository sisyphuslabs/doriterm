### Reliability

- Terminal output that nobody is typing into, such as an agent streaming or a TUI repainting at 20-50 Hz, now leaves
  the host as one encrypted record per 75 ms instead of one per read, cutting relay messages for unattended sessions by
  up to two thirds or more; output within half a second of a keystroke still goes out at once. (#PR)
