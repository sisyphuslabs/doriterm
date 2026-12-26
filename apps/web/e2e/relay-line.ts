import type { RelayObserver } from "./relay-route.ts";

/** The page's sockets to the host: closed or silent, and refused while `down`. */
export function relayLine() {
  const open = new Set<Parameters<NonNullable<RelayObserver["opened"]>>[0]>();
  const state = { down: false };
  const observer: RelayObserver = {
    opened: (socket) => (state.down ? socket.drop(4008, "still down") : open.add(socket)),
  };
  return {
    observer,
    close: () => {
      state.down = true;
      for (const socket of open) socket.drop(4008, "blip");
      open.clear();
    },
    silence: () => {
      state.down = true;
      for (const socket of open) socket.silence();
    },
    /** Nothing passes until `goOn`, and nothing is lost: the line only stalls. */
    pause: () => {
      for (const socket of open) socket.pause();
    },
    /** The same for what comes from the host alone. */
    pauseAnswers: () => {
      for (const socket of open) socket.pauseAnswers();
    },
    goOn: () => {
      for (const socket of open) socket.goOn();
    },
    back: () => {
      state.down = false;
      for (const socket of open) socket.drop(4008, "blip");
      open.clear();
    },
  };
}

export type RelayLine = ReturnType<typeof relayLine>;
