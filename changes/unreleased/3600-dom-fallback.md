### Terminal

- Direct WebGL redraws that overflow the shared glyph atlas now render live DOM rows immediately, and shared WebGL tiles flush via microtask so tab-switch ResizeObserver draws never defer past the drawing buffer. (#3600)
