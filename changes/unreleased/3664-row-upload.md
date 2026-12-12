### Terminal

- A WebGL terminal sends the GPU only the rows that changed since its last frame, not its whole grid, so a spinner or a prompt line in a large pane no longer re-uploads every cell each frame. (#3664)
