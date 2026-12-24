### Terminal

- Copying selected terminal text with Cmd+C or Ctrl+C now works with Korean IME active, on plain HTTP LAN origins without `navigator.clipboard`, and without hijacking copy shortcuts inside open dialogs.
- Multi-target OSC 52 clipboard sequences from Neovim, Vim, and tmux (such as `52;cp;`, `52;pc;`, and `52;p;`) are now accepted instead of dropped.
- Mobile pinch-zoom and sub-pixel viewport jitter no longer blur the focused terminal while typing.
- Large pastes up to 256 KiB are preserved during wake probes and brief reconnects, and the paste confirmation dialog truncates huge previews while still pasting the full text.

### Reliability

- Browser storage automatically recovers when Safari or iOS closes an IndexedDB connection or fires a version change.
- Waking from sleep during a session resume dial or handshake retries immediately with no false failure notice or backoff delay, and early Soniox WebSocket failures no longer retain the dictation session closure.
