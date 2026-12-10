### Terminal

- Many terminals printing at once draw as fast as they did in v0.1.47 again: each terminal's scrollbar no longer
  takes a composited layer of its own, which slowed a window of 50 busy panes by a fifth, and it still keeps the
  pane from holding an extra layer as large as itself. (#3676)
