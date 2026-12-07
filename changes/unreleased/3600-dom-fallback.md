---
type: fix
area: web
---

Render live DOM rows immediately when a direct WebGL redraw falls back from an overflowing glyph atlas, and flush shared WebGL tiles via microtask so tab-switch ResizeObserver draws never defer past the WebGL drawing buffer (#3600).
