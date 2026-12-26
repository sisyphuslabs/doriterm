### Reliability

- Browser panes now clear an agent's hold in the UI when the main process revokes CDP internally (such as when DevTools detaches or a page closes itself), clean up pending grants if the CDP listener fails to bind, detach Chromium target sessions when a client disconnects mid-attach or detaches nested frames and workers, and keep Cmd+Left and Cmd+Right editing text inside open Shadow DOM fields instead of navigating back.
