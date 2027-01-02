export interface StreamWire {
  sendBytes(bytes: Uint8Array, timing?: "immediate" | "microtask"): void;
  send(channel: number, kind: number, payload?: Uint8Array): void;
  /** A channel's CLOSE, which a closed or dead link just skips. */
  sendClose(channel: number): void;
  unregister(channel: number): void;
  /** The link went silent: true when it takes the loss and the connection stays (see ByteLink.lost). */
  lost?(reason: Error): boolean;
}

export interface ViewerWire extends StreamWire {
  retireViewer(channel: number): void;
}

export interface TerminalSize {
  readonly cols: number;
  readonly rows: number;
}
