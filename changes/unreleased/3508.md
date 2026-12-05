### Terminal

- An idle terminal no longer wakes the page: the cursor blinks on the compositor instead of a timer that restyled,
  repainted and, with WebGL, redrew the whole terminal twice a second (also while the window was hidden), and a hidden
  window stops asking its machines for git facts. (#3459)
