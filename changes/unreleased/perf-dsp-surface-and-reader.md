### Web app

- Keep DSP surface rendering responsive during streaming updates, handle chunked DSP messages in linear time without pinning large output buffers, bound pending DSP output before session attach, and prune unused DSP blobs when a program exits back to the shell prompt.
- Support DSP blobs on HTTP LAN origins without Web Crypto subtle digest, prevent stale blobs from reappearing after session reset, detect split shell prompt markers across chunks, report fallback cell sizes for hidden panes, and fix grid layout classes in DSP chat messages.
- Forward queued reattach output to remote clipboard and DSP readers after history catch-up completes, and release Ghostty WASM engine pool slots if core construction throws.
